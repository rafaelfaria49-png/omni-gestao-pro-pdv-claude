import { spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { PrismaClient } from "@/generated/prisma"
import { inspectPhysicalLedgerCoverage, inspectStockPositionProjection } from "@/lib/estoque/position/reconciliation"
import { attributePhysicalLedger, observeStockPosition } from "@/lib/estoque/position/service"
import type { LedgerPositionInput, ObservationInput, PhysicalIdentity } from "@/lib/estoque/position/contracts"

const raw = process.env.STOCK_POSITION_TEST_DATABASE_URL
const token = process.env.STOCK_POSITION_FIXTURE_TOKEN
const dsn = raw && URL.canParse(raw) ? new URL(raw) : null
if (!raw || !dsn || dsn.protocol !== "postgresql:" || dsn.hostname !== "127.0.0.1" || !dsn.port ||
    !/^\/omni_stock_position(?:_[a-z0-9]{1,24})?$/.test(dsn.pathname) || dsn.search || dsn.hash ||
    !token || !/^[a-f0-9]{32}$/.test(token) || process.env.DATABASE_URL !== raw || process.env.DIRECT_URL !== raw) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: configure só a fixture PostgreSQL de posições no loopback.")
}
const db = new PrismaClient({ datasourceUrl: raw })
const actor = { storeId: "stock-fixture-a", userId: "qa-auditor" }
const storeId = actor.storeId
const storeB = "stock-fixture-b"
const depot = "stock-fixture-a-main"
const depot2 = "stock-fixture-a-02"
const external = "stock-fixture-b-01"
const simple = "stock-qa-simple"
const saleProduct = "stock-qa-sale"
const variantProduct = "stock-qa-variant"
const variant = "stock-qa-red"
const otherVariant = "stock-qa-blue-other"
const serialProduct = "stock-qa-serial"
const device = "stock-qa-phone"
const weight = "stock-qa-weight"
const change = "stock-qa-changing"
const ts = "2026-10-02T10:00:00Z"
const later = "2026-10-02T11:00:00Z"

function identity(productId: string, warehouseId = depot, ids: Partial<PhysicalIdentity> = {}): PhysicalIdentity {
  return { productId, warehouseId, variantId: null, apparatusId: null, ...ids }
}
function evidence() {
  const id = randomUUID()
  return { ref: "fixture-count-" + id, digest: createHash("sha256").update(id).digest("hex") }
}
function observation(key: PhysicalIdentity, quantity: string, opts: Partial<ObservationInput> = {}): ObservationInput {
  return { identity: key, quantity, measure: "UN", observedAt: ts, expectedRevision: 0,
    evidence: { ...evidence(), observedBy: "qa-counted" }, idempotencyKey: randomUUID(), ...opts }
}
function allocation(positionId: string, movementId: string, deltaBase: string, originalId: string | null = null): LedgerPositionInput {
  return { positionId, movementId, deltaBase, originalId, sourceMeasure: "UN", evidence: evidence(), idempotencyKey: randomUUID() }
}
function movement(productId: string, quantity: number, origin = "pdv", document = "stock-sale-001", shop = storeId) {
  return db.movimentacaoEstoque.create({ data: {
    storeId: shop, produtoId: productId, produtoNome: productId, tipo: quantity > 0 ? "entrada" : "saida", origem: origin, documento: document,
    quantidade: quantity, estoqueAntes: 5, estoqueDepois: 5 + quantity,
  } })
}
async function makeVariant(shop: string, product: string, id: string) {
  const grade = await db.vestuarioGrade.create({ data: { storeId: shop, nome: "Grade QA " + id, nomeKey: id } })
  const size = await db.vestuarioTamanho.create({ data: { storeId: shop, gradeId: grade.id, rotulo: "M", rotuloKey: "m" } })
  const color = await db.vestuarioCor.create({ data: { storeId: shop, nome: "Cor QA " + id, nomeKey: id } })
  await db.vestuarioProdutoGrade.create({ data: { storeId: shop, produtoId: product, gradeId: grade.id } })
  await db.vestuarioVariante.create({ data: { id, storeId: shop, produtoId: product, gradeId: grade.id, corId: color.id, tamanhoId: size.id } })
  return grade.id
}

