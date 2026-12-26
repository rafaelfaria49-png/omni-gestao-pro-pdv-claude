import "server-only"
import { createHash } from "node:crypto"
import { stockLaboratoryEnvironmentAllowed } from "./lab-env.mjs"
import { validateImei } from "@/lib/aparelhos/imei"
import { classifyPositionProduct } from "./profile"
import type { Prisma, PrismaClient } from "@/generated/prisma"
import {
  abs, ledgerPositionInput, legacyDeltaBase, observationInput, parseDeltaBase, parseQuantityBase, stockUnitKey, StockPositionError, unitFor,
  type LedgerPositionInput, type ObservationInput, type PhysicalIdentity,
} from "./contracts"

type Tx = Prisma.TransactionClient
type Db = Pick<PrismaClient, "$transaction">
export type StockPositionActor = Readonly<{ storeId: string; userId: string }>

const zero = BigInt(0)
const one = BigInt(1)
const positionFields = {
  id: true, storeId: true, productId: true, warehouseId: true, kind: true, unit: true, stockUnitKey: true,
  quantityBase: true, revision: true, observedAt: true, variantId: true, apparatusId: true,
} as const

function digest(value: object) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}

/** Em 001, a estrutura só recebe observações em um PostgreSQL local reservado para o laboratório. */
export function foundationFixtureUrl() {
  const raw = process.env.STOCK_POSITION_TEST_DATABASE_URL
  const token = process.env.STOCK_POSITION_FIXTURE_TOKEN
  const url = raw && URL.canParse(raw) ? new URL(raw) : null
  const local = url?.protocol === "postgresql:" && url.hostname === "127.0.0.1" && Boolean(url.port) &&
    /^\/omni_stock_position(?:_[a-z0-9]{1,24})?$/.test(url.pathname) && !url.search && !url.hash
  if (!url || !local || !token || !/^[a-f0-9]{32}$/.test(token) || process.env.DATABASE_URL !== raw || process.env.DIRECT_URL !== raw ||
    !stockLaboratoryEnvironmentAllowed()) throw new StockPositionError("FIXTURE_REQUIRED")
  return { url, token }
}

export async function attestFoundationFixture(tx: Tx, { url, token }: ReturnType<typeof foundationFixtureUrl>) {
  const [actual] = await tx.$queryRaw<{ database: string; token: string | null }[]>`
    SELECT current_database() AS database, current_setting('omni.stock_position_fixture', true) AS token
  `
  if (actual?.token !== token || actual.database !== url.pathname.slice(1)) {
    throw new StockPositionError("FIXTURE_REQUIRED")
  }
}

export async function lockFoundation(tx: Tx, storeId: string) {
  const key = "stock-position:" + storeId
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`
}

async function lockProduct(tx: Tx, storeId: string, productId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM estoque_produtos WHERE "storeId" = ${storeId} AND id = ${productId} FOR UPDATE
  `
  if (rows.length !== 1) throw new StockPositionError("PRODUCT_NOT_FOUND")
}

async function profileFor(tx: Tx, storeId: string, identity: PhysicalIdentity) {
  const { productId, variantId, apparatusId, warehouseId } = identity
  const [warehouse] = await tx.$queryRaw<{ ativo: boolean }[]>`
    SELECT ativo FROM depositos WHERE id = ${warehouseId} AND "storeId" = ${storeId} FOR SHARE
  `
  if (!warehouse?.ativo) throw new StockPositionError("WAREHOUSE_NOT_ACTIVE")
  const product = await tx.produto.findUnique({
    where: { id_storeId: { id: productId, storeId } },
    select: { active: true, metadata: true, vestuarioGrade: { select: { gradeId: true, grade: { select: { ativo: true } } } } },
  })
  if (!product?.active) throw new StockPositionError("PRODUCT_NOT_FOUND")
  const current = classifyPositionProduct(product)
  if (!current) throw new StockPositionError("PROFILE_REVIEW")
  if ((current.kind === "VARIANT") !== Boolean(variantId) || (current.kind === "SERIALIZED") !== Boolean(apparatusId)) {
    throw new StockPositionError("IDENTITY_MISMATCH")
  }
  if (variantId) {
    const [variant] = await tx.$queryRaw<{ ativo: boolean }[]>`
      SELECT ativo FROM vestuario_variantes WHERE id = ${variantId} AND "storeId" = ${storeId} AND "produtoId" = ${productId} FOR SHARE
    `
    const activeAxes = variant?.ativo && await tx.vestuarioVariante.count({
      where: { id: variantId, storeId, produtoId: productId, tamanho: { ativo: true }, cor: { ativo: true } },
    })
    if (!activeAxes) throw new StockPositionError("IDENTITY_MISMATCH")
  }
  if (apparatusId) {
    // IMEI 1/2 são aliases da identidade da unidade, administrados pelo domínio de aparelhos.
    const device = await tx.aparelhoFisico.findFirst({
      where: { id: apparatusId, storeId, produtoId: productId, identificadores: { some: { storeId, tipo: "imei" } } },
      select: { identificadores: { where: { storeId, tipo: "imei" }, select: { valor: true } } },
    })
    if (!device?.identificadores.some(({ valor }) => validateImei(valor).ok)) throw new StockPositionError("IDENTITY_MISMATCH")
  }
  return current
}

