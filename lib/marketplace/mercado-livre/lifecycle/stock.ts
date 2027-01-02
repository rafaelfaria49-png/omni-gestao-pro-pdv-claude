import "server-only"
import type { MeliLifecycleOrderItem, Prisma } from "@/generated/prisma"
import { changeAtomicHoldTx, commandDigest, heldRemaining, type AtomicScope } from "@/lib/estoque/position/atomic-stock"
import { moveAtomicFixtureTx } from "@/lib/estoque/position/atomic-lab"
import { MeliFailure } from "../errors"
import { returnsSchema, type OrderSnapshot, type ReadContext } from "./contracts"
import { bindingEligibility, readCanonicalAvailability, type PhysicalBinding } from "./physical-binding"
import { parityStockScope } from "./runtime"

export type LineScope = ReadContext & { externalId: string; lineKey: string }
export type StockPhase = "hold" | "reserve" | "dispatch" | "dispatch_review" | "cancel" | "cancel_after_dispatch"

export function hasDeparted(status: unknown) {
  return typeof status === "string" && ["shipped", "delivered", "not_delivered"].includes(status)
}

export function hasShipmentEvidence(shipment: OrderSnapshot["shipment"]) {
  return Boolean(shipment && (hasDeparted(shipment.status) ||
    shipment.status_history?.date_shipped || shipment.status_history?.date_delivered))
}

export function orderStockPhase({ order, shipment }: OrderSnapshot): StockPhase {
  const sent = hasShipmentEvidence(shipment)
  if (order.status === "cancelled") return sent ? "cancel_after_dispatch" : "cancel"
  if (shipment?.status === "cancelled") return sent ? "dispatch_review" : "hold"
  if (shipment && !["drop_off", "xd_drop_off", "cross_docking", "self_service"].includes(shipment.logistic_type ?? "")) {
    return sent ? "dispatch_review" : "hold"
  }
  if (sent) return order.status === "paid" ? "dispatch" : "dispatch_review"
  return order.status === "paid" ? "reserve" : "hold"
}

const zero = BigInt(0)
type Tx = AtomicScope["tx"]

export function holdAccount(scope: ReadContext) {
  return JSON.stringify([scope.sellerId, scope.appId, scope.source])
}

function actionKey(scope: LineScope, positionId: string, action: string) {
  return "meli:" + commandDigest({ scope, positionId, action })
}

export async function readOrderStock(tx: Tx, scope: LineScope) {
  const allocations = await tx.meliLifecycleAllocation.findMany({
    where: scope, orderBy: { depositoId: "asc" },
  })
  const holds = await tx.stockPositionHold.findMany({
    where: { storeId: scope.storeId, channel: "mercado_livre", accountRef: holdAccount(scope), requestRef: scope.externalId, lineRef: scope.lineKey },
  })
  return { allocations, holds }
}

export async function legacyStockDebt(tx: Tx, storeId: string, productId: string) {
  return Boolean(await tx.meliLifecycleAllocation.findFirst({
    where: { storeId, item: { productId }, coreHoldId: null, OR: [{ reserved: { gt: 0 } }, { shipped: { gt: 0 } }] },
    select: { externalId: true },
  }))
}

export async function stockReconciliationPending(tx: Tx, storeId: string, productId: string) {
  return Boolean(await tx.meliLifecycleOrderItem.findFirst({ where: { storeId, productId,
    condition: { in: ["shipment_review", "dispatch_reconciliation_required", "removed_line_reconciliation", "orphan_hold_review"] } },
    select: { lineKey: true },
  }))
}

