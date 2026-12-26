import "server-only"
import { createHash } from "node:crypto"
import type { Prisma, PrismaClient } from "@/generated/prisma"
import { stockLaboratoryEnvironmentAllowed } from "./lab-env.mjs"
import { validateImei } from "@/lib/aparelhos/imei"
import { abs, quantityLimit, unitFor, type Measure } from "./contracts"
import { classifyPositionProduct } from "./profile"
import { attestFoundationFixture, foundationFixtureUrl, lockFoundation } from "./service"

const zero = BigInt(0)
const one = BigInt(1)

export class AtomicStockError extends Error {
  constructor(readonly reason:
    | "ATOMIC_FIXTURE_REQUIRED" | "ATOMIC_POSITION_UNPROVEN" | "ATOMIC_STALE_REVISION"
    | "ATOMIC_IDEMPOTENCY_CONFLICT" | "ATOMIC_INSUFFICIENT" | "ATOMIC_MIRROR_DRIFT"
    | "ATOMIC_INVALID_COMMAND" | "ATOMIC_HOLD_CONFLICT" | "ATOMIC_REVERSAL_CONFLICT") {
    super(reason)
  }
}

export type StockAtomicTx = Prisma.TransactionClient
export type AtomicScope = { tx: StockAtomicTx; storeId: string; txTag: string }

export function atomicFixtureConfigured() {
  return process.env.STOCK_ATOMIC_HOLDS_LAB === "1"
}

export async function openAtomicStockTx(tx: StockAtomicTx, storeId: string): Promise<AtomicScope> {
  if (!atomicFixtureConfigured() || !storeId.trim() || !stockLaboratoryEnvironmentAllowed()) {
    throw new AtomicStockError("ATOMIC_FIXTURE_REQUIRED")
  }
  const fixture = foundationFixtureUrl()
  await attestFoundationFixture(tx, fixture)
  // Lock da loja antes de documento, produto, unidade e posição. Sem locks cruzados de lojas.
  await lockFoundation(tx, storeId)
  const [permission] = await tx.$queryRaw<{ tag: string }[]>`
    SELECT pg_current_xact_id()::text AS tag, set_config('omni.stock_atomic_auth', ${fixture.token}, true)
  `
  return { tx, storeId, txTag: permission.tag }
}

export async function openOptionalAtomicStockTx(tx: StockAtomicTx, storeId: string) {
  return atomicFixtureConfigured() ? openAtomicStockTx(tx, storeId) : null
}

export function commandDigest(intent: object) {
  return createHash("sha256").update(JSON.stringify(intent)).digest("hex")
}

const positionSelect = {
  id: true, productId: true, warehouseId: true, variantId: true, apparatusId: true, stockUnitKey: true,
  kind: true, unit: true, quantityBase: true, revision: true, observedAt: true,
  observations: { orderBy: { revision: "desc" }, take: 1, select: { quantityBase: true, revision: true, observedAt: true } },
  warehouse: { select: { ativo: true, principal: true } },
  variant: { select: { ativo: true, cor: { select: { ativo: true } }, tamanho: { select: { ativo: true } } } },
  apparatus: { select: { status: true, propriedade: true, identificadores: { select: { tipo: true, valor: true, storeId: true } } } },
} satisfies Prisma.StockPositionSelect

type Position = Prisma.StockPositionGetPayload<{ select: typeof positionSelect }>
const byKey = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0

function identityEligible(position: Position, storeId: string) {
  if (!position.warehouse.ativo) return false
  if (position.kind === "VARIANT") return Boolean(position.variant?.ativo && position.variant.cor.ativo && position.variant.tamanho.ativo)
  if (position.kind === "SERIALIZED") return Boolean(position.apparatus?.identificadores.some(
    (id) => id.storeId === storeId && id.tipo === "imei" && validateImei(id.valor).ok,
  ))
  return true
}

