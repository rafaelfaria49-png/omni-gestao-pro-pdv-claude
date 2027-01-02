import { z } from "zod"
import { MELI_NUMERIC_ID_PATTERN } from "../../read-only-types"

export const numericId = z.string().regex(new RegExp(`^${MELI_NUMERIC_ID_PATTERN}$`))
export const itemId = z.string().regex(/^MLB[1-9]\d{0,18}$/)
export const userProductId = z.string().regex(/^MLBU[1-9]\d{0,18}$/)
export const state = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/)
export const unsigned = z.number().int().min(0).max(2_147_483_647)
export const amount = z.number().finite().min(0).max(100_000_000_000)
export const timestamp = z.string().datetime({ offset: true })
export const nullableId = numericId.nullish().transform((id) => id ?? null)
export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)

const topic = z.enum(["orders_v2", "items", "user_products", "questions"])
const idByTopic = {
  orders_v2: { prefix: "/orders/", id: numericId },
  items: { prefix: "/items/", id: itemId },
  user_products: { prefix: "/user-products/", id: userProductId },
  questions: { prefix: "/questions/", id: numericId },
}

export const notificationSchema = z.object({
  id: identifier.optional(),
  _id: identifier.optional(),
  application_id: numericId,
  user_id: numericId,
  resource: z.string().max(75),
  topic,
  actions: z.array(z.enum(["created", "updated", "purged"])).min(1).max(3).optional(),
  attempts: unsigned.optional(),
  sent: timestamp,
  received: timestamp.optional(),
}).superRefine((value, ctx) => {
  const { prefix, id } = idByTopic[value.topic]
  if (!value.resource.startsWith(prefix) || !id.safeParse(value.resource.slice(prefix.length)).success ||
      (value.id !== undefined && value._id !== undefined && value.id !== value._id)) {
    ctx.addIssue({ code: "custom", message: "Identidade de notificação inválida." })
  }
}).transform((value) => ({
  id: value.id ?? value._id ?? null,
  appId: value.application_id,
  sellerId: value.user_id,
  topic: value.topic,
  resourceId: value.resource.slice(idByTopic[value.topic].prefix.length),
  // Em reentregas, sent pode mudar. received representa a recepção original no canal.
  occurredAt: new Date(value.received ?? value.sent).toISOString(),
}))

export type Notification = z.output<typeof notificationSchema>
export const notificationJob = z.object({ topic, resourceId: z.string().max(24) }).superRefine((job, ctx) => {
  if (!idByTopic[job.topic].id.safeParse(job.resourceId).success) ctx.addIssue({ code: "custom", message: "Recurso inválido." })
})

export const ORDER_SEARCH_LIMIT = 20
export const ORDER_SEARCH_MAX_OFFSET = 980
export const orderSearch = z.object({
  initial: z.boolean(),
  from: timestamp,
  to: timestamp,
  offset: z.number().int().min(0).max(ORDER_SEARCH_MAX_OFFSET),
}).refine(({ from, to }) => Date.parse(from) < Date.parse(to) && Date.parse(to) - Date.parse(from) <= 31 * 86_400_000)
export type OrderSearch = z.infer<typeof orderSearch>

export const orderSchema = z.object({
  id: numericId,
  seller: z.object({ id: numericId }),
  status: state,
  date_created: timestamp,
  last_updated: timestamp,
  pack_id: nullableId,
  shipping: z.object({ id: nullableId }).nullish(),
  currency_id: z.string().regex(/^[A-Z]{3}$/),
  total_amount: amount,
  paid_amount: amount.nullish(),
  order_items: z.array(z.object({
    item: z.object({
      id: itemId,
      title: z.string().max(240),
      variation_id: nullableId,
    }),
    quantity: unsigned.min(1),
    unit_price: amount,
  })).min(1).max(200),
  payments: z.array(z.object({ id: numericId, status: state, transaction_amount: amount.nullish() })).max(100).default([]),
  cancel_detail: z.object({ code: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).nullish() }).nullish(),
})

export const packSchema = z.object({
  id: numericId,
  orders: z.array(z.object({ id: numericId })).min(1).max(100),
  status: state,
  last_updated: timestamp,
})
export const shipmentSchema = z.object({
  id: numericId,
  status: state,
  last_updated: timestamp,
  logistic_type: state.nullish(),
  status_history: z.object({
    date_shipped: timestamp.nullish(),
    date_delivered: timestamp.nullish(),
  }).nullish(),
})
export const claimSchema = z.object({
  id: numericId,
  resource_id: numericId,
  resource: z.enum(["order", "pack", "shipment"]),
  status: state,
  stage: state,
  last_updated: timestamp,
  claimed_quantity: unsigned.nullish(),
  players: z.array(z.object({ user_id: numericId.nullish(), role: state, type: state })).max(10),
})
const returnCase = z.object({
  id: numericId,
  claim_id: nullableId,
  status: state,
  last_updated: timestamp,
  orders: z.array(z.object({
    order_id: numericId,
    item_id: itemId.nullish(),
    variation_id: nullableId,
    context_type: z.enum(["total", "partial", "incomplete"]).nullish(),
    return_quantity: unsigned,
  })).max(100).default([]),
})
export const returnsSchema = z.union([returnCase, z.array(returnCase).max(25)]).transform((result) => Array.isArray(result) ? result : [result])

export type Order = z.output<typeof orderSchema>
export type Pack = z.output<typeof packSchema>
export type Shipment = z.output<typeof shipmentSchema>
export type Claim = z.output<typeof claimSchema>
export type ReturnCase = z.output<typeof returnCase>
export type OrderSnapshot = { order: Order; pack: Pack | null; shipment: Shipment | null }

export type ReadContext = {
  storeId: string
  sellerId: string
  appId: string
  source: "synthetic" | "official"
}