export async function applyOrderStock(
  core: AtomicScope | null, scope: LineScope, line: MeliLifecycleOrderItem, phase: StockPhase, evidence: string,
) {
  if (!core) return scope.source === "synthetic" && !line.productId ? "unlinked" : "activation_blocked"
  const { tx } = core
  const { holds, allocations } = await readOrderStock(tx, scope)
  if (allocations.some((row) => !row.coreHoldId && (row.reserved || row.shipped))) return "legacy_stock_reconciliation"
  if (holds.length !== allocations.filter((row) => row.coreHoldId).length ||
    holds.some((hold) => !allocations.some((row) => row.coreHoldId === hold.id))) return "orphan_hold_review"
  const active = holds.filter((hold) => hold.state === "ACTIVE")
  if (phase === "cancel_after_dispatch") {
    const recordedDispatch = holds.some((hold) => hold.consumedBase > zero &&
      allocations.some((allocation) => allocation.coreHoldId === hold.id && allocation.coreLineId))
    if (active.length || !recordedDispatch) return "dispatch_reconciliation_required"
  }
  if (phase === "cancel" || phase === "cancel_after_dispatch") {
    for (const hold of active) {
      const balance = await tx.stockAtomicBalance.findFirstOrThrow({
        where: { storeId: scope.storeId, productId: hold.productId, positionId: hold.positionId },
      })
      await changeAtomicHoldTx(core, {
        kind: "RELEASE", key: actionKey(scope, hold.positionId, "cancel"),
        productId: hold.productId, positionId: hold.positionId, expectedRevision: balance.revision,
        holdId: hold.id, holdRevision: hold.revision, quantityBase: heldRemaining(hold), proof: { kind: "canceled", ref: evidence },
      })
    }
    return phase === "cancel_after_dispatch" || holds.some((hold) => hold.consumedBase > zero) ? "return_review" : "released"
  }
  if (phase === "dispatch_review") return "dispatch_reconciliation_required"
  if (phase === "hold") return "shipment_or_payment_review"
  if (!line.productId || !line.bindingId) return "unlinked"
  if (await legacyStockDebt(tx, scope.storeId, line.productId)) return "legacy_stock_reconciliation"
  if (phase === "reserve" && !active.length && await stockReconciliationPending(tx, scope.storeId, line.productId)) {
    return "stock_reconciliation_pending"
  }
  const packUnits = new Map(allocations.map((allocation) => [allocation.coreHoldId, allocation.coreUnitsPerPack]))
  if (holds.some((hold) => {
    const size = packUnits.get(hold.id)
    return !size || [hold.quantityBase, hold.consumedBase, hold.releasedBase].some((quantity) => quantity % size !== zero)
  })) return "pack_measure_conflict"
  const packTotals = (kind: "shipped" | "active") => holds.reduce((sum, hold) => {
    const size = packUnits.get(hold.id)
    const amount = kind === "shipped" ? hold.consumedBase : heldRemaining(hold)
    return size ? sum + amount / size : sum
  }, zero)
  const shipped = packTotals("shipped")
  const demand = BigInt(line.quantity)
  if (shipped > zero) return shipped === demand ? "dispatched" : "quantity_review"
  if (holds.length && !active.length) return "terminal_hold_review"
  const policy = await tx.meliLifecyclePolicy.findUnique({
    where: { meli_policy_key: { storeId: scope.storeId, sellerId: scope.sellerId, appId: scope.appId, source: scope.source } },
  })
  if (policy?.safetyMargin) return "legacy_margin_review"
  if (phase === "reserve" && policy?.paused) return active.length ? "reserved_paused" : "admission_paused"
  const bindings = await tx.meliStockPositionBinding.findMany({
    where: {
      storeId: scope.storeId, productId: line.productId, sellerId: scope.sellerId, appId: scope.appId,
      listing: { externalItemId: line.listingId, externalVariationId: line.variationId },
    },
    include: { listing: { include: { link: true } } },
    orderBy: { positionId: "asc" }, take: 101,
  })
  if (!bindings.length || bindings.length > 100) return "physical_binding_review"
  const rows = await readCanonicalAvailability(core, bindings)
  if (new Set(bindings.map((part) => part.unitsPerPack)).size !== 1) return "pack_measure_conflict"
  const candidates: { binding: PhysicalBinding; row: NonNullable<ReturnType<typeof rows.get>> }[] = []
  for (const binding of bindings) {
    const row = rows.get(binding.positionId)
    const reason = bindingEligibility(binding, row)
    if (reason || !row || binding.linkId !== line.bindingId || line.variantId !== row.position.variantId) {
      return reason ?? "binding_review"
    }
    if (policy ? !policy.depositoIds.includes(row.position.warehouseId) : !row.position.warehouse.principal) {
      return "warehouse_binding_review"
    }
    candidates.push({ binding, row })
  }
  if (!candidates.length || new Set(candidates.map(({ row }) => row.position.warehouseId)).size !== candidates.length) {
    return "warehouse_binding_review"
  }
  const heldPacks = packTotals("active")
  if (active.some((hold) => !candidates.some(({ row }) => row.positionId === hold.positionId))) return "quantity_or_position_review"
  if (active.length && heldPacks !== demand) {
    if (phase !== "reserve" || heldPacks < demand) return "quantity_or_position_review"
    let surplus = heldPacks - demand
    for (const { row, binding } of [...candidates].reverse()) {
      const hold = active.find((record) => record.positionId === row.positionId)
      if (!hold || surplus <= zero) continue
      const packs = heldRemaining(hold) / binding.unitsPerPack
      const release = packs < surplus ? packs : surplus
      await changeAtomicHoldTx(core, {
        kind: "RELEASE", key: actionKey(scope, hold.positionId, "quantity_reduced:" + evidence),
        productId: row.productId, positionId: row.positionId, expectedRevision: row.revision,
        quantityBase: release * binding.unitsPerPack, holdId: hold.id, holdRevision: hold.revision,
        proof: { kind: "quantity_reduced", ref: evidence },
      })
      surplus -= release
    }
    return "reserved"
  }
  if (phase === "dispatch") {
    if (!active.length) return "shipment_review"
    for (const hold of active) {
      const candidate = candidates.find(({ row }) => row.positionId === hold.positionId)
      if (!candidate) throw new MeliFailure("lifecycle_stock_conflict")
      const { row } = candidate
      const key = actionKey(scope, row.positionId, "dispatch")
      await moveAtomicFixtureTx(core, {
        key, productId: hold.productId, actor: "mercado_livre", measure: row.position.unit === "GRAM" ? "G" : "UN",
        marketplace: true, document: scope.externalId, holdId: hold.id, holdRevision: hold.revision,
        legs: [{ positionId: row.positionId, expectedRevision: row.revision, deltaBase: String(-heldRemaining(hold)) }],
      })
      const physical = await tx.stockPhysicalLedgerLine.findFirstOrThrow({
        where: { storeId: scope.storeId, positionId: hold.positionId, deltaBase: { lt: zero },
          atomicCommand: { txTag: core.txTag, result: { path: ["holdId"], equals: hold.id } } },
      })
      await tx.meliLifecycleAllocation.update({ where: { coreHoldId: hold.id }, data: {
        coreLineId: physical.id,
      } })
    }
    return "dispatched"
  }
  if (active.length) return "reserved"

  const plan = candidates.map(({ binding, row }) => ({ row, unitsPerPack: binding.unitsPerPack,
    maxPacks: row.availableBase / binding.unitsPerPack }))
  if (plan.reduce((sum, entry) => sum + entry.maxPacks, zero) < demand) return "insufficient_stock"
  let remaining = demand
  for (const { row, unitsPerPack, maxPacks } of plan) {
    const packs = remaining < maxPacks ? remaining : maxPacks
    if (!packs) continue
    const result = await changeAtomicHoldTx(core, {
      kind: "RESERVE", key: actionKey(scope, row.positionId, "reserve"), channel: "mercado_livre",
      accountRef: holdAccount(scope), requestRef: scope.externalId, lineRef: scope.lineKey, expiresAt: null, paymentCleared: false,
      productId: row.productId, positionId: row.positionId, expectedRevision: row.revision, quantityBase: packs * unitsPerPack,
    })
    if (!result || typeof result !== "object" || Array.isArray(result) || typeof result.holdId !== "string") {
      throw new MeliFailure("lifecycle_stock_conflict")
    }
    await tx.meliLifecycleAllocation.create({
      data: { ...scope, depositoId: row.position.warehouseId, coreHoldId: result.holdId, coreUnitsPerPack: unitsPerPack },
    })
    remaining -= packs
  }
  return "reserved"
}

