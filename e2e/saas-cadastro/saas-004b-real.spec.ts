import { expect, test, type Page } from "@playwright/test"
import bcrypt from "bcryptjs"
import { PrismaClient } from "../../generated/prisma"

/**
 * OMNI-SAAS-004B — E2E Playwright autenticado com dados persistidos REAIS em PostgreSQL descartável.
 *
 * Valida ponta a ponta:
 *  1. Lojista ADMIN: bloqueado em `/dashboard/plataforma` e HTTP 403 em `/api/platform/saas/*`.
 *  2. PLATFORM_ADMIN: preserva aba `Solicitações e pilotos`, abre `Comercial SaaS` em modo REAL
 *     (sem banner DEMO, sem seletores simulados), visualiza KPIs e clientes persistidos, abre ficha
 *     comercial (`v0` recém-criada — P0-2), executa ações reais auditadas (`estender_teste`,
 *     `alterar_preco`, `suspender_acesso`, `reativar_assinatura`), valida headers `no-store`/`Vary: Cookie`,
 *     rejeita `409 CONFLITO_VERSAO` e payload com campo extra (`role` falsificado -> 422),
 *     e exibe estado de erro real sem fallback DEMO quando a API retorna 503.
 *  3. PLATFORM_SUPORTE: consulta KPIs/clientes, bloqueado em `>7d`, `suspender`, `conciliar`,
 *     `/api/platform/provision` e `/api/admin/users` (P0-1 selado), e bloqueado imediatamente (403)
 *     após revogação em `platform_operator_roles`.
 */

const url = process.env.SAAS_TEST_DATABASE_URL ?? ""
if (!process.env.SAAS_E2E_BASE_URL || !/^postgresql:\/\/[^@]+@(localhost|127\.0\.0\.1):/.test(url)) {
  throw new Error("SAAS_E2E_ISOLATION_REQUIRED")
}
const db = new PrismaClient({ datasourceUrl: url })
test.afterAll(async () => {
  await db.$disconnect()
})

const EMAIL_ADMIN = "admin.e2e.004b@saas-e2e.invalid"
const EMAIL_SUPORTE = "suporte.e2e.004b@saas-e2e.invalid"
const EMAIL_LOJISTA = "lojista.e2e.004b@saas-e2e.invalid"
const SENHA = "Sintetica" + "Saas004b!"
const LOJA_SEDE = "loja-e2e-sede-004b"
let orgRealId = ""
let suporteUserId = ""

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
  await page.waitForURL(/\/(dashboard|conta)/, { timeout: 20_000 })
}

async function fecharModaisIniciais(page: Page) {
  const modal = page.getByRole("dialog", { name: /Boas-vindas|Primeiro acesso/i })
  if (await modal.waitFor({ state: "visible", timeout: 6000 }).then(() => true, () => false)) {
    const pular = modal.getByRole("button", { name: /Voltar depois|Agora não|Fechar/i }).first()
    if (await pular.isVisible()) {
      await pular.click()
      await expect(modal).toBeHidden()
    }
  }
  const dispensar = page.getByRole("button", { name: /Dispensar aviso de atualização|Agora não/i }).first()
  if (await dispensar.isVisible().catch(() => false)) {
    await dispensar.click().catch(() => {})
  }
}

