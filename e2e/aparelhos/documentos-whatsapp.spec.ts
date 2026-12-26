import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test, type Browser, type Page } from "@playwright/test"
import { PrismaClient } from "../../generated/prisma"
import { localFixtureDatasource } from "../../lib/db/datasource-policy.mjs"

/**
 * OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — central de documentos no histórico de vendas, no navegador
 * real (build de produção, NextAuth real, PG descartável). A Meta é um dublê LOCAL subido pelo
 * runner (`WHATSAPP_GRAPH_BASE_URL_LOOPBACK`); o servidor do app faz as chamadas de verdade.
 * Roda depois de `aparelhos.spec.ts` e usa uma venda de aparelho feita por ele.
 */
const STORE = "e2e-apa-loja"
const CLIENTE_ID = "e2e-apa-cliente"
const CPF = "52998224725"
const TEL = "5511999990000"
// Venda do teste 04 de aparelhos.spec.ts (PDV Clássico, um aparelho com IMEI, com cliente).
function luhn(body14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) { let d = Number(body14[i]); if ((14 - i) % 2 === 1) { d *= 2; if (d > 9) d -= 9 } sum += d }
  return body14 + String((10 - (sum % 10)) % 10)
}
const IMEI_B = luhn("35467812345602")
const USERS = {
  dono: { email: "dono@e2e-aparelhos.invalid", pw: "APARELHOS_E2E_PW_DONO" },
  caixa: { email: "caixa@e2e-aparelhos.invalid", pw: "APARELHOS_E2E_PW_CAIXA" },
} as const
const shot = (name: string) => path.join(__dirname, "../../test-results/aparelhos-e2e/screens", name)

let db: PrismaClient | null = null
async function readDb(): Promise<PrismaClient> {
  if (db) return db
  const url = process.env.APARELHOS_E2E_DATABASE_URL ?? ""
  if (!url.includes("aparelhos_e2e")) throw new Error("APARELHOS_E2E_DATABASE_REQUIRED")
  db = new PrismaClient({ datasourceUrl: localFixtureDatasource(url) })
  return db
}
test.afterAll(async () => { await db?.$disconnect() })

async function newPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ locale: "pt-BR", serviceWorkers: "block", viewport: { width: 1440, height: 1000 }, timezoneId: "America/Sao_Paulo", acceptDownloads: true })
  const page = await ctx.newPage()
  void page.addLocatorHandler(page.getByRole("dialog", { name: /Boas-vindas/i }), async (d) => { await d.getByRole("button", { name: /^Voltar depois$/i }).click() })
  return page
}

async function login(page: Page, who: keyof typeof USERS) {
  const u = USERS[who]
  const pw = process.env[u.pw]
  if (!pw) throw new Error(`${u.pw} ausente`)
  await page.goto("/login")
  await page.getByLabel("Email").fill(u.email)
  await page.getByRole("textbox", { name: "Senha" }).evaluate((input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input as HTMLInputElement, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }, pw)
  await Promise.all([page.waitForURL(/\/dashboard(\/|\?|$)/), page.getByRole("button", { name: "Entrar" }).click()])
}

/** Tudo que reimpressão/envio NUNCA pode alterar (estoque, caixa, financeiro, garantia). */
async function estadoProtegido(d: PrismaClient) {
  const w = { where: { storeId: STORE }, orderBy: { id: "asc" as const } }
  return JSON.stringify(await Promise.all([
    d.produto.findMany({ ...w, select: { id: true, stock: true } }),
    d.movimentacaoEstoque.findMany(w), d.movimentacaoFinanceira.findMany(w), d.contaReceberTitulo.findMany(w),
    d.sessaoCaixa.findMany(w), d.caixaOperacao.findMany(w),
    d.venda.findMany({ ...w, select: { id: true, status: true, payload: true } }),
    d.aparelhoVenda.findMany(w), d.aparelhoFisico.findMany({ ...w, select: { id: true, status: true } }),
  ]))
}