beforeAll(async () => {
  const [proof] = await db.$queryRaw<{ dbname: string; marker: string }[]>`
    SELECT current_database() AS dbname, current_setting('omni.stock_position_fixture', true) AS marker
  `
  if (proof?.marker !== token || proof.dbname !== dsn!.pathname.slice(1)) throw new Error("Fixture descartável não atestada.")
  for (const id of [storeId, storeB]) await db.store.create({ data: { id, name: id, cnpj: "" } })
  await db.deposito.createMany({ data: [
    { id: depot, storeId, nome: "Principal", codigo: "P", principal: true },
    { id: depot2, storeId, nome: "Secundário", codigo: "S" },
    { id: external, storeId: storeB, nome: "De outra loja", codigo: "P", principal: true },
  ] })
  await db.produto.createMany({ data: [
    { id: simple, storeId, name: "Simples QA", stock: 5 },
    { id: saleProduct, storeId, name: "Venda QA", stock: 5 },
    { id: variantProduct, storeId, name: "Grade QA", stock: 10 },
    { id: "stock-qa-other-variant-product", storeId, name: "Outra grade QA" },
    { id: serialProduct, storeId, name: "Celular QA", metadata: { serializedDevice: { version: 1 } } },
    { id: weight, storeId, name: "Café QA", stock: 3, metadata: { comercial: { version: 1, modoVenda: "peso", unidade: "KG", basePreco: "KG" } } },
    { id: change, storeId, name: "Catálogo mutável", stock: 1 },
    { id: "stock-qa-foreign-product", storeId: storeB, name: "Outro produto" },
  ] })
  await makeVariant(storeId, variantProduct, variant)
  await makeVariant(storeId, "stock-qa-other-variant-product", otherVariant)
  await db.aparelhoFisico.create({ data: { id: device, storeId, produtoId: serialProduct, codigoInterno: "APA-QA",
    marca: "QA", modelo: "Sintético", condicao: "usado", origem: "cadastro_manual",
  } })
  await db.aparelhoIdentificador.createMany({ data: [
    { aparelhoId: device, storeId, tipo: "imei", valor: "490154203237518" },
    { aparelhoId: device, storeId, tipo: "imei", valor: "356938035643809" },
  ] })
  await db.produtoDeposito.createMany({ data: [
    { storeId, produtoId: simple, depositoId: depot, quantidade: 3 },
    { storeId, produtoId: simple, depositoId: depot2, quantidade: 2 },
    { storeId, produtoId: variantProduct, depositoId: depot, quantidade: 10 },
    { storeId, produtoId: change, depositoId: depot, quantidade: 1 },
  ] })
})
afterAll(async () => { await db.$disconnect() })