async function profileOf(scope: AtomicScope, productId: string) {
  const product = await scope.tx.produto.findUnique({
    where: { id_storeId: { id: productId, storeId: scope.storeId } },
    select: { active: true, stock: true, metadata: true, vestuarioGrade: { select: { gradeId: true, grade: { select: { ativo: true } } } } },
  })
  const profile = product?.active ? classifyPositionProduct(product) : null
  if (!product || !profile) throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
  return { product, profile }
}

export async function enrollAtomicStock(db: Pick<PrismaClient, "$transaction">, storeId: string, productId: string,
  margins: Readonly<Record<string, bigint>> = {}) {
  return db.$transaction(async (tx) => {
    const scope = await openAtomicStockTx(tx, storeId)
    const { product, profile } = await profileOf(scope, productId)
    const positions = await tx.stockPosition.findMany({ where: { storeId, productId }, select: positionSelect, orderBy: { id: "asc" } })
    if (!positions.length || Object.keys(margins).some((id) => !positions.some((position) => position.id === id))) {
      throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
    }
    const balances = positions.map((position) => {
      const proof = position.observations[0]
      const marginBase = margins[position.id] ?? zero
      if (!identityEligible(position, storeId) || position.kind !== profile.kind || position.unit !== profile.unit ||
        !proof || proof.revision !== position.revision || proof.quantityBase !== position.quantityBase ||
        proof.observedAt.getTime() !== position.observedAt?.getTime() ||
        marginBase < zero || marginBase > position.quantityBase) throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
      return { storeId, productId, positionId: position.id, openingBase: proof.quantityBase, physicalBase: proof.quantityBase, marginBase }
    })
    if (profile.unit === "UNIT") {
      const projected = new Map<string, bigint>()
      for (const position of positions) projected.set(position.warehouseId, (projected.get(position.warehouseId) ?? zero) + position.quantityBase)
      const legacy = await tx.produtoDeposito.findMany({ where: { storeId, produtoId: productId },
        select: { quantidade: true, depositoId: true, deposito: { select: { storeId: true } } } })
      if (legacy.some((row) => row.deposito.storeId !== storeId || (projected.get(row.depositoId) ?? zero) !== BigInt(row.quantidade)) ||
        [...projected].some(([id, quantity]) => !legacy.some((row) => row.depositoId === id && BigInt(row.quantidade) === quantity)) ||
        [...projected.values()].reduce((sum, quantity) => sum + quantity, zero) !== BigInt(product.stock)) {
        throw new AtomicStockError("ATOMIC_MIRROR_DRIFT")
      }
    }
    await tx.stockAtomicCohort.create({ data: { storeId, productId } })
    await tx.stockAtomicBalance.createMany({ data: balances })
  })
}

export async function hasAtomicCohort(scope: AtomicScope, productId: string) {
  return Boolean(await scope.tx.stockAtomicCohort.findUnique({ where: { stock_atomic_cohort_key: { storeId: scope.storeId, productId } },
    select: { productId: true } }))
}

export async function getAtomicPositions(scope: AtomicScope, productId: string, requireEligible = true) {
  const profile = requireEligible ? (await profileOf(scope, productId)).profile : null
  const rows = await scope.tx.stockAtomicBalance.findMany({
    where: { storeId: scope.storeId, productId }, include: { position: { select: positionSelect } },
    orderBy: [{ position: { warehouseId: "asc" } }, { positionId: "asc" }],
  })
  if (profile && rows.some(({ position }) => position.unit !== profile.unit || position.kind !== profile.kind)) {
    throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
  }
  return rows
}

export async function readAtomicCommand(scope: AtomicScope, key: string, intentDigest: string) {
  const record = await scope.tx.stockAtomicCommand.findUnique({ where: { stock_atomic_command_key: { storeId: scope.storeId, key } } })
  if (record && (record.intentDigest !== intentDigest || record.result === null)) {
    throw new AtomicStockError("ATOMIC_IDEMPOTENCY_CONFLICT")
  }
  return record
}

