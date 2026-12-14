import { expect, test, type Browser, type Page } from "@playwright/test"
import { PrismaClient } from "../../generated/prisma"
import { decifrarToken } from "../../lib/saas/tokens"

/**
 * OMNI-SAAS-001B — jornada real: /cadastro → email (outbox, modo registro) → /cadastro/verificar →
 * provisionamento → /login com a própria senha → loja própria. Só roda via scripts/saas/run-cadastro-e2e.mjs
 * (PostgreSQL descartável em loopback, `next start`, NextAuth real).
 */
const url = process.env.SAAS_TEST_DATABASE_URL ?? ""
if (!process.env.SAAS_E2E_BASE_URL || !/^postgresql:\/\/[^@]+@(localhost|127\.0\.0\.1):/.test(url)) throw new Error("SAAS_E2E_ISOLATION_REQUIRED")
const segredo = process.env.SAAS_E2E_AUTH_SECRET ?? ""
const db = new PrismaClient({ datasourceUrl: url })
test.afterAll(async () => { await db.$disconnect() })

const EMAIL = "dona.sintetica@saas-e2e.invalid"
const SENHA = "Sintetica" + "Forte2026x"
const SENHA_NOVA = "OutraSenha" + "Forte2027y"

async function tokenDaOutbox(modelo: string, destino: string): Promise<{ token: string; dados: unknown }> {
  const n = await db.notificationOutbox.findFirstOrThrow({ where: { modelo, destino }, orderBy: { createdAt: "desc" } })
  const token = decifrarToken((n.dados as { linkCifrado?: string }).linkCifrado, segredo)
  if (!token) throw new Error("token não decifrou")
  return { token, dados: n.dados }
}

async function cadastrar(page: Page, email: string, nomeLoja: string) {
  await page.goto("/cadastro")
  await expect(page.getByText("R$ 69,90").first()).toBeVisible()
  await expect(page.getByText(/7 dias/).first()).toBeVisible()
  await page.getByLabel("Nome completo").fill("Pessoa Sintética E2E")
  await page.getByLabel("Nome da empresa ou loja").fill(nomeLoja)
  await page.getByLabel("Email", { exact: true }).fill(email)
  await page.getByLabel("Telefone / WhatsApp").fill("(11) 98888-7777")
  await page.getByLabel("Senha", { exact: true }).fill(SENHA)
  await page.getByLabel("Confirmação da senha", { exact: true }).fill(SENHA)
  await page.getByLabel("Li e entendi o aviso fiscal.").check()
  await page.locator('input[name="aceiteTermos"]').check()
  await page.getByRole("button", { name: "Começar teste grátis de 7 dias" }).click()
  await expect(page.getByTestId("cadastro-enviado")).toBeVisible()
}

async function entrar(page: Page, email: string, senha: string) {
  await page.goto("/login?email=" + encodeURIComponent(email))
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(email)
  await page.getByLabel("Senha", { exact: true }).fill(senha)
  await page.getByRole("button", { name: "Entrar", exact: true }).click()
  await expect(page).toHaveURL(/\/(dashboard|conta\/seguranca)/)
}

const sessao = async (page: Page) => (await (await page.request.get("/api/auth/session")).json())?.user ?? null

async function novaPagina(browser: Browser) {
  const ctx = await browser.newContext()
  return ctx.newPage()
}

