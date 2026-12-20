import { expect, test, type Page } from "@playwright/test"
import bcrypt from "bcryptjs"
import { PrismaClient } from "../../generated/prisma"

/**
 * OMNI-SAAS-003 — "Minha assinatura" em LABORATÓRIO (provedor sintético em memória do servidor;
 * nada sai da máquina). `next start`, NextAuth real, PostgreSQL descartável atestado.
 * Pagamento: o controle do laboratório devolve o evento que o provedor enviaria, entregue ao
 * webhook REAL com o token — o mesmo caminho do Sandbox/produção.
 * Só roda via scripts/saas/run-cadastro-e2e.mjs (fase E).
 */
const url = process.env.SAAS_TEST_DATABASE_URL ?? ""
const TOKEN = process.env.SAAS_E2E_WEBHOOK_TOKEN ?? ""
if (!process.env.SAAS_E2E_BASE_URL || !/^postgresql:\/\/[^@]+@(localhost|127\.0\.0\.1):/.test(url) || TOKEN.length < 32) throw new Error("SAAS_E2E_ISOLATION_REQUIRED")
const db = new PrismaClient({ datasourceUrl: url })
test.afterAll(async () => { await db.$disconnect() })

const H = 60 * 60 * 1000
const ORG = "org-e2e-saas003"
const LOJA = "loja-e2e-saas003"
const DONO = "dona.saas003@saas-e2e.invalid"
const FUNC = "func.saas003@saas-e2e.invalid"
const SENHA = "Sintetica" + "Saas003x"
const CPF_SINTETICO = "52998224725"
const MODULOS = ["home", "pdv", "sales", "cash", "catalog", "stock", "reports", "settings"]
const agoraBanco = async () => (await db.$queryRaw<{ agora: Date }[]>`SELECT now() AS agora`)[0].agora