const metaLog = () => readFileSync(process.env.APARELHOS_E2E_META_LOG ?? "", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)

test("08 Central de documentos no histórico: PDF privado, WhatsApp unificado e individual, reenvio, sem efeito colateral", async ({ browser }) => {
  const d = await readDb()
  const av = await d.aparelhoVenda.findFirst({ where: { storeId: STORE, clienteId: CLIENTE_ID, status: "ativa", aparelho: { imei1: IMEI_B } }, select: { pedidoId: true, numeroGarantia: true } })
  if (!av) throw new Error("PRE_REQUISITO: aparelhos.spec.ts (teste 04) precisa ter vendido o IMEI_B com cliente.")
  const pedido = av.pedidoId
  // Janela de atendimento aberta: o cliente mandou mensagem à loja (como chegaria pelo webhook).
  const contato = await d.whatsAppContact.create({ data: { storeId: STORE, phoneDigits: TEL, displayName: "Cliente Aparelho E2E" } })
  const conv = await d.whatsAppConversation.create({ data: { storeId: STORE, contactId: contato.id, status: "open" } })
  await d.whatsAppMessage.create({ data: { storeId: STORE, conversationId: conv.id, direction: "inbound", body: "Oi, pode mandar a garantia?" } })
  const antes = await estadoProtegido(d)

  const page = await newPage(browser)
  await login(page, "dono")
  await page.goto("/dashboard/vendas-arquivo-geral")
  await page.getByPlaceholder("Buscar por cupom, cliente, produto/SKU ou ID da venda…").fill(pedido)
  const linha = page.getByRole("row").filter({ hasText: pedido }).first()
  await expect(linha).toBeVisible({ timeout: 60_000 })
  // O histórico revalida a lista em segundo plano; um re-render pode fechar o menu
  // antes do item aparecer ou entre o item aparecer e o clique (item "detached").
  // Reabre e reclica até a central abrir.
  const itemDocs = page.getByRole("menuitem", { name: /Documentos · PDF \/ WhatsApp/ })
  const central = page.getByRole("dialog", { name: "Documentos do aparelho" })
  await expect(async () => {
    if (await central.isVisible()) return
    if (!(await itemDocs.isVisible())) await linha.getByRole("button", { name: "Mais ações da venda" }).click()
    await itemDocs.click({ timeout: 3_000 })
    await expect(central).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  await expect(central.getByText(`Termo de garantia ${av.numeroGarantia}`)).toBeVisible()
  await expect(central.getByLabel(/Telefone do cliente/)).toHaveValue("+55 (11) 99999-0000")
  await central.screenshot({ path: shot("20-central-documentos.png") })
  const cat = await (await page.request.get(`/api/vendas/documentos?pedidoId=${encodeURIComponent(pedido)}`, { headers: { "x-assistec-loja-id": STORE } })).json() as { documentos: unknown[] }
  const N = cat.documentos.length
  expect(N).toBeGreaterThanOrEqual(3)

  // PDF único (link privado) e individual.
  const pdfResp = page.waitForResponse((r) => r.url().endsWith("/api/vendas/documentos/pdf"))
  const [dlTodos] = await Promise.all([page.waitForEvent("download"), central.getByRole("button", { name: "Baixar selecionados em um PDF" }).click()])
  expect(dlTodos.suggestedFilename()).toBe(`Documentos-${pedido}.pdf`)
  expect(readFileSync((await dlTodos.path())!).subarray(0, 5).toString()).toBe("%PDF-")
  const link = ((await (await pdfResp).json()) as { url: string }).url
  expect(link).not.toContain(CPF)
  expect(link).not.toContain(TEL)
  const [dlUm] = await Promise.all([page.waitForEvent("download"), central.getByRole("button", { name: `Baixar PDF — Termo de garantia ${av.numeroGarantia}` }).click()])
  expect(dlUm.suggestedFilename()).toBe(`Garantia-${pedido}.pdf`)

  // O link é privado: outra sessão (mesma loja) recebe 403; sem sessão, 401.
  const outra = await newPage(browser)
  await login(outra, "caixa")
  expect((await outra.request.get(link)).status()).toBe(403)
  const anon = await browser.newContext()
  expect((await anon.request.get(new URL(link, process.env.APARELHOS_E2E_BASE_URL).toString(), { maxRedirects: 0 })).status()).not.toBe(200)
  await anon.close()
  await outra.context().close()

  // WhatsApp — PDF único, com confirmação do telefone.
  await central.getByRole("button", { name: "Enviar por WhatsApp" }).click()
  const confirma = page.getByRole("alertdialog", { name: "Confirmar envio por WhatsApp" })
  await expect(confirma).toContainText("+55 (11) 99999-0000")
  await confirma.screenshot({ path: shot("21-confirmar-whatsapp.png") })
  await confirma.getByRole("button", { name: "Confirmar envio" }).click()
  await expect(central.getByRole("status")).toContainText("Registrado no WhatsApp HUB", { timeout: 30_000 })

  // WhatsApp — um arquivo por documento.
  await central.getByLabel("Um arquivo por documento").check()
  await central.getByRole("button", { name: "Enviar por WhatsApp" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar envio" }).click()
  await expect(central.getByRole("status")).toContainText(`${N} arquivos enviados`, { timeout: 30_000 })

  // Reenvio do PDF único (mesmo número).
  const envios = central.getByRole("list", { name: "Envios anteriores" })
  await expect(envios.getByRole("listitem")).toHaveCount(1 + N)
  await envios.getByRole("listitem").filter({ hasText: `Documentos-${pedido}.pdf` }).getByRole("button", { name: "Reenviar" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar reenvio" }).click()
  await expect(envios.getByRole("listitem")).toHaveCount(2 + N, { timeout: 30_000 })
  await central.screenshot({ path: shot("22-envios-registrados.png") })

  // Meta (dublê): PDFs subidos como mídia privada e mensagens por media id, nunca por link.
  // Unificado (1) + individual (N) + reenvio do unificado (1).
  const total = N + 2
  const log = metaLog()
  const uploads = log.filter((l) => l.rota === "media")
  const msgs = log.filter((l) => l.rota === "messages")
  expect(uploads).toHaveLength(total)
  expect(uploads.every((u) => u.auth && u.pdf)).toBe(true)
  expect(msgs).toHaveLength(total)
  expect(msgs.every((m) => m.to === TEL && m.type === "document" && String(m.mediaId).startsWith("e2e-media-") && m.link === false)).toBe(true)
  const nomes = msgs.map((m) => String(m.filename))
  expect(nomes.filter((n) => n === `Documentos-${pedido}.pdf`)).toHaveLength(2)
  expect(nomes).toContain(`Comprovante-${pedido}.pdf`)
  expect(nomes.some((n) => n.startsWith(`Garantia-${pedido}`))).toBe(true)
  expect(nomes.some((n) => n.startsWith(`Termo-entrega-${pedido}`))).toBe(true)
  for (const n of nomes) expect(n).not.toContain(IMEI_B)

  // WhatsApp HUB: na conversa do cliente, sem CPF/IMEI no texto.
  const hub = await d.whatsAppMessage.findMany({ where: { storeId: STORE, conversationId: conv.id, direction: "outbound", messageType: "document" } })
  expect(hub).toHaveLength(total)
  const imeis = (await d.aparelhoFisico.findMany({ where: { storeId: STORE }, select: { imei1: true } })).map((a) => a.imei1).filter(Boolean) as string[]
  for (const m of hub) {
    const t = `${m.body} ${JSON.stringify(m.payload)}`
    expect(t).not.toContain(CPF)
    for (const i of imeis) expect(t).not.toContain(i)
  }
  expect(await estadoProtegido(d)).toBe(antes)
  await page.context().close()
})
