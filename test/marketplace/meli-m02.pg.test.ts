// @vitest-environment node
//
// MARKETPLACE-MELI-M01-CLOSURE-M02-FOUNDATION-002 — importação e vínculos em PostgreSQL REAL e descartável.
// Serviços reais (M01 + M02) com migrations reais; só o provedor Mercado Livre é um adapter em memória.
// Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Prepare com scripts/aparelhos/prepare-pg.mjs.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient, type Prisma } from "@/generated/prisma"
import type { MarketplaceReadOnlyAdapter } from "@/lib/marketplace/read-only-adapter"
import type { MarketplaceReadListing, MarketplaceReadPage } from "@/lib/marketplace/read-only-types"

function exigirBancoLocal(): string {
  const url = (process.env.APARELHOS_TEST_DATABASE_URL ?? "").trim()
  if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina APARELHOS_TEST_DATABASE_URL (PostgreSQL descartável preparado).")
  if (!["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
  for (const k of ["DATABASE_URL", "DIRECT_URL"]) {
    if ((process.env[k] ?? "").trim() !== url) throw new Error(`BLOQUEIO_EXPLICITO_PG: ${k} deve ser igual a APARELHOS_TEST_DATABASE_URL.`)
  }
  return url
}

const db = new PrismaClient({ datasourceUrl: exigirBancoLocal() })

import { MELI_CALLBACK_PATH, MELI_CONNECTION_PREFIX, mercadoLivreConfig, type MercadoLivreConfig } from "@/lib/marketplace/mercado-livre/config"
import { opaqueId, sealMeli, sha256 } from "@/lib/marketplace/mercado-livre/crypto"
import { startMercadoLivre } from "@/lib/marketplace/mercado-livre/connection-service"
import { MeliFailure } from "@/lib/marketplace/mercado-livre/errors"
import * as imports from "@/lib/marketplace/mercado-livre/import-service"
import * as links from "@/lib/marketplace/mercado-livre/link-service"

const SUF = Math.random().toString(36).slice(2, 8)
const A = `m02-a-${SUF}`
const B = `m02-b-${SUF}`
const SELLER_A = "745101"
const SELLER_B = "745102"
const config = mercadoLivreConfig({
  MELI_OAUTH_ENABLED: "1", MELI_OAUTH_STORE_ALLOWLIST: `${A},${B}`, MELI_OAUTH_CLIENT_ID: "99990002",
  MELI_OAUTH_CLIENT_SECRET: "pg-only-secret", MELI_OAUTH_REDIRECT_URI: "https://qa.invalid" + MELI_CALLBACK_PATH,
  MELI_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64url"),
}) as MercadoLivreConfig
const actorA = { storeId: A, userId: "user-a" }
const actorB = { storeId: B, userId: "user-b" }

function listing(id: string, partial: Partial<MarketplaceReadListing> = {}): MarketplaceReadListing {
  return {
    id, title: `Anúncio ${id}`, status: "active", currency: "BRL", price: 50, availableQuantity: 4, categoryId: "MLB1",
    images: [], sku: null, sellerCustomField: null, color: null, size: null, gtin: null,
    userProductId: null, familyId: null, familyName: null, variations: [], ...partial,
  }
}

const variation = (id: string, sku: string | null, gtin: string | null, size: string) => ({
  id, price: null, availableQuantity: 2, sku, sellerCustomField: null, color: "Azul", size, gtin, images: [],
})

/** Catálogo simulado do provedor: páginas por cursor; o adapter registra cada leitura. */
class FakeAdapter implements MarketplaceReadOnlyAdapter {
  readonly provider = "MERCADO_LIVRE" as const
  calls: (string | undefined)[] = []
  failOn: string | null = null
  total: number | undefined
  constructor(public pages: MarketplaceReadListing[][], public sellerId: string) {}
  authorizationUrl(): string { throw new Error("não usado") }
  exchangeCode(): never { throw new Error("não usado") }
  refresh(): never { throw new Error("não usado") }
  identifySeller(): never { throw new Error("não usado") }
  async listAds(_token: string, sellerId: string, cursor?: string): Promise<MarketplaceReadPage> {
    this.calls.push(cursor)
    expect(sellerId).toBe(this.sellerId)
    if (this.failOn !== null && cursor === this.failOn) throw new MeliFailure("communication_error")
    const index = cursor ? Number(cursor.slice(1)) : 0
    const listings = this.pages[index] ?? []
    return { listings, nextCursor: listings.length ? `c${index + 1}` : null, unavailable: 0, ...(this.total !== undefined && { total: this.total }) }
  }
}

async function connect(storeId: string, sellerId: string) {
  const grantId = opaqueId()
  const scope = [storeId, sellerId, grantId]
  await db.marketplaceConnection.create({ data: {
    id: MELI_CONNECTION_PREFIX + sha256(storeId), storeId, provider: "MERCADO_LIVRE", accountName: "QA", status: "CONNECTED",
    accessToken: sealMeli(config, ["access-token", ...scope], "pg-access"),
    refreshToken: sealMeli(config, ["refresh-token", ...scope], "pg-refresh"),
    metadata: {
      state: "validated", seller: { id: sellerId, nickname: "QA", siteStatus: "active", testAccount: true },
      grant: { id: grantId, appId: config.clientId, expiresAt: Date.now() + 6 * 3_600_000, scopes: ["offline_access", "read"] },
    },
  } })
}

async function runImport(adapter: FakeAdapter, actor = actorA) {
  let state = await imports.startMercadoLivreImport(config, actor)
  while (state.status === "running") state = await imports.continueMercadoLivreImport(config, adapter, actor, state.id, state.pages)
  return state
}

async function rejects(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ code })
}