type Balance = Awaited<ReturnType<typeof getAtomicPositions>>[number]
type HoldAmounts = { quantityBase: bigint; consumedBase: bigint; releasedBase: bigint }
export function heldRemaining(hold: HoldAmounts) { return hold.quantityBase - hold.consumedBase - hold.releasedBase }

async function activeReserves(scope: AtomicScope, balance: Balance) {
  const rows = await scope.tx.stockPositionHold.findMany({
    where: { storeId: scope.storeId, productId: balance.productId, positionId: balance.positionId, state: "ACTIVE" },
    select: { quantityBase: true, consumedBase: true, releasedBase: true },
  })
  return rows.reduce((sum, hold) => sum + heldRemaining(hold), zero)
}

function assertPosition(balance: Balance | undefined, scope: AtomicScope, revision?: number, requireEligible = true): asserts balance is Balance {
  if (!balance || (requireEligible && !identityEligible(balance.position, scope.storeId))) throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
  if (revision !== undefined && revision !== balance.revision) throw new AtomicStockError("ATOMIC_STALE_REVISION")
}

export async function atomicAvailability(scope: AtomicScope, productId: string) {
  const rows = await getAtomicPositions(scope, productId)
  return Promise.all(rows.map(async (balance) => {
    const reservedBase = await activeReserves(scope, balance)
    const free = balance.physicalBase - reservedBase - balance.marginBase
    const eligible = identityEligible(balance.position, scope.storeId)
    return { ...balance, reservedBase, eligible, availableBase: eligible && free > zero ? free : zero }
  }))
}

export type MoveLeg = { positionId: string; deltaBase: bigint; expectedRevision?: number; originalId?: string }
type MoveInput = {
  productId: string; key: string; digest: string; origin: string; actor: string; measure: Measure;
  legs: MoveLeg[]; holdId?: string; expectedHoldRevision?: number;
  legacy?: { warehouseId: string; delta: number };
}
export async function prepareAtomicMovement(scope: AtomicScope, input: MoveInput) {
  const { tx, storeId } = scope
  const rows = await getAtomicPositions(scope, input.productId)
  if (!input.legs.length || new Set(input.legs.map(({ positionId, originalId }) => JSON.stringify([positionId, originalId]))).size !== input.legs.length ||
    (input.holdId && (input.legs.length !== 1 || input.legs[0].deltaBase >= zero))) {
    throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
  }
  const legs = [...input.legs].sort((a, b) => byKey(a.positionId, b.positionId))
  const hold = input.holdId ? await tx.stockPositionHold.findFirst({
    where: { id: input.holdId, storeId, productId: input.productId, positionId: legs[0].positionId, state: "ACTIVE" },
  }) : null
  if (input.holdId && (!hold || input.expectedHoldRevision !== hold.revision || heldRemaining(hold) < abs(legs[0].deltaBase))) {
    throw new AtomicStockError("ATOMIC_HOLD_CONFLICT")
  }
  const updates: Array<{ leg: MoveLeg; balance: Balance; physicalBase: bigint; reservedBase: bigint }> = []
  const projected = new Map<string, bigint>()
  for (const leg of legs) {
    const balance = rows.find((row) => row.positionId === leg.positionId)
    assertPosition(balance, scope, leg.expectedRevision)
    if (unitFor(input.measure) !== balance.position.unit || leg.deltaBase === zero ||
      (balance.position.kind === "SERIALIZED" && abs(leg.deltaBase) !== one)) throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
    const physicalBase = (projected.get(leg.positionId) ?? balance.physicalBase) + leg.deltaBase
    const active = await activeReserves(scope, balance)
    const reservedBase = hold ? active + leg.deltaBase : active
    if (physicalBase < zero || physicalBase > quantityLimit || (leg.deltaBase < zero && physicalBase < reservedBase + balance.marginBase)) {
      throw new AtomicStockError("ATOMIC_INSUFFICIENT")
    }
    if (leg.originalId) {
      const original = await tx.stockPhysicalLedgerLine.findFirst({ where: {
        storeId, productId: input.productId, positionId: leg.positionId, id: leg.originalId, atomicCommandId: { not: null }, originalId: null,
      } })
      const used = await tx.stockPhysicalLedgerLine.aggregate({ where: { storeId, originalId: leg.originalId }, _sum: { deltaBase: true } })
      if (!original || original.origin === "transferencia_laboratorio" || (original.deltaBase > zero) === (leg.deltaBase > zero) ||
        abs(used._sum.deltaBase ?? zero) + abs(leg.deltaBase) > abs(original.deltaBase)) {
        throw new AtomicStockError("ATOMIC_REVERSAL_CONFLICT")
      }
    }
    projected.set(leg.positionId, physicalBase)
    updates.push({ leg, balance, physicalBase, reservedBase })
  }

  const serials = new Set<string>()
  for (const row of rows) {
    const apparatusId = row.position.apparatusId
    if (!apparatusId || (projected.get(row.positionId) ?? row.physicalBase) === zero) continue
    if (serials.has(apparatusId) || (projected.get(row.positionId) ?? row.physicalBase) !== one) {
      throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
    }
    serials.add(apparatusId)
  }
  const command = await tx.stockAtomicCommand.create({ data: {
    storeId, productId: input.productId, key: input.key, intentDigest: input.digest, txTag: scope.txTag,
    kind: hold ? "CONSUME" : "MOVE",
    warehouseId: input.legacy?.warehouseId, legacyDelta: input.legacy?.delta, legacyOrigin: input.legacy ? input.origin : undefined,
  } })
  return { input, updates, command, hold }
}

