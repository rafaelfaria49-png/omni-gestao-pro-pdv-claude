import "server-only"
import type { NormalizedStockCommand, StockLedgerContext, StockLedgerSuccess } from "@/lib/estoque/stock-ledger-contract"
import { AtomicStockError, commandDigest, getAtomicPositions, prepareAtomicMovement, readAtomicCommand,
  type AtomicScope, type MoveLeg } from "./atomic-stock"

const zero = BigInt(0)

export function legacyAtomicIntent(context: StockLedgerContext, command: NormalizedStockCommand) {
  return commandDigest({ command, source: context.source, allocations: context.atomicStock?.allocations ?? [],
    holdId: context.atomicStock?.holdId ?? null, holdRevision: context.atomicStock?.holdRevision ?? null,
    reversalOrigin: context.atomicStock?.reversalOrigin ?? null, reversalSaleRef: context.atomicStock?.reversalSaleRef ?? null })
}

export async function replayLegacyAtomic(scope: AtomicScope, context: StockLedgerContext, command: NormalizedStockCommand) {
  if (!command.idempotencyKey) return null
  const record = await readAtomicCommand(scope, command.idempotencyKey, legacyAtomicIntent(context, command))
  if (!record) return null
  const result = record.result as { legacy?: StockLedgerSuccess }
  if (record.productId !== command.produtoId || !result.legacy?.ok) throw new AtomicStockError("ATOMIC_IDEMPOTENCY_CONFLICT")
  return { ...result.legacy, idempotente: true }
}

export async function resolveCompensationWarehouse(scope: AtomicScope, context: StockLedgerContext, command: NormalizedStockCommand) {
  if (command.depositoId || (command.kind !== "entrada" && command.origem !== "correcao_pdv") || !command.documento) return command.depositoId
  const fromOs = context.atomicStock?.reversalOrigin === "os"
  if (!fromOs && !["cancelamento_pdv","correcao_pdv","devolucao","troca_entrada"].includes(command.origem)) return null
  const saleRef = context.atomicStock?.reversalSaleRef ?? (command.origem === "devolucao"
    ? (await scope.tx.devolucaoVenda.findUnique({
      where: { storeId_localId: { storeId: scope.storeId, localId: command.documento } },
      select: { vendaLocalId: true },
    }))?.vendaLocalId
    : command.documento)
  if (!saleRef) throw new AtomicStockError("ATOMIC_REVERSAL_CONFLICT")
  const lines = await scope.tx.stockPhysicalLedgerLine.findMany({
    where: { storeId: scope.storeId, productId: command.produtoId, atomicCommandId: { not: null }, deltaBase: { lt: zero },
      movement: { documento: saleRef, origem: { in: fromOs ? ["os"] : ["pdv","correcao_pdv"] } } },
    select: { position: { select: { warehouseId: true } }, reversals: { select: { deltaBase: true } }, deltaBase: true },
  })
  const unresolved = command.kind === "saida" ? lines :
    lines.filter((line) => line.reversals.reduce((sum, entry) => sum + entry.deltaBase, zero) < -line.deltaBase)
  const warehouses = new Set(unresolved.map((line) => line.position.warehouseId))
  if (warehouses.size !== 1) throw new AtomicStockError("ATOMIC_REVERSAL_CONFLICT")
  return [...warehouses][0]
}