export type Receipt = {
  externalId: string
  lineKey: string
  depositoId: string
  returnId: string
  evidenceId: string
  quantity: number
  condition: "resellable" | "damaged" | "ineligible"
}

export async function receivePhysicalReturn(tx: Prisma.TransactionClient, scope: ReadContext, actor: string, input: Receipt) {
  const core = await parityStockScope(tx, scope)
  if (!core || !Number.isSafeInteger(input.quantity) || input.quantity < 1 || !input.evidenceId.trim()) throw new MeliFailure("invalid_request")
  const orderKey = { ...scope, externalId: input.externalId }
  const key = { ...orderKey, evidenceId: input.evidenceId }
  const existing = await tx.meliLifecycleReceipt.findUnique({ where: { meli_receipt_key: key } })
  if (existing) {
    if (existing.lineKey === input.lineKey && existing.depositoId === input.depositoId && existing.returnId === input.returnId &&
        existing.received === input.quantity && existing.condition === input.condition) return existing
    throw new MeliFailure("invalid_request")
  }
  const lineKey = { ...orderKey, lineKey: input.lineKey }
  const allocationKey = { ...lineKey, depositoId: input.depositoId }
  const allocation = await tx.meliLifecycleAllocation.findUnique({
    where: { meli_allocation_key: allocationKey }, include: { item: true },
  })
  if (!allocation?.coreLineId || !allocation.coreHoldId || !allocation.coreUnitsPerPack || !allocation.item.productId) {
    throw new MeliFailure("invalid_request")
  }
  const [original, hold, afterSale] = await Promise.all([
    tx.stockPhysicalLedgerLine.findFirst({
      where: { storeId: scope.storeId, id: allocation.coreLineId, productId: allocation.item.productId, originalId: null,
        deltaBase: { lt: zero }, atomicCommand: { result: { path: ["holdId"], equals: allocation.coreHoldId } },
        position: { warehouseId: input.depositoId } }, include: { position: { include: { warehouse: true } } },
    }),
    tx.stockPositionHold.findFirst({
      where: { id: allocation.coreHoldId, storeId: scope.storeId, channel: "mercado_livre",
        accountRef: holdAccount(scope), requestRef: input.externalId, lineRef: input.lineKey },
    }),
    tx.meliLifecycleAfterSale.findUnique({ where: { meli_after_sale_key: { ...scope, kind: "return", externalId: input.returnId } } }),
  ])
  if (!original?.position.warehouse.ativo || hold?.positionId !== original.positionId) throw new MeliFailure("invalid_request")
  const parsed = returnsSchema.safeParse(afterSale?.summary)
  if (!parsed.success || afterSale?.status !== "delivered" || parsed.data.length !== 1) throw new MeliFailure("invalid_request")
  const returnedLines = parsed.data[0].orders.filter((row) =>
    row.order_id === input.externalId && row.item_id === allocation.item.listingId &&
    (row.variation_id ?? "") === allocation.item.variationId)
  if (returnedLines.length !== 1 || returnedLines[0].context_type === "incomplete") throw new MeliFailure("invalid_request")
  const [total, forDeposit] = await Promise.all([
    tx.meliLifecycleReceipt.aggregate({ where: { ...lineKey, returnId: input.returnId }, _sum: { received: true } }),
    tx.meliLifecycleReceipt.aggregate({ where: allocationKey, _sum: { received: true } }),
  ])
  if ((total._sum.received ?? 0) + input.quantity > returnedLines[0].return_quantity ||
      BigInt((forDeposit._sum.received ?? 0) + input.quantity) * allocation.coreUnitsPerPack > hold.consumedBase) {
    throw new MeliFailure("invalid_request")
  }
  let ledgerId: string | null = null
  let physicalLineId: string | null = null
  if (input.condition === "resellable") {
    const position = await tx.stockAtomicBalance.findFirstOrThrow({
      where: { storeId: scope.storeId, productId: original.productId, positionId: original.positionId },
    })
    await moveAtomicFixtureTx(core, {
      productId: original.productId, key: actionKey(lineKey, position.positionId, "return:" + input.evidenceId),
      measure: original.position.unit === "GRAM" ? "G" : "UN", actor, marketplace: true, document: input.externalId,
      legs: [{ positionId: position.positionId, deltaBase: String(BigInt(input.quantity) * allocation.coreUnitsPerPack),
        expectedRevision: position.revision, originalId: original.id }],
    })
    const reversal = await tx.stockPhysicalLedgerLine.findFirstOrThrow({
      where: { storeId: scope.storeId, originalId: original.id, atomicCommand: { txTag: core.txTag } },
    })
    ledgerId = reversal.movementId
    physicalLineId = reversal.id
  }
  const receipt = await tx.meliLifecycleReceipt.create({
    data: { ...allocationKey, evidenceId: input.evidenceId, returnId: input.returnId, received: input.quantity, condition: input.condition, actor, ledgerId, physicalLineId },
  })
  await tx.meliLifecycleOrderHistory.create({
    data: { ...orderKey, kind: "physical_receipt", detail: {
      lineKey: input.lineKey, returnId: input.returnId, condition: input.condition, quantity: input.quantity,
      originalPhysicalLineId: original.id, physicalLineId, ledgerId,
    } },
  })
  return receipt
}
