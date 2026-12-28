import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ReadContext } from "./contracts"

const store = "meli-qa-loja"
const seller = "745001"
const app = "5503910054141466"
const orderId = "90071992547409931"
const time = "2026-12-12T11:00:00.000Z"

const h = vi.hoisted(() => ({
  tx: { $queryRaw: vi.fn(async () => []), meliLifecycleJob: { count: vi.fn(async () => 0) } },
  transaction: vi.fn(), enqueue: vi.fn(async (..._call: unknown[]) => true), lease: vi.fn(), fail: vi.fn(),
  persistOrder: vi.fn(async (..._call: unknown[]) => undefined), receive: vi.fn(), accept: vi.fn(), route: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: h.transaction } }))
vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: async () => null }))
vi.mock("@/lib/marketplace/api-gate", () => ({ requireMarketplaceApi: async () => ({ ok: true, storeId: "meli-qa-loja", userId: "gestor" }) }))
vi.mock("../connection-service", () => ({
  reservedMercadoLivreSeller: async () => "745001",
  describeMercadoLivre: async () => ({ state: "validated", canRead: true }),
  routeMercadoLivreNotification: h.route,
  withMercadoLivreLifecycleRead: async (_config: unknown, _adapter: unknown, _store: string, _seller: string,
    read: (token: string) => Promise<unknown>, apply: (tx: unknown, result: unknown) => Promise<unknown>) => apply(h.tx, await read("fixture-token")),
}))
vi.mock("./queue", () => ({
  enqueue: h.enqueue, leaseLifecycleJob: h.lease, failLifecycleJob: h.fail, acceptNotification: h.accept, auditUnroutable: vi.fn(),
  completeLifecycleJob: async (_tx: unknown, _job: unknown, apply: () => Promise<unknown>) => apply(), replayLifecycleJob: vi.fn(),
}))
vi.mock("./orders", () => ({ persistOrder: h.persistOrder, saveAfterSale: vi.fn(), fingerprint: () => "digest" }))
vi.mock("./stock", () => ({ receivePhysicalReturn: h.receive }))
vi.mock("./shadow", () => ({ calculateShadow: vi.fn() }))

import { POST as notify } from "@/app/api/marketplace/mercado-livre/notificacoes/route"
import { POST as operate } from "@/app/api/marketplace/mercado-livre/operacao/route"
import { POST as work } from "@/app/api/marketplace/mercado-livre/trabalhador/route"
import { mercadoLivreConfig } from "../config"
import { lifecycleRuntime, orderReadRuntime } from "./runtime"
import { workLifecycleJob } from "./worker"

const origin = "https://omni-marketplace-qa.duckdns.org"
const workerKey = "k".repeat(43)
const environment = {
  VERCEL_ENV: "preview", VERCEL: "0", OMNI_DEPLOY_PLATFORM: "", OMNI_DEPLOY_ENV: "", MELI_QA_ORIGIN: origin,
  MELI_OAUTH_ENABLED: "1", MELI_OAUTH_STORE_ALLOWLIST: store, MELI_OAUTH_CLIENT_ID: app,
  MELI_OAUTH_CLIENT_SECRET: "fixture-secret", MELI_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
  MELI_OAUTH_REDIRECT_URI: origin + "/api/marketplace/mercado-livre/callback",
  MELI_QA_REAL_SELLER_ID: seller, MELI_QA_ORDER_READ_ENABLED: "1", MELI_LIFECYCLE_WORKER_KEY: workerKey,
}
const call = (action: object) => operate(new Request(origin + "/api/marketplace/mercado-livre/operacao", {
  method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "x-assistec-loja-id": store }, body: JSON.stringify(action),
}))
const order = {
  id: orderId, seller: { id: 745001 }, status: "paid", date_created: time, last_updated: time, currency_id: "BRL", total_amount: 10,
  order_items: [{ item: { id: "MLB991", title: "QA" }, quantity: 1, unit_price: 10 }],
}