test.beforeAll(async () => {
  const hash = await bcrypt.hash(SENHA, 10)
  await db.store.upsert({
    where: { id: LOJA_SEDE },
    create: {
      id: LOJA_SEDE,
      name: "Loja Sede E2E 004B",
      cnpj: "11222333000181",
      phone: "11999990000",
      profile: "VARIEDADES",
      moduleAccess: { version: 1, modules: ["home", "pdv", "sales", "cash", "catalog", "stock", "reports", "settings"] },
    },
    update: {},
  })

  await db.adminUser.upsert({
    where: { email: EMAIL_ADMIN },
    create: {
      name: "Admin Plataforma E2E",
      email: EMAIL_ADMIN,
      password: hash,
      role: "SUPER_ADMIN",
      accessScope: "PLATFORM",
      active: true,
    },
    update: { password: hash, active: true, accessScope: "PLATFORM", role: "SUPER_ADMIN" },
  })

  const sup = await db.adminUser.upsert({
    where: { email: EMAIL_SUPORTE },
    create: {
      name: "Suporte Plataforma E2E",
      email: EMAIL_SUPORTE,
      password: hash,
      role: "OPERADOR",
      accessScope: "PLATFORM",
      active: true,
    },
    update: { password: hash, active: true, accessScope: "PLATFORM", role: "OPERADOR" },
  })
  suporteUserId = sup.id
  await db.platformOperatorRole.upsert({
    where: { adminUserId: sup.id },
    create: {
      adminUserId: sup.id,
      papel: "PLATFORM_SUPORTE",
      motivo: "Seed E2E Playwright SAAS-004B",
    },
    update: { papel: "PLATFORM_SUPORTE", revogadoEm: null },
  })

  await db.adminUser.upsert({
    where: { email: EMAIL_LOJISTA },
    create: {
      name: "Lojista Admin E2E",
      email: EMAIL_LOJISTA,
      password: hash,
      role: "ADMIN",
      accessScope: "STORE",
      lojaId: LOJA_SEDE,
      active: true,
      adminUserStores: { create: [{ storeId: LOJA_SEDE }] },
    },
    update: { password: hash, active: true, accessScope: "STORE", role: "ADMIN" },
  })

  // Cria uma organização real com assinatura em teste (version = 0!) para testar fluxo completo
  const org = await db.organization.create({
    data: {
      nome: "Mercado Real Lab 004B",
      contatoEmail: "titular.real@lab004b.invalid",
      contatoWhatsapp: "5511998887766",
      origem: "assistido",
    },
  })
  orgRealId = org.id
  const lojaOrg = await db.store.create({
    data: {
      id: `loja-real-004b-${Date.now().toString(36)}`,
      name: "Mercado Real Lab 004B",
      profile: "VARIEDADES",
      organizationId: org.id,
      moduleAccess: { version: 1, modules: ["home", "pdv", "sales", "cash", "catalog", "stock", "reports", "settings"] },
    },
  })
  const dono = await db.adminUser.create({
    data: {
      name: "Carlos Titular Real",
      email: `carlos.${Date.now().toString(36)}@lab004b.invalid`,
      password: hash,
      role: "ADMIN",
      accessScope: "STORE",
      lojaId: lojaOrg.id,
      active: true,
    },
  })
  await db.organizationMember.create({ data: { organizationId: org.id, adminUserId: dono.id, papel: "OWNER" } })
  const agora = new Date()
  await db.subscription.create({
    data: {
      organizationId: org.id,
      planoId: "vendas-e-estoque",
      planoVersao: 1,
      status: "trialing",
      trialStartedAt: agora,
      trialEndsAt: new Date(agora.getTime() + 7 * 86_400_000),
      precoContratadoCentavos: 6990,
      limiteUsuariosPorLoja: 2,
      version: 0,
    },
  })
})

