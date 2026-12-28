import "server-only"
import type { MeliLifecycleOrderItem, Prisma } from "@/generated/prisma"
import { isSerializedDeviceProduct } from "@/lib/aparelhos/serialized-product"
import { productVariantIssue } from "@/lib/vestuario/guard-contract"
import { applyStockMutationTx } from "@/lib/estoque/stock-ledger-service"
import { MeliFailure } from "../errors"
import { returnsSchema, type OrderSnapshot, type ReadContext } from "./contracts"
import { requireSyntheticStock } from "./runtime"

export type LineScope = ReadContext & { externalId: string; lineKey: string }
type StockPhase = "hold" | "reserve" | "dispatch" | "cancel" | "cancel_after_dispatch"

export function orderStockPhase({ order, shipment }: OrderSnapshot): StockPhase {
  const sent = Boolean(shipment &&
    (["shipped", "delivered", "not_delivered"].includes(shipment.status) ||
      shipment.status_history?.date_shipped || shipment.status_history?.date_delivered))
  if (order.status === "cancelled" || shipment?.status === "cancelled") return sent ? "cancel_after_dispatch" : "cancel"
  if (shipment?.logistic_type && !["drop_off", "xd_drop_off", "cross_docking", "self_service"].includes(shipment.logistic_type)) return "hold"
  if (sent && order.status === "paid") return "dispatch"
  return order.status === "paid" ? "reserve" : "hold"
}

export async function authorizedDeposits(tx: Prisma.TransactionClient, scope: ReadContext) {
  const policy = await tx.meliLifecyclePolicy.findUnique({ where: { meli_policy_key: scope } })
  const deposits = await tx.deposito.findMany({
    where: {
      storeId: scope.storeId, ativo: true,
      ...(policy ? { id: { in: policy.depositoIds } } : { principal: true }),
    },
    orderBy: [{ principal: "desc" }, { id: "asc" }],
    select: { id: true },
  })
  return { policy, deposits: deposits.map(({ id }) => id) }
}

/** O mesmo FOR UPDATE usado pelo ledger coordena disponibilidade física e alocações no laboratório. */
export async function lockStockProducts(tx: Prisma.TransactionClient, storeId: string, productIds: string[]) {
  for (const id of [...new Set(productIds)].sort()) {
    await tx.$queryRaw`SELECT id FROM estoque_produtos WHERE id = ${id} AND "storeId" = ${storeId} FOR UPDATE`
  }
}

export async function eligibleStock(tx: Prisma.TransactionClient, storeId: string, productId: string, deposits: string[]) {
  const [physical, reserved] = await Promise.all([
    tx.produtoDeposito.findMany({
      where: { storeId, produtoId: productId, depositoId: { in: deposits } },
      select: { depositoId: true, quantidade: true },
    }),
    tx.meliLifecycleAllocation.groupBy({
      by: ["depositoId"],
      where: { storeId, depositoId: { in: deposits }, reserved: { gt: 0 }, item: { productId, variantId: null } },
      _sum: { reserved: true },
    }),
  ])
  const quantities = new Map(physical.map((row) => [row.depositoId, row.quantidade]))
  const committed = new Map(reserved.map((row) => [row.depositoId, row._sum.reserved ?? 0]))
  return deposits.map((id) => ({ id, physical: Math.max(0, quantities.get(id) ?? 0), reserved: committed.get(id) ?? 0 }))
}

export async function hasStockDrift(tx: Prisma.TransactionClient, storeId: string, productId: string, aggregate: number) {
  const physical = await tx.produtoDeposito.aggregate({
    where: { storeId, produtoId: productId }, _sum: { quantidade: true }, _min: { quantidade: true },
  })
  return (physical._min.quantidade ?? 0) < 0 || (physical._sum.quantidade ?? 0) !== aggregate
}

function ledgerKey(scope: LineScope, deposit: string, operation: string) {
  return ["meli-order", scope.storeId, scope.sellerId, scope.externalId, scope.lineKey, deposit, operation].join(":")
}

