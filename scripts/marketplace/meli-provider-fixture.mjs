// Preload exclusivo do E2E. Nenhuma chamada HTTP chega às APIs do Mercado Livre.
import { createHash } from "node:crypto"
import { appendFileSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"

const evidence = process.env.MELI_E2E_PROVIDER_EVENTS
const clientId = "99990001"
if (!evidence || process.env.MELI_OAUTH_CLIENT_ID !== clientId) throw new Error("Fixture Mercado Livre fora de QA.")

Reflect.set(globalThis, Symbol.for("omni.meli.fixture-transport"), true)
const liveFetch = globalThis.fetch
const codes = new Set()
const activeRefresh = new Map()
const sellers = { classic: 745001, different: 745002, slow: 745002, expiring: 745003, revoked: 745003, limited: 745003, lost: 745003, commercial: 745004, fault: 745005, catalog: 745006, lifecycle: 745007, publishing: 745008 }
// M02: catálogo próprio do vendedor 745006 (importação, sugestões por SKU/GTIN e variações).
const catalogPages = { "": ["MLB8101", "MLB8102"], "cat-1": ["MLB8103"], "cat-2": [] }
const catalogNext = { "": "cat-1", "cat-1": "cat-2", "cat-2": null }
const catalogItems = {
  MLB8101: {
    title: "Tênis QA", price: 199.9, available_quantity: 5,
    variations: [
      { id: 811, available_quantity: 2, attributes: [{ id: "SELLER_SKU", value_name: "TEN-38-QA" }],
        attribute_combinations: [{ id: "COLOR", value_name: "Preto" }, { id: "SIZE", value_name: "38" }] },
      { id: 812, available_quantity: 3, attributes: [{ id: "SELLER_SKU", value_name: "AMB-QA" }, { id: "GTIN", value_name: "17891234567892,7891234567895" }],
        attribute_combinations: [{ id: "COLOR", value_name: "Preto" }, { id: "SIZE", value_name: "40" }] },
    ],
  },
  MLB8102: { title: "Capinha QA", price: 29.9, available_quantity: 11, attributes: [] },
  MLB8103: { title: "Película QA", price: 19.9, available_quantity: 30, attributes: [{ id: "SELLER_SKU", value_name: "PEL-QA" }] },
}
// Como no canal: `attributes` da variação (SKU, GTIN) só vem com `include_attributes=all`.
const visibleItem = (item, params) => params.get("include_attributes") === "all" ? item : {
  ...item, ...(item.variations && { variations: item.variations.map((variation) => ({ ...variation, attributes: undefined })) }),
}
const shortGrants = new Set(["expiring", "revoked", "lost"])
const grantKey = (kind) => `${clientId}:${sellers[kind]}`
let sequence = 0

function token(kind, expires = 21_600) {
  const suffix = `${kind}-${++sequence}`
  const refreshToken = `qa-refresh-${suffix}`
  // Um novo consentimento e uma renovação substituem o último refresh por app e vendedor.
  activeRefresh.set(grantKey(kind), refreshToken)
  return Response.json({
    access_token: `qa-access-${suffix}`,
    refresh_token: refreshToken,
    user_id: sellers[kind],
    expires_in: expires,
    token_type: "Bearer",
    scope: "offline_access read urn:global:admin:info:/read-only urn:global:admin:info:/read-write urn:global:admin:oauth:/read-write urn:global:admin:users:/read-write urn:ml:mktp:publish-sync:/read-only write",
  })
}

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.origin !== "https://api.mercadolibre.com") {
    if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return liveFetch(input, init)
    throw new Error("Destino de rede bloqueado no fixture Marketplace.")
  }
  const req = new Request(input, init)
  const emit = (event) => appendFileSync(evidence, event + "\n")
  if (url.pathname === "/oauth/token" && req.method === "POST") {
    const params = new URLSearchParams(await req.text())
    if (params.get("client_id") !== clientId || params.get("client_secret") !== process.env.MELI_OAUTH_CLIENT_SECRET) {
      return Response.json({ error: "invalid_client" }, { status: 401 })
    }
    if (params.get("grant_type") === "authorization_code") {
      emit("exchange")
      const [kind, nonce, challenge] = (params.get("code") ?? "").split(":")
      const verifier = params.get("code_verifier") ?? ""
      if (!nonce || !Object.hasOwn(sellers, kind) || codes.has(nonce) ||
        params.get("redirect_uri") !== process.env.MELI_OAUTH_REDIRECT_URI || !/^[\w-]{43}$/.test(verifier) ||
        createHash("sha256").update(verifier).digest("base64url") !== challenge) {
        return Response.json({ error: "invalid_grant" }, { status: 400 })
      }
      codes.add(nonce)
      if (kind === "fault" || kind === "slow") await delay(1_500)
      if (kind === "fault") {
        return Response.json({
          error: "qa-ingress-provider-error", request_code: params.get("code"), client_secret: params.get("client_secret"),
        }, { status: 503 })
      }
      return token(kind, shortGrants.has(kind) ? 1 : 21_600)
    }
    if (params.get("grant_type") === "refresh_token") {
      emit("refresh")
      const refresh = params.get("refresh_token")
      const kind = refresh?.match(/^qa-refresh-([a-z]+)-[0-9]+$/)?.[1]
      if (!kind || !Object.hasOwn(sellers, kind) || activeRefresh.get(grantKey(kind)) !== refresh) {
        return Response.json({ error: "invalid_grant" }, { status: 400 })
      }
      activeRefresh.delete(grantKey(kind))
      if (kind === "revoked") return Response.json({ error: "invalid_grant" }, { status: 400 })
      if (kind === "lost") throw new TypeError("Falha de rede sintética após o envio")
      if (kind === "expiring") {
        await delay(700)
        return token("limited")
      }
      return token(kind)
    }
    return Response.json({ error: "invalid_grant" }, { status: 400 })
  }
  const kind = req.headers.get("authorization")?.match(/^Bearer qa-access-([a-z]+)-[0-9]+$/)?.[1]
  if (!kind || !Object.hasOwn(sellers, kind)) return Response.json({ error: "invalid_token" }, { status: 401 })
  const id = sellers[kind]
  if (req.method === "GET" && url.pathname === "/users/me") {
    emit("identity")
    return Response.json({
      id, nickname: `VENDEDOR-QA-${id}`, site_id: "MLB",
      status: { site_status: "active" }, tags: kind === "commercial" ? [] : ["test_user"], email: "never-expose@example.invalid",
    })
  }
