import "server-only"
import type { PrismaClient } from "@/generated/prisma"
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"
import { parseDeltaBase, type Measure } from "./contracts"
import { AtomicStockError, commandDigest, finishAtomicMovement, getAtomicPositions, openAtomicStockTx,
  prepareAtomicMovement, readAtomicCommand, type AtomicScope, type MoveLeg } from "./atomic-stock"

const zero = BigInt(0)

type FixtureMove = {
  productId: string; key: string; measure: Measure; actor: string;
  legs: ReadonlyArray<{ positionId: string; deltaBase: string; expectedRevision: number; originalId?: string }>
  holdId?: string; holdRevision?: number; marketplace?: boolean; document?: string
}

/** Somente laboratório. UN usa o mesmo writer de estoque que vendas e OS. Massa não toca espelhos inteiros. */
export async function moveAtomicFixture(db: Pick<PrismaClient, "$transaction">, storeId: string, input: FixtureMove) {
  return db.$transaction(async (tx) => moveAtomicFixtureTx(await openAtomicStockTx(tx, storeId), input))
}

export async function moveAtomicFixtureTx(scope: AtomicScope, input: FixtureMove) {
  const { tx, storeId } = scope
  if (!input.key.trim() || !input.actor.trim() || input.legs.length < 1 || input.legs.length > 2 ||
    (input.holdId && input.legs.length !== 1) || new Set(input.legs.map((leg) => leg.positionId)).size !== input.legs.length) {
    throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
  }
  const legs: MoveLeg[] = input.legs.map((leg) => ({ ...leg, deltaBase: parseDeltaBase(leg.deltaBase) }))
  const transfer = legs.length === 2
  if (transfer && (legs[0].deltaBase + legs[1].deltaBase !== zero || legs.some((leg) => leg.originalId))) {
    throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
  }
  const intentDigest = commandDigest({ ...input, legs: [...input.legs].sort((left, right) =>
    left.positionId < right.positionId ? -1 : left.positionId > right.positionId ? 1 : 0) })
  const replay = await readAtomicCommand(scope, input.key, intentDigest)
  if (replay) return replay.result
  const rows = await getAtomicPositions(scope, input.productId)
  const affected = legs.map((leg) => {
    const row = rows.find((balance) => balance.positionId === leg.positionId)
    if (!row) throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
    return { row, leg }
  })
  if (transfer && (affected[0].row.position.warehouseId === affected[1].row.position.warehouseId ||
    affected[0].row.position.stockUnitKey !== affected[1].row.position.stockUnitKey)) {
    throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
  }
  const origin = transfer ? "transferencia_laboratorio" : input.marketplace ? "marketplace" : input.holdId ? "pedido_laboratorio" : "ajuste_laboratorio"
  if (input.measure !== "UN") {
    const pending = await prepareAtomicMovement(scope, {
      productId: input.productId, key: input.key, digest: intentDigest, origin, actor: input.actor, measure: input.measure, legs,
      holdId: input.holdId, expectedHoldRevision: input.holdRevision,
    })
    return finishAtomicMovement(scope, pending)
  }
  const effects = []
  // Saída antes da entrada inclusive para a unicidade de um IMEI em transferência.
  const ordered = affected.sort((left, right) => left.leg.deltaBase < right.leg.deltaBase ? -1 : 1)
  for (const [index, { row, leg }] of ordered.entries()) {
    const quantity = Number(leg.deltaBase < zero ? -leg.deltaBase : leg.deltaBase)
    if (!Number.isInteger(quantity) || quantity > 2_147_483_647) throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
    const result = await applyStockMutationTx(tx as unknown as StockLedgerTx, {
      storeId, principal: null, source: row.position.kind === "SERIALIZED" ? "aparelhos" : input.marketplace ? "marketplace" : "laboratorio",
      operatorLabel: input.actor,
      atomicStock: { holdId: input.holdId, holdRevision: input.holdRevision,
        allocations: [{ positionId: leg.positionId, quantity, expectedRevision: leg.expectedRevision, originalId: leg.originalId }] },
    }, {
      produtoId: input.productId, depositoId: row.position.warehouseId,
      kind: leg.deltaBase < zero ? "saida" : "entrada", quantidade: quantity,
      origem: origin, documento: input.document ?? input.key, idempotencyKey: "atomic-fixture:" + intentDigest + ":" + index,
    })
    if (!result.ok) throw new AtomicStockError(result.code === "INSUFFICIENT_STOCK" ? "ATOMIC_INSUFFICIENT" : "ATOMIC_INVALID_COMMAND")
    effects.push(result)
  }
  const command = await tx.stockAtomicCommand.create({ data: {
    storeId, productId: input.productId, txTag: scope.txTag, kind: transfer ? "TRANSFER" : "FIXTURE_MOVE",
    key: input.key, intentDigest,
  } })
  const result = { effects }
  await tx.stockAtomicCommand.update({ where: { id: command.id }, data: { result } })
  return result
}
