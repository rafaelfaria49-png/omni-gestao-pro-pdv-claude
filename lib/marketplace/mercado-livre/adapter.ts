import "server-only"
import { z } from "zod"
import type { MarketplaceGrant, MarketplaceReadOnlyAdapter } from "../read-only-adapter"
import type { MarketplaceReadListing, MarketplaceReadPage, MarketplaceSeller } from "../read-only-types"
import { MELI_NUMERIC_ID_PATTERN } from "../read-only-types"
import type { MercadoLivreConfig } from "./config"
import { MeliFailure } from "./errors"
import { parseMeliJson } from "./meli-json"

const AUTHORIZATION_URL = "https://auth.mercadolivre.com.br/authorization"
const API_ORIGIN = "https://api.mercadolibre.com"
const PAGE_SIZE = 20
const TIMEOUT_MS = 5_000
export const meliNumericId = z.string().regex(new RegExp(`^${MELI_NUMERIC_ID_PATTERN}$`))
const itemId = z.string().regex(/^MLB[0-9]{1,19}$/)
const optionalText = z.string().max(500).nullish()
const money = z.number().finite().nonnegative().nullish()
const quantity = z.number().int().nonnegative().safe().nullish()
// Variação personalizada vem com `id: null`, e um atributo que não usamos pode ter texto longo.
const attributes = z.array(z.object({ id: z.string().nullish(), value_name: z.string().nullish() })).nullish()

const grantResponse = z.object({
  access_token: z.string().min(1).max(4000),
  refresh_token: z.string().min(1).max(4000),
  user_id: meliNumericId,
  expires_in: z.number().int().positive().max(48 * 3_600),
  token_type: z.string().refine((type) => type.toLowerCase() === "bearer"),
  scope: z.string().max(2000),
})

const sellerResponse = z.object({
  id: meliNumericId,
  site_id: z.string(),
  nickname: optionalText,
  status: z.object({ site_status: optionalText }).nullish(),
  tags: z.array(z.string()).nullish(),
})

const scanResponse = z.object({
  results: z.array(itemId).max(PAGE_SIZE),
  scroll_id: z.string().max(2048).nullish(),
  paging: z.object({ total: z.number().int().nonnegative().safe() }).nullish(),
})

const itemResponse = z.object({
  id: itemId,
  seller_id: meliNumericId,
  title: optionalText,
  status: z.string().min(1).max(60),
  currency_id: z.string().regex(/^[A-Z]{3}$/).nullish(),
  price: money,
  available_quantity: quantity,
  category_id: optionalText,
  secure_thumbnail: z.string().nullish(),
  attributes,
  seller_custom_field: optionalText,
  user_product_id: optionalText,
  family_id: optionalText,
  family_name: optionalText,
  pictures: z.array(z.object({ id: z.string(), secure_url: z.string().nullish(), url: z.string().nullish() })).nullish(),
  variations: z.array(z.object({
    id: meliNumericId,
    price: money,
    available_quantity: quantity,
    attributes,
    attribute_combinations: attributes,
    seller_custom_field: optionalText,
    picture_ids: z.array(z.string()).nullish(),
  })).nullish(),
})

// A documentação não diz se `status_code` continua vindo quando `attributes` só pede campos de `body`.
const bulkResponse = z.array(z.object({ status_code: z.number().int().nullish(), body: z.unknown() })).max(PAGE_SIZE)
const itemFields = Object.keys(itemResponse.shape).map((field) => `body.${field}`).join(",")

// Apps com permissões funcionais recebem, além de read e offline_access, uma URN por
// domínio (ex.: urn:ml:mktp:publish-sync:/read-only). Escrita e Mercado Pago ficam de fora.
const readOnlyScope = /^(?:read|offline_access|urn:(?:ml|global):[a-z0-9:_-]+:\/read-only)$/

// Única escrita tolerada: a da permissão "Usuários" (dados da conta), que o canal liga por padrão
// em todo app e devolve junto do `write` genérico. Este adapter não envia escrita a nenhuma rota.
const accountDefaultScopes = new Set(["info", "oauth", "users"].map((area) => `urn:global:admin:${area}:/read-write`))

