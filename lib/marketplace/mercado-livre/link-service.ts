import "server-only"
import { enqueue as enqueueLifecycle } from "./lifecycle/queue"
import { parityStockScope } from "./lifecycle/runtime"
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { reservedMercadoLivreSeller } from "./connection-service"
import type { MercadoLivreConfig } from "./config"
import { MeliFailure } from "./errors"
import {
  classifySuggestions, gtinForms, matchedByFor, mergeCandidates, normalizeGtin, normalizeSku,
  type LinkCandidate, type SuggestionState,
} from "./import-core"
import { auditMarketplace } from "./import-service"

const provider = "MERCADO_LIVRE" as const
export const LISTINGS_PAGE_SIZE = 25

type Actor = { storeId: string; userId: string }
export type ListingView = "all" | "unlinked" | "linked" | "not_seen"

export type ExternalListingDTO = {
  id: string
  version: number
  externalItemId: string
  externalVariationId: string | null
  title: string
  status: string
  price: number | null
  currency: string | null
  availableQuantity: number | null
  sku: string | null
  sellerCustomField: string | null
  gtin: string | null
  color: string | null
  size: string | null
  userProductId: string | null
  imageUrl: string | null
  syncState: "active" | "not_seen"
  lastSeenAt: string
  link: null | {
    id: string
    produtoId: string
    produtoNome: string
    varianteId: string | null
    varianteLabel: string | null
    matchedBy: string
    confirmedAt: string
  }
  suggestion: SuggestionState
  candidates: LinkCandidate[]
}

export type LinkTargetDTO = {
  produtoId: string
  nome: string
  sku: string | null
  barcode: string | null
  variantes: { id: string; label: string; sku: string | null }[] | null
}

function variantLabel(variant: { cor: { nome: string }; tamanho: { rotulo: string } }) {
  return `${variant.cor.nome} · ${variant.tamanho.rotulo}`
}

async function listingScope(config: MercadoLivreConfig, storeId: string) {
  const sellerId = await reservedMercadoLivreSeller(prisma, storeId, config)
  return sellerId ? { storeId, provider, sellerId } : null
}

async function candidatesFor(storeId: string, rows: { sku: string | null; gtin: string | null }[]) {
  const skus = Array.from(new Set(rows.flatMap((row) => normalizeSku(row.sku) ?? [])))
  const gtins = Array.from(new Set(rows.flatMap((row) => gtinForms(row.gtin))))
  if (!skus.length && !gtins.length) return () => []
  // Consultas restritas à loja; a comparação de SKU ignora caixa e espaços, como normalizeSku.
  const [produtos, variantes] = await Promise.all([
    prisma.$queryRaw<{ id: string; name: string; sku: string | null; barcode: string | null; graded: boolean }[]>`
      SELECT p.id, p.name, p.sku, p.barcode, (g.id IS NOT NULL) AS graded
      FROM estoque_produtos p LEFT JOIN vestuario_produtos_grade g ON g."produtoId" = p.id AND g."storeId" = p."storeId"
      WHERE p."storeId" = ${storeId} AND p.active
        AND (upper(regexp_replace(btrim(p.sku), '\\s+', ' ', 'g')) = ANY(${skus}::text[]) OR p.barcode = ANY(${gtins}::text[]))
      LIMIT 200`,
    prisma.$queryRaw<{ id: string; produtoId: string; name: string; sku: string | null; barcode: string | null; cor: string; tamanho: string }[]>`
      SELECT v.id, v."produtoId", p.name, v.sku, v."barcodeInterno" AS barcode, c.nome AS cor, t.rotulo AS tamanho
      FROM vestuario_variantes v
      JOIN estoque_produtos p ON p.id = v."produtoId" AND p."storeId" = v."storeId"
      JOIN vestuario_cores c ON c.id = v."corId" AND c."storeId" = v."storeId"
      JOIN vestuario_grade_tamanhos t ON t.id = v."tamanhoId" AND t."storeId" = v."storeId"
      WHERE v."storeId" = ${storeId} AND v.ativo AND p.active
        AND (upper(regexp_replace(btrim(v.sku), '\\s+', ' ', 'g')) = ANY(${skus}::text[]) OR v."barcodeInterno" = ANY(${gtins}::text[]))
      LIMIT 200`,
  ])
  return (row: { sku: string | null; gtin: string | null }): LinkCandidate[] => {
    const sku = normalizeSku(row.sku)
    const gtin = normalizeGtin(row.gtin)
    const sources = (code: { sku: string | null; barcode: string | null }) => [
      ...(sku && normalizeSku(code.sku) === sku ? ["sku" as const] : []),
      ...(gtin && normalizeGtin(code.barcode) === gtin ? ["gtin" as const] : []),
    ]
    const variantCandidates = variantes.flatMap((variant) => {
      const matchedBy = sources(variant)
      return matchedBy.length ? [{
        produtoId: variant.produtoId, varianteId: variant.id, produtoNome: variant.name,
        varianteLabel: `${variant.cor} · ${variant.tamanho}`, requiresVariant: false, matchedBy,
      }] : []
    })
    const productCandidates = produtos.flatMap((product) => {
      const matchedBy = sources(product)
      // Uma variante já encontrada do mesmo produto é a correspondência mais precisa.
      if (!matchedBy.length || variantCandidates.some((candidate) => candidate.produtoId === product.id)) return []
      return [{
        produtoId: product.id, varianteId: null, produtoNome: product.name, varianteLabel: null,
        requiresVariant: product.graded, matchedBy,
      }]
    })
    return mergeCandidates([...productCandidates, ...variantCandidates])
  }
}

