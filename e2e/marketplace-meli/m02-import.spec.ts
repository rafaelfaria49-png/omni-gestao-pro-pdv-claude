import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { expect, test, type Locator, type Page } from "@playwright/test"
import { PrismaClient } from "../../generated/prisma"
import { ASSISTEC_LOJA_HEADER } from "../../lib/assistec-headers"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "../../lib/store-defaults"
import { localFixtureDatasource } from "../../lib/db/datasource-policy.mjs"

// M02 · importação paginada, sugestões por SKU/GTIN, variações, revisão manual e isolamento.
// Loja, usuário e vendedor (745006) exclusivos: não compartilha reservas com o spec de OAuth.
const origin = process.env.MELI_E2E_BASE_URL!
const dashboard = "/dashboard/marketplace"
const store = "meli-qa-m02"
const importsApi = "/api/marketplace/mercado-livre/importacoes"
const linksApi = "/api/marketplace/mercado-livre/vinculos"
const headers = (storeId: string) => ({ [ASSISTEC_LOJA_HEADER]: storeId, Origin: origin })
const db = new PrismaClient({ datasourceUrl: localFixtureDatasource(process.env.MELI_E2E_BOOTSTRAP_DATABASE_URL) })

test.describe.configure({ mode: "serial" })
test.afterAll(async () => db.$disconnect())

async function login(page: Page, user: string, storeId: string) {
  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json()
  const signed = await page.request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email: `${user}@marketplace-qa.invalid`, password: process.env.MELI_E2E_PASSWORD!, callbackUrl: origin + dashboard },
    headers: { "X-Auth-Return-Redirect": "1" },
  })
  expect(signed.ok()).toBe(true)
  await page.context().addCookies([{ name: ASSISTEC_ACTIVE_STORE_COOKIE, value: storeId, url: origin }])
  await page.addInitScript((id) => localStorage.setItem("assistec-pro-loja-ativa-v1", id), storeId)
}

function card(panel: Locator, title: string) {
  return panel.locator("li").filter({ has: panel.page().getByRole("heading", { name: title, exact: true }) })
}

async function unexpectedProviderCalls() {
  const events = await readFile(process.env.MELI_E2E_PROVIDER_EVENTS!, "utf8")
  return events.split("\n").filter((event) => event === "unexpected").length
}

test("importa, sugere, revisa e vincula anúncios sem alterar estoque", async ({ page }, info) => {
  await login(page, "manager-m02", store)
  await page.route("https://auth.mercadolivre.com.br/authorization?**", async (route) => {
    const authorization = new URL(route.request().url())
    const callback = new URL(authorization.searchParams.get("redirect_uri")!)
    callback.searchParams.set("state", authorization.searchParams.get("state")!)
    callback.searchParams.set("code", `catalog:${randomUUID()}:${authorization.searchParams.get("code_challenge")}`)
    await route.fulfill({ status: 302, headers: { Location: callback.href } })
  })
  page.on("dialog", (dialog) => void dialog.accept())
  const before = await db.produto.findMany({ where: { storeId: { in: [store, "meli-qa-off"] } }, select: { id: true, stock: true, price: true }, orderBy: { id: "asc" } })

  await page.goto(dashboard)
  const section = page.locator("#conexoes-marketplace")
  await section.getByRole("button", { name: "Conectar Mercado Livre", exact: true }).click()
  await expect(section.getByText("Conectado e validado")).toBeVisible()

  const panel = page.getByRole("region", { name: "Importação e vínculos do Mercado Livre" })
  await expect(panel.getByText("Nenhum anúncio importado ainda.")).toBeVisible()
  await panel.getByRole("button", { name: "Importar anúncios" }).click()
  await expect(panel.getByText("Importação concluída. Estoque, preços e anúncios no Mercado Livre não foram alterados.")).toBeVisible()
  await expect(panel.getByText(/Última importação completa .* 3 anúncio\(s\) em 3 página\(s\) · 4 novo\(s\)/)).toBeVisible()

  const tenis38 = card(panel, "Tênis QA · Preto · 38")
  await expect(tenis38.getByText("Sugestão encontrada")).toBeVisible()
  await expect(tenis38.getByText("Tênis 38 interno")).toBeVisible()
  const ambiguous = card(panel, "Tênis QA · Preto · 40")
  await expect(ambiguous.getByText("Revisão manual")).toBeVisible()
  await expect(ambiguous.getByText("Mesmo EAN/GTIN")).toBeVisible()
  await expect(ambiguous.getByText("Mesmo SKU")).toBeVisible()
  await expect(card(panel, "Capinha QA").getByText("Sem correspondência")).toBeVisible()
  await panel.screenshot({ path: info.outputPath("m02-review.png") })

  await tenis38.getByRole("button", { name: "Confirmar vínculo" }).click()
  await expect(tenis38.getByText("Vinculado", { exact: true })).toBeVisible()
  await expect(tenis38.getByText(/por SKU em/)).toBeVisible()

  await ambiguous.locator("li").filter({ hasText: "Tênis 40 por EAN" }).getByRole("button", { name: "Confirmar vínculo" }).click()
  await expect(ambiguous.getByText(/Vinculado a\s*Tênis 40 por EAN/)).toBeVisible()
  await expect(ambiguous.getByText(/por EAN\/GTIN em/)).toBeVisible()

  // Revisão manual: escolhe a película para a capinha e depois confirma a sugestão da película.
  const capinha = card(panel, "Capinha QA")
  await capinha.getByRole("button", { name: "Escolher outro produto" }).click()
  await capinha.getByLabel("Escolher produto da unidade").fill("Película")
  await capinha.getByRole("button", { name: "Buscar" }).click()
  await expect(capinha.getByText("Película de outra loja")).toHaveCount(0)
  await capinha.locator("li").filter({ hasText: "Película interna" }).getByRole("button", { name: "Vincular" }).click()
  await expect(capinha.getByText(/por escolha manual em/)).toBeVisible()
  const pelicula = card(panel, "Película QA")
  await pelicula.getByRole("button", { name: "Confirmar vínculo" }).click()
  await expect(pelicula.getByText(/Vinculado a\s*Película interna/)).toBeVisible()

  await panel.getByRole("button", { name: "Vinculados", exact: true }).click()
  await expect(panel.getByRole("heading", { level: 4 })).toHaveCount(4)
  await card(panel, "Capinha QA").getByRole("button", { name: "Desfazer vínculo" }).click()
  await expect(panel.getByText("Vínculo desfeito.")).toBeVisible()
  await expect(panel.getByRole("heading", { level: 4 })).toHaveCount(3)

  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBeLessThan(390)
  await panel.screenshot({ path: info.outputPath("m02-mobile.png") })

  const links = await db.marketplaceListingLink.findMany({ where: { storeId: store }, orderBy: { produtoId: "asc" } })
  expect(links.map((link) => [link.produtoId, link.matchedBy])).toEqual([["m02-ean", "gtin"], ["m02-pelicula", "sku"], ["m02-tenis-38", "sku"]])
  const audit = await db.logsAuditoria.findMany({ where: { action: { startsWith: "marketplace.mercado_livre." }, metadata: { contains: `"storeId":"${store}"` } } })
  expect(audit.map((entry) => entry.action).sort()).toEqual([
    "marketplace.mercado_livre.authorized", "marketplace.mercado_livre.import_completed", "marketplace.mercado_livre.import_started",
    "marketplace.mercado_livre.link_confirmed", "marketplace.mercado_livre.link_confirmed", "marketplace.mercado_livre.link_confirmed",
    "marketplace.mercado_livre.link_confirmed", "marketplace.mercado_livre.link_removed", "marketplace.mercado_livre.seller_bound",
  ])
  expect(await db.produto.findMany({ where: { storeId: { in: [store, "meli-qa-off"] } }, select: { id: true, stock: true, price: true }, orderBy: { id: "asc" } })).toEqual(before)
  expect(await db.marketplaceProductLink.count({ where: { storeId: store } })).toBe(0)
  expect(await unexpectedProviderCalls()).toBe(0)
})

