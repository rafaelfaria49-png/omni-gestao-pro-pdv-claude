import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient } from "@/generated/prisma"
import { attestFoundationFixture, foundationFixtureUrl } from "@/lib/estoque/position/service"
import { draft, history, mutate, overview } from "@/lib/marketplace/mercado-livre/commercial/service"
import { realized } from "@/lib/marketplace/mercado-livre/commercial/realized"
import type { ListingInput, Mutation, QuoteInput, SyntheticScope } from "@/lib/marketplace/mercado-livre/commercial/contracts"
import { prisma } from "@/lib/prisma"

const url = process.env.MELI_LIFECYCLE_TEST_DATABASE_URL
const dsn = url && URL.canParse(url) ? new URL(url) : null
const parity = /^\/omni_stock_position_meliparity[a-z0-9]{0,12}$/.test(dsn?.pathname ?? "")
if (!url || !dsn || dsn.protocol !== "postgresql:" || dsn.hostname !== "127.0.0.1" || !dsn.port ||
    (!parity && !/^\/omni_meli_lifecycle(?:_[a-z0-9]{1,20})?$/.test(dsn.pathname)) || dsn.search || dsn.hash ||
    process.env.DATABASE_URL !== url || process.env.DIRECT_URL !== url) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: use MELI_LIFECYCLE_TEST_DATABASE_URL no PostgreSQL descartável.")
}
const db = new PrismaClient({ datasourceUrl: url })
const scope: SyntheticScope = { storeId: "meli-commercial-a", sellerId: "745081", appId: "99990001", source: "synthetic" }
const other = { ...scope, storeId: "meli-commercial-b" }
const actor = "qa-approver"
const productId = "m89-positive"
const boundId = "m89-bound"
const externalId = "MLB910250"
const quote: QuoteInput = {
  productId, variantId: null, price: 11_000, sellerFreight: 400, otherVariable: 0, overhead: 300, minimumMargin: 1_000,
  category: "QA_ACESSORIOS", listingType: "gold_special", logistics: "drop_off",
}
const ad: ListingInput = {
  productId, linkId: null, category: "QA_ACESSORIOS", listingType: "gold_special", condition: "new",
  title: "Acessório sintético", description: "Rascunho de homologação", price: 11_000, quantity: 8, imageIds: ["m89-media"],
  brand: "Marca QA", model: "Modelo QA", variantIds: [],
}

beforeAll(async () => {
  if (parity) await attestFoundationFixture(db, foundationFixtureUrl())
  for (const storeId of [scope.storeId, other.storeId]) await db.store.create({ data: { id: storeId, name: storeId, cnpj: "" } })
  await db.produto.create({ data: { id: productId, storeId: scope.storeId, name: ad.title, sku: "AC-QA",
    barcode: "7891234567895", precoCusto: 22, price: 37.5, stock: 17 } })
  await db.productMedia.create({ data: { id: "m89-media", storeId: scope.storeId, productId, url: "https://catalogo.example.invalid/produto.jpg" } })
  const listing = await db.marketplaceExternalListing.create({ data: { storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE",
    externalItemId: externalId, title: "Acessório vinculado QA", status: "active", price: 39, currency: "BRL",
    firstImportId: "qa", lastImportId: "qa", lastSeenAt: new Date() } })
  await db.marketplaceListingLink.create({ data: { id: boundId, storeId: scope.storeId, externalListingId: listing.id, produtoId: productId, matchedBy: "manual", confirmedBy: actor } })
})
afterAll(async () => { await Promise.all([db.$disconnect(), prisma.$disconnect()]) })

function send(input: Mutation, context = scope, user = actor, client = db) {
  return mutate(context, user, input, client)
}
function step(action: "approve" | "reject", entry: { id: string; revision: number }): Mutation {
  return { action, id: entry.id, version: entry.revision, mutationId: randomUUID() }
}
function reconcile(entry: { id: string; revision: number }, expectedState: "queued" | "checkpoint"): Mutation {
  return { action: "reconcile", id: entry.id, version: entry.revision, expectedState, mutationId: randomUUID() }
}