export async function listMercadoLivreListings(
  config: MercadoLivreConfig, storeId: string, view: ListingView, query: string, page: number,
): Promise<{ total: number; page: number; pageSize: number; rows: ExternalListingDTO[] }> {
  const scope = await listingScope(config, storeId)
  if (!scope) return { total: 0, page, pageSize: LISTINGS_PAGE_SIZE, rows: [] }
  const q = query.trim()
  const where: Prisma.MarketplaceExternalListingWhereInput = {
    ...scope,
    ...(view === "linked" && { link: { isNot: null } }),
    ...(view === "unlinked" && { link: { is: null }, syncState: "active" }),
    ...(view === "not_seen" && { syncState: "not_seen" }),
    ...(q && { OR: [
      { title: { contains: q, mode: "insensitive" } },
      { sku: { contains: q, mode: "insensitive" } },
      { externalItemId: { contains: q, mode: "insensitive" } },
      { gtin: { contains: q } },
    ] }),
  }
  const [total, rows] = await Promise.all([
    prisma.marketplaceExternalListing.count({ where }),
    prisma.marketplaceExternalListing.findMany({
      where,
      orderBy: [{ syncState: "asc" }, { title: "asc" }, { id: "asc" }],
      skip: page * LISTINGS_PAGE_SIZE,
      take: LISTINGS_PAGE_SIZE,
      include: { link: { include: {
        produto: { select: { name: true } },
        variante: { select: { cor: { select: { nome: true } }, tamanho: { select: { rotulo: true } } } },
      } } },
    }),
  ])
  const suggest = await candidatesFor(storeId, rows.filter((row) => !row.link && row.syncState === "active"))
  return {
    total, page, pageSize: LISTINGS_PAGE_SIZE,
    rows: rows.map((row) => {
      const candidates = row.link || row.syncState !== "active" ? [] : suggest(row)
      return {
        id: row.id, version: row.version, externalItemId: row.externalItemId,
        externalVariationId: row.externalVariationId || null, title: row.title, status: row.status, price: row.price,
        currency: row.currency, availableQuantity: row.availableQuantity, sku: row.sku, sellerCustomField: row.sellerCustomField,
        gtin: row.gtin, color: row.color, size: row.size, userProductId: row.userProductId, imageUrl: row.imageUrl,
        syncState: row.syncState === "not_seen" ? "not_seen" : "active", lastSeenAt: row.lastSeenAt.toISOString(),
        link: row.link && {
          id: row.link.id, produtoId: row.link.produtoId, produtoNome: row.link.produto.name, varianteId: row.link.varianteId,
          varianteLabel: row.link.variante ? variantLabel(row.link.variante) : null, matchedBy: row.link.matchedBy,
          confirmedAt: row.link.confirmedAt.toISOString(),
        },
        suggestion: classifySuggestions(!!row.link, candidates),
        candidates,
      }
    }),
  }
}