export async function applyOrderStock(
  tx: Prisma.TransactionClient, scope: LineScope, line: MeliLifecycleOrderItem, phase: StockPhase, deposits: string[],
) {
  if (scope.source !== "synthetic") return "activation_blocked"
  requireSyntheticStock(scope)
  const allocations = await tx.meliLifecycleAllocation.findMany({ where: scope, orderBy: { depositoId: "asc" } })
  const shipped = allocations.reduce((sum, row) => sum + row.shipped, 0)
  if (phase === "cancel" || phase === "cancel_after_dispatch") {
    await tx.meliLifecycleAllocation.updateMany({ where: { ...scope, reserved: { gt: 0 } }, data: { reserved: 0 } })
    return shipped || phase === "cancel_after_dispatch" ? "return_review" : "released"
  }
  if (phase === "hold") return "shipment_or_payment_review"
  if (!line.productId) return "unlinked"
  // O catálogo M02 possui identidade de variante. A base atual ainda bloqueia o saldo operacional por variante.
  if (line.variantId) return "variant_stock_blocked"
  if (shipped) return shipped === line.quantity ? "dispatched" : "quantity_review"
  const product = await tx.produto.findFirst({
    where: { id: line.productId, storeId: scope.storeId }, select: { active: true, metadata: true, stock: true, vestuarioGrade: { select: { id: true } } },
  })
  if (!product?.active) return "inactive_product"
  if (product.vestuarioGrade || productVariantIssue(product.metadata)) return "variant_stock_blocked"
  if (isSerializedDeviceProduct(product.metadata)) return "serialized_stock_blocked"
  if (await hasStockDrift(tx, scope.storeId, line.productId, product.stock)) return "stock_drift_review"
  const [binding] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM marketplace_listing_links
    WHERE id = ${line.bindingId} AND "storeId" = ${scope.storeId} AND "produtoId" = ${line.productId}
      AND "varianteId" IS NULL FOR KEY SHARE
  `
  if (!binding) return "binding_review"
  const own = new Map(allocations.map((row) => [row.depositoId, row.reserved]))
  const currentReserved = allocations.reduce((sum, row) => sum + row.reserved, 0)
  if (phase === "dispatch") {
    // Envio anterior à primeira reserva ou divergência de quantidades exige conciliação.
    if (currentReserved !== line.quantity ||
        allocations.some((row) => row.reserved > 0 && !deposits.includes(row.depositoId))) return "shipment_review"
    for (const allocation of allocations.filter((row) => row.reserved > 0)) {
      const moved = await applyStockMutationTx(tx, { storeId: scope.storeId, source: "marketplace", principal: null }, {
        kind: "saida", origem: "marketplace", produtoId: line.productId, depositoId: allocation.depositoId,
        quantidade: allocation.reserved, documento: scope.externalId, motivo: "Envio Mercado Livre",
        idempotencyKey: ledgerKey(scope, allocation.depositoId, "dispatch"),
      })
      if (!moved.ok) throw new MeliFailure("lifecycle_stock_conflict")
      await tx.meliLifecycleAllocation.update({
        where: { meli_allocation_key: { ...scope, depositoId: allocation.depositoId } },
        data: { reserved: 0, shipped: allocation.reserved, dispatchLedgerId: moved.movimentacaoId },
      })
    }
    return "dispatched"
  }

  const stock = await eligibleStock(tx, scope.storeId, line.productId, deposits)
  const available = stock.map((row) => ({
    id: row.id, quantity: Math.max(0, row.physical - row.reserved + (own.get(row.id) ?? 0)),
  }))
  if (available.reduce((sum, row) => sum + row.quantity, 0) < line.quantity) {
    // Preserva o compromisso existente, limitado à nova quantidade demandada.
    let retained = line.quantity
    for (const allocation of allocations) {
      const reserved = Math.min(retained, allocation.reserved)
      retained -= reserved
      if (reserved !== allocation.reserved) await tx.meliLifecycleAllocation.update({
        where: { meli_allocation_key: { ...scope, depositoId: allocation.depositoId } }, data: { reserved },
      })
    }
    return "insufficient_stock"
  }

  let remaining = line.quantity
  const planned = new Map<string, number>()
  for (const row of available) {
    const quantity = Math.min(row.quantity, remaining)
    planned.set(row.id, quantity)
    remaining -= quantity
  }
  for (const depositoId of new Set([...own.keys(), ...planned.keys()])) {
    const reserved = planned.get(depositoId) ?? 0
    if (reserved === (own.get(depositoId) ?? 0)) continue
    const key = { ...scope, depositoId }
    await tx.meliLifecycleAllocation.upsert({ where: { meli_allocation_key: key }, create: { ...key, reserved }, update: { reserved } })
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
  requireSyntheticStock(scope)
  const orderKey = { ...scope, externalId: input.externalId }
  await tx.$queryRaw`
    SELECT "externalId" FROM meli_lifecycle_orders
    WHERE "storeId" = ${scope.storeId} AND "sellerId" = ${scope.sellerId} AND "appId" = ${scope.appId}
      AND source = ${scope.source} AND "externalId" = ${input.externalId} FOR UPDATE
  `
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
    where: { meli_allocation_key: allocationKey }, include: { item: true, deposito: { select: { ativo: true } } },
  })
  if (!allocation?.item.productId || allocation.item.variantId || !allocation.dispatchLedgerId || !allocation.deposito.ativo) {
    throw new MeliFailure("invalid_request")
  }
  const afterSale = await tx.meliLifecycleAfterSale.findUnique({
    where: { meli_after_sale_key: { ...scope, kind: "return", externalId: input.returnId } },
  })
  const parsed = returnsSchema.safeParse(afterSale?.summary)
  if (!parsed.success || afterSale?.status !== "delivered") throw new MeliFailure("invalid_request")
  const returnedLines = parsed.data[0]?.orders.filter((row) =>
    row.order_id === input.externalId && row.item_id === allocation.item.listingId &&
    (row.variation_id ?? "") === allocation.item.variationId) ?? []
  if (returnedLines.length !== 1 || returnedLines[0].context_type === "incomplete") throw new MeliFailure("invalid_request")
  const [total, forDeposit] = await Promise.all([
    tx.meliLifecycleReceipt.aggregate({
      where: { ...lineKey, returnId: input.returnId }, _sum: { received: true },
    }),
    tx.meliLifecycleReceipt.aggregate({ where: allocationKey, _sum: { received: true } }),
  ])
  if ((total._sum.received ?? 0) + input.quantity > returnedLines[0].return_quantity ||
      (forDeposit._sum.received ?? 0) + input.quantity > allocation.shipped) throw new MeliFailure("invalid_request")

  let ledgerId: string | null = null
  if (input.condition === "resellable") {
    const result = await applyStockMutationTx(tx, { storeId: scope.storeId, source: "marketplace", principal: null, operatorLabel: actor }, {
      kind: "entrada", origem: "marketplace", produtoId: allocation.item.productId, depositoId: input.depositoId,
      quantidade: input.quantity, documento: input.externalId, motivo: "Recebimento físico Mercado Livre",
      idempotencyKey: ledgerKey(lineKey, input.depositoId, `return:${input.evidenceId}`),
    })
    if (!result.ok) throw new MeliFailure("lifecycle_stock_conflict")
    ledgerId = result.movimentacaoId
    await tx.meliLifecycleAllocation.update({
      where: { meli_allocation_key: allocationKey }, data: { restored: { increment: input.quantity } },
    })
  }
  const receipt = await tx.meliLifecycleReceipt.create({
    data: { ...allocationKey, evidenceId: input.evidenceId, returnId: input.returnId, received: input.quantity, condition: input.condition, actor, ledgerId },
  })
  await tx.meliLifecycleOrderHistory.create({
    data: { ...orderKey, kind: "physical_receipt", detail: { lineKey: input.lineKey, returnId: input.returnId, condition: input.condition, quantity: input.quantity, ledgerId } },
  })
  return receipt
}
