import { expect, test, type Page } from "@playwright/test"
import bcrypt from "bcryptjs"
import { mkdir } from "node:fs/promises"
import { PrismaClient } from "../../generated/prisma"

/**
 * OMNI-SAAS-004A — Homologação visual, responsividade (5 viewports), 3 temas (Claro, Midnight,
 * Black Edition), contraste, navegação por teclado, estados UI, preservação das abas anteriores
 * e gate `isPlatformSession` com autenticação REAL (NextAuth + PostgreSQL descartável).
 *
 * ZERO bypass de autenticação. ZERO mutação em Production.
 */
const url = process.env.SAAS_TEST_DATABASE_URL ?? ""
if (!process.env.SAAS_E2E_BASE_URL || !/^postgresql:\/\/[^@]+@(localhost|127\.0\.0\.1):/.test(url)) {
  throw new Error("SAAS_E2E_ISOLATION_REQUIRED")
}
const db = new PrismaClient({ datasourceUrl: url })
test.afterAll(async () => {
  await db.$disconnect()
})

const SHOT_DIR =
  process.env.SAAS_004A_SHOT_DIR ||
  "docs/ai-execution/_evidence/OMNI-SAAS-004A-PLATFORM-COMMERCIAL-HUB-PREMIUM-UI/screenshots"

const EMAIL_PLATAFORMA = "plataforma.004a@saas-e2e.invalid"
const EMAIL_LOJISTA = "lojista.004a@saas-e2e.invalid"
const SENHA = "Sintetica" + "Saas004a!"
const LOJA_SEDE = "loja-e2e-sede-004a"

async function entrar(page: Page, email: string, senha: string) {
  await page.context().addInitScript((id) => {
    try {
      localStorage.setItem("assistec-pro-loja-ativa-v1", id)
    } catch {
      /* ignore */
    }
  }, LOJA_SEDE)
  await page.goto("/login?email=" + encodeURIComponent(email))
  await page.getByLabel("Senha", { exact: true }).fill(senha)
  await page.getByRole("button", { name: "Entrar", exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard/)
}

async function fecharBoasVindasSeAberto(page: Page) {
  const modal = page.getByRole("dialog", { name: /Boas-vindas|Primeiro acesso/i })
  if (await modal.waitFor({ state: "visible", timeout: 4000 }).then(() => true, () => false)) {
    const pular = modal.getByRole("button", { name: /Voltar depois|Agora não|Fechar/i }).first()
    if (await pular.isVisible()) {
      await pular.click()
      await expect(modal).toBeHidden()
    }
  }
  const dispensarAtualizacao = page.getByRole("button", { name: /Dispensar aviso de atualização|Agora não/i }).first()
  if (await dispensarAtualizacao.isVisible().catch(() => false)) {
    await dispensarAtualizacao.click().catch(() => {})
  }
}

async function aplicarTema(page: Page, tema: "light" | "midnight" | "black-edition") {
  await page.evaluate((t) => {
    const html = document.documentElement
    html.classList.remove("light", "soft-ice", "midnight", "black-edition", "dark")
    html.classList.add(t)
    if (t === "midnight" || t === "black-edition") html.classList.add("dark")
    html.setAttribute("data-studio-theme", t)
    try {
      localStorage.setItem("theme", t)
    } catch {
      /* ignore */
    }
  }, tema)
  await page.waitForTimeout(200)
}

async function medirContrasteTextoECard(page: Page) {
  return page.evaluate(() => {
    function parseRgb(str: string): [number, number, number] | null {
      const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
      if (!m) return null
      return [Number(m[1]), Number(m[2]), Number(m[3])]
    }
    function srgb(c: number) {
      const v = c / 255
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    }
    function lum([r, g, b]: [number, number, number]) {
      return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b)
    }
    function ratio(a: [number, number, number], b: [number, number, number]) {
      const la = lum(a)
      const lb = lum(b)
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
    }
    const titulo = document.querySelector("[data-testid='kpi-mrr']")
    const card = titulo?.closest("div")
    if (!titulo || !card) return { ok: false, ratio: 0, fg: "", bg: "" }
    // Converte cores computadas (inclusive oklch) para RGB via canvas 1x1
    const toRgb = (cssColor: string): [number, number, number] => {
      const canvas = document.createElement("canvas")
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext("2d")!
      ctx.fillStyle = cssColor
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b]
    }
    const fgCss = getComputedStyle(titulo).color
    const bgCss = getComputedStyle(card).backgroundColor
    const fg = parseRgb(fgCss) ?? toRgb(fgCss)
    const bg = parseRgb(bgCss) ?? toRgb(bgCss)
    const r = Number(ratio(fg, bg).toFixed(2))
    return { ok: r >= 4.5, ratio: r, fg: fgCss, bg: bgCss }
  })
}

