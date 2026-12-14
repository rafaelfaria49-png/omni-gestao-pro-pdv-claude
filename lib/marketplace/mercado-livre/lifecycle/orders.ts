import "server-only"
import { createHash } from "node:crypto"
import type { Prisma } from "@/generated/prisma"
import { MeliFailure } from "../errors"
import type { Claim, OrderSnapshot, ReadContext, ReturnCase } from "./contracts"
import { applyOrderStock, hasDeparted, hasShipmentEvidence, orderStockPhase } from "./stock"
import { parityStockScope } from "./runtime"
import { enqueue } from "./queue"

export function fingerprint(data: object) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex")
}

function legacyPackMembers(summary: Prisma.JsonValue) {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return null
  const pack = summary.pack
  if (!pack || typeof pack !== "object" || Array.isArray(pack)) return null
  return Array.isArray(pack.orders) && pack.orders.every((id) => typeof id === "string") ? pack.orders : null
}

const lineFields = { productId: true, variantId: true, bindingId: true, allocations: { select: { reserved: true, shipped: true, coreHoldId: true, coreLineId: true } } } as const

function orderLines(snapshot: OrderSnapshot) {
  const lines = new Map<string, {
    listingId: string; variationId: string; lineKey: string; title: string; quantity: number; unitPrice: number
  }>()
  for (const entry of snapshot.order.order_items) {
    const listingId = entry.item.id
    const variationId = entry.item.variation_id ?? ""
    const lineKey = `${listingId}:${variationId}`
    const prior = lines.get(lineKey)
    if (prior && prior.unitPrice !== entry.unit_price) throw new MeliFailure("invalid_request")
    const quantity = (prior?.quantity ?? 0) + entry.quantity
    if (quantity > 2_147_483_647) throw new MeliFailure("invalid_request")
    lines.set(lineKey, { listingId, variationId, lineKey, title: entry.item.title, quantity, unitPrice: entry.unit_price })
  }
  return [...lines.values()].sort((a, b) => a.lineKey.localeCompare(b.lineKey))
}