export async function finishAtomicMovement(scope: AtomicScope, prepared: Awaited<ReturnType<typeof prepareAtomicMovement>>,
  legacy?: { movementId: string; result: Prisma.InputJsonValue }) {
  const { tx, storeId } = scope
  const { input, command, updates, hold } = prepared
  if (Boolean(input.legacy) !== Boolean(legacy)) throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
  if (hold) {
    const consumed = abs(updates[0].leg.deltaBase)
    await tx.stockPositionHold.update({ where: { id: hold.id }, data: {
      consumedBase: hold.consumedBase + consumed, revision: { increment: 1 },
      state: heldRemaining(hold) === consumed ? (hold.releasedBase === zero ? "CONSUMED" : "RELEASED") : "ACTIVE",
    } })
  }
  const finalBalances = new Map(updates.map((entry) => [entry.leg.positionId, entry]))
  for (const [positionId, { physicalBase }] of finalBalances) {
    await tx.stockAtomicBalance.update({ where: { positionId }, data: { physicalBase, revision: { increment: 1 } } })
  }
  for (const { leg } of updates) {
    await tx.stockPhysicalLedgerLine.create({ data: {
      storeId, productId: input.productId, positionId: leg.positionId, movementId: legacy?.movementId, atomicCommandId: command.id,
      origin: input.origin, sourceMeasure: input.measure, deltaBase: leg.deltaBase, originalId: leg.originalId,
      attributedBy: input.actor, idempotencyKey: ["atomic", command.id, leg.positionId, leg.originalId ?? ""].join(":"), inputDigest: input.digest,
      evidenceRef: "command:" + command.id, evidenceDigest: input.digest,
    } })
  }
  const result = {
    positions: [...finalBalances.values()].map(({ balance, physicalBase, reservedBase }) => ({
      positionId: balance.positionId, physicalBase: String(physicalBase), reservedBase: String(reservedBase),
      availableBase: String(physicalBase - reservedBase - balance.marginBase), revision: balance.revision + 1,
    })),
    holdId: hold?.id ?? null,
    legacy: legacy?.result ?? null,
  }
  await tx.stockAtomicCommand.update({ where: { id: command.id }, data: { result } })
  return result
}

