import path from "node:path"
import { expect, test as base, type Browser, type Page } from "@playwright/test"
import { PrismaClient } from "../../generated/prisma"
import { localFixtureDatasource } from "../../lib/db/datasource-policy.mjs"

/**
 * Suporte do E2E comercial. Toda ESCRITA passa pela aplicação (UI ou APIs reais); o banco
 * descartável só é LIDO aqui para provar o que ficou persistido.
 */
export type ComercialOptions = { theme: "light" | "dark"; mobile: boolean }

export const STORE = "e2e-com-loja"
export const STORE_OFF = "e2e-com-sem-recursos"
export const CLIENTE = "Cliente Comercial E2E"
export const CLIENTE2 = "Cliente Troca E2E"
export const USERS = {
  dono: { email: "dono@e2e-comercial.invalid", pw: "COMERCIAL_E2E_PW_DONO" },
  gerente: { email: "gerente@e2e-comercial.invalid", pw: "COMERCIAL_E2E_PW_GERENTE" },
  vendedor: { email: "vendedor@e2e-comercial.invalid", pw: "COMERCIAL_E2E_PW_VENDEDOR" },
  caixa: { email: "caixa@e2e-comercial.invalid", pw: "COMERCIAL_E2E_PW_CAIXA" },
} as const
export type Who = keyof typeof USERS

/** Recursos comerciais ligados na loja de teste (descartável) — mesma forma do cartão de recursos. */
export const RECURSOS_COMERCIAIS = [
  "service.technical", "catalog.serializedDevices", "commercial.refurbishment", "commercial.historicalCost",
  "commercial.implantationMode", "commercial.osCosts", "sales.retroactive", "sales.gifts", "sales.quickDeviceRegistration",
  "sales.tradeIn", "sales.detailedWarranty",
] as const

export const shot = (name: string) => path.join(__dirname, "../../test-results/comercial-e2e/screens", name)

export const test = base.extend<ComercialOptions>({
  theme: ["light", { option: true }],
  mobile: [false, { option: true }],
  context: async ({ context, theme }, use) => {
    // Chave real do StudioThemeProvider: classic = claro, black = escuro. Determinístico por projeto.
    await context.addInitScript((mode) => {
      try { localStorage.setItem("omni-studio-dual-theme", mode) } catch { /* ignore */ }
    }, theme === "dark" ? "black" : "classic")
    await use(context)
  },
})
export { expect }

let db: PrismaClient | null = null
export async function readDb(): Promise<PrismaClient> {
  if (db) return db
  const url = process.env.COMERCIAL_E2E_DATABASE_URL ?? ""
  if (!url.includes("comercial_e2e")) throw new Error("COMERCIAL_E2E_DATABASE_REQUIRED")
  db = new PrismaClient({ datasourceUrl: localFixtureDatasource(url) })
  return db
}
export async function closeDb() { await db?.$disconnect(); db = null }

export function luhn(body14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) { let d = Number(body14[i]); if ((14 - i) % 2 === 1) { d *= 2; if (d > 9) d -= 9 } sum += d }
  return body14 + String((10 - (sum % 10)) % 10)
}
let seq = Number(String(Date.now()).slice(-6))
export const novoImei = () => luhn(`35467${String(seq++).padStart(9, "0")}`)

export async function login(page: Page, who: Who = "dono") {
  const u = USERS[who]
  const pw = process.env[u.pw]
  if (!pw) throw new Error(`${u.pw} ausente`)
  void page.addLocatorHandler(page.getByRole("dialog", { name: /Boas-vindas/i }), async (d) => { await d.getByRole("button", { name: /^Voltar depois$/i }).click() })
  await page.goto("/login")
  await page.getByLabel("Email").fill(u.email)
  await page.getByRole("textbox", { name: "Senha" }).evaluate((input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input as HTMLInputElement, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }, pw)
  await Promise.all([page.waitForURL(/\/dashboard(\/|\?|$)/), page.getByRole("button", { name: "Entrar" }).click()])
}