export async function searchMercadoLivreLinkTargets(storeId: string, query: string): Promise<LinkTargetDTO[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const produtos = await prisma.produto.findMany({
    where: { storeId, active: true, OR: [
      { name: { contains: q, mode: "insensitive" } },
      { sku: { contains: q, mode: "insensitive" } },
      { barcode: q },
    ] },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 20,
    select: {
      id: true, name: true, sku: true, barcode: true,
      vestuarioGrade: { select: { variantes: {
        where: { ativo: true }, orderBy: [{ cor: { ordem: "asc" } }, { tamanho: { ordem: "asc" } }],
        select: { id: true, sku: true, cor: { select: { nome: true } }, tamanho: { select: { rotulo: true } } },
      } } },
    },
  })
  return produtos.map((produto) => ({
    produtoId: produto.id, nome: produto.name, sku: produto.sku, barcode: produto.barcode,
    variantes: produto.vestuarioGrade
      ? produto.vestuarioGrade.variantes.map((variant) => ({ id: variant.id, label: variantLabel(variant), sku: variant.sku }))
      : null,
  }))
}

async function lock(tx: Prisma.TransactionClient, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text AS lock`
}

async function lockListing(tx: Prisma.TransactionClient, config: MercadoLivreConfig, storeId: string, externalListingId: string) {
  const sellerId = await reservedMercadoLivreSeller(tx, storeId, config)
  if (!sellerId) throw new MeliFailure("listing_not_found")
  const shadowScope = { storeId, sellerId, appId: config.clientId, source: "synthetic" as const }
  const parity = await parityStockScope(tx, shadowScope)
  await lock(tx, `marketplace:mercado-livre:listing:${storeId}:${externalListingId}`)
  // FOR UPDATE serializa com a importação, que só altera a linha depois deste commit.
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM marketplace_external_listings
    WHERE id = ${externalListingId} AND "storeId" = ${storeId} AND provider = 'mercado_livre'::"MarketplaceProvider"
      AND "sellerId" = ${sellerId}
    FOR UPDATE`
  if (!row) throw new MeliFailure("listing_not_found")
  const listing = await tx.marketplaceExternalListing.findUniqueOrThrow({ where: { id: row.id }, include: { link: true } })
  return { sellerId, listing, shadowScope, parity }
}

export type ConfirmLinkInput = {
  externalListingId: string
  expectedVersion: number
  produtoId: string
  varianteId: string | null
  acknowledgeExistingLinks: boolean
}