test.describe.serial("@laboratorio cadastro self-service", () => {
  test("cadastro → verificação (duplo clique concorrente) → login próprio → loja isolada", async ({ page, browser }) => {
    await cadastrar(page, EMAIL, "Mercadinho Sintético E2E")
    const pendente = await db.signupRequest.findFirstOrThrow({ where: { emailNormalizado: EMAIL } })
    expect(pendente.status).toBe("pendente")
    expect(pendente.senhaHash.startsWith("$2")).toBe(true)
    const { token, dados } = await tokenDaOutbox("saas.cadastro.verificacao", EMAIL)
    // Token bruto nunca fica em claro: nem na outbox, nem na auditoria, nem no banco (só o hash).
    expect(JSON.stringify(dados)).not.toContain(token)
    expect(pendente.tokenHash).not.toBe(token)
    const auditoria = await db.platformAuditLog.findMany()
    expect(JSON.stringify(auditoria)).not.toContain(token)

    // Duas abas abrem o mesmo link e confirmam ao mesmo tempo.
    const outra = await novaPagina(browser)
    for (const p of [page, outra]) {
      await p.goto("/cadastro/verificar#t=" + token)
      await expect(p.getByTestId("verificacao")).toHaveAttribute("data-estado", "pendente")
      await expect(p.getByTestId("verificacao-loja")).toHaveText("Mercadinho Sintético E2E")
    }
    // Senha errada: recusada, nada criado, o link continua valendo.
    await page.getByLabel("Senha criada no cadastro", { exact: true }).fill("SenhaErrada" + "Qualquer9")
    await page.getByRole("button", { name: "Confirmar e criar minha loja" }).click()
    await expect(page.getByText("A senha não confere com a do cadastro.", { exact: false })).toBeVisible()
    expect(await db.organization.count({ where: { origemCadastroId: pendente.id } })).toBe(0)
    for (const p of [page, outra]) await p.getByLabel("Senha criada no cadastro", { exact: true }).fill(SENHA)
    await Promise.all([page, outra].map((p) => p.getByRole("button", { name: "Confirmar e criar minha loja" }).click()))
    for (const p of [page, outra]) await expect(p.getByTestId("verificacao")).toHaveAttribute("data-estado", "concluido")
    await outra.context().close()

    const orgs = await db.organization.findMany({ where: { origemCadastroId: pendente.id }, include: { stores: true, members: true, subscription: true } })
    expect(orgs).toHaveLength(1)
    const org = orgs[0]
    expect(org.stores).toHaveLength(1)
    expect(org.members.map((m) => m.papel)).toEqual(["OWNER"])
    const sub = org.subscription!
    expect(sub.status).toBe("trialing")
    const dias = (sub.trialEndsAt!.getTime() - sub.trialStartedAt!.getTime()) / 86_400_000
    expect(dias).toBeCloseTo(7, 3)
    expect(await db.trialGrant.count({ where: { organizationId: org.id } })).toBe(1)
    const lojaId = org.stores[0].id

    // Token reutilizado: nada de segunda organização.
    const repetido = await page.request.post("/api/saas/cadastro/verificar", { data: { token, acao: "confirmar", senha: SENHA } })
    expect(repetido.status()).toBeLessThan(500)
    expect(await db.organization.count({ where: { origemCadastroId: pendente.id } })).toBe(1)

    // Login com a própria senha (sem login automático), primeiro acesso na loja própria.
    await page.getByRole("link", { name: "Entrar" }).first().click()
    await expect(page).toHaveURL(/\/login\?email=/)
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(EMAIL)
    await expect(page.getByRole("link", { name: "Esqueci minha senha" })).toBeVisible()
    await page.getByLabel("Senha", { exact: true }).fill(SENHA)
    await page.getByRole("button", { name: "Entrar", exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard/)
    const u = await sessao(page)
    expect(u.email).toBe(EMAIL)
    expect(u.lojaId).toBe(lojaId)
    expect(u.platformAuthority === true).toBe(false)

    // Isolamento: loja de outro cliente é negada; a própria não.
    const alheia = await page.request.get("/api/clientes/e2e-cliente-loja-2", { headers: { "x-assistec-loja-id": "loja-2" } })
    expect(alheia.status()).toBe(403)
    const propria = await page.request.get("/api/clientes/e2e-cliente-loja-2", { headers: { "x-assistec-loja-id": lojaId } })
    expect(propria.status()).not.toBe(403)
    expect(propria.status()).toBeLessThan(500)
    expect((await page.request.get("/api/admin/users?storeId=loja-2")).status()).toBe(403)
  })

  test("email já cadastrado: mesma resposta pública, nenhuma conta nova", async ({ page }) => {
    const antes = await db.organization.count()
    await cadastrar(page, EMAIL, "Tentativa Duplicada")
    expect(await db.organization.count()).toBe(antes)
    expect(await db.notificationOutbox.count({ where: { modelo: "saas.cadastro.conta_existente", destino: EMAIL } })).toBe(1)
  })

  test("link expirado mostra expiração e oferece reenvio", async ({ page }) => {
    const email = "expira@saas-e2e.invalid"
    await cadastrar(page, email, "Loja Expirada Sintética")
    const { token } = await tokenDaOutbox("saas.cadastro.verificacao", email)
    await db.$executeRaw`UPDATE signup_requests SET "expiraEm" = now() - interval '1 minute' WHERE "emailNormalizado" = ${email}`
    await page.goto("/cadastro/verificar#t=" + token)
    await expect(page.getByTestId("verificacao")).toHaveAttribute("data-estado", "expirado")
    await expect(page.getByTestId("reenvio")).toBeVisible()
    expect(await db.organization.count({ where: { nome: "Loja Expirada Sintética" } })).toBe(0)
  })

  test("recuperação de senha: sem enumeração, token de uso único, sessão antiga revogada", async ({ page, browser }) => {
    // Sessão antiga em outro navegador.
    const antiga = await novaPagina(browser)
    await entrar(antiga, EMAIL, SENHA)
    expect((await sessao(antiga))?.email).toBe(EMAIL)

    for (const email of ["ninguem@saas-e2e.invalid", EMAIL]) {
      await page.goto("/recuperar-senha")
      await page.getByLabel("Email", { exact: true }).fill(email)
      await page.getByRole("button", { name: "Enviar link" }).click()
      await expect(page.getByTestId("recuperar-enviado")).toBeVisible()
    }
    expect(await db.notificationOutbox.count({ where: { modelo: "saas.senha.redefinir", destino: "ninguem@saas-e2e.invalid" } })).toBe(0)
    const { token, dados } = await tokenDaOutbox("saas.senha.redefinir", EMAIL)
    expect(JSON.stringify(dados)).not.toContain(token)

    await page.goto("/redefinir-senha#t=" + token)
    await page.getByLabel("Nova senha", { exact: true }).fill(SENHA_NOVA)
    await page.getByLabel("Confirmação da nova senha", { exact: true }).fill(SENHA_NOVA)
    await page.getByRole("button", { name: "Salvar nova senha" }).click()
    await expect(page.getByTestId("senha-redefinida")).toBeVisible()

    // Uso único.
    const segundo = await page.request.post("/api/auth/senha/redefinir", { data: { token, senha: SENHA_NOVA + "z", confirmacaoSenha: SENHA_NOVA + "z" } })
    expect(segundo.ok()).toBe(false)

    // A sessão antiga deixa de valer.
    await antiga.goto("/dashboard")
    await expect(antiga).toHaveURL(/\/login/)
    expect(await sessao(antiga)).toBeNull()
    await antiga.context().close()

    // Senha antiga recusada, nova aceita.
    const tentativa = await novaPagina(browser)
    await tentativa.goto("/login")
    await tentativa.getByLabel("Email", { exact: true }).fill(EMAIL)
    await tentativa.getByLabel("Senha", { exact: true }).fill(SENHA)
    await tentativa.getByRole("button", { name: "Entrar", exact: true }).click()
    await expect(tentativa).toHaveURL(/\/login/)
    expect(await sessao(tentativa)).toBeNull()
    await tentativa.context().close()
    const nova = await novaPagina(browser)
    await entrar(nova, EMAIL, SENHA_NOVA)
    await nova.context().close()
  })

  test("login legado (sem organização) continua funcionando", async ({ page }) => {
    await entrar(page, "legado@saas-e2e.invalid", process.env.SAAS_E2E_SENHA_LEGADO ?? "")
    const u = await sessao(page)
    expect(u.email).toBe("legado@saas-e2e.invalid")
    expect(u.accessScope ?? null).toBeNull()
  })
})

test.describe("@indisponivel flag pública sem enforcement efetivo", () => {
  test("cadastro público continua fechado mesmo com SAAS_CADASTRO_PUBLICO=on", async ({ page }) => {
    await page.goto("/cadastro")
    await expect(page.getByTestId("cadastro-indisponivel")).toBeVisible()
    const r = await page.request.post("/api/saas/cadastro", { data: {} })
    expect(r.status()).toBe(503)
    await page.goto("/login")
    await expect(page.getByText("Esqueci minha senha")).toHaveCount(0)
  })
})

test.describe("@atestacao laboratório com identidade que não bate com a marca do banco", () => {
  test("todas as rotas que gravam respondem 503 e nada é gravado", async ({ page }) => {
    const antes = await contagens()
    for (const [rota, corpo] of [
      ["/api/saas/cadastro", { email: "atestacao@saas-e2e.invalid" }],
      ["/api/saas/cadastro/reenviar", { email: "atestacao@saas-e2e.invalid" }],
      ["/api/saas/cadastro/verificar", { token: "x".repeat(43), acao: "consultar" }],
      ["/api/auth/senha/esqueci", { email: "atestacao@saas-e2e.invalid" }],
      ["/api/auth/senha/redefinir", { token: "x".repeat(43), senha: "x", confirmacaoSenha: "x" }],
    ] as const) {
      const r = await page.request.post(rota, { data: corpo })
      expect({ rota, status: r.status() }).toEqual({ rota, status: 503 })
    }
    expect(await contagens()).toEqual(antes)
  })
})

async function contagens() {
  const db = new PrismaClient({ datasourceUrl: url })
  try {
    const [r] = await db.$queryRawUnsafe<{ cadastros: number; limites: number; outbox: number; tokens: number }[]>(
      `SELECT (SELECT count(*)::int FROM signup_requests) AS cadastros, (SELECT count(*)::int FROM saas_rate_limits) AS limites,
              (SELECT count(*)::int FROM notification_outbox) AS outbox, (SELECT count(*)::int FROM password_reset_tokens) AS tokens`)
    return r
  } finally { await db.$disconnect() }
}