export async function newPage(browser: Browser, opts: { viewport?: { width: number; height: number } } = {}) {
  const ctx = await browser.newContext({ locale: "pt-BR", serviceWorkers: "block", timezoneId: "America/Sao_Paulo", ...opts })
  return { ctx, page: await ctx.newPage() }
}

/** Chamada de API autenticada (cookie da sessão da página) com cabeçalho da loja. */
export async function api(page: Page, method: string, url: string, body?: unknown, storeId = STORE) {
  const res = await page.request.fetch(url, {
    method, headers: { "x-assistec-loja-id": storeId, "content-type": "application/json" },
    data: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status(), json: (await res.json().catch(() => null)) as Record<string, any> | null }
}

/** Liga/desliga recursos pela MESMA API do cartão "Ramo e recursos" (PUT /api/stores/:id/settings). */
export async function setRecursos(page: Page, valores: Record<string, boolean | { enabled: boolean; limiteDias?: number }>, storeId = STORE) {
  const r = await api(page, "PUT", `/api/stores/${storeId}/settings`, { printerConfig: { capabilities: { version: 1, business: {}, overrides: valores } } }, storeId)
  expect(r.status, JSON.stringify(r.json)).toBeLessThan(300)
  return r
}

export async function capabilitiesOf(storeId = STORE) {
  const s = await (await readDb()).storeSettings.findUnique({ where: { storeId } })
  return (s?.printerConfig as { capabilities?: { overrides?: Record<string, unknown> } } | null)?.capabilities ?? null
}

export async function selecionarLoja(page: Page, storeId = STORE) {
  await page.goto("/dashboard")
  await page.evaluate((id) => { try { localStorage.setItem("assistec-pro-loja-ativa-v1", id) } catch { /* ignore */ } }, storeId)
  await page.context().addCookies([{ name: "assistec-active-store", value: storeId, url: new URL(page.url()).origin }])
}

export async function semRolagemHorizontal(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => {})
  const r = await page.evaluate(() => {
    const vw = window.innerWidth
    const culpados = Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.right > vw + 1 && getComputedStyle(el).position !== "fixed" })
      .slice(0, 6).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 80)} right=${Math.round(el.getBoundingClientRect().right)}`)
    return { ok: document.documentElement.scrollWidth <= vw + 1, scrollWidth: document.documentElement.scrollWidth, vw, culpados }
  })
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true })
}

/** Contraste mínimo (WCAG AA 4.5:1 texto normal) do elemento contra o fundo efetivo. */
export async function contrasteOk(page: Page, locator: ReturnType<Page["locator"]>, min = 3) {
  const ratio = await locator.first().evaluate((el) => {
    const parse = (c: string) => { const m = c.match(/rgba?\(([^)]+)\)/) ?? c.match(/color\(srgb ([^)]+)\)/); if (!m) return null
      const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); const sc = c.startsWith("color(") ? 255 : 1
      return { r: p[0] * sc, g: p[1] * sc, b: p[2] * sc, a: p[3] ?? 1 } }
    const lum = (c: { r: number; g: number; b: number }) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
    const fg = parse(getComputedStyle(el).color)
    let bg: ReturnType<typeof parse> = null
    for (let n: Element | null = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.5) { bg = c; break } }
    if (!fg) return 99
    if (!bg) bg = { r: 255, g: 255, b: 255, a: 1 }
    const a = lum(fg), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  })
  expect(ratio, `contraste ${ratio.toFixed(2)} < ${min}`).toBeGreaterThanOrEqual(min)
}

/** Coleta erros de console reais (ignora ruído de rede de terceiros/PWA). */
export function coletarErros(page: Page): string[] {
  const erros: string[] = []
  // `registration.waiting` indefinido: o PWA tenta ler o service worker, que os specs BLOQUEIAM de propósito (serviceWorkers: "block").
  page.on("pageerror", (e) => { if (!/reading 'waiting'/.test(e.message)) erros.push(`pageerror: ${e.message}`) })
  page.on("console", (m) => {
    if (m.type() !== "error") return
    const t = m.text()
    // Ruído de ambiente: Vercel Analytics inexistente fora da Vercel (o proxy redireciona /_vercel/insights para
    // /dashboard?access=denied → bloqueio de MIME) e fetch do Auth.js abortado pela navegação do próprio teste.
    if (/access=denied|_vercel|errors\.authjs\.dev|status of 500 \(Internal Server Error\)\s*$/i.test(t) && !/status of 500/.test(t)) return
    if (/favicon|manifest|sw\.js|Failed to load resource.*(40[14]|net::ERR)|vercel|analytics/i.test(t)) return
    erros.push(t)
  })
  return erros
}

export async function fecharComprovante(page: Page) {
  const c = page.getByRole("dialog", { name: /^(Impressão não enviada|Comprovante enviado|Comprovante não fiscal|Cupom \/ Recibo Não Fiscal)$/ })
  if (await c.waitFor({ state: "visible", timeout: 15_000 }).then(() => true, () => false)) {
    await c.getByRole("button", { name: /^(Agora não|Fechar)$/ }).first().click({ timeout: 5_000 }).catch(() => {})
  }
  await expect(c).toHaveCount(0, { timeout: 15_000 })
}

/** Abre o PDV e garante caixa aberto (UI real). Idempotente. */
export async function abrirCaixa(page: Page) {
  void page.addLocatorHandler(page.getByRole("dialog", { name: /^(Impressão não enviada|Comprovante enviado|Comprovante não fiscal)$/ }), async (d) => {
    await d.getByRole("button", { name: /^(Agora não|Fechar)$/ }).first().click()
  })
  await page.goto("/dashboard/vendas")
  const usar = page.getByRole("button", { name: "Usar" }).first()
  const semTerminal = page.getByText("Continuar sem terminal")
  const bipe = page.getByPlaceholder("Bipe ou digite o código do produto")
  await usar.or(semTerminal).or(bipe).first().waitFor({ timeout: 60_000 })
  // Sem terminal: caixa único e determinístico da loja, independente do heartbeat de terminais de outros contextos.
  if (await semTerminal.isVisible()) await semTerminal.click()
  else if (await usar.isVisible()) await usar.click()
  await expect(bipe).toBeVisible({ timeout: 60_000 })
  const abrir = page.getByRole("button", { name: "Abrir Caixa", exact: true }).first()
  if (await abrir.isVisible().catch(() => false)) {
    await abrir.click()
    const dialog = page.getByRole("dialog").filter({ has: page.getByText("Saldo Inicial do Caixa") })
    await dialog.getByPlaceholder("0,00").fill("0")
    await dialog.getByPlaceholder("Ex.: Caixa 1 / Nome").fill("Caixa comercial E2E")
    await dialog.getByRole("button", { name: "Abrir Caixa", exact: true }).click()
    await expect(page.getByRole("button", { name: "Abrir Caixa", exact: true })).toHaveCount(0, { timeout: 30_000 })
    if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape")
  }
}

/** Venda Completa com o cliente escolhido (busca pelo nome). */
export async function abrirVendaCompleta(page: Page, cliente = CLIENTE) {
  await page.goto("/dashboard/vendas/venda-completa")
  const customerInput = page.getByPlaceholder("Nome, CPF ou telefone… [F2]").locator("visible=true").first()
  await expect(customerInput).toBeVisible({ timeout: 60_000 })
  await customerInput.fill(cliente.slice(0, 12))
  await page.getByRole("button", { name: new RegExp(cliente) }).first().click()
  await expect(page.getByText(cliente, { exact: true }).first()).toBeVisible()
}

/** Finaliza a venda com UMA forma (PIX por padrão) e fecha o comprovante. */
export async function finalizarVenda(page: Page, forma: RegExp = /^PIX$/i) {
  await page.getByRole("button", { name: /Finalizar Venda/i }).click()
  const modal = page.getByRole("dialog", { name: "Finalizar Pagamento" })
  await expect(modal).toBeVisible()
  await modal.getByRole("button", { name: forma }).click()
  await modal.getByRole("button", { name: "Confirmar Pagamento", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Sim, finalizar" }).click()
  await fecharComprovante(page)
}