export async function observeStockPosition(db: Db, actor: StockPositionActor, raw: ObservationInput) {
  const input = observationInput.parse(raw)
  const quantityBase = parseQuantityBase(input.quantity, input.measure)
  const observedAt = new Date(input.observedAt)
  if (input.evidence.observedBy === actor.userId || observedAt.getTime() > Date.now()) throw new StockPositionError("INVALID_EVIDENCE")
  const { storeId } = actor
  const { productId, warehouseId } = input.identity
  const unitKey = stockUnitKey(input.identity)
  const scope = { storeId, productId }
  const physical = { ...scope, stockUnitKey: unitKey, warehouseId }
  const inputDigest = digest({
    actor: actor.userId, identity: input.identity, sourceMeasure: input.measure, quantityBase: String(quantityBase), observedAt: observedAt.toISOString(),
    expectedRevision: input.expectedRevision, evidence: input.evidence,
  })
  const command = { storeId, idempotencyKey: input.idempotencyKey }
  const fixture = foundationFixtureUrl()
  return db.$transaction(async (tx) => {
    await attestFoundationFixture(tx, fixture)
    await lockFoundation(tx, storeId)
    const recorded = await tx.stockPositionObservation.findUnique({ where: { stock_observation_command: command } })
    if (recorded) {
      if (recorded.inputDigest !== inputDigest) throw new StockPositionError("IDEMPOTENCY_CONFLICT")
      return recorded
    }
    await lockProduct(tx, storeId, productId)
    const profile = await profileFor(tx, storeId, input.identity)
    if (unitFor(input.measure) !== profile.unit || (profile.kind === "SERIALIZED" && quantityBase > one)) {
      throw new StockPositionError("INVALID_QUANTITY")
    }
    const existingProfile = await tx.stockPositionProduct.findUnique({ where: { stock_product_key: scope } })
    if (existingProfile && (existingProfile.kind !== profile.kind || existingProfile.unit !== profile.unit)) throw new StockPositionError("PROFILE_REVIEW")
    const current = await tx.stockPosition.findUnique({ where: { stock_position_key: physical } })
    if ((current?.revision ?? 0) !== input.expectedRevision || (current?.observedAt && current.observedAt >= observedAt)) {
      throw new StockPositionError("REVISION_CONFLICT")
    }
    if (current && await tx.stockPositionObservation.count({ where: { positionId: current.id, evidenceDigest: input.evidence.digest } })) {
      throw new StockPositionError("EVIDENCE_ALREADY_RECORDED")
    }
    const { kind, unit } = profile
    if (!existingProfile) await tx.stockPositionProduct.create({ data: { ...scope, kind, unit } })
    if (kind === "SERIALIZED" && quantityBase === one && await tx.stockPosition.count({
      where: { ...scope, stockUnitKey: unitKey, warehouseId: { not: warehouseId }, quantityBase: one },
    })) throw new StockPositionError("IDENTITY_MISMATCH")
    const snapshot = { quantityBase, observedAt, revision: input.expectedRevision + 1 }
    const position = current
      ? await tx.stockPosition.update({ where: { id: current.id }, data: snapshot })
      : await tx.stockPosition.create({ data: { ...physical, kind, unit, ...snapshot, variantId: input.identity.variantId, apparatusId: input.identity.apparatusId } })
    return tx.stockPositionObservation.create({ data: {
      ...scope, positionId: position.id, ...snapshot, ...command, unit, sourceMeasure: input.measure, inputDigest, evidenceRef: input.evidence.ref,
      evidenceDigest: input.evidence.digest, observedBy: input.evidence.observedBy, reviewedBy: actor.userId,
    } })
  }, { isolationLevel: "ReadCommitted" })
}

