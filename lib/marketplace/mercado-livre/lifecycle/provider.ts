import "server-only"
import { z } from "zod"
import { communicationFailure, logFailure, parse, routeName } from "../adapter"
import { MeliFailure } from "../errors"
import { parseMeliJson } from "../meli-json"
import {
  claimSchema, itemId, numericId, ORDER_SEARCH_LIMIT, orderSchema,
  packSchema, returnsSchema, shipmentSchema, state, unsigned, userProductId,
  type OrderSearch, type OrderSnapshot,
} from "./contracts"

const api = "https://api.mercadolibre.com"
const maxBytes = 2 * 1024 * 1024
const itemResource = z.object({
  id: itemId, seller_id: numericId, status: state,
  available_quantity: unsigned.nullish(),
  user_product_id: userProductId.nullish(),
  listing_type_id: state.nullish(),
})
const userProduct = z.object({ id: userProductId, user_id: numericId, status: state.optional() })
const question = z.object({ id: numericId, seller_id: numericId, item_id: itemId, status: z.string().max(40) })
const searchOrders = z.object({
  results: z.array(z.object({ id: numericId, seller: z.object({ id: numericId }) })).max(ORDER_SEARCH_LIMIT),
  paging: z.object({ total: unsigned, offset: unsigned }),
})
const orderShipments = z.union([z.object({ id: numericId }), z.array(z.object({ id: numericId, type: z.enum(["forward", "return"]).optional() })).max(20)])
const searchClaims = z.object({
  data: z.array(z.object({ id: numericId })).max(20),
  paging: z.object({ total: unsigned }),
})

export function retryAfterSeconds(header: string | null, now = Date.now()) {
  if (!header) return 30
  const seconds = /^[0-9]+$/.test(header) ? Number(header) : (Date.parse(header) - now) / 1000
  return Number.isFinite(seconds) ? Math.min(86_400, Math.max(1, Math.ceil(seconds))) : 30
}

async function readJson(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new MeliFailure("communication_error")
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let bytes = 0
  let raw = ""
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {})
        throw new MeliFailure("communication_error")
      }
      raw += decoder.decode(chunk.value, { stream: true })
    }
    return parseMeliJson(raw + decoder.decode())
  } finally {
    reader.releaseLock()
  }
}

export class LifecycleProvider {
  constructor(private readonly token: string, private readonly seller: string) {}