test.describe.serial("@saas004a painel comercial SaaS — UI, segurança, 3 temas e 5 viewports", () => {
  test.beforeAll(async () => {
    await mkdir(SHOT_DIR, { recursive: true })
    await db.store.upsert({
      where: { id: LOJA_SEDE },
      update: {},
      create: {
        id: LOJA_SEDE,
        name: "Sede Plataforma Sintética 004A",
        cnpj: "00.000.000/0000-00",
        phone: "1130000000",
        address: { rua: "Rua Sintética", numero: "1", bairro: "Centro", cidade: "São Paulo", estado: "SP", cep: "01000-000" },
      },
    })
    await db.storeSettings.upsert({
      where: { storeId: LOJA_SEDE },
      update: {},
      create: {
        storeId: LOJA_SEDE,
        contactEmail: "sede004a@saas-e2e.invalid",
        contactWhatsapp: "11900000000",
        contactWhatsappDono: "11900000000",
        printerConfig: { capabilities: { version: 1, business: { primaryBranch: "comercio" } } },
      },
    })
    const hash = await bcrypt.hash(SENHA, 10)
    await db.adminUser.create({
      data: {
        email: EMAIL_PLATAFORMA,
        name: "Admin Plataforma Sintético",
        role: "SUPER_ADMIN",
        accessScope: "PLATFORM",
        lojaId: LOJA_SEDE,
        password: hash,
        adminUserStores: { create: [{ storeId: LOJA_SEDE }] },
      },
    })
    await db.adminUser.create({
      data: {
        email: EMAIL_LOJISTA,
        name: "Lojista Comum Sintético",
        role: "ADMIN",
        accessScope: "STORE",
        lojaId: LOJA_SEDE,
        password: hash,
        adminUserStores: { create: [{ storeId: LOJA_SEDE }] },
      },
    })
  })

  test("gate isPlatformSession: lojista comum não acessa /dashboard/plataforma nem ?aba=comercial", async ({ page }) => {
    await entrar(page, EMAIL_LOJISTA, SENHA)
    await page.goto("/dashboard/plataforma?aba=comercial")
    await expect(page).toHaveURL(/\/dashboard\?access=denied/)
    await expect(page.getByTestId("comercial-hub-demo")).toHaveCount(0)
  })

  test("preserva Solicitações e Pilotos como aba padrão e valida toda a área Comercial SaaS (estados, teclado, modais, D-12)", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 })
    await entrar(page, EMAIL_PLATAFORMA, SENHA)
    await page.goto("/dashboard/plataforma")
    await fecharBoasVindasSeAberto(page)

    // Preservação das abas anteriores como padrão
    await expect(page.getByRole("heading", { name: "Solicitações de teste" })).toBeVisible()
    await expect(page.getByLabel("Nome da loja", { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "Provisionar cliente", exact: true })).toBeVisible()

    // Navega para Comercial SaaS
    await page.getByTestId("plataforma-tab-comercial").click()
    await expect(page.getByTestId("comercial-banner-demo")).toContainText("MODO DEMONSTRAÇÃO")
    await expect(page.getByTestId("kpi-mrr")).toContainText("209,70")
    await expect(page.getByTestId("kpi-receita-recebida")).toContainText("279,60")
    await expect(page.getByTestId("kpi-valores-pendentes")).toContainText("139,80")

    // Navegação por teclado nas sub-abas (ArrowRight -> Clientes)
    const tabVisao = page.getByTestId("comercial-tab-visao-geral")
    await tabVisao.focus()
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("Enter")
    await expect(page.getByTestId("comercial-central-clientes")).toBeVisible()

    // Busca e detalhe do cliente com 8 abas
    await page.getByTestId("clientes-busca").fill("Pet Shop")
    await expect(page.getByTestId("cliente-row-demo-org-05")).toBeVisible()
    await page.getByTestId("cliente-abrir-demo-org-05").click()
    await expect(page.getByTestId("comercial-detalhe-cliente")).toBeVisible()
    await expect(page.getByTestId("detalhe-alerta-conciliacao")).toBeVisible()
    for (const aba of ["resumo", "lojas", "usuarios", "assinatura", "cobrancas", "historico", "notificacoes", "auditoria"]) {
      await page.getByTestId(`detalhe-tab-${aba}`).click()
    }
    await page.screenshot({ path: `${SHOT_DIR}/04-detalhe-cliente-midnight-1366.png`, fullPage: false, animations: "disabled" })

    // Abre modal de ação administrativa -> motivo obrigatório + botão desabilitado + bloqueio D-12 em SUPORTE
    await page.getByTestId("demo-seletor-papel").selectOption("PLATFORM_SUPORTE")
    await page.getByTestId("detalhe-tab-resumo").click()
    await page.getByTestId("detalhe-acao-conceder_cortesia").click()
    await expect(page.getByTestId("acao-administrativa-dialog")).toBeVisible()
    await expect(page.getByTestId("acao-dialog-aviso-demo")).toBeVisible()
    await expect(page.getByTestId("acao-dialog-bloqueio-d12")).toBeVisible()
    await expect(page.getByTestId("acao-executar-desabilitado")).toBeDisabled()
    await page.screenshot({ path: `${SHOT_DIR}/05-modal-acao-d12-1366.png`, fullPage: false, animations: "disabled" })
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("acao-administrativa-dialog")).toBeHidden()

    // Pendências
    await page.getByTestId("comercial-tab-pendencias").click()
    await expect(page.getByTestId("pendencias-lista")).toBeVisible()
    await page.screenshot({ path: `${SHOT_DIR}/06-central-pendencias-1366.png`, fullPage: false, animations: "disabled" })

    // Estados UI: loading, vazio e erro
    await page.getByTestId("comercial-tab-visao-geral").click()
    await page.getByTestId("demo-seletor-estado").selectOption("carregando")
    await expect(page.getByTestId("visao-geral-loading")).toBeVisible()
    await page.getByTestId("demo-seletor-estado").selectOption("vazio")
    await expect(page.getByTestId("visao-geral-vazio")).toBeVisible()
    await page.getByTestId("demo-seletor-estado").selectOption("erro")
    await expect(page.getByTestId("visao-geral-erro")).toBeVisible()
    await page.getByTestId("demo-seletor-estado").selectOption("pronto")
    await expect(page.getByTestId("kpi-mrr")).toBeVisible()
  })

  test("3 temas (Claro, Midnight, Black Edition) com contraste AA e captura de evidências visuais", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 })
    await entrar(page, EMAIL_PLATAFORMA, SENHA)
    await page.goto("/dashboard/plataforma?aba=comercial")
    await fecharBoasVindasSeAberto(page)
    await expect(page.getByTestId("kpi-mrr")).toBeVisible()

    const temas: Array<{ id: "light" | "midnight" | "black-edition"; arquivo: string }> = [
      { id: "light", arquivo: "01-visao-geral-claro-1366.png" },
      { id: "midnight", arquivo: "02-visao-geral-midnight-1366.png" },
      { id: "black-edition", arquivo: "03-visao-geral-black-edition-1366.png" },
    ]
    for (const tema of temas) {
      await aplicarTema(page, tema.id)
      const contraste = await medirContrasteTextoECard(page)
      expect(contraste.ok, `Contraste insuficiente no tema ${tema.id}: ${JSON.stringify(contraste)}`).toBe(true)
      await page.screenshot({ path: `${SHOT_DIR}/${tema.arquivo}`, fullPage: false, animations: "disabled" })
    }
  })

  test("responsividade sem overflow horizontal em 390, 768, 1024, 1280 e 1366 px", async ({ page }) => {
    await entrar(page, EMAIL_PLATAFORMA, SENHA)
    await page.goto("/dashboard/plataforma?aba=comercial")
    await fecharBoasVindasSeAberto(page)
    await aplicarTema(page, "midnight")

    const widths = [390, 768, 1024, 1280, 1366]
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 })
      await page.waitForTimeout(150)

      // Visão geral sem overflow
      await page.getByTestId("comercial-tab-visao-geral").click()
      await expect(page.getByTestId("comercial-visao-geral")).toBeVisible()
      const ovVisao = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }))
      expect(ovVisao.scroll, `Overflow na Visão Geral em ${width}px: ${JSON.stringify(ovVisao)}`).toBeLessThanOrEqual(ovVisao.client + 1)

      // Central de clientes sem overflow
      await page.getByTestId("comercial-tab-clientes").click()
      await expect(page.getByTestId("comercial-central-clientes")).toBeVisible()
      const ovClientes = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }))
      expect(ovClientes.scroll, `Overflow em Clientes em ${width}px: ${JSON.stringify(ovClientes)}`).toBeLessThanOrEqual(ovClientes.client + 1)

      if (width === 390) {
        await page.screenshot({ path: `${SHOT_DIR}/07-clientes-mobile-390.png`, fullPage: false, animations: "disabled" })
      }
      if (width === 1280) {
        await page.screenshot({ path: `${SHOT_DIR}/08-clientes-desktop-1280.png`, fullPage: false, animations: "disabled" })
      }
    }
  })
})