const catalog = () => [
  [
    listing("MLB9001", { title: "Camiseta", variations: [variation("901", "SKU-A-M", null, "M"), variation("902", "AMBIG", "7891234567895", "G")] }),
    listing("MLB9002", { sku: "sku-b" }),
  ],
  [listing("MLB9003", { gtin: "036000291452" })],
]

let variantM = ""
let gradedProduct = ""

beforeAll(async () => {
  await db.store.createMany({ data: [
    { id: A, name: A, cnpj: `11.${SUF.slice(0, 3)}.000/0001-91` },
    { id: B, name: B, cnpj: `22.${SUF.slice(0, 3)}.000/0001-91` },
  ] })
  await connect(A, SELLER_A)
  await connect(B, SELLER_B)
  await db.produto.createMany({ data: [
    { id: `${A}-simples`, storeId: A, name: "Produto B", sku: "SKU-B", price: 10, stock: 3 },
    { id: `${A}-ean`, storeId: A, name: "Produto por EAN", barcode: "7891234567895", price: 10, stock: 1 },
    { id: `${A}-ambig`, storeId: A, name: "Produto ambíguo", sku: "ambig", price: 10, stock: 1 },
    { id: `${A}-upc`, storeId: A, name: "Produto UPC", barcode: "0036000291452", price: 10, stock: 1 },
    { id: `${B}-outro`, storeId: B, name: "Produto da loja B", sku: "SKU-B", price: 10, stock: 9 },
  ] })
  const grade = await db.vestuarioGrade.create({ data: { storeId: A, nome: "Adulto", nomeKey: "adulto" } })
  const [m, g] = await Promise.all([
    db.vestuarioTamanho.create({ data: { storeId: A, gradeId: grade.id, rotulo: "M", rotuloKey: "m", ordem: 1 } }),
    db.vestuarioTamanho.create({ data: { storeId: A, gradeId: grade.id, rotulo: "G", rotuloKey: "g", ordem: 2 } }),
  ])
  const azul = await db.vestuarioCor.create({ data: { storeId: A, nome: "Azul", nomeKey: "azul" } })
  gradedProduct = `${A}-grade`
  await db.produto.create({ data: { id: gradedProduct, storeId: A, name: "Camiseta interna", price: 40, stock: 0 } })
  await db.vestuarioProdutoGrade.create({ data: { storeId: A, produtoId: gradedProduct, gradeId: grade.id } })
  variantM = (await db.vestuarioVariante.create({ data: {
    storeId: A, produtoId: gradedProduct, gradeId: grade.id, corId: azul.id, tamanhoId: m.id, sku: "SKU-A-M",
  } })).id
  await db.vestuarioVariante.create({ data: { storeId: A, produtoId: gradedProduct, gradeId: grade.id, corId: azul.id, tamanhoId: g.id, sku: "SKU-A-G" } })
}, 120_000)

