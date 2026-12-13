import { createHash, randomUUID } from "node:crypto"
import { spawn, spawnSync } from "node:child_process"
import { createServer } from "node:http"
import { once } from "node:events"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"
import { observeStockPosition } from "@/lib/estoque/position/service"
import { changeAtomicHold, enrollAtomicStock, openAtomicStockTx, reconcileAtomicPayment } from "@/lib/estoque/position/atomic-stock"
import { moveAtomicFixture } from "@/lib/estoque/position/atomic-lab"
import { cancelarAparelhosDaVendaTx } from "@/lib/aparelhos/sale-reversal"
import { isRetryableSaleNumberingTransactionError } from "@/lib/vendas/server-sale-numbering"
import { allocateSaleNumberForWriter } from "@/lib/vendas/sale-writer-v2"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"

const dsn = process.env.STOCK_POSITION_TEST_DATABASE_URL
const token = process.env.STOCK_POSITION_FIXTURE_TOKEN
const url = dsn && URL.canParse(dsn) ? new URL(dsn) : null
if (!dsn || !url || url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port ||
  !/^\/omni_stock_position_atomic[a-z0-9]+$/.test(url.pathname) || url.search || url.hash ||
  !token || !/^[a-f0-9]{32}$/.test(token) || dsn !== process.env.DATABASE_URL || dsn !== process.env.DIRECT_URL ||
  process.env.STOCK_ATOMIC_HOLDS_LAB !== "1") throw new Error("BLOQUEIO_EXPLICITO_PG: fixture atômica descartável obrigatória.")
const db = new PrismaClient({ datasourceUrl: dsn })
const storeId = "atomic-holds-a"
const otherStore = "atomic-holds-b"
const warehouseId = "atomic-holds-depot-a"
const secondary = "atomic-holds-depot-a-2"
const foreign = "atomic-holds-depot-b"
let sessionId: string
let saleAt: string

beforeAll(async () => {
  const [actual] = await db.$queryRaw<{ name: string; marker: string }[]>`
    SELECT current_database() AS name, current_setting('omni.stock_position_fixture',true) AS marker
  `
  if (actual?.name !== url.pathname.slice(1) || actual.marker !== token) throw new Error("Fixture PostgreSQL não atestada.")
  await db.store.createMany({ data: [storeId, otherStore].map((id, index) => ({ id, name: id, cnpj: "", codigoNumeracaoVenda: index ? "ATMB" : "ATMA", moduleAccess: Prisma.DbNull })) })
  await db.deposito.createMany({ data: [
    { id: warehouseId, storeId, nome: "A", codigo: "A", principal: true },
    { id: secondary, storeId, nome: "A2", codigo: "A2" },
    { id: foreign, storeId: otherStore, nome: "B", codigo: "B", principal: true },
  ] })
  sessionId = (await db.sessaoCaixa.create({ data: { storeId, operador: "Caixa sintético" } })).id
  saleAt = new Date().toISOString()
})
afterAll(() => db.$disconnect())

const countAt = "2026-09-20T10:00:00Z"
async function observe(productId: string, quantity: string, options: {
  warehouse?: string; measure?: "UN" | "G" | "KG"; variantId?: string; apparatusId?: string
} = {}) {
  const key = randomUUID()
  return observeStockPosition(db, { storeId, userId: "qa-reviewed" }, {
    identity: { productId, warehouseId: options.warehouse ?? warehouseId,
      variantId: options.variantId ?? null, apparatusId: options.apparatusId ?? null },
    evidence: { observedBy: "qa-counted", ref: key, digest: createHash("sha256").update(key).digest("hex") },
    quantity, measure: options.measure ?? "UN", observedAt: countAt, expectedRevision: 0, idempotencyKey: key,
  })
}

async function productAt(productId: string, quantity: number, second?: number) {
  await db.produto.create({ data: { id: productId, storeId, name: productId, price: 10, stock: quantity + (second ?? 0) } })
  await db.produtoDeposito.create({ data: { storeId, produtoId: productId, depositoId: warehouseId, quantidade: quantity } })
  const physical = await observe(productId, String(quantity))
  let other: string | undefined
  if (second !== undefined) {
    await db.produtoDeposito.create({ data: { storeId, produtoId: productId, depositoId: secondary, quantidade: second } })
    other = (await observe(productId, String(second), { warehouse: secondary })).positionId
  }
  await enrollAtomicStock(db, storeId, productId)
  return { positionId: physical.positionId, productId, other }
}

