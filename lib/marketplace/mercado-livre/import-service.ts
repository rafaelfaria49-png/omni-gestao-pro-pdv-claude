import "server-only"
import { enqueue as enqueueLifecycle } from "./lifecycle/queue"
import { parityStockScope } from "./lifecycle/runtime"
import type { MarketplaceImport, Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import type { MarketplaceReadOnlyAdapter } from "../read-only-adapter"
import type { MarketplaceReadPage } from "../read-only-types"
import type { MercadoLivreConfig } from "./config"
import { readMercadoLivreAdsScoped, reservedMercadoLivreSeller } from "./connection-service"
import { MeliFailure, meliFailure, type MeliFailureCode } from "./errors"
import { flattenListing, rowChanged, type ExternalListingRow } from "./import-core"

const provider = "MERCADO_LIVRE" as const
/** Uma página faz no máximo renovação + busca + multiget, cada uma com timeout de 5 s. */
export const IMPORT_LEASE_MS = 45_000
/** O cursor selado expira em quatro minutos; uma importação parada além disso precisa recomeçar. */
export const IMPORT_IDLE_MS = 4 * 60_000

type Actor = { storeId: string; userId: string }

export type MarketplaceImportDTO = {
  id: string
  status: "running" | "completed" | "failed"
  pages: number
  itemsSeen: number
  rowsCreated: number
  rowsUpdated: number
  rowsUnseen: number
  unavailable: number
  errorCode: string | null
  startedAt: string
  finishedAt: string | null
}

export type MarketplaceImportOverview = {
  sellerId: string | null
  latest: MarketplaceImportDTO | null
  totals: { active: number; linked: number; notSeen: number }
}

function toDTO(row: MarketplaceImport): MarketplaceImportDTO {
  return {
    id: row.id,
    status: row.status === "completed" || row.status === "failed" ? row.status : "running",
    pages: row.pages,
    itemsSeen: row.itemsSeen,
    rowsCreated: row.rowsCreated,
    rowsUpdated: row.rowsUpdated,
    rowsUnseen: row.rowsUnseen,
    unavailable: row.unavailable,
    errorCode: row.errorCode,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  }
}

async function lockImports(tx: Prisma.TransactionClient, storeId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`marketplace:mercado-livre:import:${storeId}`}, 0))::text AS lock`
}

function withImportLock<T>(storeId: string, action: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await lockImports(tx, storeId)
    return action(tx)
  }, { isolationLevel: "ReadCommitted", timeout: 20_000 })
}

export async function auditMarketplace(
  tx: Prisma.TransactionClient, actor: Actor, action: string, detail: string, metadata: Record<string, unknown>,
) {
  await tx.logsAuditoria.create({
    data: {
      action: `marketplace.mercado_livre.${action}`,
      userLabel: actor.userId,
      detail,
      metadata: JSON.stringify({ storeId: actor.storeId, ...metadata }),
      source: "marketplace",
    },
  })
}

async function failImport(
  tx: Prisma.TransactionClient, actor: Actor, row: MarketplaceImport, code: MeliFailureCode,
) {
  const failed = await tx.marketplaceImport.update({
    where: { id: row.id },
    data: { status: "failed", errorCode: code, cursor: null, leaseExpiresAt: null, finishedAt: new Date() },
  })
  await auditMarketplace(tx, actor, "import_failed", "Importação de anúncios do Mercado Livre interrompida.", {
    importId: row.id, sellerId: row.sellerId, pages: row.pages, errorCode: code,
  })
  return failed
}

/** Importações abandonadas: lease vencido (worker perdido) ou cursor certamente expirado. */
function interrupted(row: MarketplaceImport, now: number) {
  return row.status === "running" && (
    (row.leaseExpiresAt !== null && row.leaseExpiresAt.getTime() <= now) ||
    (row.leaseExpiresAt === null && row.updatedAt.getTime() <= now - IMPORT_IDLE_MS)
  )
}

export async function mercadoLivreImportOverview(config: MercadoLivreConfig, storeId: string): Promise<MarketplaceImportOverview> {
  const sellerId = await reservedMercadoLivreSeller(prisma, storeId, config)
  if (!sellerId) return { sellerId: null, latest: null, totals: { active: 0, linked: 0, notSeen: 0 } }
  const scope = { storeId, provider, sellerId }
  const [latest, active, notSeen, linked] = await Promise.all([
    prisma.marketplaceImport.findFirst({ where: scope, orderBy: { startedAt: "desc" } }),
    prisma.marketplaceExternalListing.count({ where: { ...scope, syncState: "active" } }),
    prisma.marketplaceExternalListing.count({ where: { ...scope, syncState: "not_seen" } }),
    prisma.marketplaceListingLink.count({ where: { storeId, externalListing: scope } }),
  ])
  return { sellerId, latest: latest && toDTO(latest), totals: { active, linked, notSeen } }
}

export async function startMercadoLivreImport(config: MercadoLivreConfig, actor: Actor): Promise<MarketplaceImportDTO> {
  return withImportLock(actor.storeId, async (tx) => {
    const sellerId = await reservedMercadoLivreSeller(tx, actor.storeId, config)
    if (!sellerId) throw new MeliFailure("reconnect_required")
    const now = Date.now()
    const running = await tx.marketplaceImport.findMany({ where: { storeId: actor.storeId, provider, status: "running" } })
    for (const row of running) {
      if (!interrupted(row, now)) throw new MeliFailure("import_in_progress")
      await failImport(tx, actor, row, "import_interrupted")
    }
    const created = await tx.marketplaceImport.create({
      data: { storeId: actor.storeId, provider, sellerId, startedBy: actor.userId },
    })
    await auditMarketplace(tx, actor, "import_started", "Importação de anúncios do Mercado Livre iniciada.", {
      importId: created.id, sellerId,
    })
    return toDTO(created)
  })
}

type Claim = { kind: "claimed"; row: MarketplaceImport; lease: Date } | { kind: "done"; row: MarketplaceImport } |
  { kind: "failed"; code: MeliFailureCode }

/**
 * Processa exatamente uma página. `expectedPage` é o número de páginas já gravadas que o cliente viu:
 * repetir a mesma chamada depois do sucesso devolve o estado atual sem ler o canal de novo.
 */
export async function continueMercadoLivreImport(
  config: MercadoLivreConfig, adapter: MarketplaceReadOnlyAdapter, actor: Actor, importId: string, expectedPage: number,
): Promise<MarketplaceImportDTO> {
  const claim = await withImportLock(actor.storeId, async (tx): Promise<Claim> => {
    const row = await tx.marketplaceImport.findFirst({ where: { id: importId, storeId: actor.storeId, provider } })
    if (!row) throw new MeliFailure("import_not_running")
    if (row.pages > expectedPage) return { kind: "done", row }
    if (row.status !== "running") throw new MeliFailure("import_not_running")
    if (row.pages !== expectedPage) throw new MeliFailure("invalid_request")
    const now = Date.now()
    if (interrupted(row, now)) {
      await failImport(tx, actor, row, "import_interrupted")
      return { kind: "failed", code: "import_interrupted" }
    }
    if (row.leaseExpiresAt) throw new MeliFailure("import_in_progress")
    if (await reservedMercadoLivreSeller(tx, actor.storeId, config) !== row.sellerId) {
      await failImport(tx, actor, row, "account_mismatch")
      return { kind: "failed", code: "account_mismatch" }
    }
    const lease = new Date(now + IMPORT_LEASE_MS)
    const claimed = await tx.marketplaceImport.update({ where: { id: row.id }, data: { leaseExpiresAt: lease } })
    return { kind: "claimed", row: claimed, lease }
  })
  if (claim.kind === "failed") throw new MeliFailure(claim.code)
  if (claim.kind === "done") return toDTO(claim.row)

  let read: { page: MarketplaceReadPage; sellerId: string }
  try {
    // A leitura reaproveita renovação, limites e cursor autenticado da M01. Nenhuma transação fica aberta.
    read = await readMercadoLivreAdsScoped(config, adapter, actor.storeId, claim.row.cursor ?? undefined)
  } catch (error) {
    const failure = meliFailure(error)
    // O scroll do canal pode ter avançado: qualquer falha exige recomeçar da primeira página.
    await withImportLock(actor.storeId, async (tx) => {
      const row = await tx.marketplaceImport.findFirst({ where: { id: importId, storeId: actor.storeId } })
      if (row?.status === "running" && row.leaseExpiresAt?.getTime() === claim.lease.getTime()) {
        await failImport(tx, actor, row, failure.code)
      }
    })
    throw failure
  }
  const stored = await storePage(actor, importId, claim.lease, read.page, read.sellerId, config.clientId)
  if ("failed" in stored) throw new MeliFailure(stored.failed)
  return stored.import
}

async function storePage(
  actor: Actor, importId: string, lease: Date, page: MarketplaceReadPage, readSellerId: string, appId: string,
): Promise<{ import: MarketplaceImportDTO } | { failed: MeliFailureCode }> {
  return withImportLock(actor.storeId, async (tx) => {
    const row = await tx.marketplaceImport.findFirst({ where: { id: importId, storeId: actor.storeId } })
    if (!row || row.status !== "running" || row.leaseExpiresAt?.getTime() !== lease.getTime()) {
      throw new MeliFailure("import_interrupted")
    }
    // O grant usado na leitura precisa ser do vendedor desta importação.
    if (readSellerId !== row.sellerId) {
      await failImport(tx, actor, row, "account_mismatch")
      return { failed: "account_mismatch" as const }
    }
    const scope = { storeId: actor.storeId, provider, sellerId: row.sellerId }
    const shadowScope = { storeId: actor.storeId, sellerId: row.sellerId, appId, source: "synthetic" as const }
    const parity = await parityStockScope(tx, shadowScope)
    const rows = new Map<string, ExternalListingRow>()
    for (const listing of page.listings) {
      for (const item of flattenListing(listing)) rows.set(`${item.externalItemId}:${item.externalVariationId}`, item)
    }
    const itemIds = Array.from(new Set(page.listings.map((listing) => listing.id)))
    const existing = itemIds.length ? await tx.marketplaceExternalListing.findMany({
      where: { ...scope, externalItemId: { in: itemIds } },
    }) : []
    const byKey = new Map(existing.map((item) => [`${item.externalItemId}:${item.externalVariationId}`, item]))
    const now = new Date()
    const creations: Prisma.MarketplaceExternalListingCreateManyInput[] = []
    const unchanged: string[] = []
    let changed = 0
    for (const [key, item] of rows) {
      const previous = byKey.get(key)
      if (!previous) {
        creations.push({ ...scope, ...item, firstImportId: importId, lastImportId: importId, lastSeenAt: now })
      } else if (rowChanged(previous, item) || previous.syncState !== "active") {
        changed++
        await tx.marketplaceExternalListing.update({
          where: { id: previous.id },
          data: { ...item, syncState: "active", lastImportId: importId, lastSeenAt: now, version: { increment: 1 } },
        })
      } else {
        unchanged.push(previous.id)
      }
    }
    // A chave única por loja, vendedor, item e variação torna a regravação de uma página idempotente.
    const created = creations.length ? (await tx.marketplaceExternalListing.createMany({ data: creations, skipDuplicates: true })).count : 0
    if (unchanged.length) {
      await tx.marketplaceExternalListing.updateMany({
        where: { id: { in: unchanged }, storeId: actor.storeId }, data: { lastImportId: importId, lastSeenAt: now },
      })
    }
    const done = page.nextCursor === null
    const expectedTotal = row.expectedTotal ?? page.total ?? null
    const seen = row.itemsSeen + row.unavailable + page.listings.length + page.unavailable
    if (done && expectedTotal !== null && seen < expectedTotal) {
      // Scan encerrado antes do total informado pelo canal: não é uma importação completa.
      await failImport(tx, actor, row, "import_interrupted")
      return { failed: "import_interrupted" as const }
    }
    let rowsUnseen = 0
    if (done) {
      // Só uma importação completa pode afirmar que um anúncio deixou de aparecer.
      rowsUnseen = (await tx.marketplaceExternalListing.updateMany({
        where: { ...scope, syncState: "active", lastImportId: { not: importId } },
        data: { syncState: "not_seen", version: { increment: 1 } },
      })).count
    }
    if (parity && (created || changed || rowsUnseen)) {
      await enqueueLifecycle(tx, shadowScope, "shadow", `catalog:${importId}:${row.pages}`, {})
    }
    const updated = await tx.marketplaceImport.update({
      where: { id: importId },
      data: {
        pages: { increment: 1 },
        itemsSeen: { increment: page.listings.length },
        unavailable: { increment: page.unavailable },
        rowsCreated: { increment: created },
        rowsUpdated: { increment: changed },
        cursor: page.nextCursor,
        expectedTotal,
        leaseExpiresAt: null,
        ...(done && { status: "completed", finishedAt: now, rowsUnseen }),
      },
    })
    if (done) {
      await auditMarketplace(tx, actor, "import_completed", "Importação de anúncios do Mercado Livre concluída.", {
        importId, sellerId: row.sellerId, pages: updated.pages, itemsSeen: updated.itemsSeen,
        rowsCreated: updated.rowsCreated, rowsUpdated: updated.rowsUpdated, rowsUnseen, unavailable: updated.unavailable,
      })
    }
    return { import: toDTO(updated) }
  })
}