afterAll(async () => {
  await db.$disconnect()
})

describe("M02 · importação paginada", () => {
  it("importa todas as páginas, cria uma linha por variação e audita", async () => {
    const adapter = new FakeAdapter(catalog(), SELLER_A)
    const done = await runImport(adapter)
    expect(done).toMatchObject({ status: "completed", pages: 3, itemsSeen: 3, rowsCreated: 4, rowsUpdated: 0, rowsUnseen: 0 })
    expect(adapter.calls).toEqual([undefined, "c1", "c2"])
    const rows = await db.marketplaceExternalListing.findMany({ where: { storeId: A }, orderBy: [{ externalItemId: "asc" }, { externalVariationId: "asc" }] })
    expect(rows.map((row) => [row.externalItemId, row.externalVariationId, row.sellerId])).toEqual([
      ["MLB9001", "901", SELLER_A], ["MLB9001", "902", SELLER_A], ["MLB9002", "", SELLER_A], ["MLB9003", "", SELLER_A],
    ])
    const stored = await db.marketplaceImport.findUniqueOrThrow({ where: { id: done.id } })
    expect(stored.cursor).toBeNull()
    const audits = await db.logsAuditoria.findMany({ where: { action: { startsWith: "marketplace.mercado_livre.import_" }, metadata: { contains: done.id } } })
    expect(audits.map((audit) => audit.action).sort()).toEqual(["marketplace.mercado_livre.import_completed", "marketplace.mercado_livre.import_started"])
    // Nenhum produto, preço ou estoque interno muda.
    expect(await db.produto.findUniqueOrThrow({ where: { id: `${A}-simples` }, select: { stock: true, price: true } })).toEqual({ stock: 3, price: 10 })
  })

  it("repetir a chamada de uma página já gravada devolve o estado sem ler o canal", async () => {
    const adapter = new FakeAdapter(catalog(), SELLER_A)
    let state = await imports.startMercadoLivreImport(config, actorA)
    state = await imports.continueMercadoLivreImport(config, adapter, actorA, state.id, 0)
    const replay = await imports.continueMercadoLivreImport(config, adapter, actorA, state.id, 0)
    expect(replay).toEqual(state)
    expect(adapter.calls).toEqual([undefined])
    await rejects(imports.continueMercadoLivreImport(config, adapter, actorA, state.id, 5), "invalid_request")
    while (state.status === "running") state = await imports.continueMercadoLivreImport(config, adapter, actorA, state.id, state.pages)
    expect(state.status).toBe("completed")
  })

  it("bloqueia importação simultânea e encerra a interrompida por lease vencido", async () => {
    const first = await imports.startMercadoLivreImport(config, actorA)
    await rejects(imports.startMercadoLivreImport(config, actorA), "import_in_progress")
    await db.marketplaceImport.update({ where: { id: first.id }, data: { leaseExpiresAt: new Date(Date.now() - 1_000) } })
    const second = await imports.startMercadoLivreImport(config, actorA)
    expect((await db.marketplaceImport.findUniqueOrThrow({ where: { id: first.id } })).errorCode).toBe("import_interrupted")
    await rejects(imports.continueMercadoLivreImport(config, new FakeAdapter(catalog(), SELLER_A), actorA, first.id, 0), "import_not_running")
    const adapter = new FakeAdapter(catalog(), SELLER_A)
    let state = second
    while (state.status === "running") state = await imports.continueMercadoLivreImport(config, adapter, actorA, state.id, state.pages)
    expect(state.status).toBe("completed")
  })

  it("falha no meio exige recomeçar e não marca anúncios como ausentes", async () => {
    const adapter = new FakeAdapter([[listing("MLB9002", { sku: "sku-b" })], []], SELLER_A)
    adapter.failOn = "c1"
    const failed = runImport(adapter)
    await rejects(failed, "communication_error")
    const latest = await db.marketplaceImport.findFirstOrThrow({ where: { storeId: A }, orderBy: { startedAt: "desc" } })
    expect(latest).toMatchObject({ status: "failed", errorCode: "communication_error", cursor: null })
    expect(await db.marketplaceExternalListing.count({ where: { storeId: A, syncState: "not_seen" } })).toBe(0)
  })

  it("scan que termina antes do paging.total do canal não conclui nem marca ausentes", async () => {
    const adapter = new FakeAdapter([[listing("MLB9002", { sku: "sku-b" })]], SELLER_A)
    adapter.total = 4
    await rejects(runImport(adapter), "import_interrupted")
    const latest = await db.marketplaceImport.findFirstOrThrow({ where: { storeId: A }, orderBy: { startedAt: "desc" } })
    expect(latest).toMatchObject({ status: "failed", errorCode: "import_interrupted", expectedTotal: 4, rowsUnseen: 0 })
    expect(await db.marketplaceExternalListing.count({ where: { storeId: A, syncState: "not_seen" } })).toBe(0)
    const complete = new FakeAdapter(catalog(), SELLER_A)
    complete.total = 3
    expect(await runImport(complete)).toMatchObject({ status: "completed", rowsUnseen: 0 })
  })

  it("reimportação completa atualiza versão do que mudou e marca o que sumiu", async () => {
    const before = await db.marketplaceExternalListing.findFirstOrThrow({ where: { storeId: A, externalItemId: "MLB9002" } })
    const pages = catalog()
    pages[0][0] = listing("MLB9001", { title: "Camiseta", variations: [variation("901", "SKU-A-M", null, "M")] })
    pages[0][1] = listing("MLB9002", { sku: "sku-b", availableQuantity: 1 })
    const done = await runImport(new FakeAdapter(pages, SELLER_A))
    expect(done).toMatchObject({ status: "completed", rowsCreated: 0, rowsUpdated: 1, rowsUnseen: 1 })
    const after = await db.marketplaceExternalListing.findFirstOrThrow({ where: { storeId: A, externalItemId: "MLB9002" } })
    expect(after.version).toBe(before.version + 1)
    expect(after.availableQuantity).toBe(1)
    expect((await db.marketplaceExternalListing.findFirstOrThrow({ where: { storeId: A, externalVariationId: "902" } })).syncState).toBe("not_seen")
    // A variação volta a aparecer na importação seguinte.
    expect(await runImport(new FakeAdapter(catalog(), SELLER_A))).toMatchObject({ rowsUpdated: 2, rowsUnseen: 0 })
  })
})