export async function confirmMercadoLivreLink(config: MercadoLivreConfig, actor: Actor, input: ConfirmLinkInput) {
  try {
    return await prisma.$transaction(async (tx) => {
      const { sellerId, listing, shadowScope, parity } = await lockListing(tx, config, actor.storeId, input.externalListingId)
      if (listing.link) {
        if (listing.link.produtoId === input.produtoId && listing.link.varianteId === input.varianteId) {
          return { linkId: listing.link.id, matchedBy: listing.link.matchedBy, created: false }
        }
        throw new MeliFailure("listing_already_linked")
      }
      if (listing.version !== input.expectedVersion) throw new MeliFailure("listing_changed")
      if (listing.syncState !== "active") throw new MeliFailure("listing_not_active")
      const produto = await tx.produto.findFirst({
        where: { id: input.produtoId, storeId: actor.storeId, active: true },
        select: { id: true, sku: true, barcode: true, vestuarioGrade: { select: { id: true } } },
      })
      if (!produto) throw new MeliFailure("product_not_found")
      let target = { skus: [produto.sku], gtins: [produto.barcode] }
      if (produto.vestuarioGrade) {
        if (!input.varianteId) throw new MeliFailure("variant_required")
        const variante = await tx.vestuarioVariante.findFirst({
          where: { id: input.varianteId, storeId: actor.storeId, produtoId: produto.id, ativo: true },
          select: { sku: true, barcodeInterno: true },
        })
        if (!variante) throw new MeliFailure("variant_invalid")
        target = { skus: [variante.sku], gtins: [variante.barcodeInterno] }
      } else if (input.varianteId) {
        throw new MeliFailure("variant_invalid")
      }
      // Mesmo alvo com dois anúncios (ex.: clássico e premium) exige confirmação expressa.
      await lock(tx, `marketplace:mercado-livre:target:${actor.storeId}:${produto.id}:${input.varianteId ?? ""}`)
      const otherLinks = await tx.marketplaceListingLink.count({
        where: {
          storeId: actor.storeId, produtoId: produto.id, varianteId: input.varianteId,
          externalListing: { provider, sellerId },
        },
      })
      if (otherLinks > 0 && !input.acknowledgeExistingLinks) throw new MeliFailure("target_already_linked")
      const matchedBy = matchedByFor(listing, target)
      const link = await tx.marketplaceListingLink.create({
        data: {
          storeId: actor.storeId, externalListingId: listing.id, produtoId: produto.id, varianteId: input.varianteId,
          matchedBy, confirmedBy: actor.userId,
        },
      })
      await auditMarketplace(tx, actor, "link_confirmed", "Anúncio do Mercado Livre vinculado a produto da unidade.", {
        sellerId, externalItemId: listing.externalItemId, externalVariationId: listing.externalVariationId || null,
        listingVersion: listing.version, produtoId: produto.id, varianteId: input.varianteId, matchedBy, otherLinks,
      })
      if (parity) await enqueueLifecycle(tx, shadowScope, "shadow", "link:" + link.id, {})
      return { linkId: link.id, matchedBy, created: true }
    }, { isolationLevel: "ReadCommitted", timeout: 20_000 })
  } catch (error) {
    // instanceof falha no bundle do Next; o código do Prisma é estável.
    if ((error as { code?: unknown } | null)?.code === "P2002") {
      throw new MeliFailure("listing_already_linked")
    }
    throw error
  }
}

export async function removeMercadoLivreLink(config: MercadoLivreConfig, actor: Actor, externalListingId: string, linkId: string) {
  return prisma.$transaction(async (tx) => {
    const { sellerId, listing, shadowScope, parity } = await lockListing(tx, config, actor.storeId, externalListingId)
    // Repetir a remoção é inofensivo; um vínculo diferente do exibido não é removido.
    if (!listing.link) return { removed: false }
    if (listing.link.id !== linkId) throw new MeliFailure("listing_changed")
    await tx.marketplaceListingLink.delete({ where: { id: listing.link.id } })
    await auditMarketplace(tx, actor, "link_removed", "Vínculo de anúncio do Mercado Livre desfeito.", {
      sellerId, externalItemId: listing.externalItemId, externalVariationId: listing.externalVariationId || null,
      produtoId: listing.link.produtoId, varianteId: listing.link.varianteId, matchedBy: listing.link.matchedBy,
    })
    if (parity) await enqueueLifecycle(tx, shadowScope, "shadow", "unlink:" + linkId, {})
    return { removed: true }
  }, { isolationLevel: "ReadCommitted", timeout: 20_000 })
}