export async function prepareLegacyAtomic(scope: AtomicScope, context: StockLedgerContext, command: NormalizedStockCommand,
  mirror: { warehouseId: string; delta: number; stock: number; depositQuantity: number }) {
  const { tx, storeId } = scope
  const productId = command.produtoId
  const { warehouseId, delta } = mirror
  if (!command.idempotencyKey || !Number.isSafeInteger(delta) || delta === 0) throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
  const rows = await getAtomicPositions(scope, productId)
  const warehouse = rows.filter(({ position }) => position.warehouseId === warehouseId)
  if (!warehouse.length || rows.some(({ position }) => position.unit !== "UNIT")) throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
  if (rows.reduce((sum, row) => sum + row.physicalBase, zero) !== BigInt(mirror.stock) ||
    warehouse.reduce((sum, row) => sum + row.physicalBase, zero) !== BigInt(mirror.depositQuantity)) {
    throw new AtomicStockError("ATOMIC_MIRROR_DRIFT")
  }
  const allocations = context.atomicStock?.allocations
  const compensating = delta > 0 && (context.atomicStock?.reversalOrigin === "os" || ["cancelamento_pdv", "correcao_pdv", "devolucao", "troca_entrada"].includes(command.origem))
  let legs: MoveLeg[]
  if (compensating) {
    let saleRef = context.atomicStock?.reversalSaleRef ?? command.documento
    if (command.origem === "devolucao" && !context.atomicStock?.reversalSaleRef && command.documento) {
      saleRef = (await tx.devolucaoVenda.findUnique({ where: { storeId_localId: { storeId, localId: command.documento } },
        select: { vendaLocalId: true } }))?.vendaLocalId ?? null
    }
    if (!saleRef?.trim()) throw new AtomicStockError("ATOMIC_REVERSAL_CONFLICT")
    const originals = await tx.stockPhysicalLedgerLine.findMany({ where: {
      storeId, productId, atomicCommandId: { not: null }, deltaBase: { lt: zero }, originalId: null,
      positionId: { in: warehouse.map((row) => row.positionId) },
      movement: { documento: saleRef, origem: { in: context.atomicStock?.reversalOrigin === "os" ? ["os"] : ["pdv", "correcao_pdv"] } },
    }, include: { reversals: { select: { deltaBase: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
    const remainingOf = (row: typeof originals[number]) => -row.deltaBase - row.reversals.reduce((sum, line) => sum + line.deltaBase, zero)
    const eligible = originals.filter((row) => remainingOf(row) > zero)
    const originalPositions = new Set(originals.map((row) => row.positionId))
    const totalAvailable = eligible.reduce((sum, row) => sum + remainingOf(row), zero)
    if (!allocations?.length && originalPositions.size > 1 &&
      (command.origem !== "cancelamento_pdv" || BigInt(delta) !== totalAvailable)) {
      throw new AtomicStockError("ATOMIC_REVERSAL_CONFLICT")
    }
    let remaining = BigInt(delta)
    legs = []
    for (const row of originals) {
      if (remaining === zero) break
      if (allocations?.length && !allocations.some((allocation) => allocation.originalId === row.id && allocation.positionId === row.positionId)) continue
      const capacity = remainingOf(row)
      if (capacity <= zero) continue
      const allocation = allocations?.find((entry) => entry.positionId === row.positionId && entry.originalId === row.id)
      const quantity = allocation ? BigInt(allocation.quantity) : (capacity < remaining ? capacity : remaining)
      if (quantity <= zero || quantity > capacity || quantity > remaining) throw new AtomicStockError("ATOMIC_REVERSAL_CONFLICT")
      legs.push({ positionId: row.positionId, deltaBase: quantity, originalId: row.id, expectedRevision: allocation?.expectedRevision })
      remaining -= quantity
    }
    if (remaining !== zero) throw new AtomicStockError("ATOMIC_REVERSAL_CONFLICT")
  } else if (allocations?.length) {
    legs = allocations.map((allocation) => {
      const row = warehouse.find(({ positionId, position }) =>
        allocation.positionId ? allocation.positionId === positionId :
          (allocation.variantId ?? null) === position.variantId && (allocation.apparatusId ?? null) === position.apparatusId)
      if (!row || !Number.isSafeInteger(allocation.quantity) || allocation.quantity <= 0) throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
      return { positionId: row.positionId, deltaBase: BigInt(delta < 0 ? -allocation.quantity : allocation.quantity),
        expectedRevision: allocation.expectedRevision, originalId: allocation.originalId }
    })
  } else {
    if (warehouse.length !== 1 || warehouse[0].position.kind !== "SIMPLE") throw new AtomicStockError("ATOMIC_POSITION_UNPROVEN")
    legs = [{ positionId: warehouse[0].positionId, deltaBase: BigInt(delta) }]
  }
  if (legs.reduce((sum, leg) => sum + leg.deltaBase, zero) !== BigInt(delta)) throw new AtomicStockError("ATOMIC_INVALID_COMMAND")
  return prepareAtomicMovement(scope, {
    productId, key: command.idempotencyKey, digest: legacyAtomicIntent(context, command), origin: command.origem,
    actor: context.principal?.userId || context.operatorLabel || context.source, measure: "UN", legs,
    holdId: context.atomicStock?.holdId, expectedHoldRevision: context.atomicStock?.holdRevision,
    legacy: { warehouseId, delta },
  })
}