async function row(externalItemId: string, externalVariationId = "") {
  const page = await links.listMercadoLivreListings(config, A, "all", externalItemId, 0)
  const found = page.rows.find((item) => item.externalVariationId === (externalVariationId || null))
  if (!found) throw new Error(`linha ${externalItemId}/${externalVariationId} ausente`)
  return found
}

describe("M02 · sugestões e vínculos", () => {
  it("sugere por SKU (sem caixa), por variante e por GTIN equivalente; marca ambiguidade", async () => {
    const simple = await row("MLB9002")
    expect(simple.suggestion).toBe("suggested")
    expect(simple.candidates).toEqual([expect.objectContaining({ produtoId: `${A}-simples`, varianteId: null, matchedBy: ["sku"] })])
    const variant = await row("MLB9001", "901")
    expect(variant.suggestion).toBe("suggested")
    expect(variant.candidates).toEqual([expect.objectContaining({ produtoId: gradedProduct, varianteId: variantM, varianteLabel: "Azul · M" })])
    const ambiguous = await row("MLB9001", "902")
    expect(ambiguous.suggestion).toBe("ambiguous")
    expect(ambiguous.candidates.map((item) => item.produtoId).sort()).toEqual([`${A}-ambig`, `${A}-ean`])
    const upc = await row("MLB9003")
    expect(upc.candidates).toEqual([expect.objectContaining({ produtoId: `${A}-upc`, matchedBy: ["gtin"] })])
  })

  it("valida grade, variante e versão antes de confirmar", async () => {
    const target = await row("MLB9001", "901")
    const base = { externalListingId: target.id, expectedVersion: target.version, acknowledgeExistingLinks: false }
    await rejects(links.confirmMercadoLivreLink(config, actorA, { ...base, produtoId: gradedProduct, varianteId: null }), "variant_required")
    await rejects(links.confirmMercadoLivreLink(config, actorA, { ...base, produtoId: `${A}-simples`, varianteId: variantM }), "variant_invalid")
    await rejects(links.confirmMercadoLivreLink(config, actorA, { ...base, produtoId: gradedProduct, varianteId: variantM, expectedVersion: target.version + 1 }), "listing_changed")
    await rejects(links.confirmMercadoLivreLink(config, actorA, { ...base, produtoId: `${B}-outro`, varianteId: null }), "product_not_found")
    const linked = await links.confirmMercadoLivreLink(config, actorA, { ...base, produtoId: gradedProduct, varianteId: variantM })
    expect(linked).toMatchObject({ matchedBy: "sku", created: true })
    expect(await links.confirmMercadoLivreLink(config, actorA, { ...base, produtoId: gradedProduct, varianteId: variantM })).toMatchObject({ created: false })
    await rejects(links.confirmMercadoLivreLink(config, actorA, { ...base, produtoId: `${A}-simples`, varianteId: null }), "listing_already_linked")
    expect((await row("MLB9001", "901")).link).toMatchObject({ produtoNome: "Camiseta interna", varianteLabel: "Azul · M", matchedBy: "sku" })
  })

  it("exige confirmação expressa para o mesmo alvo em dois anúncios e registra escolha manual", async () => {
    const first = await row("MLB9002")
    await links.confirmMercadoLivreLink(config, actorA, {
      externalListingId: first.id, expectedVersion: first.version, produtoId: `${A}-simples`, varianteId: null, acknowledgeExistingLinks: false,
    })
    const second = await row("MLB9003")
    const input = { externalListingId: second.id, expectedVersion: second.version, produtoId: `${A}-simples`, varianteId: null }
    await rejects(links.confirmMercadoLivreLink(config, actorA, { ...input, acknowledgeExistingLinks: false }), "target_already_linked")
    expect(await links.confirmMercadoLivreLink(config, actorA, { ...input, acknowledgeExistingLinks: true })).toMatchObject({ matchedBy: "manual" })
    const linked = await links.listMercadoLivreListings(config, A, "linked", "", 0)
    expect(linked.total).toBe(3)
  })

  it("concorrência no mesmo anúncio grava um único vínculo", async () => {
    const target = await row("MLB9001", "902")
    const attempt = (produtoId: string) => links.confirmMercadoLivreLink(config, actorA, {
      externalListingId: target.id, expectedVersion: target.version, produtoId, varianteId: null, acknowledgeExistingLinks: true,
    })
    const results = await Promise.allSettled([attempt(`${A}-ean`), attempt(`${A}-ambig`)])
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "listing_already_linked" } })
    expect(await db.marketplaceListingLink.count({ where: { externalListingId: target.id } })).toBe(1)
  })

  it("desfaz só o vínculo exibido, de forma idempotente e auditada", async () => {
    const target = await row("MLB9003")
    await rejects(links.removeMercadoLivreLink(config, actorA, target.id, "vinculo-antigo"), "listing_changed")
    expect(await links.removeMercadoLivreLink(config, actorA, target.id, target.link!.id)).toEqual({ removed: true })
    expect(await links.removeMercadoLivreLink(config, actorA, target.id, target.link!.id)).toEqual({ removed: false })
    const audit = await db.logsAuditoria.findFirstOrThrow({ where: { action: "marketplace.mercado_livre.link_removed", metadata: { contains: '"externalItemId":"MLB9003"' } } })
    expect(JSON.parse(audit.metadata!)).toMatchObject({ storeId: A, sellerId: SELLER_A, produtoId: `${A}-simples`, matchedBy: "manual" })
  })
})