export async function persistOrder(tx: Prisma.TransactionClient, scope: ReadContext, snapshot: OrderSnapshot) {
  if (snapshot.order.seller.id !== scope.sellerId) throw new MeliFailure("account_mismatch")
  const core = await parityStockScope(tx, scope)
  const { order, pack, shipment } = snapshot
  const key = { ...scope, externalId: order.id }
  const current = await tx.meliLifecycleOrder.findUnique({ where: { meli_order_key: key } })
  const orderVersion = new Date(order.last_updated)
  const packVersion = pack && new Date(pack.last_updated)
  const shipmentVersion = shipment && new Date(shipment.last_updated)
  if (current && (orderVersion < current.orderVersion ||
      (current.packVersion && packVersion && packVersion < current.packVersion) ||
      (current.shipmentVersion && shipmentVersion && shipmentVersion < current.shipmentVersion))) return "older_snapshot"

  if (current?.shipmentVersion && !shipmentVersion) return "missing_shipping_review"
  if (current?.packVersion && !packVersion) return "missing_pack_review"

  const lines = orderLines(snapshot)
  const reportedPhase = orderStockPhase(snapshot)
  const previousShipment = current?.summary && typeof current.summary === "object" && !Array.isArray(current.summary) ? current.summary.shipment : null
  const previousShipping = previousShipment && typeof previousShipment === "object" && !Array.isArray(previousShipment) ? previousShipment : null
  const previousPhase = previousShipping?.phase
  const priorDispatch = previousPhase === "dispatch" || previousPhase === "dispatch_review" || previousPhase === "cancel_after_dispatch" ||
    hasDeparted(previousShipping?.status) || previousShipping?.dispatchedEvidence === true
  const phase = reportedPhase === "cancel" && priorDispatch ? "cancel_after_dispatch" : reportedPhase
  const cancelling = phase === "cancel" || phase === "cancel_after_dispatch"
  if (!cancelling && (current?.status === "cancelled" || previousPhase === "cancel" || previousPhase === "cancel_after_dispatch")) return "terminal_order_review"
  if (priorDispatch && (phase === "hold" || phase === "reserve")) return "shipment_regression_review"
  const summary = {
    total: order.total_amount, paid: order.paid_amount ?? null, currency: order.currency_id,
    payments: order.payments.map(({ id, status, transaction_amount }) => ({ id, status, amount: transaction_amount ?? null }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    pack: pack && { id: pack.id, status: pack.status },
    shipment: shipment && { id: shipment.id, status: shipment.status, phase,
      ...(phase === "hold" && !hasDeparted(shipment.status) && (priorDispatch || hasShipmentEvidence(shipment)) &&
        { dispatchedEvidence: true }) },
    cancelCode: order.cancel_detail?.code ?? null,
  }
  const digest = fingerprint({ status: order.status, summary, lines })
  if (current && digest !== current.digest &&
      +orderVersion === +current.orderVersion &&
      +(packVersion ?? 0) === +(current.packVersion ?? 0) &&
      +(shipmentVersion ?? 0) === +(current.shipmentVersion ?? 0)) {
    // Aceita uma projeção de laboratório antiga só se os demais dados ainda corresponderem ao digest original.
    const orders = legacyPackMembers(current.summary)
    const legacyDigest = summary.pack && orders && fingerprint({
      status: order.status, summary: { ...summary, pack: { ...summary.pack, orders } }, lines,
    })
    if (legacyDigest !== current.digest) return "equal_version_conflict"
  }

  const data = { digest, status: order.status, orderVersion, packVersion, shipmentVersion, summary, externalDate: new Date(order.date_created) }
  if (!current || digest !== current.digest || orderVersion > current.orderVersion ||
      +(shipmentVersion ?? 0) !== +(current.shipmentVersion ?? 0) || +(packVersion ?? 0) !== +(current.packVersion ?? 0)) {
    await tx.meliLifecycleOrder.upsert({ where: { meli_order_key: key }, create: { ...key, ...data }, update: data })
    if (!current || current.digest !== digest) await tx.meliLifecycleOrderHistory.create({
      data: { ...key, kind: "channel_snapshot", detail: { status: order.status, phase, lines: lines.map(({ lineKey, quantity }) => ({ lineKey, quantity })), ...summary } },
    })
  }

  const listings = await tx.marketplaceExternalListing.findMany({
    where: {
      storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE",
      syncState: "active", externalItemId: { in: [...new Set(lines.map((line) => line.listingId))] },
    },
    select: {
      externalItemId: true, externalVariationId: true,
      link: { select: { id: true, produtoId: true, varianteId: true, variante: { select: { ativo: true } }, produto: { select: { active: true } } } },
    },
  })
  const links = new Map(listings.map((listing) => [`${listing.externalItemId}:${listing.externalVariationId}`, listing.link]))
  const currentLines = await tx.meliLifecycleOrderItem.findMany({ where: key, select: { ...lineFields, lineKey: true, condition: true, quantity: true } })
  const previous = new Map(currentLines.map((line) => [line.lineKey, line]))
  const detail: Prisma.InputJsonObject[] = []
  for (const line of lines) {
    const lineKey = { ...key, lineKey: line.lineKey }
    const prior = previous.get(line.lineKey)
    const link = links.get(line.lineKey)
    const valid = link?.produto.active && (!link.varianteId || link.variante?.ativo)
    const target = valid ? { productId: link.produtoId, variantId: link.varianteId, bindingId: link.id }
      : { productId: null, variantId: null, bindingId: null }
    const committed = prior?.allocations.some((entry) => entry.reserved > 0 || entry.shipped > 0 || Boolean(entry.coreHoldId))
    const changed = committed && (prior?.productId !== target.productId || prior?.variantId !== target.variantId || prior?.bindingId !== target.bindingId)
    const pinned = changed && prior ? { productId: prior.productId, variantId: prior.variantId, bindingId: prior.bindingId } : target
    const stored = await tx.meliLifecycleOrderItem.upsert({
      where: { meli_line_key: lineKey }, create: { ...key, ...line, ...pinned, condition: "pending" },
      update: { ...line, ...pinned },
    })
    const condition = changed && !cancelling ? "binding_review" : await applyOrderStock(core, lineKey, stored, phase, digest)
    if (condition !== prior?.condition || changed || prior?.quantity !== line.quantity) {
      detail.push({ lineKey: line.lineKey, condition, quantity: line.quantity, productId: stored.productId, variantId: stored.variantId })
      await tx.meliLifecycleOrderItem.update({ where: { meli_line_key: lineKey }, data: { condition } })
    }
    previous.delete(line.lineKey)
  }
  for (const removed of previous.values()) {
    const lineKey = { ...key, lineKey: removed.lineKey }
    const recorded = await tx.meliLifecycleOrderItem.findUniqueOrThrow({ where: { meli_line_key: lineKey } })
    const hasReference = removed.allocations.some((entry) => entry.coreHoldId || entry.reserved || entry.shipped)
    const condition = cancelling ? await applyOrderStock(core, lineKey, recorded, phase, digest)
      : hasReference ? "removed_line_reconciliation" : "removed"
    if (removed.condition === condition) continue
    await tx.meliLifecycleOrderItem.update({ where: { meli_line_key: lineKey }, data: {
      condition, quantity: hasReference ? removed.quantity : 0,
    } })
    detail.push({ lineKey: removed.lineKey, condition })
  }
  if (detail.length) {
    await tx.meliLifecycleOrderHistory.create({ data: { ...key, kind: "processing", detail } })
    if (core) await enqueue(tx, scope, "shadow", "order-state:" + fingerprint({
      key, orderVersion, packVersion, shipmentVersion, digest, detail,
    }), {})
  }
  return undefined
}

export async function saveAfterSale(
  tx: Prisma.TransactionClient, scope: ReadContext, records: { claim: Omit<Claim, "players">; returns: ReturnCase[] }[],
) {
  for (const { claim, returns } of records) {
    const cases = [{ kind: "claim", data: claim }, ...returns.map((data) => ({ kind: "return", data }))]
    for (const { kind, data } of cases) {
      const key = { ...scope, kind, externalId: data.id }
      const latest = await tx.meliLifecycleAfterSale.findUnique({ where: { meli_after_sale_key: key } })
      const versionAt = new Date(data.last_updated)
      if (latest && latest.versionAt >= versionAt) continue
      const projection = { status: data.status, versionAt, summary: data }
      await tx.meliLifecycleAfterSale.upsert({ where: { meli_after_sale_key: key }, create: { ...key, ...projection }, update: projection })
    }
  }
}