beforeEach(() => {
  vi.clearAllMocks()
  h.transaction.mockImplementation(async (run: (tx: typeof h.tx) => unknown) => run(h.tx))
  for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe("consulta de pedidos reais no servidor de teste", () => {
  it.each([
    ["sem a chave própria", { MELI_QA_ORDER_READ_ENABLED: "" }],
    ["com valor parecido na chave", { MELI_QA_ORDER_READ_ENABLED: "true" }],
    ["sem o vendedor autorizado", { MELI_QA_REAL_SELLER_ID: "" }],
    ["fora do endereço de teste", { MELI_QA_ORIGIN: "https://loja.example.invalid" }],
    ["com mais de uma loja", { MELI_OAUTH_STORE_ALLOWLIST: store + ",outra" }],
    ["em produção na Vercel", { VERCEL_ENV: "production" }],
    ["na produção do servidor próprio", { VERCEL_ENV: "", VERCEL: "", OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "production" }],
    ["no servidor próprio com variáveis misturadas", { OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "production" }],
  ])("fica fechada %s", async (_case, change) => {
    for (const [name, value] of Object.entries(change)) vi.stubEnv(name, value)
    expect(orderReadRuntime()).toBeNull()
    expect(await (await call({ action: "overview" })).json()).toEqual({ enabled: false })
    expect((await call({ action: "process" })).status).toBe(403)
    expect(h.lease).not.toHaveBeenCalled()
  })

  it("abre só a tela de pedidos: notificações e worker continuam fechados", async () => {
    expect(orderReadRuntime()?.source).toBe("official")
    expect(lifecycleRuntime()).toBeNull()
    const notice = { id: "evt1", application_id: app, user_id: seller, topic: "orders_v2", resource: "/orders/" + orderId, sent: new Date().toISOString() }
    expect((await notify(new Request(origin, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(notice) }))).status).toBe(404)
    expect((await work(new Request(origin, { method: "POST", headers: { Authorization: `Bearer ${workerKey}`, "x-assistec-loja-id": store } }))).status).toBe(404)
    expect(h.route).not.toHaveBeenCalled()
    expect(h.lease).not.toHaveBeenCalled()
  })

  it.each([
    { action: "shadow" },
    { action: "policy", paused: false, depositoIds: [], safetyMargin: 0 },
    { action: "receipt", externalId: orderId, lineKey: "MLB991:", depositoId: "principal", returnId: "711", evidenceId: "conferencia",
      quantity: 1, condition: "resellable", receivedPhysically: true },
  ])("recusa a ação de laboratório $action sem tocar no banco", async (action) => {
    expect((await call(action)).status).toBe(403)
    expect(h.transaction).not.toHaveBeenCalled()
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(h.receive).not.toHaveBeenCalled()
  })

  it("enfileira a busca e a releitura de um pedido como dados oficiais", async () => {
    expect((await call({ action: "import", initial: true, from: "2026-12-01T00:00:00.000Z", to: "2026-12-12T00:00:00.000Z" })).status).toBe(200)
    expect((await call({ action: "refresh", externalId: orderId })).status).toBe(200)
    const official = { storeId: store, sellerId: seller, appId: app, source: "official" }
    expect(h.enqueue.mock.calls.map(([, scope, kind]) => [scope, kind])).toEqual([[official, "search"], [official, "order"]])
  })

  it("lê o pedido somente com GET e não consulta pós-venda; o laboratório continua consultando", async () => {
    const get = vi.fn(async (url: URL, _init?: RequestInit) => url.pathname.endsWith("/shipments") ? Response.json({}, { status: 404 }) : Response.json(order))
    vi.stubGlobal("fetch", get)
    h.lease.mockResolvedValue({ id: "job1", kind: "order", payload: { externalId: orderId } })
    expect(await (await call({ action: "process" })).json()).toEqual({ processed: true })
    expect(h.persistOrder.mock.calls[0][1]).toMatchObject({ source: "official", sellerId: seller })
    expect(h.fail).not.toHaveBeenCalled()
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(get.mock.calls.map(([url, init]) => `${init?.method} ${url.pathname}`)).toEqual([`GET /orders/${orderId}`, `GET /orders/${orderId}/shipments`])

    const laboratory: ReadContext = { storeId: store, sellerId: seller, appId: app, source: "synthetic" }
    await workLifecycleJob(mercadoLivreConfig()!, laboratory)
    expect(h.enqueue.mock.calls.map(([, , kind]) => kind)).toEqual(["after_sale"])
  })
})