function reserve(p: { positionId: string; productId: string }, qty: bigint, expectedRevision = 1,
  extras: { expiresAt?: Date; paymentCleared?: boolean } = {}) {
  const key = randomUUID()
  return changeAtomicHold(db, storeId, {
    ...p, kind: "RESERVE", quantityBase: qty, expectedRevision, key, channel: "synthetic-marketplace",
    accountRef: "seller-fixture", requestRef: key, lineRef: "1", expiresAt: extras.expiresAt ?? null, paymentCleared: extras.paymentCleared ?? false,
  })
}

function writeSale(id: string, productId: string, qty: number, opts: { offline?: boolean; warehouse?: string; v2?: boolean; variantId?: string } = {}) {
  const sale: SalePayload = { id, at: saleAt, total: qty * 10, sessaoId: sessionId,
    paymentBreakdown: { dinheiro: qty * 10 },
    lines: [{ inventoryId: productId, produtoId: productId, quantity: qty, unitPrice: 10, lineTotal: qty * 10, depositoId: opts.warehouse, varianteId: opts.variantId }] }
  return db.$transaction((tx) => upsertVendaInTransaction(tx, storeId, sale, "Operador QA",
    { enforceStock: !opts.offline, requireCaixaSession: false,
      ...(opts.v2 && { v2: { clientSaleId: id, allocate: (inner) => allocateSaleNumberForWriter(inner, storeId) } })
    }), { timeout: 25_000 })
}

