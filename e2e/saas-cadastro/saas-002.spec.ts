import { expect, test, type Page } from "@playwright/test"
import bcrypt from "bcryptjs"
import { PrismaClient } from "../../generated/prisma"

/**
 * OMNI-SAAS-002 — jornada real com `SAAS_ENTITLEMENT_ENFORCE=on` (`next start`, NextAuth real,
 * PostgreSQL descartável). Relógio controlado: as datas da assinatura são postas RELATIVAS ao
 * `now()` do banco — a mesma fonte que o servidor usa para decidir.
 * Só roda via scripts/saas/run-cadastro-e2e.mjs (fase D).
 */
const url = process.env.SAAS_TEST_DATABASE_URL ?? ""
if (!process.env.SAAS_E2E_BASE_URL || !/^postgresql:\/\/[^@]+@(localhost|127\.0\.0\.1):/.test(url)) throw new Error("SAAS_E2E_ISOLATION_REQUIRED")
const db = new PrismaClient({ datasourceUrl: url })
test.afterAll(async () => { await db.$disconnect() })

const H = 60 * 60 * 1000
const ORG = "org-e2e-saas002"
const LOJA = "loja-e2e-saas002"
const DONO = "dona.saas002@saas-e2e.invalid"
const SENHA = "Sintetica" + "Saas002x"
const MODULOS = ["home", "pdv", "sales", "cash", "catalog", "stock", "reports", "settings"]
const agoraBanco = async () => (await db.$queryRaw<{ agora: Date }[]>`SELECT now() AS agora`)[0].agora