type HoldInput = { productId: string; positionId: string; key: string; quantityBase: bigint; expectedRevision: number } & (
  | { kind: "RESERVE"; channel: string; accountRef: string; requestRef: string; lineRef: string; expiresAt: Date | null; paymentCleared: boolean }
  | { kind: "RELEASE" | "EXPIRE"; holdId: string; holdRevision: number; proof: { kind: "canceled" | "unpaid" | "quantity_reduced"; ref: string; reconciliationKey?: string } }
)

export async function changeAtomicHold(db: Pick<PrismaClient, "$transaction">, storeId: string, input: HoldInput) {
  return db.$transaction(async (tx) => changeAtomicHoldTx(await openAtomicStockTx(tx, storeId), input))
}

export async function changeAtomicHoldTx(scope: AtomicScope, input: HoldInput) {
  const { tx, storeId } = scope
  const { productId, positionId, quantityBase, key, kind } = input
  if (quantityBase <= zero || quantityBase > quantityLimit || !key.trim()) throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
  const intentDigest = commandDigest({ ...input, quantityBase: String(quantityBase) })
  const replay = await readAtomicCommand(scope, key, intentDigest)
  if (replay) return replay.result
  const admitting = kind === "RESERVE"
  const rows = await getAtomicPositions(scope, productId, admitting)
  const balance = rows.find((row) => row.positionId === positionId)
  assertPosition(balance, scope, input.expectedRevision, admitting)
  let reservedBase = await activeReserves(scope, balance)
  const command = await tx.stockAtomicCommand.create({ data: { storeId, productId, key, intentDigest, kind, txTag: scope.txTag } })
  let holdId: string
  if (input.kind === "RESERVE") {
    const { accountRef, requestRef, channel, lineRef, expiresAt, paymentCleared } = input
    if (![accountRef, requestRef, channel, lineRef].every((value) => value.trim()) ||
      (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()))) {
      throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
    }
    if (balance.position.kind === "SERIALIZED" && (quantityBase !== one || balance.position.apparatus?.propriedade !== "loja" ||
      balance.position.apparatus.status !== "disponivel")) throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
    if (balance.physicalBase - reservedBase - balance.marginBase < quantityBase) throw new AtomicStockError("ATOMIC_INSUFFICIENT")
    const existing = await tx.stockPositionHold.findFirst({ where: { storeId, accountRef, channel, requestRef, lineRef, positionId } })
    if (existing) throw new AtomicStockError("ATOMIC_HOLD_CONFLICT")
    const hold = await tx.stockPositionHold.create({ data: {
      storeId, productId, positionId, quantityBase, accountRef, channel, requestRef, lineRef, expiresAt, paymentCleared, state: "ACTIVE",
    } })
    holdId = hold.id
    reservedBase += quantityBase
  } else {
    const hold = await tx.stockPositionHold.findFirst({ where: { id: input.holdId, storeId, productId, positionId, state: "ACTIVE" } })
    const reconciliation = input.kind === "EXPIRE" && input.proof.reconciliationKey
      ? await tx.stockAtomicCommand.findUnique({ where: { stock_atomic_command_key: { storeId, key: input.proof.reconciliationKey } } })
      : null
    const payment = reconciliation?.kind === "RECONCILE_PAYMENT" && reconciliation.productId === productId
      ? reconciliation.result as { state?: string; holdId?: string; holdRevision?: number; observedAt?: string; reference?: string } : null
    const freshUnpaid = Boolean(payment?.state === "unpaid" && payment.holdId === hold?.id &&
      payment.holdRevision === hold?.revision && payment.reference === input.proof.ref && isFreshPaymentObservation(payment.observedAt ?? ""))
    if (!hold || input.holdRevision !== hold.revision || !input.proof.ref.trim() || heldRemaining(hold) < quantityBase ||
      (input.kind === "RELEASE" && input.proof.kind !== "canceled" &&
      !(input.proof.kind === "quantity_reduced" && hold.channel === "mercado_livre" && /^[a-f0-9]{64}$/.test(input.proof.ref))) ||
      (input.kind === "EXPIRE" && (input.proof.kind !== "unpaid" || !hold.paymentCleared || !freshUnpaid ||
        !hold.expiresAt || hold.expiresAt.getTime() > Date.now() || heldRemaining(hold) !== quantityBase))) {
      throw new AtomicStockError("ATOMIC_HOLD_CONFLICT")
    }
    await tx.stockPositionHold.update({ where: { id: hold.id }, data: {
      releasedBase: hold.releasedBase + quantityBase, revision: { increment: 1 },
      state: heldRemaining(hold) === quantityBase ? "RELEASED" : "ACTIVE",
    } })
    holdId = hold.id
    reservedBase -= quantityBase
  }
  await tx.stockAtomicBalance.update({ where: { positionId }, data: { revision: { increment: 1 } } })
  const result = {
    holdId, positionId, reservedBase: String(reservedBase), physicalBase: String(balance.physicalBase),
    availableBase: String(balance.physicalBase - reservedBase - balance.marginBase), revision: balance.revision + 1,
    reconciliationRef: input.kind === "RESERVE" ? null : input.proof.ref,
  }
  await tx.stockAtomicCommand.update({ where: { id: command.id }, data: { result } })
  return result
}

