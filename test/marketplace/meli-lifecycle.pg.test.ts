// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient } from "@/generated/prisma"
import { applyStockMutationTx } from "@/lib/estoque/stock-ledger-service"
import { moveAtomicFixture } from "@/lib/estoque/position/atomic-lab"
import { enrollAtomicStock } from "@/lib/estoque/position/atomic-stock"
import { attestFoundationFixture, foundationFixtureUrl, observeStockPosition } from "@/lib/estoque/position/service"
import { upsertVendaInTransaction } from "@/lib/ops-upsert-venda"
import { bindPhysicalListing } from "@/lib/marketplace/mercado-livre/lifecycle/physical-binding"
import { processAvailabilityEvent } from "@/lib/marketplace/mercado-livre/lifecycle/availability-outbox"
import { orderSchema, shipmentSchema, type OrderSnapshot, type ReadContext } from "@/lib/marketplace/mercado-livre/lifecycle/contracts"
import { persistOrder, saveAfterSale } from "@/lib/marketplace/mercado-livre/lifecycle/orders"
import { acceptNotification, completeLifecycleJob, failLifecycleJob, leaseLifecycleJob, replayLifecycleJob } from "@/lib/marketplace/mercado-livre/lifecycle/queue"
import { calculateShadow } from "@/lib/marketplace/mercado-livre/lifecycle/shadow"
import { holdAccount, receivePhysicalReturn } from "@/lib/marketplace/mercado-livre/lifecycle/stock"
import { MeliFailure } from "@/lib/marketplace/mercado-livre/errors"
import { prisma } from "@/lib/prisma"

const url = process.env.MELI_LIFECYCLE_TEST_DATABASE_URL
const dsn = url && URL.canParse(url) ? new URL(url) : null
if (!url || !dsn || dsn.protocol !== "postgresql:" || dsn.hostname !== "127.0.0.1" || !dsn.port ||
    !/^\/omni_stock_position_meliparity[a-z0-9]{0,12}$/.test(dsn.pathname) || dsn.search || dsn.hash ||
    process.env.DATABASE_URL !== url || process.env.DIRECT_URL !== url) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: use MELI_LIFECYCLE_TEST_DATABASE_URL no PostgreSQL descartável.")
}
const db = new PrismaClient({ datasourceUrl: url })
const scope: ReadContext = { storeId: "meli-stock-a", sellerId: "745001", appId: "99990001", source: "synthetic" }
const other: ReadContext = { ...scope, storeId: "meli-stock-b", sellerId: "745002" }
const product = "meli-camiseta"
const deposito = "meli-principal"
const listing = "MLB701100"
const listing2 = "MLB701101"
const orderId = "90071992547409931"
const attemptTime = "2026-12-12T10:00:00Z"
const afterDispatch = "2026-12-12T11:00:00Z"
const afterCancel = "2026-12-12T12:00:00Z"
const actor = "qa-operator"

