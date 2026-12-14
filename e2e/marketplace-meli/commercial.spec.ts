import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "../../lib/store-defaults"

const origin = process.env.MELI_E2E_BASE_URL!
const base = "/api/marketplace/mercado-livre"
const hub = "/dashboard/marketplace"
const store = "meli-qa-commercial"
const headers = { "x-assistec-loja-id": store, Origin: origin }

test("precificação, rascunho, aprovação e reconciliação são sintéticos no HUB", async ({ page }) => {
  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json()
  const auth = await page.request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email: "manager-commercial@marketplace-qa.invalid", password: process.env.MELI_E2E_PASSWORD!, callbackUrl: origin + hub },
    headers: { "X-Auth-Return-Redirect": "1" },
  })
  expect(auth.ok()).toBe(true)
  const start = await page.request.post(base, { headers, data: { sellerId: "745008" } })
  expect(start.ok()).toBe(true)
  const authorization = new URL((await start.json()).authorizationUrl)
  const callback = new URL(authorization.searchParams.get("redirect_uri")!)
  callback.searchParams.set("state", authorization.searchParams.get("state")!)
  callback.searchParams.set("code", ["publishing", randomUUID(), authorization.searchParams.get("code_challenge")].join(":"))
  expect((await page.request.get(callback.href, { maxRedirects: 0 })).headers().location).toContain("meli=authorized")
  await page.context().addCookies([{ name: ASSISTEC_ACTIVE_STORE_COOKIE, value: store, url: origin }])
  await page.addInitScript((id) => localStorage.setItem("assistec-pro-loja-ativa-v1", id), store)
  await page.goto(hub)
  const panel = page.locator("#comercial-mercado-livre")
  await expect(panel.getByText("Dados sintéticos", { exact: true })).toBeVisible()
  await panel.getByLabel("Produto para precificação").selectOption("m89-e2e-product")
  await panel.getByRole("button", { name: "Simular preço" }).click()
  await expect(panel.getByText("Margem de contribuição", { exact: true })).toBeVisible()
  await panel.getByLabel("Anúncio vinculado para a proposta").selectOption("m89-e2e-link")
  await panel.getByRole("button", { name: "Salvar proposta de preço" }).click()
  await expect(panel.getByText("Proposta de preço salva para aprovação.")).toBeVisible()
  await panel.getByLabel("Pedido sintético").selectOption("820009")
  await panel.getByRole("button", { name: "Conferir valores" }).click()
  await expect(panel.getByText("Realizado no cenário simulado")).toBeVisible()

  await panel.getByRole("tab", { name: "Rascunhos de anúncios" }).click()
  await panel.getByLabel("Produto do anúncio").selectOption("m89-e2e-product")
  await expect(panel.getByLabel("Título", { exact: true })).toHaveValue("Bolsa sintética QA")
  await panel.getByLabel("Descrição", { exact: true }).fill("Descrição sintética da bolsa.")
  await panel.getByLabel("Disponibilidade solicitada").fill("6")
  await panel.getByRole("button", { name: "Validar rascunho" }).click()
  await expect(panel.getByText("Preencha o atributo obrigatório Modelo.")).toBeVisible()
  await panel.getByLabel("Modelo", { exact: true }).fill("Modelo QA")
  await panel.getByRole("button", { name: "Validar rascunho" }).click()
  await expect(panel.getByText("Disponibilidade na proposta 0 · Solicitação 6")).toBeVisible()
  await panel.getByRole("button", { name: "Salvar revisão" }).click()
  await expect(panel.getByText("Revisão do anúncio salva.")).toBeVisible()

  await panel.getByRole("tab", { name: "Propostas e auditoria" }).click()
  const item = panel.getByRole("article").filter({ hasText: "Bolsa sintética QA" })
  await item.getByRole("button", { name: "Ver histórico" }).click()
  await expect(item.getByText("Descrição sintética da bolsa.")).toBeVisible()
  await item.getByRole("button", { name: "Aprovar revisão" }).click()
  await expect(item.getByText(/Publicação · Revisão 1 · Na fila/)).toBeVisible()
  await item.getByRole("button", { name: "Reconciliar etapa" }).click()
  await expect(item.getByText(/Publicação · Revisão 1 · Checkpoint salvo/)).toBeVisible()
  await item.getByRole("button", { name: "Reconciliar etapa" }).click()
  await expect(item.getByText(/Publicação · Revisão 1 · Simulada/)).toBeVisible()
  await expect(panel.getByRole("heading", { name: "Auditoria recente" })).toBeVisible()

  const action = (data: object, requestHeaders = headers) => page.request.post(base + "/comercial", { headers: requestHeaders, data })
  expect((await action({ action: "publish" })).status()).toBe(400)
  expect((await action({ action: "overview" }, { ...headers, "x-assistec-loja-id": "meli-qa-b" })).status()).toBe(403)
  expect((await action({ action: "overview" }, { ...headers, Origin: "https://external.invalid" })).status()).toBe(400)
  for (const theme of ["light", "black"] as const) {
    await page.evaluate((value) => localStorage.setItem("omni-studio-dual-theme", value), theme)
    await page.reload()
    await expect(page.locator("html")).toHaveAttribute("data-studio-theme", theme)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(panel.getByRole("heading", { name: "Comercial do Mercado Livre" })).toBeVisible()
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(2)
  }
  const events = (await readFile(process.env.MELI_E2E_PROVIDER_EVENTS!, "utf8")).split("\n")
  expect(events).not.toContain("blocked_write")
})
