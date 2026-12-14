import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "../../lib/store-defaults"

const origin = process.env.MELI_E2E_BASE_URL!
const base = "/api/marketplace/mercado-livre"
const hub = "/dashboard/marketplace"
const store = "meli-qa-lifecycle"
const seller = "745007"
const headers = { "x-assistec-loja-id": store, Origin: origin }

test("pedido, reconciliação em sombra e recuperação aparecem no HUB em desktop e mobile", async ({ page, request }) => {
  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json()
  const auth = await page.request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email: "manager-lifecycle@marketplace-qa.invalid", password: process.env.MELI_E2E_PASSWORD!, callbackUrl: origin + hub },
    headers: { "X-Auth-Return-Redirect": "1" },
  })
  expect(auth.ok()).toBe(true)
  const start = await page.request.post(base, { headers, data: { sellerId: seller } })
  expect(start.ok()).toBe(true)
  const authorization = new URL((await start.json()).authorizationUrl)
  const callback = new URL(authorization.searchParams.get("redirect_uri")!)
  callback.searchParams.set("state", authorization.searchParams.get("state")!)
  callback.searchParams.set("code", `lifecycle:${randomUUID()}:${authorization.searchParams.get("code_challenge")}`)
  const linked = await page.request.get(callback.href, { maxRedirects: 0 })
  expect(linked.headers().location).toContain("meli=authorized")

  const orderId = "90071992547409931"
  const notice = { id: randomUUID(), application_id: "99990001", topic: "orders_v2", resource: "/orders/" + orderId,
    user_id: seller, sent: new Date().toISOString() }
  for (const data of [notice, notice, { ...notice, id: randomUUID(), user_id: "745911" }]) {
    expect((await request.post(base + "/notificacoes", { data })).status()).toBe(200)
  }
  expect((await request.post(base + "/notificacoes", { data: { ...notice, resource: "https://external.invalid/orders/1" } })).status()).toBe(400)
  expect((await request.post(base + "/trabalhador", { headers })).status()).toBe(404)

  await page.context().addCookies([{ name: ASSISTEC_ACTIVE_STORE_COOKIE, value: store, url: origin }])
  await page.addInitScript((id) => localStorage.setItem("assistec-pro-loja-ativa-v1", id), store)
  await page.goto(hub)
  const panel = page.locator("#pedidos-marketplace")
  await expect(panel.getByText("Homologação oficial pendente · Dados sintéticos")).toBeVisible()
  await expect(panel.getByText("Notificação · Na fila")).toHaveCount(1)
  await panel.getByRole("button", { name: "Processar próximo" }).click()
  await expect(panel.getByRole("button", { name: "Ver pedido" })).toBeVisible()
  const detail = await page.request.post(base + "/operacao", { headers, data: { action: "detail", externalId: orderId } })
  expect(detail.status()).toBe(200)
  expect((await detail.json()).order.items[0]).toMatchObject({ condition: "unlinked", allocations: [] })
  await panel.getByRole("button", { name: "Ver pedido" }).click()
  await expect(panel.getByRole("heading", { name: `Pedido #${orderId}` })).toBeVisible()
  await expect(panel.getByText("Camiseta sintética", { exact: false })).toBeVisible()
  await expect(panel.getByText("Sem vínculo confirmado")).toBeVisible()
  const workNext = () => page.request.post(base + "/operacao", { headers, data: { action: "process" } })
  for (let index = 0; index < 3; index += 1) expect((await workNext()).ok()).toBe(true)
  await panel.getByRole("button", { name: "Atualizar painel" }).click()
  await expect(panel.getByText("Reclamação #75500 · Aberta")).toBeVisible()
  await panel.getByRole("button", { name: "Enfileirar reconciliação" }).click()
  await expect(panel.getByText("Reconciliação adicionada à fila.")).toBeVisible()
  await panel.getByRole("button", { name: "Processar próximo" }).click()
  await expect(panel.getByText("Disponibilidade · Concluído")).toBeVisible()

  for (const theme of ["light", "black"] as const) {
    await page.evaluate((mode) => localStorage.setItem("omni-studio-dual-theme", mode), theme)
    await page.reload()
    await expect(page.locator("html")).toHaveAttribute("data-studio-theme", theme)
    for (const size of [{ width: 1365, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size)
      await expect(panel.getByRole("heading", { name: "Pedidos do Mercado Livre" })).toBeVisible()
      expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(2)
    }
  }
  const events = (await readFile(process.env.MELI_E2E_PROVIDER_EVENTS!, "utf8")).split("\n")
  expect(events.filter((entry) => entry === "lifecycle_order")).toHaveLength(1)
  expect(events).not.toContain("blocked_write")
  const otherStore = await page.request.post(base + "/operacao", {
    headers: { ...headers, "x-assistec-loja-id": "meli-qa-b" }, data: { action: "overview" },
  })
  expect(otherStore.status()).toBe(403)
})