describe("Fundação física de estoque no PostgreSQL descartável", () => {
  it("barra comandos em Preview antes de abrir a transação", async () => {
    const transaction = vi.fn()
    vi.stubEnv("VERCEL", "1")
    try {
      await expect(observeStockPosition({ $transaction: transaction }, actor, observation(identity(simple), "1")))
        .rejects.toMatchObject({ code: "FIXTURE_REQUIRED" })
      await expect(attributePhysicalLedger({ $transaction: transaction }, actor, allocation("fixture-position", "fixture-move", "-1")))
        .rejects.toMatchObject({ code: "FIXTURE_REQUIRED" })
      expect(transaction).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("põe o histórico sem evidência em quarentena, serializa revisão e deixa o legado intacto", async () => {
    expect(await inspectStockPositionProjection(db, storeId, simple)).toMatchObject({
      disposition: "quarantined", observedBase: "0", legacyBase: "5", unassignedLegacyBase: "5", commercialAvailableBase: null,
      issues: expect.arrayContaining(["legacy_without_physical_evidence"]),
    })
    expect(await db.stockPosition.count({ where: { storeId, productId: simple } })).toBe(0)
    const command = observation(identity(simple), "3")
    const [a, b] = await Promise.all([observeStockPosition(db, actor, command), observeStockPosition(db, actor, command)])
    expect(a).toEqual(b)
    expect(a).toMatchObject({ quantityBase: BigInt(3), revision: 1 })
    await expect(observeStockPosition(db, actor, { ...command, identity: identity(simple, depot2) })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" })
    await expect(observeStockPosition(db, actor, observation(identity(simple), "2", { observedAt: later }))).rejects.toMatchObject({ code: "REVISION_CONFLICT" })
    await observeStockPosition(db, actor, observation(identity(simple, depot2), "2"))
    expect(await inspectStockPositionProjection(db, storeId, simple)).toMatchObject({
      disposition: "reconciled_snapshot", observedBase: "5", commercialAvailableBase: null, issues: [],
    })
    expect((await db.produto.findUniqueOrThrow({ where: { id: simple } })).stock).toBe(5)
    expect(await db.movimentacaoEstoque.count({ where: { storeId, produtoId: simple } })).toBe(0)
  })

  it("garante produto e loja das variantes e dos depósitos com FKs reais", async () => {
    const measured = await observeStockPosition(db, actor, observation(identity(variantProduct, depot, { variantId: variant }), "2"))
    expect(measured.quantityBase).toBe(BigInt(2))
    expect(await inspectStockPositionProjection(db, storeId, variantProduct)).toMatchObject({
      observedBase: "2", unassignedLegacyBase: "8", disposition: "quarantined",
    })
    await expect(observeStockPosition(db, actor, observation(identity(variantProduct, external, { variantId: variant }), "2")))
      .rejects.toMatchObject({ code: "WAREHOUSE_NOT_ACTIVE" })
    await expect(observeStockPosition(db, { ...actor, storeId: storeB }, observation(identity(variantProduct, external, { variantId: variant }), "2")))
      .rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" })
    await expect(db.stockPosition.create({ data: { storeId, productId: variantProduct, warehouseId: external,
      kind: "VARIANT", unit: "UNIT", stockUnitKey: "variant:" + variant, variantId: variant } })).rejects.toMatchObject({ code: "P2003" })
    await expect(db.stockPosition.create({ data: { storeId, productId: variantProduct, warehouseId: depot2,
      kind: "VARIANT", unit: "UNIT", stockUnitKey: "variant:" + otherVariant, variantId: otherVariant } })).rejects.toMatchObject({ code: "P2003" })
    await db.vestuarioVariante.update({ where: { id: variant }, data: { ativo: false } })
    expect((await inspectStockPositionProjection(db, storeId, variantProduct)).issues).toContain("position_identity_inactive")
  })

  it("reutiliza os dois IMEIs do aparelho sem multiplicar saldo nem posição", async () => {
    const pos = await observeStockPosition(db, actor, observation(identity(serialProduct, depot, { apparatusId: device }), "1"))
    expect(pos.quantityBase).toBe(BigInt(1))
    expect(await db.aparelhoIdentificador.count({ where: { aparelhoId: device, storeId } })).toBe(2)
    await expect(observeStockPosition(db, actor, observation(identity(serialProduct, depot2, { apparatusId: device }), "1")))
      .rejects.toMatchObject({ code: "IDENTITY_MISMATCH" })
    await expect(db.stockPosition.create({ data: { storeId, productId: serialProduct, warehouseId: depot2, kind: "SERIALIZED", unit: "UNIT",
      stockUnitKey: "apparatus:" + device, apparatusId: device, quantityBase: BigInt(1), revision: 1, observedAt: new Date(ts) } }))
      .rejects.toMatchObject({ code: "P2002" })
    await expect(observeStockPosition(db, actor, observation(identity(serialProduct, depot, { apparatusId: device }), "2", { observedAt: later, expectedRevision: 1 })))
      .rejects.toMatchObject({ code: "INVALID_QUANTITY" })
    expect(await db.stockPosition.findUniqueOrThrow({ where: { id: pos.positionId } })).toMatchObject({ stockUnitKey: "apparatus:" + device })
  })

  it("preserva gramas sem converter inteiros históricos ambíguos em saldo por depósito", async () => {
    const weighed = await observeStockPosition(db, actor, observation(identity(weight), "1.275", { measure: "KG" }))
    expect(weighed).toMatchObject({ quantityBase: BigInt(1275), unit: "GRAM", sourceMeasure: "KG" })
    expect(await inspectStockPositionProjection(db, storeId, weight)).toMatchObject({
      unit: "GRAM", legacyBase: null, observedBase: "1275", disposition: "quarantined", commercialAvailableBase: null,
      issues: ["legacy_mass_not_comparable"],
    })
    const saved = await movement(weight, -1)
    await expect(attributePhysicalLedger(db, actor, allocation(weighed.positionId, saved.id, "-1")))
      .rejects.toMatchObject({ code: "LEGACY_MASS_UNIT_UNPROVEN" })
    expect(await inspectPhysicalLedgerCoverage(db, storeId, saved.id)).toMatchObject({ state: "unattributed", remainingBase: null })
    await db.produto.update({ where: { id: weight }, data: { metadata: {} } })
    expect(await inspectStockPositionProjection(db, storeId, weight)).toMatchObject({
      unit: "GRAM", catalogUnit: "UNIT", legacyBase: "3", observedBase: "1275", disposition: "quarantined",
      unassignedLegacyBase: null, warehouseDrift: [], issues: expect.arrayContaining(["product_profile_review"]),
    })
  })

  it("cerca rateio, replay físico e devolução, sem recalcular saldo", async () => {
    const a = await observeStockPosition(db, actor, observation(identity(saleProduct), "3"))
    const b = await observeStockPosition(db, actor, observation(identity(saleProduct, depot2), "2"))
    const sell = await movement(saleProduct, -5)
    const command = allocation(a.positionId, sell.id, "-3")
    await expect(attributePhysicalLedger(db, { ...actor, storeId: storeB }, command))
      .rejects.toMatchObject({ code: "POSITION_NOT_FOUND" })
    const [saved, replay] = await Promise.all([attributePhysicalLedger(db, actor, command), attributePhysicalLedger(db, actor, command)])
    expect(saved).toEqual(replay)
    expect(saved).toMatchObject({ origin: "pdv", attributedBy: actor.userId })
    await expect(attributePhysicalLedger(db, actor, { ...command, positionId: b.positionId })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" })
    expect(await inspectPhysicalLedgerCoverage(db, storeId, sell.id)).toMatchObject({ state: "partial", remainingBase: "-2" })
    await expect(attributePhysicalLedger(db, actor, allocation(b.positionId, sell.id, "-3"))).rejects.toMatchObject({ code: "LEDGER_ALLOCATION_CONFLICT" })
    await attributePhysicalLedger(db, actor, allocation(b.positionId, sell.id, "-2"))
    expect(await inspectPhysicalLedgerCoverage(db, storeId, sell.id)).toMatchObject({ state: "attributed", remainingBase: "0" })
    const refund = await movement(saleProduct, 2, "devolucao", "stock-return-001")
    await expect(attributePhysicalLedger(db, actor, allocation(a.positionId, refund.id, "2", saved.id))).rejects.toMatchObject({ code: "REVERSAL_CONFLICT" })
    await db.devolucaoVenda.create({ data: {
      storeId, localId: "stock-return-001", vendaLocalId: "stock-sale-001", tipo: "somente_estoque",
    } })
    await expect(attributePhysicalLedger(db, actor, allocation(a.positionId, refund.id, "2"))).rejects.toMatchObject({ code: "REVERSAL_CONFLICT" })
    await expect(attributePhysicalLedger(db, actor, allocation(b.positionId, refund.id, "2", saved.id))).rejects.toMatchObject({ code: "REVERSAL_CONFLICT" })
    const reversal = await attributePhysicalLedger(db, actor, allocation(a.positionId, refund.id, "2", saved.id))
    expect(reversal.originalId).toBe(saved.id)
    const otherSale = await movement(saleProduct, 1, "cancelamento_pdv", "stock-sale-002")
    await expect(attributePhysicalLedger(db, actor, allocation(a.positionId, otherSale.id, "1", saved.id))).rejects.toMatchObject({ code: "REVERSAL_CONFLICT" })
    const refund2 = await movement(saleProduct, 2, "cancelamento_pdv")
    await expect(attributePhysicalLedger(db, actor, allocation(a.positionId, refund2.id, "2", saved.id))).rejects.toMatchObject({ code: "REVERSAL_CONFLICT" })
    await expect(db.stockPhysicalLedgerLine.delete({ where: { id: reversal.id } })).rejects.toThrow(/stock_position_evidence_immutable/)
    expect((await db.stockPosition.findUniqueOrThrow({ where: { id: a.positionId } })).quantityBase).toBe(BigInt(3))
    expect((await db.produto.findUniqueOrThrow({ where: { id: saleProduct } })).stock).toBe(5)
  })

  it("reavalia o perfil atual e impede reserva real e rollback com trilha", async () => {
    const proof = await observeStockPosition(db, actor, observation(identity(change), "1"))
    await db.produto.update({ where: { id: change }, data: { metadata: { serializedDevice: { version: 1 } } } })
    expect(await inspectStockPositionProjection(db, storeId, change)).toMatchObject({
      disposition: "quarantined", issues: ["product_profile_review"], commercialAvailableBase: null,
    })
    const hold = { storeId, productId: change, positionId: proof.positionId, quantityBase: BigInt(1),
      channel: "simulator", accountRef: "qa", requestRef: "qa-order", lineRef: "1" }
    const proposed = await db.stockPositionHold.create({ data: hold })
    expect(proposed.state).toBe("PROPOSED")
    await expect(db.stockPositionHold.update({ where: { id: proposed.id }, data: { state: "CONSUMED", consumedBase: BigInt(1) } }))
      .rejects.toThrow(/stock_hold_foundation_disabled_ck/)
    await expect(db.stockPositionHold.create({ data: { ...hold, lineRef: "2", state: "ACTIVE" } }))
      .rejects.toThrow(/stock_hold_foundation_disabled_ck/)
    const env: NodeJS.ProcessEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PG/i.test(name))),
      NODE_ENV: "test", PGHOSTADDR: "127.0.0.1", PGCLIENTENCODING: "UTF8" }
    const rollback = spawnSync(process.env.PSQL || "psql", [
      "-X", "-w", "-v", "ON_ERROR_STOP=1", "--dbname", raw!,
      "--file", "prisma/migrations/20261213103000_omni_stock_position_foundation/down.sql",
    ], { env, encoding: "utf8" })
    expect(rollback.error).toBeUndefined()
    expect(rollback.status).not.toBe(0)
    expect(rollback.stderr).toContain("stock_position_rollback_requires_archive")
    expect(await db.stockPositionObservation.count({ where: { positionId: proof.positionId } })).toBe(1)
  })
})