test("recusa outra loja, outra origem, alvo de outra loja e repetição divergente", async ({ page }) => {
  await login(page, "manager-m02", store)
  const listing = await db.marketplaceExternalListing.findFirstOrThrow({ where: { storeId: store, externalItemId: "MLB8102" } })
  const confirm = (data: Record<string, unknown>, requestHeaders: Record<string, string> = headers(store)) => page.request.post(linksApi, {
    headers: requestHeaders,
    data: { action: "confirm", externalListingId: listing.id, expectedVersion: listing.version, varianteId: null, acknowledgeExistingLinks: true, ...data },
  })
  // Sem Origin exata ou com cabeçalho de outra loja, nada é gravado.
  expect((await confirm({ produtoId: "m02-pelicula" }, { [ASSISTEC_LOJA_HEADER]: store })).status()).toBe(400)
  expect((await page.request.post(importsApi, { headers: { [ASSISTEC_LOJA_HEADER]: store }, data: { action: "start" } })).status()).toBe(400)
  expect((await page.request.post(linksApi, { headers: headers("meli-qa-b"), data: { action: "list", view: "all", q: "", page: 0 } })).status()).toBe(403)
  // Produto de outra loja não existe para esta unidade.
  const foreign = await confirm({ produtoId: "m02-outra-loja" })
  expect(foreign.status()).toBe(404)
  expect((await foreign.json()).code).toBe("product_not_found")
  const stale = await confirm({ produtoId: "m02-pelicula", expectedVersion: listing.version + 1 })
  expect((await stale.json()).code).toBe("listing_changed")
  const invalid = await page.request.post(linksApi, { headers: headers(store), data: { action: "confirm", externalListingId: listing.id } })
  expect((await invalid.json()).code).toBe("invalid_request")
  expect(await db.marketplaceListingLink.count({ where: { externalListingId: listing.id } })).toBe(0)

  const other = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true, baseURL: origin })
  try {
    const otherPage = await other.newPage()
    await login(otherPage, "manager-b", "meli-qa-b")
    const denied = await otherPage.request.post(linksApi, { headers: headers(store), data: { action: "list", view: "all", q: "", page: 0 } })
    expect(denied.status()).toBe(403)
    const own = await otherPage.request.post(linksApi, { headers: headers("meli-qa-b"), data: { action: "list", view: "all", q: "", page: 0 } })
    expect(await own.json()).toMatchObject({ total: 0, rows: [] })
  } finally {
    await other.close()
  }
})