  private async get<Output>(path: string, schema: z.ZodType<Output, z.ZodTypeDef, unknown>, allowMissing?: false): Promise<Output>
  private async get<Output>(path: string, schema: z.ZodType<Output, z.ZodTypeDef, unknown>, allowMissing: true): Promise<Output | null>
  private async get<Output>(path: string, schema: z.ZodType<Output, z.ZodTypeDef, unknown>, allowMissing = false) {
    const url = new URL(path, api)
    if (url.origin !== api || url.hash || url.username || url.password) throw new MeliFailure("invalid_request")
    const route = routeName(path)
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${this.token}`, "X-New-Domain": "true", "x-format-new": "true" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(7_000),
      })
      if (!response.ok) void response.body?.cancel().catch(() => {})
      if (response.status === 401) throw new MeliFailure("reconnect_required")
      if (response.status === 403) {
        logFailure({ event: "permission_denied", reason: "http_403" }, [route])
        throw new MeliFailure("insufficient_permissions")
      }
      if (response.status === 429) throw new MeliFailure("rate_limited", retryAfterSeconds(response.headers.get("Retry-After")))
      if ((response.status === 404 || response.status === 410) && allowMissing) return null
      if (!response.ok) throw communicationFailure("http", [route, `status:${response.status}`])
      const payload = await readJson(response).catch((error) => {
        throw communicationFailure("json", [route, `status:${response.status}`, error instanceof Error ? error.name : "unknown"])
      })
      return parse(schema, payload, route)
    } catch (error) {
      if (error instanceof MeliFailure) throw error
      throw communicationFailure("network", [route, error instanceof Error ? error.name : "unknown"])
    }
  }

  async order(externalId: string): Promise<OrderSnapshot> {
    const id = numericId.parse(externalId)
    const order = await this.get(`/orders/${id}`, orderSchema)
    if (order.id !== id || order.seller.id !== this.seller) throw new MeliFailure("account_mismatch")
    const packId = order.pack_id
    const shipping = await this.get('/orders/' + id + '/shipments', orderShipments, true)
    const forward = Array.isArray(shipping) ? shipping.filter((row) => row.type !== "return") : shipping ? [shipping] : []
    if (forward.length > 1 || (order.shipping?.id && forward[0] && order.shipping.id !== forward[0].id)) {
      throw new MeliFailure("account_mismatch")
    }
    const shipmentId = forward[0]?.id ?? order.shipping?.id
    const [pack, shipment] = await Promise.all([
      packId ? this.get(`/packs/${packId}`, packSchema) : null,
      shipmentId ? this.get(`/shipments/${shipmentId}`, shipmentSchema) : null,
    ])
    if ((pack && (pack.id !== packId || !pack.orders.some((member) => member.id === id))) ||
        (shipment && shipment.id !== shipmentId)) throw new MeliFailure("account_mismatch")
    return { order, pack, shipment }
  }

  async search(search: OrderSearch) {
    const seller = numericId.parse(this.seller)
    const filter = search.initial ? "order.date_created" : "order.date_last_updated"
    const query = new URLSearchParams({ seller, limit: String(ORDER_SEARCH_LIMIT), offset: String(search.offset), sort: "date_asc" })
    query.set(`${filter}.from`, search.from)
    query.set(`${filter}.to`, search.to)
    const page = await this.get(`/orders/search?${query}`, searchOrders)
    if (page.paging.offset !== search.offset || page.results.some((row) => row.seller.id !== seller)) {
      throw new MeliFailure("account_mismatch")
    }
    if (new Set(page.results.map((row) => row.id)).size !== page.results.length ||
        (page.paging.total > search.offset && !page.results.length)) throw new MeliFailure("communication_error")
    return page
  }

  async item(externalId: string) {
    const id = itemId.parse(externalId)
    const item = await this.get(`/items/${id}`, itemResource, true)
    if (item && (item.id !== id || item.seller_id !== this.seller)) throw new MeliFailure("account_mismatch")
    return item
  }

  async userProduct(externalId: string) {
    const id = userProductId.parse(externalId)
    const resource = await this.get(`/user-products/${id}`, userProduct, true)
    if (resource && (resource.id !== id || resource.user_id !== this.seller)) throw new MeliFailure("account_mismatch")
    return resource
  }

  async question(externalId: string) {
    const id = numericId.parse(externalId)
    const resource = await this.get(`/questions/${id}`, question, true)
    if (resource && (resource.id !== id || resource.seller_id !== this.seller)) throw new MeliFailure("account_mismatch")
    return resource
  }

  async claims(kind: "order" | "pack" | "shipment", resourceId: string) {
    const seller = numericId.parse(this.seller)
    const query = new URLSearchParams({
      resource: kind, resource_id: numericId.parse(resourceId),
      "players.role": "respondent", "players.user_id": seller, limit: "20",
    })
    const page = await this.get(`/post-purchase/v1/claims/search?${query}`, searchClaims)
    if (page.paging.total > 20) throw new MeliFailure("lifecycle_claims_limit")
    if (page.paging.total !== page.data.length || new Set(page.data.map(({ id }) => id)).size !== page.data.length) {
      throw new MeliFailure("communication_error")
    }
    const result = []
    for (let offset = 0; offset < page.data.length; offset += 4) {
      const batch = await Promise.all(page.data.slice(offset, offset + 4).map(async ({ id }) => {
        const claim = await this.get(`/post-purchase/v1/claims/${id}`, claimSchema)
        if (claim.id !== id || claim.resource !== kind || claim.resource_id !== resourceId ||
            !claim.players.some((player) => player.user_id === seller && player.role === "respondent" && player.type === "seller")) {
          throw new MeliFailure("account_mismatch")
        }
        const returns = await this.get(`/post-purchase/v2/claims/${id}/returns`, returnsSchema, true) ?? []
        if (returns.some((entry) => entry.claim_id && entry.claim_id !== id)) throw new MeliFailure("account_mismatch")
        const safeClaim = {
          id: claim.id, resource: claim.resource, resource_id: claim.resource_id, status: claim.status,
          stage: claim.stage, last_updated: claim.last_updated, claimed_quantity: claim.claimed_quantity,
        }
        return { claim: safeClaim, returns }
      }))
      result.push(...batch)
    }
    return result
  }
}