async function entrar(page: Page, email: string, senha: string) {
  await page.goto("/login?email=" + encodeURIComponent(email))
  await page.getByLabel("Senha", { exact: true }).fill(senha)
  await page.getByRole("button", { name: "Entrar", exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard/)
}

const comLoja = { headers: { "x-assistec-loja-id": LOJA } }

test.describe.serial("@saas002 entitlement efetivo", () => {
  test.beforeAll(async () => {
    const agora = await agoraBanco()
    await db.organization.create({ data: { id: ORG, nome: "Org E2E SAAS-002", contatoEmail: DONO, contatoWhatsapp: "5511977770002", origem: "assistido" } })
    await db.subscription.create({ data: {
      organizationId: ORG, planoId: "vendas-e-estoque", planoVersao: 1, status: "trialing", precoContratadoCentavos: 6990, limiteUsuariosPorLoja: 2,
      trialStartedAt: new Date(agora.getTime() - 138 * H), trialEndsAt: new Date(agora.getTime() + 30 * H),
    } })
    await db.store.create({ data: { id: LOJA, name: "Loja E2E SAAS-002", organizationId: ORG, moduleAccess: { version: 1, modules: MODULOS } } })
    const dono = await db.adminUser.create({ data: {
      email: DONO, name: "Dona Sintética", role: "ADMIN", accessScope: "STORE", lojaId: LOJA,
      password: await bcrypt.hash(SENHA, 10), adminUserStores: { create: [{ storeId: LOJA }] },
    } })
    await db.organizationMember.create({ data: { organizationId: ORG, adminUserId: dono.id, papel: "OWNER" } })
  })

  test("teste com menos de 48 h: faixa de aviso em horas, usuários 1/2; 2º usuário entra, 3º é recusado", async ({ page }) => {
    await entrar(page, DONO, SENHA)
    const faixa = page.getByTestId("saas-faixa-assinatura")
    await expect(faixa).toBeVisible()
    await expect(faixa).toHaveAttribute("data-aviso", "teste_48h")
    await expect(page.getByTestId("saas-faixa-usuarios")).toContainText("1/2")
    await expect(faixa.getByRole("link", { name: /Falar com a equipe/ })).toHaveAttribute("href", "/gestao-lojas")

    const criar = (n: number) => page.request.post("/api/admin/users", { ...comLoja, data: { name: `Funcionário ${n}`, email: `func${n}.saas002@saas-e2e.invalid`, role: "OPERADOR", lojaId: LOJA } })
    const r2 = await criar(2)
    expect(r2.status(), await r2.text()).toBeLessThan(300)
    const r3 = await criar(3)
    expect(r3.status()).toBe(403)
    expect((await r3.json()).code).toBe("ASSINATURA_LIMITE_USUARIOS")
    expect(await db.adminUser.count({ where: { lojaId: LOJA, active: true } })).toBe(2)

    await page.reload()
    await expect(page.getByTestId("saas-faixa-usuarios")).toContainText("2/2")

    // Desativar libera a vaga; reativar quando a vaga já foi ocupada é recusado (nada desativado sozinho).
    const f2 = await db.adminUser.findFirstOrThrow({ where: { email: "func2.saas002@saas-e2e.invalid" } })
    const des = await page.request.patch(`/api/admin/users/${f2.id}`, { ...comLoja, data: { active: false } })
    expect(des.status(), await des.text()).toBeLessThan(300)
    const r4 = await criar(4)
    expect(r4.status(), await r4.text()).toBeLessThan(300)
    const re = await page.request.patch(`/api/admin/users/${f2.id}`, { ...comLoja, data: { active: true } })
    expect(re.status()).toBe(403)
    expect((await re.json()).code).toBe("ASSINATURA_LIMITE_USUARIOS")
    expect(await db.adminUser.count({ where: { lojaId: LOJA, active: true } })).toBe(2)
  })

  test("vencido SEM cron: modo limitado imediato — faixa, caixa novo recusado, leitura segue; nada apagado", async ({ page }) => {
    const agora = await agoraBanco()
    await db.subscription.update({ where: { organizationId: ORG }, data: { trialEndsAt: new Date(agora.getTime() - H), trialStartedAt: new Date(agora.getTime() - 169 * H) } })
    await entrar(page, DONO, SENHA)
    const faixa = page.getByTestId("saas-faixa-assinatura")
    await expect(faixa).toHaveAttribute("data-aviso", "limitado")
    await expect(page.getByTestId("saas-faixa-titulo")).toHaveText("Modo limitado")

    const abrir = await page.request.post("/api/ops/caixa/abrir", { ...comLoja, data: { saldoInicial: 0, operador: "Dona" } })
    expect(abrir.status()).toBe(403)
    expect((await abrir.json()).code).toBe("ASSINATURA_CAIXA_NOVO_BLOQUEADO")
    expect(await db.sessaoCaixa.count({ where: { storeId: LOJA } })).toBe(0)

    const status = await (await page.request.get("/api/saas/assinatura/status")).json()
    expect(status).toMatchObject({ ok: true, status: { comercial: true, modo: "limitado", aviso: "limitado", usuarios: { usados: 2, limite: 2 } } })
    // Ninguém foi desativado; nada sumiu.
    expect(await db.adminUser.count({ where: { lojaId: LOJA, active: true } })).toBe(2)
    expect(await db.store.count({ where: { id: LOJA } })).toBe(1)
  })

  test("suspensão administrativa (bloqueado) prevalece sobre cortesia vigente", async ({ page }) => {
    const agora = await agoraBanco()
    await db.subscription.update({ where: { organizationId: ORG }, data: {
      status: "suspended", suspendedMode: "bloqueado", suspendedAt: agora, suspendedReason: "E2E: suspensão administrativa sintética",
      cortesiaAte: new Date(agora.getTime() + 72 * H),
    } })
    await entrar(page, DONO, SENHA)
    await expect(page.getByTestId("saas-faixa-assinatura")).toHaveAttribute("data-aviso", "bloqueado")
    const abrir = await page.request.post("/api/ops/caixa/abrir", { ...comLoja, data: { saldoInicial: 0 } })
    expect(abrir.status()).toBe(403)
  })

  test("loja legada com a flag ligada: sem faixa, status não comercial, login intacto", async ({ page }) => {
    await entrar(page, "legado@saas-e2e.invalid", process.env.SAAS_E2E_SENHA_LEGADO ?? "")
    await expect(page.locator("body")).toBeVisible()
    const status = await (await page.request.get("/api/saas/assinatura/status")).json()
    expect(status).toEqual({ ok: true, status: { comercial: false } })
    await expect(page.getByTestId("saas-faixa-assinatura")).toHaveCount(0)
  })
})