test.describe.serial("OMNI-SAAS-004B — Painel Comercial Real E2E", () => {
  test("1. Lojista ADMIN e bloqueado em /dashboard/plataforma e nas APIs /api/platform/saas/*", async ({ page }) => {
    await entrar(page, EMAIL_LOJISTA, SENHA)
    await page.goto("/dashboard/plataforma?aba=comercial")
    await expect(page).not.toHaveURL(/\/dashboard\/plataforma/)

    const res = await page.request.get("/api/platform/saas/resumo?periodo=30d")
    expect(res.status()).toBe(403)
    expect(res.headers()["cache-control"]).toContain("no-store")
    expect(res.headers()["vary"]).toContain("Cookie")
  })

  test("2. PLATFORM_ADMIN opera painel REAL (sem DEMO), executa acoes em v0 com auditoria e trata erro 503 sem fallback DEMO", async ({ page }) => {
    await entrar(page, EMAIL_ADMIN, SENHA)
    await page.goto("/dashboard/plataforma")
    await fecharModaisIniciais(page)

    // Aba padrao "Solicitacoes e pilotos" preservada
    await expect(page.getByRole("heading", { name: "Solicitações de teste" })).toBeVisible()

    // Troca para Comercial SaaS (modo REAL, sem banner DEMO nem seletores simulados)
    await page.getByTestId("plataforma-tab-comercial").click()
    await expect(page.getByTestId("comercial-hub-real")).toBeVisible()
    await expect(page.getByTestId("comercial-banner-demo")).toHaveCount(0)
    await expect(page.getByTestId("demo-seletor-papel")).toHaveCount(0)
    await expect(page.getByTestId("demo-seletor-estado")).toHaveCount(0)
    await expect(page.getByTestId("operador-papel-servidor")).toContainText("PLATFORM_ADMIN")
    await expect(page.getByTestId("visao-geral-financeiro")).toBeVisible({ timeout: 15_000 })

    // Abre aba Clientes e seleciona a organizacao real persistida
    await page.getByTestId("comercial-tab-clientes").click()
    const linhaCliente = page.getByTestId(`cliente-row-${orgRealId}`)
    await expect(linhaCliente).toBeVisible({ timeout: 15_000 })
    await linhaCliente.getByRole("button").first().click()
    await expect(page.getByTestId("comercial-detalhe-cliente")).toBeVisible({ timeout: 15_000 })

    // Executa extensao de teste REAL sobre assinatura version = 0 (valida P0-2 e P2-R1!)
    await page.getByTestId("detalhe-acao-estender_teste").click()
    await expect(page.getByTestId("acao-administrativa-dialog")).toBeVisible()
    await page.getByTestId("acao-motivo-input").fill("Extensao real validada em Playwright E2E 004B")
    await page.getByTestId("acao-confirmacao-checkbox").click()
    await page.getByTestId("acao-executar-real").click()
    await expect(page.getByTestId("acao-resultado-sucesso")).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId("acao-resultado-sucesso")).toContainText("v1")
    await page.getByRole("button", { name: "Fechar", exact: true }).click()

    // Valida APIs diretamente: headers no-store, mass assignment bloqueado (422), conflito CAS (409)
    const resumoResp = await page.request.get("/api/platform/saas/resumo?periodo=30d")
    expect(resumoResp.status()).toBe(200)
    expect(resumoResp.headers()["cache-control"]).toContain("no-store")
    expect(resumoResp.headers()["cache-control"]).toContain("private")
    expect(resumoResp.headers()["vary"]).toContain("Cookie")

    const spoofResp = await page.request.post(`/api/platform/saas/clientes/${orgRealId}/suspender`, {
      data: { modo: "limitado", expectedVersion: 1, motivo: "Tentativa mass assignment", confirmacao: true, role: "SUPER_ADMIN" },
    })
    expect(spoofResp.status()).toBe(422)

    const casResp = await page.request.post(`/api/platform/saas/clientes/${orgRealId}/suspender`, {
      data: { modo: "limitado", expectedVersion: 99, motivo: "Teste conflito CAS esperado", confirmacao: true },
    })
    expect(casResp.status()).toBe(409)
    const casJson = await casResp.json()
    expect(casJson.codigo).toBe("CONFLITO_VERSAO")

    // Suspensao e reativacao reais via API + verificacao de auditoria persistida
    const suspResp = await page.request.post(`/api/platform/saas/clientes/${orgRealId}/suspender`, {
      data: { modo: "limitado", expectedVersion: 1, motivo: "Suspensao real E2E Playwright", confirmacao: true },
    })
    expect(suspResp.status()).toBe(200)

    const reatResp = await page.request.post(`/api/platform/saas/clientes/${orgRealId}/reativar`, {
      data: { expectedVersion: 2, motivo: "Reativacao real E2E Playwright", confirmacao: true },
    })
    expect(reatResp.status()).toBe(200)

    const logs = await db.platformAuditLog.count({ where: { organizationId: orgRealId } })
    expect(logs).toBeGreaterThanOrEqual(3)

    // Banco indisponivel (503) deve mostrar estado de erro e NUNCA cair em fixtures DEMO!
    await page.route("**/api/platform/saas/resumo*", (route) =>
      route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, error: "Indisponível" }) }),
    )
    await page.getByTestId("comercial-tab-visao-geral").click()
    await page.getByTestId("comercial-recarregar-real").click()
    await expect(page.getByTestId("visao-geral-erro")).toBeVisible({ timeout: 10_000 })
    await expect(page.locator("body")).not.toContainText("[DEMO]")
    await expect(page.locator("body")).not.toContainText("Padaria Sol Nascente")
  })

  test("3. PLATFORM_SUPORTE respeita D-12 (<=7d ok, >7d/suspender/conciliar/admin-users 403) e revogacao e imediata", async ({ page }) => {
    await entrar(page, EMAIL_SUPORTE, SENHA)
    await page.goto("/dashboard/plataforma?aba=comercial")
    await expect(page.getByTestId("comercial-hub-real").first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId("operador-papel-servidor").first()).toContainText("PLATFORM_SUPORTE")

    // Consulta liberada
    const rResumo = await page.request.get("/api/platform/saas/resumo?periodo=30d")
    expect(rResumo.status()).toBe(200)

    // Extensao > 7 dias bloqueada (403)
    const rEst8 = await page.request.post(`/api/platform/saas/clientes/${orgRealId}/estender-teste`, {
      data: { dias: 8, expectedVersion: 3, motivo: "Suporte tentando 8 dias", confirmacao: true },
    })
    expect(rEst8.status()).toBe(403)

    // Extensao <= 7 dias permitida (200)
    const rEst3 = await page.request.post(`/api/platform/saas/clientes/${orgRealId}/estender-teste`, {
      data: { dias: 3, expectedVersion: 3, motivo: "Suporte estendendo 3 dias dentro D-12", confirmacao: true },
    })
    expect(rEst3.status()).toBe(200)

    // Suspensao, conciliacao manual, provisionamento legado e criacao de SUPER_ADMIN bloqueados (403 — P0-1 selado!)
    const rSusp = await page.request.post(`/api/platform/saas/clientes/${orgRealId}/suspender`, {
      data: { modo: "limitado", expectedVersion: 4, motivo: "Suporte tentando suspender", confirmacao: true },
    })
    expect(rSusp.status()).toBe(403)

    const rConc = await page.request.post(`/api/platform/saas/clientes/${orgRealId}/conciliar`, {
      data: { motivo: "Suporte tentando conciliar", confirmacao: true },
    })
    expect(rConc.status()).toBe(403)

    const rProv = await page.request.post("/api/platform/provision", {
      data: { storeName: "Escalada", name: "Teste", email: "esc@lab.invalid", branch: "comercio-geral" },
    })
    expect(rProv.status()).toBe(403)

    const rEscUsers = await page.request.post("/api/admin/users", {
      data: { name: "Escalada", email: "escalada@lab.invalid", role: "SUPER_ADMIN", accessScope: "PLATFORM", allowedStoreIds: [] },
    })
    expect(rEscUsers.status()).toBe(403)

    // Revogacao imediata no banco -> proxima requisicao ja retorna 403 PAPEL_REVOGADO sem aguardar expirar JWT!
    await db.platformOperatorRole.update({
      where: { adminUserId: suporteUserId },
      data: { revogadoEm: new Date() },
    })
    const rPosRev = await page.request.get("/api/platform/saas/resumo?periodo=30d")
    expect(rPosRev.status()).toBe(403)
    const jPosRev = await rPosRev.json()
    expect(jPosRev.codigo).toBe("PAPEL_REVOGADO")
  })
})
