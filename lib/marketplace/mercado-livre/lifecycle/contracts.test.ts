import { afterEach, describe, expect, it, vi } from "vitest"
import { readNotification, eventKey } from "./ingress"
import { LifecycleProvider, retryAfterSeconds } from "./provider"
import { isolatedLifecycleDatabase } from "./runtime"

const orderId = "90071992547409931"
const time = "2026-12-12T11:00:00.000Z"
const app = "5503910054141466"
const hook = "https://qa.invalid/api/marketplace/mercado-livre/notificacoes"
const request = (body: string) => new Request(hook, { method: "POST", headers: { "Content-Type": "application/json" }, body })
const notice = (resource: string, sent = time) => `{"application_id":${app},"user_id":745001,"topic":"orders_v2","resource":"${resource}","received":"${time}","sent":"${sent}"}`

afterEach(() => vi.unstubAllGlobals())

describe("contratos de leitura M03–M07", () => {
  it("preserva IDs e deduplica reentregas que alteram o horário de envio", async () => {
    const a = await readNotification(request(notice("/orders/" + orderId)), Date.parse(time))
    const b = await readNotification(request(notice("/orders/" + orderId, "2026-12-12T11:10:00.000Z")), Date.parse(time))
    expect(a).toMatchObject({ appId: app, sellerId: "745001", resourceId: orderId })
    expect(eventKey(a!)).toEqual(eventKey(b!))
  })

  it.each(["//attacker.invalid/orders/17", "/orders/1/../../users/me", "/orders/1?site=MLB", "/orders/%31", "/orders/01"])(
    "recusa caminho externo ou ambíguo %s", async (resource) => {
      expect(await readNotification(request(notice(resource)), Date.parse(time))).toBeNull()
    },
  )

  it("recusa corpo ambíguo, antigo ou grande", async () => {
    expect(await readNotification(request(notice("/orders/17").replace('"user_id":', '"user_id":23,"user_id":')), Date.parse(time))).toBeNull()
    expect(await readNotification(request(notice("/orders/17")), Date.parse(time) + 48 * 3600_000)).toBeNull()
    expect(await readNotification(request(notice("/orders/17") + " ".repeat(8192)), Date.parse(time))).toBeNull()
  })

  it("consulta somente GET no host fixo e não segue redirecionamentos", async () => {
    const get = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 429, headers: { "Retry-After": "121" } }))
    vi.stubGlobal("fetch", get)
    const provider = new LifecycleProvider("fixture-token", "745001")
    await expect(provider.order(orderId)).rejects.toMatchObject({ code: "rate_limited", retryAfter: 121 })
    expect(get).toHaveBeenCalledExactlyOnceWith(new URL("https://api.mercadolibre.com/orders/" + orderId), expect.objectContaining({
      method: "GET", redirect: "error",
    }))
    await expect(provider.order("../users/me")).rejects.toThrow()
    expect(get).toHaveBeenCalledTimes(1)
    expect(retryAfterSeconds("Sat, 12 Dec 2026 11:03:00 GMT", Date.parse(time))).toBe(180)
  })

  it("recusa a projeção de outro vendedor antes de consultar pack ou envio", async () => {
    const get = vi.fn().mockResolvedValue(Response.json({
      id: orderId, seller: { id: 745002 }, status: "paid", date_created: time, last_updated: time,
      currency_id: "BRL", total_amount: 10, order_items: [{ item: { id: "MLB991", title: "QA" }, quantity: 1, unit_price: 10 }],
    }))
    vi.stubGlobal("fetch", get)
    await expect(new LifecycleProvider("fixture-token", "745001").order(orderId)).rejects.toMatchObject({ code: "account_mismatch" })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it("bloqueia datasource remoto ou de produção para o fluxo de estoque", () => {
    const database = "postgresql://fixture@127.0.0.1:57439/omni_meli_lifecycle_ci"
    const env = { DATABASE_URL: database, DIRECT_URL: database }
    expect(isolatedLifecycleDatabase(env)).toBe(true)
    expect(isolatedLifecycleDatabase({ ...env, VERCEL_ENV: "production" })).toBe(false)
    expect(isolatedLifecycleDatabase({ ...env, OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "production" })).toBe(false)
    expect(isolatedLifecycleDatabase({ ...env, DIRECT_URL: database.replace("127.0.0.1", "external.invalid") })).toBe(false)
    const hosted = database.replace("127.0.0.1", "external.invalid")
    expect(isolatedLifecycleDatabase({ DATABASE_URL: hosted, DIRECT_URL: hosted })).toBe(false)
  })
})