type PaymentConfirmation = {
  productId: string; positionId: string; holdId: string; key: string; expectedHoldRevision: number;
  observation: { state: "unpaid" | "paid" | "canceled"; reference: string; observedAt: string; providerRevision: number };
}
const paymentFreshnessMs = 30_000
function isFreshPaymentObservation(at: string) {
  const elapsed = Date.now() - Date.parse(at)
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= paymentFreshnessMs
}

/** Registro de uma leitura autoritativa do provedor simulado. TTL do hold não é confirmação de pagamento. */
export async function reconcileAtomicPayment(db: Pick<PrismaClient, "$transaction">, storeId: string, input: PaymentConfirmation) {
  return db.$transaction(async (tx) => reconcileAtomicPaymentTx(await openAtomicStockTx(tx, storeId), input))
}

export async function reconcileAtomicPaymentTx(scope: AtomicScope, input: PaymentConfirmation) {
  const { tx, storeId } = scope
  const { productId, positionId, holdId, key, expectedHoldRevision, observation } = input
  const intentDigest = commandDigest(input)
  const historical = await readAtomicCommand(scope, key, intentDigest)
  if (historical) return historical.result
  const hold = await tx.stockPositionHold.findFirst({ where: { id: holdId, storeId, productId, positionId, state: "ACTIVE" } })
  const [latest] = await tx.$queryRaw<{ revision: bigint }[]>`
    SELECT coalesce(max(("result"->>'providerRevision')::bigint), 0) AS revision
    FROM stock_atomic_commands WHERE "storeId" = ${storeId} AND "productId" = ${productId}
      AND "kind" = 'RECONCILE_PAYMENT' AND "result"->>'holdId' = ${holdId}
  `
  if (!hold || !key.trim() || hold.revision !== expectedHoldRevision || !observation.reference.trim() ||
    !isFreshPaymentObservation(observation.observedAt) || !Number.isSafeInteger(observation.providerRevision) ||
    BigInt(observation.providerRevision) <= (latest?.revision ?? zero)) throw new AtomicStockError("ATOMIC_HOLD_CONFLICT")
  const command = await tx.stockAtomicCommand.create({ data: {
    storeId, productId, key, intentDigest, kind: "RECONCILE_PAYMENT", txTag: scope.txTag,
  } })
  await tx.stockPositionHold.update({ where: { id: holdId }, data: {
    paymentCleared: observation.state === "unpaid", revision: { increment: 1 },
  } })
  const result = { holdId, positionId, holdRevision: hold.revision + 1, ...observation }
  await tx.stockAtomicCommand.update({ where: { id: command.id }, data: { result } })
  return result
}
