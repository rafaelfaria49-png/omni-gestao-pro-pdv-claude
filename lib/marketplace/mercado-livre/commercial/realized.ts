import "server-only"
import type { Prisma } from "@/generated/prisma"
import { decimalToUnits, lineTotalCents, PRICE_SCALE } from "@/lib/vestuario/money"
import type { SyntheticScope } from "./contracts"
import { catalogCost, estimateFixture, fixtureVersion, freightFromProvider, margin } from "./pricing"

type FinancialEvent = { key: string; type: "cancellation" | "return" | "adjustment"; refund: number; feeCredit: number; costReversal: number; expense: number }

export function applyFinancialEvents(
  initial: Parameters<typeof margin>[0],
  events: FinancialEvent[],
) {
  const seen = new Map<string, string>()
  const value = { ...initial }
  for (const event of events) {
    const canonical = JSON.stringify([event.type, event.refund, event.feeCredit, event.costReversal, event.expense])
    if (seen.has(event.key)) {
      if (seen.get(event.key) !== canonical) throw new Error("financial_event_conflict")
      continue
    }
    if (![event.refund, event.feeCredit, event.costReversal, event.expense].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      event.refund > value.revenue || event.feeCredit > value.saleFee || event.costReversal > value.productCost) {
      throw new Error("financial_adjustment_out_of_bounds")
    }
    seen.set(event.key, canonical)
    value.revenue -= event.refund
    value.saleFee -= event.feeCredit
    value.productCost -= event.costReversal
    value.otherVariable += event.expense
  }
  return margin(value)
}

export function allocateFreight(total: number, revenue: number[]) {
  const sum = revenue.reduce((value, line) => value + BigInt(line), BigInt(0))
  if (sum === BigInt(0)) return null
  // Diferencia pisos cumulativos para distribuir todos os centavos em ordem estável.
  let prefix = BigInt(0)
  let previous = 0
  return revenue.map((line) => {
    prefix += BigInt(line)
    const current = Number(BigInt(total) * prefix / sum)
    const result = current - previous
    previous = current
    return result
  })
}

export async function realized(tx: Prisma.TransactionClient, scope: SyntheticScope, id: string) {
  const order = await tx.meliLifecycleOrder.findUnique({
    where: { meli_order_key: { ...scope, externalId: id } },
    select: {
      status: true, externalDate: true, orderVersion: true, summary: true, items: {
        where: { quantity: { gt: 0 } }, orderBy: { lineKey: "asc" },
        select: {
          lineKey: true, title: true, quantity: true, unitPrice: true, productId: true, variantId: true,
          product: { select: { active: true, precoCusto: true, vestuarioGrade: { select: { id: true } } } },
          variant: { select: { ativo: true, custoMicros: true } },
          allocations: { select: { receipts: { select: { evidenceId: true, received: true, condition: true } } } },
        },
      },
    },
  })
  if (!order) return null
  const meta = order.summary && typeof order.summary === "object" && !Array.isArray(order.summary) ? order.summary : {}
  const ground = { orderId: id, date: order.externalDate, version: order.orderVersion, status: order.status,
    provenance: "synthetic_realized" as const, fixtureVersion, settlement: "pending_mercado_pago" as const }
  const pending = (reason: string) => ({ ...ground, reason, rows: [] })
  if (meta.currency !== "BRL" || !order.items.length || order.items.length > 100) return pending("currency_or_lines")
  if (!["paid", "cancelled"].includes(order.status)) return pending("payment_not_observed")
  const shot = meta.shipment && typeof meta.shipment === "object" && !Array.isArray(meta.shipment) ? meta.shipment : null
  const dispatched = shot?.phase === "dispatch" || shot?.phase === "cancel_after_dispatch"
  // Um pack pode compartilhar o frete com outro pedido do mesmo vendedor.
  if (meta.pack && dispatched) return pending("shared_shipping_allocation")
  const sellerFreight = dispatched ? freightFromProvider({
    gross_amount: 9.25, senders: [{ user_id: scope.sellerId, cost: 4.15 }],
  }, scope.sellerId) : 0
  if (sellerFreight === null) return pending("seller_freight_missing")
  const lines = []
  for (const line of order.items) {
    const cost = line.product?.active && (!line.product.vestuarioGrade || line.variant?.ativo)
      ? catalogCost(line.product.precoCusto, line.variant) : null
    if (!cost || line.quantity > 10_000 || line.unitPrice.isNegative() || line.unitPrice.gt(1_000_000)) return pending("catalog_cost_missing")
    const unit = decimalToUnits(line.unitPrice.toFixed(4), PRICE_SCALE)
    const revenue = lineTotalCents(line.quantity, unit)
    const productCost = lineTotalCents(line.quantity, cost.amount)
    lines.push({ line, cost, unit, revenue, productCost })
  }
  const shares = sellerFreight > 0 ? allocateFreight(sellerFreight, lines.map(({ revenue }) => revenue)) : null
  if (sellerFreight > 0 && !shares) return pending("seller_freight_missing")
  const rows = []
  for (const [index, { line, cost, unit, revenue, productCost }] of lines.entries()) {
    // O provedor simulado entrega a tarifa efetivamente observada no cenário, diferente da cotação.
    const perUnitFee = Math.round(unit * 1_236 / 10_000)
    const saleFee = lineTotalCents(line.quantity, perUnitFee)
    const initial = { revenue, productCost, saleFee, listingFee: 0, sellerFreight: shares?.[index] ?? 0, otherVariable: 0, overhead: 0 }
    const adjustments: FinancialEvent[] = []
    if (order.status === "cancelled") {
      adjustments.push({ key: "cancel:" + id, type: "cancellation", refund: revenue, feeCredit: saleFee,
        costReversal: shot?.phase === "cancel_after_dispatch" ? 0 : productCost, expense: 0 })
    }
    let returned = 0
    for (const receipt of line.allocations.flatMap(({ receipts }) => receipts)) {
      returned += receipt.received
      if (returned > line.quantity) return pending("return_quantity_review")
      const reversal = receipt.condition === "resellable" ? cost.amount * receipt.received : 0
      adjustments.push({ key: receipt.evidenceId, type: "return", refund: order.status === "cancelled" ? 0 : unit * receipt.received,
        feeCredit: order.status === "cancelled" ? 0 : perUnitFee * receipt.received,
        costReversal: order.status !== "cancelled" || shot?.phase === "cancel_after_dispatch" ? reversal : 0, expense: 0 })
    }
    if (returned > 0) adjustments.push({ key: "return-handling:" + line.lineKey, type: "adjustment", refund: 0,
      feeCredit: 0, costReversal: 0, expense: 120 })
    const estimatedUnit = estimateFixture({
      productId: line.productId!, variantId: line.variantId, category: line.variantId ? "QA_VESTUARIO" : "QA_ACESSORIOS",
      listingType: "gold_special", logistics: "drop_off", price: unit, sellerFreight: 0, overhead: 0, otherVariable: 0, minimumMargin: 0,
    }, cost.amount)
    const estimated = margin({ ...initial, saleFee: lineTotalCents(line.quantity, estimatedUnit.saleFee) })
    rows.push({ lineKey: line.lineKey, title: line.title, variantId: line.variantId, costSource: cost.source,
      adjustments, estimated, realized: applyFinancialEvents(initial, adjustments) })
  }
  return { ...ground, reason: null, rows, costBasis: "catalog_reference_now" }
}