// `write` só passa quando é explicado por esses padrões; com escrita em outra área, ou sozinho, é recusado.
function refusedScopes(scopes: string[]) {
  const refused = scopes.filter((scope) => scope !== "write" && !readOnlyScope.test(scope) && !accountDefaultScopes.has(scope))
  const explained = !refused.length && scopes.some((scope) => accountDefaultScopes.has(scope))
  return scopes.includes("write") && !explained ? [...refused, "write"] : refused
}

/** Regra única da concessão somente leitura, na autorização e em cada uso. Vazio = aceita. */
export function grantScopeProblems(scopes: string[]) {
  const missing = ["read", "offline_access"].filter((scope) => !scopes.includes(scope))
  return [...refusedScopes(scopes), ...missing.map((scope) => `missing:${scope}`)]
}

type FailureEvent =
  | { event: "permission_denied"; reason: "scope" | "http_403" | "unauthorized_client" }
  | { event: "communication_error"; reason: "network" | "http" | "json" | "schema" | "item_status" | "pagination" }

// Códigos de erro que podem ir ao log. O campo `error` é texto livre do provedor: fora desta lista, é omitido.
const loggableErrors = new Set([
  "bad_request", "forbidden", "internal_error", "internal_server_error", "invalid_client", "invalid_request", "invalid_scope",
  "invalid_token", "not_found", "unauthorized", "unsupported_grant_type", "validation_error",
])

// Só nomes técnicos do provedor chegam ao log: nunca token, code, state, conta ou corpo da resposta.
export function logFailure({ event, reason }: FailureEvent, details: string[]) {
  const names = details.slice(0, 30).map((name) => /^[A-Za-z0-9:/_.-]{1,80}$/.test(name) && !/\d{6}/.test(name) ? name : "[omitido]")
  console.warn(JSON.stringify({ event: `marketplace.mercado_livre.${event}`, reason, details: names }))
}

export function communicationFailure(reason: Extract<FailureEvent, { event: "communication_error" }>["reason"], details: string[]) {
  logFailure({ event: "communication_error", reason }, details)
  return new MeliFailure("communication_error")
}

/** Rota sem query e com `id` no lugar de qualquer número. */
export function routeName(path: string) {
  return path.split("?")[0].replace(/\d+/g, "id")
}

// Do campo recusado, só o caminho no nosso schema e o tipo recebido; o valor nunca é registrado.
export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, payload: unknown, route: string): T {
  const result = schema.safeParse(payload)
  if (result.success) return result.data
  throw communicationFailure("schema", [route, ...result.error.issues.slice(0, 10).map((issue) =>
    [issue.path.join(".") || "body", issue.code, ...(issue.code === "invalid_type" ? [issue.received] : [])].join(":"))])
}

function retrySeconds(value: string | null) {
  if (!value) return 30
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000)
  return Number.isFinite(seconds) ? Math.max(1, Math.min(3600, seconds)) : 30
}

function mediaUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" || url.username || url.password || url.port || !url.hostname.endsWith(".mlstatic.com")) return null
    return url.href
  } catch {
    return null
  }
}

function listingAttributes(fields: z.infer<typeof attributes>, sellerCustomField?: string | null) {
  const valueOf = (id: string) => {
    const value = fields?.find((field) => field.id === id)?.value_name?.trim()
    return value && value.length <= 500 ? value : null
  }
  return {
    sku: valueOf("SELLER_SKU"),
    sellerCustomField: sellerCustomField?.trim() || null,
    color: valueOf("COLOR") ?? valueOf("MAIN_COLOR"),
    size: valueOf("SIZE"),
    gtin: valueOf("GTIN"),
  }
}