/** Complementa uma movimentação existente. Não escreve estoque, ledger legado ou reservas. */
export async function attributePhysicalLedger(db: Db, actor: StockPositionActor, raw: LedgerPositionInput) {
  const input = ledgerPositionInput.parse(raw)
  const deltaBase = parseDeltaBase(input.deltaBase)
  const { storeId } = actor
  const command = { storeId, idempotencyKey: input.idempotencyKey }
  const inputDigest = digest({ actor: actor.userId, input })
  const fixture = foundationFixtureUrl()
  return db.$transaction(async (tx) => {
    await attestFoundationFixture(tx, fixture)
    await lockFoundation(tx, storeId)
    const recorded = await tx.stockPhysicalLedgerLine.findUnique({ where: { stock_ledger_command: command } })
    if (recorded) {
      if (recorded.inputDigest !== inputDigest) throw new StockPositionError("IDEMPOTENCY_CONFLICT")
      return recorded
    }
    const position = await tx.stockPosition.findFirst({ where: { id: input.positionId, storeId }, select: positionFields })
    if (!position) throw new StockPositionError("POSITION_NOT_FOUND")
    if (position.unit === "GRAM") throw new StockPositionError("LEGACY_MASS_UNIT_UNPROVEN")
    const scope = { storeId, productId: position.productId, positionId: position.id }
    await lockProduct(tx, storeId, position.productId)
    const profile = await profileFor(tx, storeId, position)
    if (profile.unit !== position.unit || profile.kind !== position.kind) throw new StockPositionError("PROFILE_REVIEW")
    const movement = await tx.movimentacaoEstoque.findFirst({
      where: { id: input.movementId, storeId, produtoId: position.productId },
      select: { origem: true, documento: true, quantidade: true },
    })
    if (!movement) throw new StockPositionError("LEDGER_MOVEMENT_NOT_FOUND")
    if (movement.origem === "estoque-reconcile") throw new StockPositionError("LEDGER_ALLOCATION_CONFLICT")
    if (unitFor(input.sourceMeasure) !== position.unit ||
      (position.kind === "SERIALIZED" && abs(deltaBase) !== one)) throw new StockPositionError("INVALID_QUANTITY")
    const legacyDelta = legacyDeltaBase(movement.quantidade, input.sourceMeasure)
    const assigned = await tx.stockPhysicalLedgerLine.findMany({
      where: { storeId, movementId: input.movementId }, select: { positionId: true, deltaBase: true, sourceMeasure: true },
    })
    const total = assigned.reduce((sum, row) => sum + abs(row.deltaBase), abs(deltaBase))
    if ((legacyDelta > zero) !== (deltaBase > zero) || total > abs(legacyDelta) ||
      assigned.some((row) => row.positionId === position.id || row.sourceMeasure !== input.sourceMeasure)) {
      throw new StockPositionError("LEDGER_ALLOCATION_CONFLICT")
    }
    const fromReturn = movement.origem === "devolucao"
    const fromSaleReversal = fromReturn || movement.origem === "cancelamento_pdv" ||
      (movement.origem === "correcao_pdv" && deltaBase > zero)
    if (fromSaleReversal && (!input.originalId || !movement.documento?.trim())) throw new StockPositionError("REVERSAL_CONFLICT")
    if (input.originalId) {
      const original = await tx.stockPhysicalLedgerLine.findFirst({
        where: { ...scope, id: input.originalId },
        include: { movement: { select: { origem: true, documento: true } } },
      })
      if (!original || original.originalId || original.movementId === input.movementId || (original.deltaBase > zero) === (deltaBase > zero)) {
        throw new StockPositionError("REVERSAL_CONFLICT")
      }
      if (fromSaleReversal) {
        const saleRef = fromReturn
          ? (await tx.devolucaoVenda.findUnique({
            where: { storeId_localId: { storeId, localId: movement.documento! } },
            select: { vendaLocalId: true },
          }))?.vendaLocalId
          : movement.documento
        if (deltaBase < zero || !saleRef?.trim() || original.movement?.documento !== saleRef ||
          !["pdv", "correcao_pdv"].includes(original.movement?.origem ?? "")) throw new StockPositionError("REVERSAL_CONFLICT")
      }
      const earlier = await tx.stockPhysicalLedgerLine.aggregate({ where: { ...scope, originalId: original.id }, _sum: { deltaBase: true } })
      if (abs(earlier._sum.deltaBase ?? zero) + abs(deltaBase) > abs(original.deltaBase)) throw new StockPositionError("REVERSAL_CONFLICT")
    }
    return tx.stockPhysicalLedgerLine.create({ data: {
      ...command, ...scope, movementId: input.movementId, originalId: input.originalId, sourceMeasure: input.sourceMeasure,
      deltaBase, inputDigest, origin: movement.origem, attributedBy: actor.userId, evidenceRef: input.evidence.ref, evidenceDigest: input.evidence.digest,
    } })
  }, { isolationLevel: "ReadCommitted" })
}