function snapshot(externalId: string, options: { status?: string; version?: string; quantity?: number; shipment?: string; item?: string } = {}): OrderSnapshot {
  const version = options.version ?? attemptTime
  return {
    pack: null,
    order: orderSchema.parse({
      id: externalId, seller: { id: scope.sellerId }, status: options.status ?? "paid",
      date_created: attemptTime, last_updated: version, currency_id: "BRL", total_amount: 20,
      order_items: [{ item: { id: options.item ?? listing, title: "Produto QA" }, quantity: options.quantity ?? 2, unit_price: 10 }],
    }),
    shipment: options.shipment ? shipmentSchema.parse({ id: "222", status: options.shipment, last_updated: version, logistic_type: "drop_off" }) : null,
  }
}
async function updateOrder(value: OrderSnapshot) {
  return db.$transaction(async (tx) => {
    const key = `marketplace:mercado-livre:store:${scope.storeId}`
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text AS lock`
    return persistOrder(tx, scope, value)
  })
}

beforeAll(async () => {
  await attestFoundationFixture(db, foundationFixtureUrl())
  for (const storeScope of [scope, other]) {
    await db.store.create({ data: { id: storeScope.storeId, name: storeScope.storeId, cnpj: "" } })
  }
  await db.produto.create({ data: { id: product, storeId: scope.storeId, name: "Camiseta QA", price: 10 } })
  await db.deposito.create({ data: { id: deposito, storeId: scope.storeId, nome: "Principal", codigo: "PRINCIPAL", principal: true } })
  const seeded = await db.$transaction((tx) => applyStockMutationTx(tx, { storeId: scope.storeId, principal: null, source: "test" }, {
    kind: "entrada", quantidade: 10, produtoId: product, depositoId: deposito, origem: "test", idempotencyKey: "meli-fixture",
  }))
  expect(seeded.ok).toBe(true)
  const opened = await observeStockPosition(db, { storeId: scope.storeId, userId: "qa-reviewed" }, {
    identity: { productId: product, warehouseId: deposito, variantId: null, apparatusId: null },
    evidence: { observedBy: actor, ref: "opening-qa", digest: "a".repeat(64) },
    quantity: "10", measure: "UN", observedAt: attemptTime, expectedRevision: 0, idempotencyKey: "opening-qa",
  })
  await enrollAtomicStock(db, scope.storeId, product)
  for (const externalItemId of [listing, listing2]) {
    const row = await db.marketplaceExternalListing.create({
      data: { storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE", externalItemId,
        title: "Produto QA", status: "active", firstImportId: "qa", lastImportId: "qa", lastSeenAt: new Date(), availableQuantity: 10 },
    })
    await db.marketplaceListingLink.create({ data: { storeId: scope.storeId, externalListingId: row.id,
      produtoId: product, matchedBy: "manual", confirmedBy: actor } })
    await db.$transaction((tx) => bindPhysicalListing(tx, scope, { listingId: row.id, positionId: opened.positionId,
      unitsPerPack: BigInt(1), evidenceRef: "fixture-confirmed-position" }))
  }


})
afterAll(async () => { await Promise.all([db.$disconnect(), prisma.$disconnect()]) })

describe("Mercado Livre M03–M07 em PostgreSQL descartável", () => {
  it("deduplica a notificação, distribui lease uma vez e impede conclusão pelo worker anterior", async () => {
    const event = { id: "evt1", appId: scope.appId, sellerId: scope.sellerId, topic: "orders_v2" as const,
      resourceId: orderId, occurredAt: attemptTime }
    const enqueue = () => db.$transaction((tx) => acceptNotification(tx, scope, event))
    expect(await enqueue()).toBe("accepted")
    expect(await enqueue()).toBe("duplicate")
    const leases = await Promise.all(Array.from({ length: 4 }, () => leaseLifecycleJob(scope)))
    expect(leases.filter(Boolean)).toHaveLength(1)
    expect(await leaseLifecycleJob(other)).toBeNull()
    const first = leases.find((item) => item !== null)!
    await db.meliLifecycleJob.update({ where: { id: first.id }, data: { leaseUntil: new Date(0) } })
    const second = (await leaseLifecycleJob(scope))!
    expect(second.attempts).toBe(2)
    expect(second.leaseId).not.toBe(first.leaseId)
    expect(await db.$transaction((tx) => completeLifecycleJob(tx, first, async () => { throw new Error("fence perdido") }))).toBe(false)
    await failLifecycleJob(second, new MeliFailure("rate_limited", 120))
    const waiting = await db.meliLifecycleJob.findUniqueOrThrow({ where: { id: first.id } })
    expect(waiting.readyAt.getTime() - Date.now()).toBeGreaterThan(100_000)
    await db.meliLifecycleJob.update({ where: { id: first.id }, data: { readyAt: new Date(0), attempts: 5 } })
    const final = (await leaseLifecycleJob(scope))!
    await db.meliLifecycleJob.update({ where: { id: final.id }, data: { leaseUntil: new Date(0) } })
    expect(await leaseLifecycleJob(scope)).toBeNull()
    await expect(replayLifecycleJob(other, final.id, actor)).rejects.toMatchObject({ code: "invalid_request" })
    await replayLifecycleJob(scope, final.id, actor)
    const replay = (await leaseLifecycleJob(scope))!
    expect(replay.replays).toBe(1)
    expect(await db.$transaction((tx) => completeLifecycleJob(tx, replay, async () => undefined))).toBe(true)
  })

  it("atualiza a reserva sem duplicar, ignora versão velha e recompõe só com conferência parcial", async () => {
    await Promise.all([updateOrder(snapshot(orderId, { quantity: 4 })), updateOrder(snapshot(orderId, { quantity: 4 }))])
    const where = { ...scope, externalId: orderId }
    const allocation = () => db.meliLifecycleAllocation.findFirstOrThrow({ where })
    const hold = () => db.stockPositionHold.findFirstOrThrow({
      where: { storeId: scope.storeId, requestRef: orderId, accountRef: holdAccount(scope) },
    })
    expect(await hold()).toMatchObject({ quantityBase: BigInt(4), state: "ACTIVE", expiresAt: null })
    await updateOrder(snapshot(orderId, { quantity: 3, version: "2026-12-12T10:30:00Z" }))
    expect(await hold()).toMatchObject({ releasedBase: BigInt(1), state: "ACTIVE" })
    expect(await updateOrder(snapshot(orderId))).toBe("older_snapshot")
    await Promise.all([1, 2].map(() => updateOrder(snapshot(orderId, { quantity: 3, version: afterDispatch, shipment: "shipped" }))))
    expect(await allocation()).toMatchObject({ shipped: 0, reserved: 0, coreLineId: expect.any(String) })
    expect(await hold()).toMatchObject({ consumedBase: BigInt(3) })
    expect((await db.produto.findUniqueOrThrow({ where: { id: product } })).stock).toBe(7)
    await updateOrder(snapshot(orderId, { status: "cancelled", quantity: 3, version: afterCancel, shipment: "shipped" }))
    expect((await db.meliLifecycleOrderItem.findFirstOrThrow({ where })).condition).toBe("return_review")
    const receipt = { externalId: orderId, lineKey: `${listing}:`, depositoId: deposito, returnId: "711", evidenceId: "conferencia-1",
      quantity: 1, condition: "resellable" as const }
    const register = () => db.$transaction((tx) => receivePhysicalReturn(tx, scope, actor, receipt))
    const claim = { id: "710", resource: "order" as const, resource_id: orderId, status: "closed", stage: "claim", last_updated: afterCancel }
    await db.$transaction((tx) => saveAfterSale(tx, scope, [{ claim, returns: [] }]))
    await expect(register()).rejects.toMatchObject({ code: "invalid_request" })
    await db.$transaction((tx) => saveAfterSale(tx, scope, [{
      claim, returns: [{ id: receipt.returnId, claim_id: claim.id, status: "delivered", last_updated: afterCancel,
        orders: [{ order_id: orderId, item_id: listing, variation_id: null, context_type: "partial", return_quantity: 2 }] }],
    }]))
    const [first, duplicate] = await Promise.all([register(), register()])
    expect(first.ledgerId).toEqual(duplicate.ledgerId)
    expect(await db.movimentacaoEstoque.findUniqueOrThrow({ where: { id: first.ledgerId! } })).toMatchObject({ documento: orderId })
    await db.$transaction((tx) => receivePhysicalReturn(tx, scope, actor, { ...receipt, evidenceId: "conferencia-2", condition: "damaged" }))
    await expect(db.$transaction((tx) => receivePhysicalReturn(tx, scope, actor, {
      ...receipt, evidenceId: "excede-retorno",
    }))).rejects.toMatchObject({ code: "invalid_request" })
    expect(await allocation()).toMatchObject({ shipped: 0, reserved: 0, restored: 0 })
    const reversal = await db.stockPhysicalLedgerLine.findUniqueOrThrow({ where: { id: first.physicalLineId! } })
    expect(reversal.originalId).toBe((await allocation()).coreLineId)
    expect((await db.produto.findUniqueOrThrow({ where: { id: product } })).stock).toBe(8)
  })

  it("libera cancelamento antes do envio e distribui um único saldo para os dois anúncios", async () => {
    const externalId = "100009"
    await updateOrder(snapshot(externalId, { quantity: 3 }))
    const calc = () => db.$transaction((tx) => calculateShadow(tx, scope))
    await calc()
    await calc()
    const proposals = await db.meliLifecycleProposal.findMany({ where: scope, orderBy: { targetKey: "asc" } })
    expect(proposals.map((row) => row.quantity)).toEqual([3, 2])
    await updateOrder(snapshot(externalId, { quantity: 3, version: afterCancel, status: "cancelled" }))
    expect(await db.stockPositionHold.findFirstOrThrow({ where: { storeId: scope.storeId, requestRef: externalId } })).toMatchObject({ state: "RELEASED" })
    await calc()
    const proposed = await db.meliLifecycleProposal.findMany({ where: scope, orderBy: [{ createdAt: "desc" }, { targetKey: "asc" }], take: 2 })
    expect(proposed.reduce((sum, proposal) => sum + (proposal.quantity ?? 0), 0)).toBe(8)
    expect(await db.meliLifecycleOrder.count({ where: other })).toBe(0)
    await expect(db.meliLifecycleAllocation.create({
      data: { ...other, externalId, lineKey: `${listing}:`, depositoId: deposito, reserved: 1 },
    })).rejects.toThrow(/meli_stock_reference_fence/)
  })

  it("preserva a variante confirmada e bloqueia a reserva sem saldo canônico granular", async () => {
    const variantFixture = "meli-grade-qa"
    await db.produto.create({ data: { id: variantFixture, storeId: scope.storeId, name: "Camiseta com grade", price: 10 } })
    const grade = await db.vestuarioGrade.create({ data: { storeId: scope.storeId, nome: "Adulto", nomeKey: "adulto" } })
    const size = await db.vestuarioTamanho.create({ data: { storeId: scope.storeId, gradeId: grade.id, rotulo: "M", rotuloKey: "m", ordem: 1 } })
    const color = await db.vestuarioCor.create({ data: { storeId: scope.storeId, nome: "Azul", nomeKey: "azul" } })
    await db.vestuarioProdutoGrade.create({ data: { storeId: scope.storeId, produtoId: variantFixture, gradeId: grade.id } })
    const variant = await db.vestuarioVariante.create({ data: {
      storeId: scope.storeId, produtoId: variantFixture, gradeId: grade.id, corId: color.id, tamanhoId: size.id,
    } })
    const alignedListing = await db.marketplaceExternalListing.create({ data: {
      storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE", externalItemId: listing,
      externalVariationId: "991", title: "Item M", status: "active", lastSeenAt: new Date(),
      firstImportId: "qa", lastImportId: "qa",
    } })
    await db.marketplaceListingLink.create({ data: {
      storeId: scope.storeId, externalListingId: alignedListing.id, produtoId: variantFixture, varianteId: variant.id,
      matchedBy: "manual", confirmedBy: actor,
    } })
    const order = snapshot("100095")
    order.order.order_items[0].item.variation_id = "991"
    await updateOrder(order)
    const where = { ...scope, externalId: order.order.id }
    expect(await db.meliLifecycleOrderItem.findFirstOrThrow({ where })).toMatchObject({
      variantId: variant.id, productId: variantFixture, condition: "physical_binding_review",
    })
    expect(await db.meliLifecycleAllocation.count({ where })).toBe(0)
  })

  it("serializa a disputa por saldo entre pedidos e preserva um cancelamento concorrente", async () => {
    const ids = ["100210", "100211"]
    await Promise.all(ids.map((id) => updateOrder(snapshot(id, { quantity: 7 }))))
    const rows = await db.meliLifecycleOrderItem.findMany({ where: { ...scope, externalId: { in: ids } } })
    expect(rows.map(({ condition }) => condition).sort()).toEqual(["insufficient_stock", "reserved"])
    const winner = rows.find(({ condition }) => condition === "reserved")!
    const active = () => db.stockPositionHold.aggregate({
      where: { storeId: scope.storeId, accountRef: holdAccount(scope), requestRef: { in: ids }, state: "ACTIVE" }, _sum: { quantityBase: true },
    })
    expect((await active())._sum.quantityBase).toBe(BigInt(7))
    await Promise.all([
      updateOrder(snapshot(winner.externalId, { quantity: 7, status: "cancelled", version: afterCancel })),
      updateOrder(snapshot(winner.externalId, { quantity: 7 })),
    ])
    expect((await active())._sum.quantityBase).toBeNull()
    expect((await db.produto.findUniqueOrThrow({ where: { id: product } })).stock).toBe(8)
  })

  it("recusa downgrade que alteraria o espelho ou escreveria saldo negativo em outro depósito", async () => {
    await expect(db.produto.update({ where: { id: product }, data: { stock: 7 } })).rejects.toThrow(/stock_atomic_legacy_fence/)
    const negative = await db.deposito.create({ data: { storeId: scope.storeId, codigo: "QA-NEGATIVO", nome: "Saldo divergente" } })
    await expect(db.produtoDeposito.create({ data: { storeId: scope.storeId, produtoId: product,
      depositoId: negative.id, quantidade: -2 } })).rejects.toThrow(/stock_atomic_legacy_fence/)
    expect((await db.produto.findUniqueOrThrow({ where: { id: product } })).stock).toBe(8)
  })

  it("bloqueia saldo agregado quando um vínculo simples passa a apontar para uma grade", async () => {
    const grades = await db.vestuarioGrade.findFirstOrThrow({ where: { storeId: scope.storeId } })
    await db.vestuarioProdutoGrade.create({ data: { storeId: scope.storeId, produtoId: product, gradeId: grades.id } })
    const order = snapshot("104071", { quantity: 1 })
    try {
      await updateOrder(order)
      const where = { ...scope, externalId: order.order.id }
      expect(await db.meliLifecycleOrderItem.findFirstOrThrow({ where })).toMatchObject({ condition: "physical_position_unproven" })
      expect(await db.meliLifecycleAllocation.count({ where })).toBe(0)
      await db.$transaction((tx) => calculateShadow(tx, scope))
      expect(await db.meliLifecycleProposal.findFirstOrThrow({
        where: { ...scope, targetKey: `${listing}:` }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })).toMatchObject({ state: "physical_position_unproven", quantity: null })
    } finally {
      await db.vestuarioProdutoGrade.deleteMany({ where: { storeId: scope.storeId, produtoId: product } })
    }
  })

  it("projeta só id e status do pack e prova que o SQL bloqueia alocação comercial", async () => {
    const order = snapshot("104072")
    order.pack = { id: "1751", status: "released", last_updated: attemptTime, orders: [{ id: order.order.id }, { id: "104073" }] }
    const official = { ...scope, source: "official" as const }
    await db.$transaction((tx) => persistOrder(tx, official, order))
    const where = { ...official, externalId: order.order.id }
    const stored = await db.meliLifecycleOrder.findFirstOrThrow({ where })
    expect(stored.summary).toMatchObject({ pack: { id: "1751", status: "released" } })
    expect(JSON.stringify(stored.summary)).not.toContain("104073")
    await expect(db.$executeRaw`
      INSERT INTO meli_lifecycle_allocations
        ("storeId", "sellerId", "appId", source, "externalId", "lineKey", "depositoId", reserved, "updatedAt")
      VALUES (${official.storeId}, ${official.sellerId}, ${official.appId}, ${official.source}, ${order.order.id},
        ${listing + ":"}, ${deposito}, 1, CURRENT_TIMESTAMP)
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } })
  })

  it("não usa um vínculo divergente para a variante do pedido", async () => {
    const changed = snapshot("100099")
    changed.order.order_items[0].item.variation_id = "992"
    await updateOrder(changed)
    const stored = await db.meliLifecycleOrderItem.findFirstOrThrow({ where: { ...scope, externalId: changed.order.id } })
    expect(stored).toMatchObject({ condition: "unlinked", productId: null, variantId: null })
  })
  it("admite pedido sintético antes do PDV e mantém uma única baixa física", async () => {
    const productId = "parity-five"
    const onlineListing = "MLB701199"
    const externalId = "100301"
    await db.produto.create({ data: { id: productId, storeId: scope.storeId, name: productId, price: 10, stock: 5 } })
    await db.produtoDeposito.create({ data: { storeId: scope.storeId, produtoId: productId, depositoId: deposito, quantidade: 5 } })
    const opened = await observeStockPosition(db, { storeId: scope.storeId, userId: "qa-reviewed" }, {
      identity: { productId, warehouseId: deposito, variantId: null, apparatusId: null },
      evidence: { observedBy: actor, ref: productId, digest: "b".repeat(64) },
      quantity: "5", measure: "UN", observedAt: attemptTime, expectedRevision: 0, idempotencyKey: productId,
    })
    await enrollAtomicStock(db, scope.storeId, productId)
    const external = await db.marketplaceExternalListing.create({ data: {
      storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE", externalItemId: onlineListing,
      title: productId, status: "active", firstImportId: "qa", lastImportId: "qa", lastSeenAt: new Date(),
    } })
    await db.marketplaceListingLink.create({ data: { storeId: scope.storeId, externalListingId: external.id,
      produtoId: productId, matchedBy: "manual", confirmedBy: actor } })
    const binding = { listingId: external.id, positionId: opened.positionId, unitsPerPack: BigInt(1), evidenceRef: "laboratorio" }
    await expect(db.$transaction((tx) => bindPhysicalListing(tx, { ...scope, appId: "99990002" }, binding))).rejects.toThrow()
    await expect(db.$transaction((tx) => bindPhysicalListing(tx, { ...scope, sellerId: other.sellerId }, binding))).rejects.toThrow()
    await db.$transaction((tx) => bindPhysicalListing(tx, scope, binding))
    const online = snapshot(externalId, { item: onlineListing })
    await expect(db.$transaction(async (tx) => {
      await persistOrder(tx, scope, online)
      throw new Error("rollback de reserva")
    })).rejects.toThrow("rollback de reserva")
    expect(await db.stockPositionHold.count({ where: { requestRef: externalId } })).toBe(0)
    expect(await db.stockAvailabilityEvent.count({ where: { positionId: opened.positionId } })).toBe(1)
    await updateOrder(online)
    const session = await db.sessaoCaixa.create({ data: { storeId: scope.storeId, operador: actor } })
    const saleAt = new Date().toISOString()
    const sell = (qty: number) => db.$transaction((tx) => upsertVendaInTransaction(tx, scope.storeId, {
      id: "paridade-pdv-" + qty, at: saleAt, sessaoId: session.id, total: qty * 10,
      paymentBreakdown: { dinheiro: qty * 10 },
      lines: [{ inventoryId: productId, produtoId: productId, depositoId: deposito, quantity: qty, unitPrice: 10, lineTotal: qty * 10 }],
    }, actor, { enforceStock: true }))
    await expect(sell(4)).rejects.toThrow(/estoque|saldo/i)
    expect(await db.venda.count({ where: { storeId: scope.storeId, pedidoId: "paridade-pdv-4" } })).toBe(0)
    const sold = await sell(3)
    expect((await sell(3)).venda.id).toBe(sold.venda.id)
    const dispatch = snapshot(externalId, { item: onlineListing, version: afterDispatch, shipment: "shipped" })
    await expect(db.$transaction(async (tx) => {
      await persistOrder(tx, scope, dispatch)
      throw new Error("rollback de baixa")
    })).rejects.toThrow("rollback de baixa")
    expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: opened.positionId } })).physicalBase).toBe(BigInt(2))
    await updateOrder(dispatch)
    await updateOrder(dispatch)
    expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: opened.positionId } })).physicalBase).toBe(BigInt(0))
    expect(await db.stockPhysicalLedgerLine.count({ where: { positionId: opened.positionId, origin: "marketplace" } })).toBe(1)
  })

  it("reconcilia confirmação perdida por checkpoint e cerca o worker com lease vencido", async () => {
    const pending = () => db.stockAvailabilityEvent.count({ where: { storeId: scope.storeId, completedAt: null } })
    for (let left = await pending(); left > 0; left = await pending()) {
      expect(await processAvailabilityEvent(db, scope)).toEqual({ processed: true })
    }
    const adjust = async (key: string) => {
      const balance = await db.stockAtomicBalance.findFirstOrThrow({ where: { storeId: scope.storeId, productId: "parity-five" } })
      await moveAtomicFixture(db, scope.storeId, {
        productId: balance.productId, key, measure: "UN", actor,
        legs: [{ positionId: balance.positionId, deltaBase: "1", expectedRevision: balance.revision }],
      })
    }
    await adjust("paridade-outbox-ack")
    const result = await processAvailabilityEvent(db, scope, { afterAccept: () => { throw new Error("resposta perdida") } })
    expect(result).toMatchObject({ processed: true, reconciliationPending: true })
    const checkpoints = await db.meliShadowCheckpoint.findMany({ where: { storeId: scope.storeId }, orderBy: { targetKey: "asc" } })
    expect(checkpoints.length).toBeGreaterThan(0)
    await db.stockAvailabilityEvent.updateMany({ where: { storeId: scope.storeId, completedAt: null }, data: { leaseUntil: new Date(0) } })
    expect(await processAvailabilityEvent(db, scope)).toMatchObject({ processed: true })
    expect(await db.meliShadowCheckpoint.findMany({ where: { storeId: scope.storeId }, orderBy: { targetKey: "asc" } })).toEqual(checkpoints)
    await adjust("paridade-outbox-fence")
    let takeover: unknown
    const stale = await processAvailabilityEvent(db, scope, { beforeAccept: async () => {
      await db.stockAvailabilityEvent.updateMany({ where: { storeId: scope.storeId, completedAt: null }, data: { leaseUntil: new Date(0) } })
      takeover = await processAvailabilityEvent(db, scope)
    } })
    expect(stale).toMatchObject({ staleLease: true })
    expect(takeover).toMatchObject({ processed: true })
    expect(await pending()).toBe(0)
    const refreshed = await db.meliShadowCheckpoint.findFirstOrThrow({ where: { storeId: scope.storeId, targetKey: "MLB701199:" } })
    expect(refreshed.quantity).toBe(2)
  })


  it("preserva as duas unidades quando cancelamento é a primeira notícia de expedição", async () => {
    const externalId = "100399"
    await updateOrder(snapshot(externalId))
    await updateOrder(snapshot(externalId, { version: afterDispatch, shipment: "cancelled" }))
    expect(await db.stockPositionHold.findFirstOrThrow({ where: { storeId: scope.storeId, requestRef: externalId } }))
      .toMatchObject({ state: "ACTIVE", releasedBase: BigInt(0) })
    await updateOrder(snapshot(externalId, { status: "cancelled", version: afterCancel, shipment: "shipped" }))
    const line = await db.meliLifecycleOrderItem.findFirstOrThrow({ where: { ...scope, externalId } })
    const hold = await db.stockPositionHold.findFirstOrThrow({ where: { storeId: scope.storeId, requestRef: externalId } })
    expect(line.condition).toBe("dispatch_reconciliation_required")
    expect(hold).toMatchObject({ state: "ACTIVE", releasedBase: BigInt(0), consumedBase: BigInt(0) })
    await updateOrder(snapshot(externalId, { status: "cancelled", version: "2026-12-12T13:00:00Z", shipment: "cancelled" }))
    expect(await db.stockPositionHold.findUniqueOrThrow({ where: { id: hold.id } }))
      .toMatchObject({ state: "ACTIVE", releasedBase: BigInt(0), consumedBase: BigInt(0) })
    expect(await updateOrder(snapshot(externalId, { version: "2026-12-12T14:00:00Z" }))).toBe("missing_shipping_review")
  })

  it("reserva pacote de 275 gramas e deixa a fração no núcleo sem alterar espelhos inteiros", async () => {
    const productId = "parity-mass"
    const onlineListing = "MLB701200"
    const externalId = "100400"
    await db.produto.create({ data: { id: productId, storeId: scope.storeId, name: productId, price: 10, stock: 0,
      metadata: { comercial: { version: 1, modoVenda: "peso", unidade: "KG", basePreco: "KG" } } } })
    const opened = await observeStockPosition(db, { storeId: scope.storeId, userId: "qa-reviewed" }, {
      identity: { productId, warehouseId: deposito, variantId: null, apparatusId: null },
      evidence: { observedBy: actor, ref: productId, digest: "c".repeat(64) },
      quantity: "1.275", measure: "KG", observedAt: attemptTime, expectedRevision: 0, idempotencyKey: productId,
    })
    await enrollAtomicStock(db, scope.storeId, productId)
    const external = await db.marketplaceExternalListing.create({ data: {
      storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE", externalItemId: onlineListing,
      title: productId, status: "active", firstImportId: "qa", lastImportId: "qa", lastSeenAt: new Date(),
    } })
    await db.marketplaceListingLink.create({ data: { storeId: scope.storeId, externalListingId: external.id,
      produtoId: productId, matchedBy: "manual", confirmedBy: actor } })
    await db.$transaction((tx) => bindPhysicalListing(tx, scope, { listingId: external.id, positionId: opened.positionId,
      unitsPerPack: BigInt(275), evidenceRef: "peso-fixo-declarado" }))
    await updateOrder(snapshot(externalId, { item: onlineListing, quantity: 1 }))
    const hold = await db.stockPositionHold.findFirstOrThrow({ where: { storeId: scope.storeId, requestRef: externalId } })
    expect(hold.quantityBase).toBe(BigInt(275))
    await updateOrder(snapshot(externalId, { item: onlineListing, quantity: 1, version: afterDispatch, shipment: "shipped" }))
    expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: opened.positionId } })).physicalBase).toBe(BigInt(1000))
    expect((await db.produto.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0)
    await db.$transaction((tx) => calculateShadow(tx, scope))
    const proposal = await db.meliLifecycleProposal.findFirstOrThrow({
      where: { ...scope, targetKey: onlineListing + ":" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })
    expect(proposal.quantity).toBe(3)
    expect(proposal.details).toMatchObject({ effectiveCommercialQuantity: 0, positions: [{ availableBase: "1000", unit: "GRAM" }] })
  })

  it("recalcula os checkpoints de todos os vendedores quando uma conta pausa sem mover estoque", async () => {
    const productId = "parity-five"
    const balance = await db.stockAtomicBalance.findFirstOrThrow({ where: { storeId: scope.storeId, productId } })
    await moveAtomicFixture(db, scope.storeId, {
      productId, key: "paridade-reparticao", measure: "UN", actor,
      legs: [{ positionId: balance.positionId, deltaBase: "8", expectedRevision: balance.revision }],
    })
    const seller = { ...scope, sellerId: "745099" }
    const externalId = "MLB701299"
    const listing = await db.marketplaceExternalListing.create({ data: {
      storeId: scope.storeId, sellerId: seller.sellerId, provider: "MERCADO_LIVRE", externalItemId: externalId,
      title: productId, status: "active", firstImportId: "qa", lastImportId: "qa", lastSeenAt: new Date(),
    } })
    await db.marketplaceListingLink.create({ data: { storeId: scope.storeId, externalListingId: listing.id,
      produtoId: productId, matchedBy: "manual", confirmedBy: actor } })
    await db.$transaction((tx) => bindPhysicalListing(tx, seller, { listingId: listing.id,
      positionId: balance.positionId, unitsPerPack: BigInt(1), evidenceRef: "paridade-alias" }))
    const setPaused = (paused: boolean) => db.meliLifecyclePolicy.upsert({
      where: { meli_policy_key: scope }, create: { ...scope, depositoIds: [deposito], paused }, update: { paused },
    })
    const check = (targetKey: string) => db.meliShadowCheckpoint.findFirstOrThrow({ where: { storeId: scope.storeId, targetKey } })
    await setPaused(true)
    await db.$transaction((tx) => calculateShadow(tx, scope))
    expect((await check("MLB701199:")).quantity).toBeNull()
    expect((await check(externalId + ":")).quantity).toBe(10)
    await setPaused(false)
    await db.$transaction((tx) => calculateShadow(tx, scope))
    expect((await check("MLB701199:")).quantity).toBe(5)
    expect((await check(externalId + ":")).quantity).toBe(5)
  })
  it("retém a prova de expedição com logística desconhecida quando um snapshot retrocede", async () => {
    const externalId = "100498"
    const target = "MLB701199"
    await updateOrder(snapshot(externalId, { item: target, quantity: 1 }))
    const unproven = snapshot(externalId, { item: target, quantity: 1, version: afterDispatch, shipment: "shipped" })
    unproven.shipment = shipmentSchema.parse({ id: "222", status: "shipped", last_updated: afterDispatch })
    const queuedBefore = await db.meliLifecycleJob.count({ where: { ...scope, kind: "shadow" } })
    const eventsBefore = await db.stockAvailabilityEvent.count({ where: { storeId: scope.storeId } })
    await updateOrder(unproven)
    expect(await db.meliLifecycleJob.count({ where: { ...scope, kind: "shadow" } })).toBe(queuedBefore + 1)
    expect(await db.stockAvailabilityEvent.count({ where: { storeId: scope.storeId } })).toBe(eventsBefore)
    await db.$transaction((tx) => calculateShadow(tx, scope))
    const checkpoint = await db.meliShadowCheckpoint.findFirstOrThrow({ where: { storeId: scope.storeId, targetKey: target + ":" } })
    expect(checkpoint.quantity).toBeNull()
    expect(await updateOrder(snapshot(externalId, { item: target, quantity: 1, version: afterCancel, shipment: "ready_to_ship" })))
      .toBe("shipment_regression_review")
    await updateOrder(snapshot(externalId, { item: target, quantity: 1, status: "cancelled",
      version: "2026-12-12T13:00:00Z", shipment: "cancelled" }))
    const hold = await db.stockPositionHold.findFirstOrThrow({ where: { storeId: scope.storeId, requestRef: externalId } })
    expect(hold).toMatchObject({ state: "ACTIVE", releasedBase: BigInt(0) })
    const externalWithoutHold = "100499"
    await updateOrder(snapshot(externalWithoutHold, { item: target, quantity: 1, status: "cancelled",
      version: afterCancel, shipment: "shipped" }))
    const unseenDispatch = await db.meliLifecycleOrderItem.findFirstOrThrow({ where: { ...scope, externalId: externalWithoutHold } })
    expect(unseenDispatch.condition).toBe("dispatch_reconciliation_required")
    expect(await db.stockPositionHold.count({ where: { storeId: scope.storeId, requestRef: externalWithoutHold } })).toBe(0)
  })

})