function projectListing(item: z.infer<typeof itemResponse>): MarketplaceReadListing {
  const pictures = new Map<string, string>()
  for (const picture of item.pictures ?? []) {
    const url = mediaUrl(picture.secure_url) ?? mediaUrl(picture.url)
    if (url) pictures.set(picture.id, url)
  }
  const thumbnail = mediaUrl(item.secure_thumbnail)
  return {
    id: item.id,
    title: item.title?.trim() || item.family_name?.trim() || item.id,
    status: item.status,
    price: item.price ?? null,
    currency: item.currency_id ?? null,
    availableQuantity: item.available_quantity ?? null,
    categoryId: item.category_id ?? null,
    images: pictures.size ? Array.from(new Set(pictures.values())) : thumbnail ? [thumbnail] : [],
    ...listingAttributes(item.attributes, item.seller_custom_field),
    userProductId: item.user_product_id ?? null,
    familyId: item.family_id ?? null,
    familyName: item.family_name ?? null,
    variations: (item.variations ?? []).map((variation) => ({
      id: variation.id,
      price: variation.price ?? null,
      availableQuantity: variation.available_quantity ?? null,
      ...listingAttributes([...(variation.attributes ?? []), ...(variation.attribute_combinations ?? [])], variation.seller_custom_field),
      images: (variation.picture_ids ?? []).flatMap((id) => pictures.get(id) ?? []),
    })),
  }
}

export class MercadoLivreAdapter implements MarketplaceReadOnlyAdapter {
  readonly provider = "MERCADO_LIVRE"

  constructor(private readonly config: MercadoLivreConfig) {}

  authorizationUrl(state: string, challenge: string): string {
    const url = new URL(AUTHORIZATION_URL)
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString()
    return url.href
  }

  exchangeCode(code: string, verifier: string): Promise<MarketplaceGrant> {
    return this.token({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.config.redirectUri,
      code_verifier: verifier,
    })
  }

  refresh(refreshToken: string): Promise<MarketplaceGrant> {
    return this.token({ grant_type: "refresh_token", refresh_token: refreshToken })
  }

  async identifySeller(accessToken: string): Promise<MarketplaceSeller> {
    const seller = parse(sellerResponse, await this.request("/users/me", { accessToken }), "/users/me")
    if (seller.site_id !== "MLB") throw new MeliFailure("account_mismatch")
    return {
      id: seller.id,
      nickname: seller.nickname ?? null,
      siteStatus: seller.status?.site_status ?? null,
      testAccount: seller.tags?.includes("test_user") ?? false,
    }
  }

  async listAds(accessToken: string, sellerId: string, cursor?: string): Promise<MarketplaceReadPage> {
    if (!meliNumericId.safeParse(sellerId).success) throw new MeliFailure("account_mismatch")
    const search = new URLSearchParams({ search_type: "scan", limit: String(PAGE_SIZE) })
    if (cursor) search.set("scroll_id", cursor)
    const page = parse(scanResponse, await this.request(`/users/${sellerId}/items/search?${search}`, {
      accessToken,
      pagination: Boolean(cursor),
    }), "/users/id/items/search")
    const total = page.paging ? { total: page.paging.total } : {}
    if (!page.results.length) return { listings: [], nextCursor: null, unavailable: 0, ...total }
    if (new Set(page.results).size !== page.results.length) throw communicationFailure("pagination", ["repeated_item"])
    // Sem `scroll_id`, esta é a última página. Só vale com o total informado, que a importação confere
    // no fim; na primeira página, o total também precisa caber nela.
    if (!page.scroll_id && (!page.paging || (!cursor && page.paging.total > page.results.length))) {
      throw communicationFailure("pagination", ["missing_scroll", page.paging ? "total_above_page" : "missing_total"])
    }
    // Sem `include_attributes=all`, o canal omite `attributes` das variações, onde ficam SKU e GTIN.
    const lookup = new URLSearchParams({ ids: page.results.join(","), attributes: itemFields, include_attributes: "all" })
    const batch = parse(bulkResponse, await this.request(`/items/bulk?${lookup}`, { accessToken }), "/items/bulk")
    if (batch.length !== page.results.length) throw communicationFailure("item_status", ["missing_item"])
    const items = new Map<string, MarketplaceReadListing>()
    for (const entry of batch) {
      // Sem status, só vale como sucesso se o corpo for um anúncio completo deste vendedor, conferido abaixo.
      const status = entry.status_code ?? 200
      if (status === 404 || status === 410) continue
      if (status === 401) throw new MeliFailure("reconnect_required")
      if (status === 403) throw new MeliFailure("insufficient_permissions")
      if (status === 429) throw new MeliFailure("rate_limited", 30)
      if (status !== 200) throw communicationFailure("item_status", [`status:${status}`])
      const item = parse(itemResponse, entry.body, "/items/bulk")
      if (item.seller_id !== sellerId || !page.results.includes(item.id) || items.has(item.id)) {
        throw new MeliFailure("account_mismatch")
      }
      items.set(item.id, projectListing(item))
    }
    const listings = page.results.flatMap((id) => items.get(id) ?? [])
    return { listings, nextCursor: page.scroll_id || null, unavailable: page.results.length - listings.length, ...total }
  }