describe("M02 · isolamento entre lojas e vendedores", () => {
  it("limita o consentimento, os dados importados e os vínculos ao vendedor e à loja autorizados no QA", async () => {
    const pinned = { ...config, storeIds: new Set([A]), qaSellerId: SELLER_A }
    const listingA = await row("MLB9002")
    const adapter = new FakeAdapter([], SELLER_A)
    const connection = await db.marketplaceConnection.findUniqueOrThrow({ where: { id: MELI_CONNECTION_PREFIX + sha256(A) } })
    const metadata = connection.metadata as Prisma.InputJsonObject & { seller: Prisma.InputJsonObject }
    await db.marketplaceConnection.update({
      where: { id: connection.id },
      data: { metadata: { ...metadata, seller: { ...metadata.seller, testAccount: false } } },
    })
    try {
      await rejects(startMercadoLivre(pinned, adapter, actorA, SELLER_B), "account_mismatch")
      expect((await links.listMercadoLivreListings(pinned, A, "all", "", 0)).total).toBeGreaterThan(0)
      expect((await links.listMercadoLivreListings(pinned, B, "all", "", 0)).total).toBe(0)
      expect((await links.listMercadoLivreListings(config, A, "all", "", 0)).total).toBe(0)
      await rejects(imports.startMercadoLivreImport(config, actorA), "reconnect_required")
      await rejects(links.removeMercadoLivreLink(config, actorA, listingA.id, listingA.link!.id), "listing_not_found")
    } finally {
      await db.marketplaceConnection.update({ where: { id: connection.id }, data: { metadata } })
    }
  })

  it("outra loja não lista, não vincula nem desfaz anúncios da loja A", async () => {
    const target = await row("MLB9002")
    expect((await links.listMercadoLivreListings(config, B, "all", "", 0)).total).toBe(0)
    await rejects(links.confirmMercadoLivreLink(config, actorB, {
      externalListingId: target.id, expectedVersion: target.version, produtoId: `${B}-outro`, varianteId: null, acknowledgeExistingLinks: true,
    }), "listing_not_found")
    await rejects(links.removeMercadoLivreLink(config, actorB, target.id, target.link!.id), "listing_not_found")
    expect(await links.searchMercadoLivreLinkTargets(B, "Produto B")).toEqual([])
    expect((await links.searchMercadoLivreLinkTargets(B, "SKU-B")).map((item) => item.produtoId)).toEqual([`${B}-outro`])
  })

  it("a importação da loja B usa só o vendedor reservado a B", async () => {
    const done = await runImport(new FakeAdapter([[listing("MLB9002", { sku: "SKU-B" })]], SELLER_B), actorB)
    expect(done.rowsCreated).toBe(1)
    const rowB = (await links.listMercadoLivreListings(config, B, "all", "", 0)).rows[0]
    expect(rowB.candidates).toEqual([expect.objectContaining({ produtoId: `${B}-outro` })])
    expect(await db.marketplaceExternalListing.count({ where: { externalItemId: "MLB9002" } })).toBe(2)
  })

  it("linhas de outro vendedor na mesma loja ficam fora da leitura e do vínculo", async () => {
    const foreign = await db.marketplaceExternalListing.create({ data: {
      storeId: A, provider: "MERCADO_LIVRE", sellerId: "999999", externalItemId: "MLB9999", title: "Outro vendedor",
      status: "active", firstImportId: "x", lastImportId: "x", lastSeenAt: new Date(),
    } })
    expect((await links.listMercadoLivreListings(config, A, "all", "MLB9999", 0)).total).toBe(0)
    await rejects(links.confirmMercadoLivreLink(config, actorA, {
      externalListingId: foreign.id, expectedVersion: 1, produtoId: `${A}-simples`, varianteId: null, acknowledgeExistingLinks: true,
    }), "listing_not_found")
  })

  it("as FKs compostas recusam vínculo direto entre lojas no banco", async () => {
    const target = await db.marketplaceExternalListing.findFirstOrThrow({ where: { storeId: B }, include: { link: true } })
    expect(target.link).toBeNull()
    await expect(db.marketplaceListingLink.create({ data: {
      storeId: B, externalListingId: target.id, produtoId: `${A}-simples`, matchedBy: "manual", confirmedBy: "sql",
    } })).rejects.toThrow()
  })
})