async function entrar(page: Page, email: string, senha: string) {
  await page.goto("/login?email=" + encodeURIComponent(email))
  await page.getByLabel("Senha", { exact: true }).fill(senha)
  await page.getByRole("button", { name: "Entrar", exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard/)
}

/** Abre "Minha assinatura" e fecha o assistente de boas-vindas da loja nova (modal), se aparecer. */
async function abrirAssinatura(page: Page) {
  await page.goto("/dashboard/assinatura")
  await expect(page.getByTestId("assinatura-ambiente")).toBeVisible()
  const assistente = page.getByRole("dialog", { name: /Boas-vindas/ })
  if (await assistente.waitFor({ state: "visible", timeout: 8_000 }).then(() => true, () => false)) {
    await assistente.getByRole("button", { name: "Voltar depois" }).click()
    await expect(assistente).toBeHidden()
  }
}

test.describe.serial("@saas003 minha assinatura (laboratório sintético)", () => {
  test.beforeAll(async () => {
    const agora = await agoraBanco()
    await db.organization.create({ data: { id: ORG, nome: "Org E2E SAAS-003", contatoEmail: DONO, contatoWhatsapp: "5511977770003", origem: "assistido" } })
    await db.subscription.create({ data: {
      organizationId: ORG, planoId: "vendas-e-estoque", planoVersao: 1, status: "trialing", precoContratadoCentavos: 6990, limiteUsuariosPorLoja: 2,
      trialStartedAt: new Date(agora.getTime() - 72 * H), trialEndsAt: new Date(agora.getTime() + 96 * H),
    } })
    await db.store.create({ data: { id: LOJA, name: "Loja E2E SAAS-003", organizationId: ORG, moduleAccess: { version: 1, modules: MODULOS } } })
    const senha = await bcrypt.hash(SENHA, 10)
    const dono = await db.adminUser.create({ data: { email: DONO, name: "Dona Sintética", role: "ADMIN", accessScope: "STORE", lojaId: LOJA, password: senha, adminUserStores: { create: [{ storeId: LOJA }] } } })
    await db.organizationMember.create({ data: { organizationId: ORG, adminUserId: dono.id, papel: "OWNER" } })
    await db.adminUser.create({ data: { email: FUNC, name: "Funcionário Sintético", role: "OPERADOR", accessScope: "STORE", lojaId: LOJA, password: senha, adminUserStores: { create: [{ storeId: LOJA }] } } })
  })

  test("dia 3 do teste: tela mostra ambiente sintético, plano e dias; contratar Pix mantém o teste e não usa formulário de cartão", async ({ page }) => {
    await entrar(page, DONO, SENHA)
    await abrirAssinatura(page)
    await expect(page.getByTestId("assinatura-ambiente")).toHaveAttribute("data-ambiente", "laboratorio")
    await expect(page.getByTestId("assinatura-ambiente")).toContainText("sintética")
    await expect(page.getByTestId("assinatura-total")).toContainText("69,90")
    await expect(page.getByTestId("assinatura-status")).toHaveText("Teste grátis")
    await expect(page.locator("input[autocomplete^='cc-'], input[name*='card' i]")).toHaveCount(0)

    await page.getByTestId("assinatura-contratar").click()
    await expect(page.getByRole("dialog")).toContainText("dias grátis continuam")
    await page.getByTestId("assinatura-metodo-pix").click()
    await page.getByTestId("assinatura-documento").fill(CPF_SINTETICO)
    await page.getByTestId("assinatura-confirmar").click()
    await expect(page.getByTestId("assinatura-aviso")).toContainText("Assinatura registrada")
    await expect(page.getByTestId("assinatura-status")).toHaveText("Teste grátis")
    await expect(page.getByTestId("assinatura-historico")).toContainText("sintética")

    const s = await db.subscription.findUniqueOrThrow({ where: { organizationId: ORG } })
    expect(s.status).toBe("trialing")
    expect(s.provedor).toBe("laboratorio")
    expect(s.provedorSubscriptionId).not.toBeNull()
    expect(s.graceEndsAt!.getTime()).toBeGreaterThan(s.trialEndsAt!.getTime())
    expect(await db.billingCharge.count({ where: { organizationId: ORG, status: "pendente" } })).toBe(1)

    // Pix sintético nunca é apresentado como real.
    await page.getByTestId("assinatura-pagar-pix").click()
    await expect(page.getByTestId("assinatura-pix")).toContainText("SINTÉTICO")
  })

  test("pagamento pelo webhook real (token obrigatório): assinatura ativa; repetição não duplica", async ({ page, request }) => {
    const semToken = await request.post("/api/webhooks/billing/asaas", { data: { id: "evt_x", event: "PAYMENT_RECEIVED", payment: { id: "pay_x" } } })
    expect(semToken.status()).toBe(401)
    const cobranca = await db.billingCharge.findFirstOrThrow({ where: { organizationId: ORG, status: "pendente" } })
    const controle = await request.post("/api/saas/assinatura/laboratorio", { headers: { "x-laboratorio-token": TOKEN }, data: { acao: "pagar", cobranca: cobranca.id } })
    expect(controle.status(), await controle.text()).toBe(200)
    const { evento } = await controle.json()
    const r1 = await request.post("/api/webhooks/billing/asaas", { headers: { "asaas-access-token": TOKEN }, data: evento })
    expect(r1.status()).toBe(200)
    const r2 = await request.post("/api/webhooks/billing/asaas", { headers: { "asaas-access-token": TOKEN }, data: evento })
    expect(await r2.json()).toMatchObject({ duplicado: true })
    const s = await db.subscription.findUniqueOrThrow({ where: { organizationId: ORG } })
    expect(s.status).toBe("active")
    expect(await db.billingEvent.count({ where: { organizationId: ORG } })).toBe(1)

    await entrar(page, DONO, SENHA)
    await abrirAssinatura(page)
    await expect(page.getByTestId("assinatura-status")).toHaveText("Ativa")
    await expect(page.getByTestId("assinatura-historico")).toContainText("Paga")
  })

  test("funcionário vê a assinatura mas não age; a API recusa (403)", async ({ page, browser }) => {
    await entrar(page, FUNC, SENHA)
    await abrirAssinatura(page)
    await expect(page.getByTestId("assinatura-status")).toHaveText("Ativa")
    await expect(page.getByTestId("assinatura-cancelar")).toHaveCount(0)
    const r = await page.request.post("/api/saas/assinatura", { data: { acao: "cancelar", confirmacao: true } })
    expect(r.status()).toBe(403)
    // Funcionário também não gera Pix (não dispara chamadas ao provedor).
    const cobranca = await db.billingCharge.findFirstOrThrow({ where: { organizationId: ORG } })
    const pix = await page.request.get(`/api/saas/assinatura/pix?cobranca=${cobranca.id}`)
    expect(pix.status()).toBe(403)
    // Corpo com organização/preço forjados é rejeitado pelo schema estrito (antes de qualquer efeito).
    // Dona em OUTRO contexto (a sessão do funcionário segue aberta nesta página).
    const contexto = await browser.newContext({ baseURL: process.env.SAAS_E2E_BASE_URL })
    const dona = await contexto.newPage()
    await entrar(dona, DONO, SENHA)
    const forjado = await dona.request.post("/api/saas/assinatura", { data: { acao: "contratar", metodo: "pix", confirmacao: true, valorCentavos: 1, organizationId: "outra" } })
    expect(forjado.status()).toBe(400)
    await contexto.close()
  })

  test("cancelar renovação: acesso continua até o fim do período pago, nada apagado", async ({ page }) => {
    await entrar(page, DONO, SENHA)
    await abrirAssinatura(page)
    await page.getByTestId("assinatura-cancelar").click()
    await expect(page.getByRole("dialog")).toContainText("O acesso continua")
    await page.getByTestId("assinatura-confirmar-cancelar").click()
    await expect(page.getByTestId("assinatura-aviso")).toContainText("Renovação cancelada")
    await expect(page.getByTestId("assinatura-status")).toHaveText("Cancelada")
    const s = await db.subscription.findUniqueOrThrow({ where: { organizationId: ORG } })
    expect(s.status).toBe("canceled")
    expect(s.cancelAtPeriodEnd).toBe(true)
    expect(s.currentPeriodEnd!.getTime()).toBeGreaterThan(Date.now())
    expect(await db.adminUser.count({ where: { lojaId: LOJA, active: true } })).toBe(2)
    expect(await db.billingCharge.count({ where: { organizationId: ORG } })).toBeGreaterThanOrEqual(1)
  })
})