describe("M08 e M09 · PostgreSQL descartável", () => {
  it("repete resposta do mesmo comando e serializa duas revisões concorrentes", async () => {
    const action: Mutation = { action: "propose_price", quote, linkId: boundId, version: 0, mutationId: randomUUID() }
    const [a, b] = await Promise.all([send(action), send(action)])
    expect(a).toEqual(b)
    await expect(send({ ...action, quote: { ...quote, price: 12_000 } })).rejects.toMatchObject({ code: "commercial_conflict" })
    await expect(send(action, scope, "other-actor")).rejects.toMatchObject({ code: "commercial_conflict" })
    const races = await Promise.allSettled([13_000, 14_000].map((price) => send({
      ...action, quote: { ...quote, price }, version: a.revision, mutationId: randomUUID(),
    })))
    expect(races.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"])
    expect((await history(db, scope, a.id)).versions.map(({ revision }) => revision)).toEqual([2, 1])
    await expect(send(step("approve", a))).rejects.toMatchObject({ code: "commercial_conflict" })
    const current = { ...a, revision: 2 }
    await expect(send(step("approve", current))).resolves.toMatchObject({ state: "queued" })
    await db.produto.update({ where: { id: productId }, data: { precoCusto: 0 } })
    try {
      await expect(send(reconcile(current, "queued"))).resolves.toMatchObject({ state: "needs_review", diagnostic: "snapshot_changed" })
    } finally {
      await db.produto.update({ where: { id: productId }, data: { precoCusto: 22 } })
    }
  })

  it("exige aprovação, cerca etapas concorrentes e retoma checkpoint sem escrever preço ou estoque", async () => {
    const saved = await send({ action: "save_listing", draft: ad, version: 0, mutationId: randomUUID() })
    await expect(send(reconcile(saved, "queued"))).rejects.toMatchObject({ code: "commercial_conflict" })
    const approvals = await Promise.allSettled([send(step("approve", saved)), send(step("approve", saved))])
    expect(approvals.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"])
    const checkpoint = reconcile(saved, "queued")
    const stages = await Promise.allSettled([send(checkpoint), send(reconcile(saved, "queued"))])
    expect(stages.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"])
    const resumed = new PrismaClient({ datasourceUrl: url })
    try {
      expect(await send(reconcile(saved, "checkpoint"), scope, actor, resumed)).toMatchObject({ state: "simulated" })
    } finally { await resumed.$disconnect() }
    expect(await db.produto.findUniqueOrThrow({ where: { id: productId }, select: { stock: true, price: true } })).toEqual({ stock: 17, price: 37.5 })
    expect(await db.marketplaceExternalListing.findFirstOrThrow({ where: { externalItemId: externalId } })).toMatchObject({ price: 39 })
    expect(await db.marketplaceListing.count({ where: { storeId: scope.storeId } })).toBe(0)
    expect(await db.movimentacaoEstoque.count({ where: { storeId: scope.storeId } })).toBe(0)
    // Libpq permite substituir o endereço da URI via PGHOSTADDR. Fixe a conexão no loopback.
    const env: NodeJS.ProcessEnv = {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PG/i.test(name))),
      NODE_ENV: "test",
      PGHOSTADDR: "127.0.0.1",
      PGCLIENTENCODING: "UTF8",
    }
    const rollback = spawnSync("psql", [
      "-X", "-w", "--set=ON_ERROR_STOP=1", "--dbname", url!,
      "--file", "prisma/migrations/20261212170000_marketplace_meli_commercial/down.sql",
    ], { encoding: "utf8", env })
    expect(rollback.error).toBeUndefined()
    expect(rollback.status).not.toBe(0)
    expect(rollback.stderr).toContain("meli_commercial_rollback_requires_archive")
    expect((await history(db, scope, saved.id)).versions[0]).toMatchObject({ state: "simulated" })
    expect((await history(db, scope, saved.id)).events).toHaveLength(4)
  })

  it("marca edição desatualizada após checkpoint e isola lojas, vendedor, app e chave estrangeira", async () => {
    const saved = await send({ action: "save_listing", draft: { ...ad, linkId: boundId, title: "Acessório vinculado QA" }, version: 0, mutationId: randomUUID() })
    expect(await send(step("approve", saved))).toMatchObject({ state: "queued" })
    expect(await send(reconcile(saved, "queued"))).toMatchObject({ state: "checkpoint" })
    await db.marketplaceExternalListing.updateMany({ where: { externalItemId: externalId }, data: { version: { increment: 1 } } })
    expect(await send(reconcile(saved, "checkpoint"))).toMatchObject({ state: "needs_review", diagnostic: "snapshot_changed" })
    await expect(send(step("approve", saved), other)).rejects.toMatchObject({ code: "commercial_missing" })
    await expect(history(db, { ...scope, sellerId: "745082" }, saved.id)).rejects.toMatchObject({ code: "commercial_missing" })
    await expect(send(step("approve", saved), { ...scope, appId: "1" })).rejects.toMatchObject({ code: "not_configured" })
    expect((await overview(db, other, "")).entries).toEqual([])
    await expect(draft(db, other, ad)).rejects.toMatchObject({ code: "product_not_found" })
    await expect(db.meliCommercialEvent.create({ data: { storeId: other.storeId, sellerId: scope.sellerId, appId: scope.appId,
      entryId: saved.id, revision: saved.revision, mutationId: randomUUID(), actor, action: "approve", digest: "no", state: "queued" } }))
      .rejects.toMatchObject({ code: "P2003" })
    await expect(db.meliCommercialEntry.create({ data: { storeId: scope.storeId, sellerId: scope.sellerId, appId: "1",
      id: saved.id, revision: 1, kind: "price", state: "draft", payload: {}, createdBy: actor } })).rejects.toThrow(/meli_commercial_synthetic_app_ck/)
  })

  it("distingue economia sintética, cancelamento e pendência de repasse", async () => {
    const orderId = "182001"
    const date = new Date("2026-12-12T14:00:00Z")
    await db.meliLifecycleOrder.create({ data: { ...scope, externalId: orderId, status: "cancelled", externalDate: date,
      orderVersion: date, summary: { currency: "BRL" }, digest: "fixture" } })
    await db.meliLifecycleOrderItem.create({ data: { ...scope, externalId: orderId, lineKey: externalId + ":", listingId: externalId,
      variationId: "", productId, bindingId: boundId, title: ad.title, quantity: 1, unitPrice: 110, condition: "released" } })
    expect(await realized(db, scope, orderId)).toMatchObject({ provenance: "synthetic_realized", settlement: "pending_mercado_pago", rows: [
      { realized: { revenue: 0, productCost: 0, profit: 0 }, estimated: { revenue: 11_000 },
        adjustments: [{ type: "cancellation", refund: 11_000 }] },
    ] })
    expect(await realized(db, other, orderId)).toBeNull()
  })
})