if (req.method !== "GET") {
    emit("blocked_write")
    return Response.json({ error: "write_blocked" }, { status: 405 })
  }
  if (kind === "lifecycle") {
    const time = "2026-12-12T11:15:00Z"
    const orderId = "90071992547409931"
    if (url.pathname === "/orders/search" && url.searchParams.get("seller") === String(id)) {
      emit("lifecycle_search")
      return Response.json({ paging: { total: 1, offset: 0 }, results: [{ id: orderId, seller: { id } }] })
    }
    if (url.pathname === `/orders/${orderId}`) {
      emit("lifecycle_order")
      return Response.json({
        id: orderId, seller: { id }, status: "paid", date_created: time, last_updated: time,
        pack_id: 71000, currency_id: "BRL", total_amount: 49.90, paid_amount: 49.90,
        order_items: [{ item: { id: "MLB900710", title: "Camiseta sintética" }, quantity: 2, unit_price: 24.95 }],
        payments: [{ id: 73300, status: "approved", transaction_amount: 49.90 }],
      })
    }
    if (url.pathname === `/orders/${orderId}/shipments`) return Response.json({ id: 74000 })
    if (url.pathname === "/packs/71000") {
      return Response.json({ id: 71000, orders: [{ id: orderId }], status: "released", last_updated: time })
    }
    if (url.pathname === "/shipments/74000") {
      return Response.json({ id: 74000, status: "ready_to_ship", last_updated: time, logistic_type: "drop_off" })
    }
    if (url.pathname === "/post-purchase/v1/claims/search") {
      const claim = url.searchParams.get("resource") === "order"
      return Response.json({ paging: { total: Number(claim) }, data: claim ? [{ id: 75500 }] : [] })
    }
    if (url.pathname === "/post-purchase/v1/claims/75500") {
      return Response.json({
        id: 75500, resource_id: orderId, resource: "order", status: "open", stage: "claim", last_updated: time,
        players: [{ user_id: id, role: "respondent", type: "seller" }],
      })
    }
    if (url.pathname === "/post-purchase/v2/claims/75500/returns") return Response.json({}, { status: 404 })
  }


  if (req.method === "GET" && url.pathname === `/users/${id}/items/search`) {
    emit("search")
    const scroll = url.searchParams.get("scroll_id")
    if (url.searchParams.get("search_type") !== "scan" || url.searchParams.get("limit") !== "20") {
      return Response.json({ error: "parametros_invalidos" }, { status: 400 })
    }
    if (kind === "catalog") {
      const key = scroll ?? ""
      if (!Object.hasOwn(catalogPages, key)) return Response.json({ error: "scroll_invalido" }, { status: 400 })
      return Response.json({ results: catalogPages[key], scroll_id: catalogNext[key], paging: { total: 3, limit: 20 } })
    }
    if (kind === "limited" && scroll) return Response.json({}, { status: 429, headers: { "Retry-After": "12" } })
    return Response.json({
      results: scroll === "qa-scroll-2" ? [] : [scroll ? "MLB7402" : "MLB7401"],
      scroll_id: scroll === "qa-scroll-2" ? null : scroll ? "qa-scroll-2" : "qa-scroll-1",
    })
  }
  // O `/items?ids=` foi desligado pelo canal (410): aqui ele cai em "unexpected" e reprova o E2E.
  if (req.method === "GET" && url.pathname === "/items/bulk") {
    emit("multiget")
    if (!url.searchParams.get("attributes")?.split(",").every((field) => field.startsWith("body."))) {
      return Response.json({ error: "parametros_invalidos" }, { status: 400 })
    }
    const item = url.searchParams.get("ids")
    if (kind === "catalog") {
      return Response.json((item ?? "").split(",").map((itemId) => Object.hasOwn(catalogItems, itemId) ? { id: itemId, status_code: 200, body: {
        id: itemId, seller_id: id, status: "active", currency_id: "BRL", category_id: "MLB43", ...visibleItem(catalogItems[itemId], url.searchParams),
      } } : { id: itemId, status_code: 404, body: null }))
    }
    return Response.json([{ id: item, status_code: 200, body: {
      id: item, seller_id: id, status: "active", currency_id: "BRL", price: 69.9, available_quantity: 7, category_id: "MLB42",
      attributes: [{ id: "COLOR", value_name: "Azul" }, { id: "SELLER_SKU", value_name: "SKU-QA" }],
      ...visibleItem(item === "MLB7401" ? {
        title: "Camiseta clássica QA",
        pictures: [{ id: "p1", secure_url: "https://http2.mlstatic.com/D_QA.webp" }],
        variations: [{ id: 401, available_quantity: 3, picture_ids: ["p1"],
          attributes: [{ id: "SELLER_SKU", value_name: "SKU-AZUL-M-QA" }],
          attribute_combinations: [{ id: "COLOR", value_name: "Azul" }, { id: "SIZE", value_name: "M" }],
        }],
      } : {
        title: "Camiseta User Product QA", user_product_id: "MLBU701", family_id: 701, family_name: "Camisetas QA",
      }, url.searchParams),
    } }])
  }
  emit("unexpected")
  return Response.json({ error: "unexpected_fixture_request" }, { status: 500 })
}