  private async token(params: Record<string, string>): Promise<MarketplaceGrant> {
    const body = new URLSearchParams({ ...params, client_id: this.config.clientId, client_secret: this.config.clientSecret })
    const grant = parse(grantResponse, await this.request("/oauth/token", { body }), "/oauth/token")
    const scopes = [...new Set(grant.scope.split(/\s+/).filter(Boolean))].sort()
    const problems = grantScopeProblems(scopes)
    if (problems.length) {
      logFailure({ event: "permission_denied", reason: "scope" }, problems)
      throw new MeliFailure("insufficient_permissions")
    }
    return {
      accessToken: grant.access_token,
      refreshToken: grant.refresh_token,
      sellerId: grant.user_id,
      expiresAt: Date.now() + grant.expires_in * 1000,
      scopes,
    }
  }

  private async request(
    path: string,
    { body, accessToken, pagination }: { body?: URLSearchParams; accessToken?: string; pagination?: boolean },
  ): Promise<unknown> {
    let response: Response
    let raw: string
    try {
      response = await fetch(new URL(path, API_ORIGIN), {
        method: body ? "POST" : "GET",
        headers: {
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      raw = await response.text()
    } catch (error) {
      throw communicationFailure("network", [routeName(path), error instanceof Error ? error.name : "unknown"])
    }

    if (response.status === 429) throw new MeliFailure("rate_limited", retrySeconds(response.headers.get("Retry-After")))
    if (response.status === 401) throw new MeliFailure("reconnect_required")
    if (response.status === 403) {
      const code = /"(?:code|error)"\s*:\s*"([A-Za-z_]{1,60})"/.exec(raw)?.[1]
      logFailure({ event: "permission_denied", reason: "http_403" }, [routeName(path), ...(code ? [code] : [])])
      throw new MeliFailure("insufficient_permissions")
    }
    if (response.status === 400 && pagination) throw new MeliFailure("invalid_cursor")
    let payload: unknown
    try {
      payload = parseMeliJson(raw)
    } catch (error) {
      const repeated = /^Duplicate JSON object key: ([a-z_]{1,40})$/.exec(error instanceof Error ? error.message : "")?.[1]
      throw communicationFailure("json", [routeName(path), `status:${response.status}`, ...(repeated ? [`repeated_key:${repeated}`] : [])])
    }
    if (!response.ok) {
      const error = z.object({ error: z.string() }).safeParse(payload)
      if (error.success && error.data.error === "invalid_grant") throw new MeliFailure("reconnect_required")
      if (error.success && error.data.error === "unauthorized_client") {
        logFailure({ event: "permission_denied", reason: "unauthorized_client" }, [])
        throw new MeliFailure("insufficient_permissions")
      }
      throw communicationFailure("http", [routeName(path), `status:${response.status}`, ...(error.success ? [loggableErrors.has(error.data.error) ? error.data.error : "[omitido]"] : [])])
    }
    return payload
  }
}