describe("Posição operacional protegida no PostgreSQL descartável", () => {
  it("bloqueia venda de 4 com hold de 2 em físico 5, aprova 3, consome o próprio hold e preserva caixa/idempotência", async () => {
    const p = await productAt("atomic-five", 5)
    const held = await reserve(p, BigInt(2))
    expect(held).toMatchObject({ physicalBase: "5", reservedBase: "2", availableBase: "3", revision: 2 })
    await expect(writeSale("atomic-sale-4", p.productId, 4)).rejects.toThrow(/estoque|saldo/i)
    await expect(writeSale("atomic-live-v2-4", p.productId, 4, { v2: true })).rejects.toThrow(/estoque|saldo/i)
    await expect(writeSale("atomic-offline-4", p.productId, 4, { offline: true })).rejects.toThrow(/estoque|saldo/i)
    expect(await db.venda.count({ where: { pedidoId: { in: ["atomic-sale-4", "atomic-offline-4"] } } })).toBe(0)
    expect(await db.movimentacaoFinanceira.count({ where: { storeId, referenciaId: "atomic-sale-4" } })).toBe(0)
    const sold = await writeSale("atomic-sale-3", p.productId, 3)
    expect((await writeSale("atomic-sale-3", p.productId, 3)).venda).toEqual(sold.venda)
    await expect(writeSale("atomic-sale-3", p.productId, 3, { warehouse: secondary })).rejects.toThrow()
    expect(await db.movimentacaoFinanceira.count({ where: { storeId, referenciaId: "atomic-sale-3", origem: "venda" } })).toBe(1)
    const hold = await db.stockPositionHold.findFirstOrThrow({ where: { positionId: p.positionId } })
    const consume = { productId: p.productId, key: "consume-five", actor: "qa", measure: "UN" as const, holdId: hold.id, holdRevision: 1,
      legs: [{ positionId: p.positionId, deltaBase: "-2", expectedRevision: 3 }] }
    const consumed = await moveAtomicFixture(db, storeId, consume)
    expect(await moveAtomicFixture(db, storeId, consume)).toEqual(consumed)
    expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: p.positionId } })).physicalBase).toBe(BigInt(0))
    expect(await db.stockPositionHold.findUniqueOrThrow({ where: { id: hold.id } })).toMatchObject({ state: "CONSUMED", consumedBase: BigInt(2) })
    expect((await db.produto.findUniqueOrThrow({ where: { id: p.productId } })).stock).toBe(0)
  })

  it("conserva identidade e numeração no V2 e somente uma venda leva o último saldo livre", async () => {
    const p = await productAt("atomic-sale-competition", 2)
    await reserve(p, BigInt(1))
    const successes = await Promise.allSettled([
      writeSale("atomic-last-1", p.productId, 1, { v2: true }),
      writeSale("atomic-last-2", p.productId, 1, { v2: true }),
    ])
    const won = successes.findIndex((entry) => entry.status === "fulfilled")
    expect(won).toBeGreaterThanOrEqual(0)
    expect(successes.filter((entry) => entry.status === "fulfilled")).toHaveLength(1)
    const replay = await writeSale("atomic-last-" + String(won + 1), p.productId, 1, { v2: true })
    expect(replay.replayed).toBe(true)
    expect(await db.venda.count({ where: { storeId, clientSaleId: { in: ["atomic-last-1", "atomic-last-2"] } } })).toBe(1)
  })

  it("aplica a reserva exclusivamente na variante e depósito homologados", async () => {
    const productId = "atomic-variant-product"
    await db.produto.create({ data: { id: productId, storeId, name: productId, stock: 4, price: 10 } })
    const grade = await db.vestuarioGrade.create({ data: { storeId, nome: "Atomic QA", nomeKey: "atomic" } })
    const size = await db.vestuarioTamanho.create({ data: { storeId, gradeId: grade.id, rotulo: "P", rotuloKey: "p" } })
    await db.vestuarioProdutoGrade.create({ data: { storeId, produtoId: productId, gradeId: grade.id } })
    await db.produto.update({ where: { id: productId }, data: { metadata: { vestuario: { contract: "omni.vestuario.catalog", version: 1, mode: "COM_GRADE", gradeId: grade.id } } } })
    const colors = await Promise.all(["red","blue"].map((nome) => db.vestuarioCor.create({ data: { storeId, nome, nomeKey: nome } })))
    const variants = await Promise.all(colors.map((color) => db.vestuarioVariante.create({
      data: { storeId, produtoId: productId, gradeId: grade.id, corId: color.id, tamanhoId: size.id },
    })))
    await db.produtoDeposito.createMany({ data: [
      { storeId, produtoId: productId, depositoId: warehouseId, quantidade: 2 },
      { storeId, produtoId: productId, depositoId: secondary, quantidade: 2 },
    ] })
    const red = await observe(productId, "2", { variantId: variants[0].id })
    await observe(productId, "2", { variantId: variants[1].id, warehouse: secondary })
    await enrollAtomicStock(db, storeId, productId)
    await reserve({ positionId: red.positionId, productId }, BigInt(2))
    await expect(writeSale("atomic-red-locked", productId, 1, { variantId: variants[0].id })).rejects.toThrow(/estoque|saldo/i)
    await expect(writeSale("atomic-wrong-variant", productId, 1, { variantId: variants[1].id })).rejects.toThrow(/ATOMIC_POSITION_UNPROVEN/)
    await expect(writeSale("atomic-wrong-depot", productId, 1, { variantId: variants[1].id, warehouse: foreign })).rejects.toThrow()
    expect((await writeSale("atomic-blue-free", productId, 1, { variantId: variants[1].id, warehouse: secondary })).replayed).toBe(false)
  })

  it("nega uma segunda venda da unidade mesmo com dois IMEIs", async () => {
    const productId = "atomic-device"
    await db.produto.create({ data: { id: productId, storeId, name: productId, stock: 1, metadata: { serializedDevice: { version: 1 } } } })
    await db.produtoDeposito.create({ data: { storeId, produtoId: productId, depositoId: warehouseId, quantidade: 1 } })
    const device = await db.aparelhoFisico.create({ data: { storeId, produtoId: productId, codigoInterno: "APA-ATOMIC",
      marca: "QA", modelo: "Sintético", origem: "cadastro_manual", condicao: "usado", propriedade: "loja", status: "disponivel",
      precoVenda: 10, custoTotal: 5 } })
    await db.aparelhoIdentificador.createMany({ data: ["490154203237518","356938035643809"].map((valor) => ({
      storeId, aparelhoId: device.id, tipo: "imei", valor,
    })) })
    const p = await observe(productId, "1", { apparatusId: device.id })
    await enrollAtomicStock(db, storeId, productId)
    await reserve({ productId, positionId: p.positionId }, BigInt(1))
    const cliente = await db.cliente.create({ data: { storeId, name: "QA", document: "" } })
    const sale: SalePayload = { id: "atomic-device-sale", at: saleAt, sessaoId: sessionId, total: 10, clienteId: cliente.id,
      paymentBreakdown: { pix: 10 }, lines: [{ produtoId: productId, inventoryId: productId, quantity: 1, unitPrice: 10, lineTotal: 10,
        deviceSale: { version: 1, aparelhoId: device.id, contratualDias: 90 } }] }
    await expect(db.$transaction((tx) => upsertVendaInTransaction(tx, storeId, sale, "QA", { enforceStock: true })))
      .rejects.toThrow(/estoque|saldo/i)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: device.id } })).status).toBe("disponivel")
    const hold = await db.stockPositionHold.findFirstOrThrow({ where: { positionId: p.positionId } })
    await changeAtomicHold(db, storeId, { kind: "RELEASE", key: "atomic-device-release", productId, positionId: p.positionId,
      quantityBase: BigInt(1), expectedRevision: 2, holdId: hold.id, holdRevision: hold.revision,
      proof: { kind: "canceled", ref: "fixture-serial-cancel" } })
    await db.storeSettings.create({ data: { storeId, printerConfig: { capabilities: { version: 1, overrides: { "catalog.serializedDevices": true } } } } })
    const sold = await db.$transaction((tx) => upsertVendaInTransaction(tx, storeId, sale, "QA", { enforceStock: true }))
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: device.id } })).status).toBe("vendido")
    await db.$transaction(async (tx) => {
      await openAtomicStockTx(tx, storeId)
      expect(await cancelarAparelhosDaVendaTx(tx, { storeId, vendaId: sold.venda.id, pedidoId: sold.venda.pedidoId, operador: "QA", payload: sale })).toBe(1)
    })
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: device.id } })).status).toBe("em_revisao")
    expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: p.positionId } })).physicalBase).toBe(BigInt(0))
  })

  it("arbitra reservas concorrentes e preserva a trilha após seu término", async () => {
    const p = await productAt("atomic-race", 1)
    const both = await Promise.allSettled([reserve(p, BigInt(1)), reserve(p, BigInt(1))])
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    expect(await db.stockPositionHold.count({ where: { positionId: p.positionId, state: "ACTIVE" } })).toBe(1)
    await expect(db.produto.update({ where: { id: p.productId }, data: { stock: 0 } })).rejects.toThrow(/stock_atomic_legacy_fence/)
    await expect(db.produtoDeposito.updateMany({ where: { produtoId: p.productId }, data: { quantidade: 0 } })).rejects.toThrow(/stock_atomic_legacy_fence/)
    await expect(db.stockPosition.update({ where: { id: p.positionId }, data: { quantityBase: BigInt(0) } })).rejects.toThrow(/stock_atomic_position_fence/)
    const hold = await db.stockPositionHold.findFirstOrThrow({ where: { positionId: p.positionId } })
    await expect(db.stockPositionHold.update({ where: { id: hold.id }, data: { state: "RELEASED", releasedBase: BigInt(1) } }))
      .rejects.toThrow(/stock_atomic_hold_fence/)
    vi.stubEnv("STOCK_ATOMIC_HOLDS_LAB", "0")
    try {
      await expect(db.$transaction((tx) => applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId, source: "downgrade", principal: null },
        { produtoId: p.productId, kind: "saida", quantidade: 1, permitirNegativo: true, origem: "pdv", idempotencyKey: "older-binary" })))
        .rejects.toThrow(/stock_atomic_legacy_fence/)
    } finally { vi.unstubAllEnvs() }
  })

  it("mantém unidade em gramas, transfere sem perda e impede estorno acima do original", async () => {
    const productId = "atomic-grams"
    await db.produto.create({ data: { id: productId, storeId, name: productId, stock: 7,
      metadata: { comercial: { version: 1, modoVenda: "peso", unidade: "KG", basePreco: "KG" } } } })
    const a = await observe(productId, "1.275", { measure: "KG" })
    const b = await observe(productId, "0", { measure: "G", warehouse: secondary })
    await enrollAtomicStock(db, storeId, productId)
    const input = { productId, key: "atomic-transfer-275", measure: "G" as const, actor: "qa",
      legs: [{ positionId: a.positionId, deltaBase: "-275", expectedRevision: 1 }, { positionId: b.positionId, deltaBase: "275", expectedRevision: 1 }] }
    const moved = await moveAtomicFixture(db, storeId, input)
    expect(await moveAtomicFixture(db, storeId, input)).toEqual(moved)
    expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: a.positionId } })).physicalBase).toBe(BigInt(1000))
    expect((await db.produto.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(7)
    const transferLine = await db.stockPhysicalLedgerLine.findFirstOrThrow({ where: { positionId: a.positionId } })
    expect(transferLine).toMatchObject({ deltaBase: BigInt(-275), sourceMeasure: "G", movementId: null })
    await moveAtomicFixture(db, storeId, { productId, key: "atomic-weighed-sale", measure: "G", actor: "qa",
      legs: [{ positionId: a.positionId, deltaBase: "-275", expectedRevision: 2 }] })
    const original = await db.stockPhysicalLedgerLine.findFirstOrThrow({ where: { positionId: a.positionId, origin: "ajuste_laboratorio" } })
    const reversal = { productId, measure: "G" as const, actor: "qa", key: "atomic-reverse-100",
      legs: [{ positionId: a.positionId, deltaBase: "100", originalId: original.id, expectedRevision: 3 }] }
    await moveAtomicFixture(db, storeId, reversal)
    await expect(moveAtomicFixture(db, storeId, { ...reversal, key: "atomic-reverse-too-much",
      legs: [{ ...reversal.legs[0], deltaBase: "176", expectedRevision: 4 }] })).rejects.toMatchObject({ reason: "ATOMIC_REVERSAL_CONFLICT" })
  })

  it("libera parcialmente sob revisão e preserva hold sem confirmação quando expira", async () => {
    const p = await productAt("atomic-release", 5)
    const expiresAt = new Date(Date.now() + 700)
    await reserve(p, BigInt(3), 1, { expiresAt })
    const current = await db.stockPositionHold.findFirstOrThrow({ where: { positionId: p.positionId } })
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, expiresAt.getTime() - Date.now() + 20)))
    const common = { productId: p.productId, positionId: p.positionId, key: "atomic-expire", expectedRevision: 2,
      holdId: current.id, holdRevision: 1 }
    await expect(changeAtomicHold(db, storeId, { ...common, kind: "EXPIRE", quantityBase: BigInt(3),
      proof: { kind: "unpaid", ref: "external-timeout" } })).rejects.toMatchObject({ reason: "ATOMIC_HOLD_CONFLICT" })
    const release = { ...common, key: "atomic-release-part", kind: "RELEASE" as const, quantityBase: BigInt(1),
      proof: { kind: "canceled" as const, ref: "synthetic-cancellation" } }
    const released = await changeAtomicHold(db, storeId, release)
    expect(released).toMatchObject({ reservedBase: "2", availableBase: "3" })
    expect(await changeAtomicHold(db, storeId, release)).toEqual(released)
    await expect(changeAtomicHold(db, otherStore, { ...release, key: "other-store" })).rejects.toMatchObject({ reason: "ATOMIC_POSITION_UNPROVEN" })
  })

  it("exige uma decisão recente de pagamento na revisão vigente para expirar", async () => {
    const p = await productAt("atomic-provider-reconciliation", 3)
    const expiresAt = new Date(Date.now() + 700)
    await reserve(p, BigInt(1), 1, { expiresAt })
    const hold = await db.stockPositionHold.findFirstOrThrow({ where: { positionId: p.positionId } })
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, expiresAt.getTime() - Date.now() + 20)))
    const scope = { productId: p.productId, positionId: p.positionId, holdId: hold.id }
    await reconcileAtomicPayment(db, storeId, { ...scope, key: "atomic-unpaid-proof", expectedHoldRevision: 1,
      observation: { state: "unpaid", observedAt: new Date().toISOString(), reference: "upstream-unpaid", providerRevision: 1 } })
    await reconcileAtomicPayment(db, storeId, { ...scope, key: "atomic-paid-proof", expectedHoldRevision: 2,
      observation: { state: "paid", observedAt: new Date().toISOString(), reference: "upstream-paid", providerRevision: 2 } })
    await expect(changeAtomicHold(db, storeId, { ...scope, key: "atomic-obsolete-expiry", kind: "EXPIRE", quantityBase: BigInt(1),
      expectedRevision: 2, holdRevision: 3, proof: { kind: "unpaid", ref: "upstream-unpaid", reconciliationKey: "atomic-unpaid-proof" } }))
      .rejects.toMatchObject({ reason: "ATOMIC_HOLD_CONFLICT" })
    const another = await productAt("atomic-provider-unpaid", 1)
    const anotherExpiry = new Date(Date.now() + 700)
    await reserve(another, BigInt(1), 1, { expiresAt: anotherExpiry })
    const other = await db.stockPositionHold.findFirstOrThrow({ where: { positionId: another.positionId } })
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, anotherExpiry.getTime() - Date.now() + 20)))
    const secondScope = { productId: another.productId, positionId: another.positionId, holdId: other.id }
    await reconcileAtomicPayment(db, storeId, { ...secondScope, key: "atomic-current-unpaid", expectedHoldRevision: 1,
      observation: { state: "unpaid", observedAt: new Date().toISOString(), reference: "confirmed-unpaid", providerRevision: 1 } })
    expect(await changeAtomicHold(db, storeId, { ...secondScope, key: "atomic-confirmed-expiry", kind: "EXPIRE", quantityBase: BigInt(1),
      expectedRevision: 2, holdRevision: 2, proof: { kind: "unpaid", ref: "confirmed-unpaid", reconciliationKey: "atomic-current-unpaid" } }))
      .toMatchObject({ reservedBase: "0", physicalBase: "1" })
  })

  it("reverte duas saídas originais da mesma posição no depósito de origem", async () => {
    const p = await productAt("atomic-restore-two-origins", 0, 5)
    const saleRef = "atomic-secondary-sale"
    await writeSale(saleRef, p.productId, 1, { warehouse: secondary })
    const context = { storeId, source: "correcao-fixture", principal: null }
    await db.$transaction(async (tx) => {
      const result = await applyStockMutationTx(tx as unknown as StockLedgerTx, context, {
        produtoId: p.productId, kind: "saida", quantidade: 1, depositoId: secondary, documento: saleRef,
        origem: "correcao_pdv", idempotencyKey: "atomic-secondary-correction",
      })
      expect(result.ok).toBe(true)
    })
    const command = { produtoId: p.productId, kind: "entrada" as const, quantidade: 2, documento: saleRef,
      origem: "cancelamento_pdv", idempotencyKey: "atomic-secondary-reversal" }
    const cancel = () => db.$transaction((tx) => applyStockMutationTx(tx as unknown as StockLedgerTx, context, command))
    const results = await Promise.all([cancel(), cancel()])
    expect(results.every((row) => row.ok && row.depositoId === secondary && row.depositoDepois === 5)).toBe(true)
    expect(await db.stockPhysicalLedgerLine.count({ where: { positionId: p.other, origin: "cancelamento_pdv", originalId: { not: null } } })).toBe(2)
  })

  it("rejeita o downgrade que tenta confirmar venda sem passar pelo ledger", async () => {
    const p = await productAt("atomic-bypass-old-sale", 5)
    await reserve(p, BigInt(2))
    await expect(db.venda.create({ data: {
      storeId, pedidoId: "atomic-venda-raw-bypass", total: 40, at: new Date(),
      itens: { create: [{ inventoryId: p.productId, quantidade: 4, lineTotal: 40 }] },
    } })).rejects.toThrow(/stock_atomic_sale_proof_fence/)
    expect(await db.venda.count({ where: { pedidoId: "atomic-venda-raw-bypass" } })).toBe(0)
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`CREATE FUNCTION public.atomic_fixture_aux() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END;'`
      await tx.$executeRaw`CREATE TRIGGER atomic_fixture_aux BEFORE INSERT ON vendas FOR EACH ROW EXECUTE FUNCTION public.atomic_fixture_aux()`
      await tx.$executeRaw`ALTER TABLE vendas DISABLE TRIGGER atomic_fixture_aux`
      await tx.venda.create({ data: { storeId: otherStore, pedidoId: "atomic-without-cohort", total: 0, at: new Date() } })
      await tx.$executeRaw`ALTER TABLE vendas ENABLE TRIGGER atomic_fixture_aux`
      await tx.$executeRaw`DROP TRIGGER atomic_fixture_aux ON vendas`
      await tx.$executeRaw`DROP FUNCTION public.atomic_fixture_aux()`
    })
    expect(await db.venda.count({ where: { pedidoId: "atomic-without-cohort" } })).toBe(1)
  })

  it.skipIf(process.env.STOCK_ATOMIC_PLAYWRIGHT !== "1")("executa 5/2/4 no writer real a partir dos cinco PDVs", async () => {
    await db.cliente.create({ data: { id: "n5-c-customer", storeId, name: "Cliente sintético", document: "52998224725" } })
    const fixtures = new Map<string, Awaited<ReturnType<typeof productAt>>>()
    for (const surface of ["classic", "assistencia", "supermercado", "next", "venda-completa"]) {
      const p = await productAt("atomic-browser-" + surface, 5)
      await reserve(p, BigInt(2))
      fixtures.set("/" + surface, p)
    }
    const server = createServer(async (request, response) => {
      const fixture = fixtures.get(request.url ?? "")
      if (!fixture || request.method !== "POST" || request.socket.remoteAddress !== "127.0.0.1") {
        response.writeHead(403).end()
        return
      }
      response.setHeader("Content-Type", "application/json")
      try {
        let raw = ""
        for await (const chunk of request) {
          raw += String(chunk)
          if (raw.length > 50_000) throw new Error("Fixture payload excedido")
        }
        const wire = JSON.parse(raw) as { clientSaleId: string; sale: SalePayload }
        const line = wire.sale.lines?.[0]
        if (!line || line.inventoryId !== "n5-c-product" || ![3, 4].includes(line.quantity ?? 0) || wire.sale.lines?.length !== 1) {
          throw new Error("Fixtures só aceitam o SKU e as quantidades previstas")
        }
        const sale: SalePayload = { ...wire.sale, sessaoId: sessionId,
          lines: [{ ...line, inventoryId: fixture.productId, produtoId: fixture.productId }] }
        const result = await db.$transaction((tx) => upsertVendaInTransaction(tx, storeId, sale, "QA Playwright", {
          enforceStock: true, requireCaixaSession: true,
          v2: { clientSaleId: wire.clientSaleId, allocate: (inner) => allocateSaleNumberForWriter(inner, storeId) },
        }), { timeout: 25_000 })
        response.writeHead(200).end(JSON.stringify(result))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const stock = /estoque|saldo/i.test(message)
        if (!stock) process.stderr.write(message + "\n")
        response.writeHead(stock ? 409 : 500).end(JSON.stringify({ code: stock ? "INSUFFICIENT_STOCK" : "FIXTURE_WRITER_FAILED", error: message }))
      }
    })
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Fixture sem porta")
    try {
      const browser = spawn(process.execPath, ["node_modules/playwright/cli.js", "test", "--config=e2e/pdv-core.playwright.config.ts", "--grep", "holds PG"], {
        env: { ...process.env, STOCK_ATOMIC_WRITER_FIXTURE_URL: "http://127.0.0.1:" + address.port },
        stdio: "inherit",
      })
      const [code] = await once(browser, "exit")
      expect(code).toBe(0)
      for (const p of fixtures.values()) {
        const hold = await db.stockPositionHold.findFirstOrThrow({ where: { positionId: p.positionId, state: "ACTIVE" } })
        expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: p.positionId } })).physicalBase).toBe(BigInt(2))
        await moveAtomicFixture(db, storeId, { productId: p.productId, key: "browser-hold:" + p.productId, actor: "QA", measure: "UN",
          holdId: hold.id, holdRevision: hold.revision, legs: [{ positionId: p.positionId, deltaBase: "-2", expectedRevision: 3 }] })
        expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: p.positionId } })).physicalBase).toBe(BigInt(0))
        expect((await db.stockPositionHold.findUniqueOrThrow({ where: { id: hold.id } })).state).toBe("CONSUMED")
      }
    } finally {
      server.close()
      server.closeAllConnections()
    }
  }, 150_000)
  it("recusa writer concorrente com 40001 e recupera em uma transação nova", async () => {
    const p = await productAt("atomic-lock-retry", 3)
    let proceed!: () => void
    let started!: () => void
    const locked = new Promise<void>((resolve) => { started = resolve })
    const gate = new Promise<void>((resolve) => { proceed = resolve })
    const blocker = db.$transaction(async (tx) => {
      await openAtomicStockTx(tx, storeId)
      started()
      await gate
    }, { timeout: 15_000 })
    await locked
    try {
      const error: unknown = await db.produto.update({ where: { id: p.productId }, data: { stock: 2 } })
        .then(() => null, (failure: unknown) => failure)
      expect(error).toBeInstanceOf(Error)
      expect(isRetryableSaleNumberingTransactionError(error)).toBe(true)
    } finally {
      proceed()
      await blocker
    }
    expect((await writeSale("atomic-lock-retry-accepted", p.productId, 1, { v2: true })).replayed).toBe(false)
    expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: p.positionId } })).physicalBase).toBe(BigInt(2))
  })

  it("serializa transferências cruzadas e rejeita matrícula sem posição", async () => {
    const p = await productAt("atomic-cross-depot", 3, 3)
    const a = p.positionId
    const b = p.other!
    const move = (key: string, from: string, to: string, expectedRevision: number) => moveAtomicFixture(db, storeId, {
      key, productId: p.productId, measure: "UN", actor: "QA",
      legs: [{ positionId: from, deltaBase: "-1", expectedRevision }, { positionId: to, deltaBase: "1", expectedRevision }],
    })
    const attempts = await Promise.allSettled([move("atomic-a-b", a, b, 1), move("atomic-b-a", b, a, 1)])
    const first = attempts[0].status === "fulfilled"
    expect(attempts.filter((value) => value.status === "fulfilled")).toHaveLength(1)
    await move("atomic-opposite-retry", first ? b : a, first ? a : b, 2)
    const depotStocks = await db.produtoDeposito.findMany({ where: { storeId, produtoId: p.productId }, select: { quantidade: true } })
    expect(depotStocks.map((row) => row.quantidade)).toEqual([3, 3])
    const unproven = "atomic-unproven"
    await db.produto.create({ data: { id: unproven, storeId, name: unproven, stock: 5 } })
    await expect(enrollAtomicStock(db, storeId, unproven)).rejects.toMatchObject({ reason: "ATOMIC_POSITION_UNPROVEN" })
  })

  it("rollback protege a coorte e desfaz todos os efeitos após falha na venda", async () => {
    const p = await productAt("atomic-rollback", 4)
    await expect(db.$transaction(async (tx) => {
      const result = await applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId, source: "pdv", principal: null },
        { produtoId: p.productId, kind: "saida", quantidade: 2, origem: "pdv", idempotencyKey: "atomic-fail-after" })
      expect(result.ok).toBe(true)
      throw new Error("failure-after-stock")
    })).rejects.toThrow("failure-after-stock")
    expect(await db.stockAtomicCommand.count({ where: { storeId, key: "atomic-fail-after" } })).toBe(0)
    expect((await db.stockAtomicBalance.findUniqueOrThrow({ where: { positionId: p.positionId } })).physicalBase).toBe(BigInt(4))
    const env: NodeJS.ProcessEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PG/i.test(name))),
      NODE_ENV: "test", PGHOSTADDR: "127.0.0.1", PGCLIENTENCODING: "UTF8" }
    const down = spawnSync(process.env.PSQL || "psql", ["-X", "-w", "-v", "ON_ERROR_STOP=1", "--dbname", dsn!,
      "--file", "prisma/migrations/20261213113000_omni_stock_atomic_holds/down.sql"], { env, encoding: "utf8" })
    expect(down.status).not.toBe(0)
    expect(down.stderr).toContain("stock_atomic_rollback_requires_reconciled_archive")
  })
})
