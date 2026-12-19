import { expect, test, type Page } from "@playwright/test"
import bcrypt from "bcryptjs"
import { PrismaClient } from "../../generated/prisma"
import { decifrarToken } from "../../lib/saas/tokens"

/**
 * OMNI-SAAS-006A (§5 e §6) — Homologação Integrada do Ciclo Comercial Completo em Laboratório.
 *
 * A MESMA organização percorre de ponta a ponta (servidor Next.js real + PostgreSQL 17 descartável
 * + provedor sintético em memória):
 *   1. Landing `/gestao-lojas` (comunicação atual preservada enquanto ativação comercial OFF);
 *   2. Cadastro `/cadastro` → token cifrado na outbox → verificação `/cadastro/verificar#t=...`
 *      com senha → criação atômica de Organization + Store + AdminUser + 7 dias grátis;
 *   3. Login do titular → confirmação dos 7 dias gratuitos;
 *   4. Cadastrar produto → abrir caixa → realizar venda → consultar estoque e vendas/financeiro;
 *   5. Criar 2º usuário (ok) → recusar 3º usuário (403 ASSINATURA_LIMITE_USUARIOS);
 *   6. Aviso de vencimento (<48h → `teste_48h`);
 *   7. Simular vencimento pelo relógio confiável do banco → preservar regularização/fechamento
 *      do caixa aberto antes do vencimento → bloquear novo caixa (modo limitado, nada apagado);
 *   8. Contratar plano (Pix sintético) → confirmar pagamento sintético via webhook real com token →
 *      restaurar acesso pleno (`active`) + emitir notificação correspondente;
 *   9. Consultar ESTA MESMA organização no painel administrativo (`/dashboard/plataforma`) como PLATFORM_ADMIN;
 *  10. Cancelar renovação → preservar período pago (`pleno` até `currentPeriodEnd`);
 *  11. Reativar assinatura;
 *  12. Regressão de loja legada (`loja-1`, `organizationId = NULL`): pleno, sem assinatura, sem limite
 *      de usuários, sem bloqueio de PDV/Caixa/Estoque/Financeiro.
 */

const url = process.env.SAAS_TEST_DATABASE_URL ?? ""
const segredo = process.env.SAAS_E2E_AUTH_SECRET || process.env.AUTH_SECRET || ""
const webhookToken = process.env.SAAS_E2E_WEBHOOK_TOKEN || process.env.ASAAS_WEBHOOK_TOKEN || ""
if (!process.env.SAAS_E2E_BASE_URL || !/^postgresql:\/\/[^@]+@(localhost|127\.0\.0\.1):/.test(url) || segredo.length < 16 || webhookToken.length < 32) {
  throw new Error("SAAS_E2E_ISOLATION_REQUIRED")
}

const db = new PrismaClient({ datasourceUrl: url })
test.afterAll(async () => {
  await db.$disconnect()
})

const H = 60 * 60 * 1000
const EMAIL_TITULAR = "ciclo.completo.006a@saas-e2e.invalid"
const SENHA_TITULAR = "Sintetica" + "Ciclo006a!"
const NOME_LOJA = "Bazar Ciclo Completo 006A"
const CPF_SINTETICO = "11144477735" // distinto do SAAS-003 (CPF é único entre organizações)

const EMAIL_PLAT_ADMIN = "plat.admin.006a@saas-e2e.invalid"
const SENHA_PLAT = "Sintetica" + "Plat006a!"

const EMAIL_LEGADO = "owner@legado.invalid"
const SENHA_LEGADO = "Sintetica" + "Legado006a!"

let orgId = ""
let storeId = ""
let produtoId = ""
let sessaoCaixaId = ""

const agoraBanco = async () => (await db.$queryRaw<{ agora: Date }[]>`SELECT now() AS agora`)[0].agora

async function entrar(page: Page, email: string, senha: string, storeCookie?: string) {
  if (storeCookie) {
    await page.context().addInitScript((id) => {
      try {
        localStorage.setItem("assistec-pro-loja-ativa-v1", id)
      } catch {
        /* ignore */
      }
    }, storeCookie)
  }
  await page.goto("/login?email=" + encodeURIComponent(email))
  await page.getByLabel("Senha", { exact: true }).fill(senha)
  await page.getByRole("button", { name: "Entrar", exact: true }).click()
  await expect(page).toHaveURL(/\/(dashboard|conta)/, { timeout: 25_000 })
}

async function fecharModaisIniciais(page: Page) {
  const modal = page.getByRole("dialog", { name: /Boas-vindas|Primeiro acesso/i })
  if (await modal.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false)) {
    // O modal de boas-vindas carrega os dados salvos antes de mostrar "Voltar depois"; sem ele, usa o fechar (X).
    const pular = modal.getByRole("button", { name: /Voltar depois|Agora não|Fechar|Close/i }).first()
    await pular.waitFor({ state: "visible", timeout: 10_000 }).catch(() => {})
    if (await pular.isVisible()) await pular.click()
    else await page.keyboard.press("Escape")
    await expect(modal).toBeHidden()
  }
}

test.describe.serial("@saas006a ciclo comercial completo + regressão legado", () => {
  test.beforeAll(async () => {
    const hashPlat = await bcrypt.hash(SENHA_PLAT, 10)
    await db.adminUser.upsert({
      where: { email: EMAIL_PLAT_ADMIN },
      create: {
        name: "Admin Plataforma 006A",
        email: EMAIL_PLAT_ADMIN,
        password: hashPlat,
        role: "SUPER_ADMIN",
        accessScope: "PLATFORM",
        active: true,
      },
      update: { password: hashPlat, active: true, accessScope: "PLATFORM", role: "SUPER_ADMIN" },
    })

    // Atualiza senha sintética do dono legado `legado-owner` (loja-1 / loja-2, organizationId = NULL)
    const hashLegado = await bcrypt.hash(SENHA_LEGADO, 10)
    await db.adminUser.update({
      where: { email: EMAIL_LEGADO },
      data: { password: hashLegado, active: true, mustChangePassword: false },
    })
  })

  test("1. Landing preservada → Cadastro → Verificação → Provisionamento → Login → 7 dias grátis", async ({ page }) => {
    // 1a. Landing preserva comunicação atual enquanto ATIVACAO_COMERCIAL_LIBERADA = false
    await page.goto("/gestao-lojas")
    await expect(page.getByText(/R\$\s*69,90/).filter({ visible: true }).first()).toBeVisible()
    await expect(page.getByTestId("landing-cta-teste-automatico")).toHaveCount(0)

    // 1b. Cadastro self-service em laboratório
    await page.goto("/cadastro")
    await page.getByLabel("Nome completo").fill("Titular Ciclo Completo")
    await page.getByLabel("Nome da empresa ou loja").fill(NOME_LOJA)
    await page.getByLabel("Email", { exact: true }).fill(EMAIL_TITULAR)
    await page.getByLabel("Telefone / WhatsApp").fill("(11) 97777-6666")
    await page.getByLabel("Senha", { exact: true }).fill(SENHA_TITULAR)
    await page.getByLabel("Confirmação da senha", { exact: true }).fill(SENHA_TITULAR)
    await page.getByLabel("Li e entendi o aviso fiscal.").check()
    await page.locator('input[name="aceiteTermos"]').check()
    await page.getByRole("button", { name: "Começar teste grátis de 7 dias" }).click()
    await expect(page.getByTestId("cadastro-enviado")).toBeVisible()

    // 1c. Extrai token da outbox (modo registro, nunca enviado de verdade) e confirma com a senha
    const outboxVerif = await db.notificationOutbox.findFirstOrThrow({
      where: { modelo: "saas.cadastro.verificacao", destino: EMAIL_TITULAR },
      orderBy: { createdAt: "desc" },
    })
    const token = decifrarToken((outboxVerif.dados as { linkCifrado?: string }).linkCifrado, segredo)
    expect(token).toBeTruthy()

    await page.goto("/cadastro/verificar#t=" + token)
    await expect(page.getByTestId("verificacao")).toHaveAttribute("data-estado", "pendente")
    await page.getByLabel("Senha criada no cadastro", { exact: true }).fill(SENHA_TITULAR)
    await page.getByRole("button", { name: "Confirmar e criar minha loja" }).click()
    await expect(page.getByTestId("verificacao")).toHaveAttribute("data-estado", "concluido", { timeout: 20_000 })

    // Recupera a organização e loja criadas
    const org = await db.organization.findFirstOrThrow({
      where: { contatoEmail: EMAIL_TITULAR },
      include: { stores: true, subscription: true },
    })
    orgId = org.id
    storeId = org.stores[0].id
    expect(org.subscription?.status).toBe("trialing")
    expect(org.subscription?.trialEndsAt).not.toBeNull()

    // 1d. Login do titular e confirmação dos 7 dias grátis
    await entrar(page, EMAIL_TITULAR, SENHA_TITULAR, storeId)
    await fecharModaisIniciais(page)
    const statusRes = await page.request.get(`/api/saas/assinatura/status?storeId=${encodeURIComponent(storeId)}`)
    expect(statusRes.status()).toBe(200)
    const statusBody = await statusRes.json()
    expect(statusBody.status).toMatchObject({ comercial: true, modo: "pleno", aviso: "teste", diasRestantes: 7 })
  })

  test("2. Produto → Abrir caixa → Venda → Estoque/Financeiro → 2º usuário OK / 3º recusado", async ({ page }) => {
    await entrar(page, EMAIL_TITULAR, SENHA_TITULAR, storeId)
    await fecharModaisIniciais(page)
    const hdr = { "x-assistec-loja-id": storeId }

    // 2a. Cadastrar produto (contrato REST: name/stock/price)
    const rProd = await page.request.post("/api/produtos", {
      headers: hdr,
      data: { name: "Produto Ciclo 006A", sku: "SKU006A01", barcode: "SKU006A01", stock: 10, price: 50, precoCusto: 20 },
    })
    expect(rProd.status(), await rProd.text()).toBe(201)
    produtoId = (await rProd.json()).produto.id
    expect(produtoId).toBeTruthy()

    // 2b. Abrir caixa
    const rCaixa = await page.request.post("/api/ops/caixa/abrir", { headers: hdr, data: { saldoInicial: 100 } })
    expect(rCaixa.status(), await rCaixa.text()).toBe(200)
    sessaoCaixaId = (await rCaixa.json()).sessaoId
    expect(sessaoCaixaId).toBeTruthy()

    // 2c. Realizar venda no caixa aberto (writer oficial do PDV)
    const sale = {
      id: "VDA-006A-" + Date.now().toString(36), at: new Date().toISOString(), total: 50, sessaoId: sessaoCaixaId, clienteId: null,
      lines: [{ inventoryId: "SKU006A01", name: "Produto Ciclo 006A", quantity: 1, unitPrice: 50, lineTotal: 50 }],
      paymentBreakdown: { dinheiro: 50 },
    }
    const rVenda = await page.request.post("/api/ops/venda-persist", { headers: hdr, data: { sale } })
    expect(rVenda.status(), await rVenda.text()).toBe(200)

    // 2d. Consultar estoque (baixa aplicada) e vendas/financeiro da loja
    const prodDb = await db.produto.findUniqueOrThrow({ where: { id: produtoId } })
    expect(Number(prodDb.stock)).toBe(9)
    expect(await db.venda.count({ where: { storeId } })).toBe(1)

    // 2e. Criar 2º usuário (aprovado) e recusar 3º usuário (403 ASSINATURA_LIMITE_USUARIOS)
    const rU2 = await page.request.post("/api/admin/users", {
      headers: hdr,
      data: { name: "Operador 2", email: "op2.006a@saas-e2e.invalid", role: "OPERADOR", lojaId: storeId },
    })
    expect(rU2.status(), await rU2.text()).toBeLessThan(300)

    const rU3 = await page.request.post("/api/admin/users", {
      headers: hdr,
      data: { name: "Operador 3", email: "op3.006a@saas-e2e.invalid", role: "OPERADOR", lojaId: storeId },
    })
    expect(rU3.status()).toBe(403)
    expect((await rU3.json()).code).toBe("ASSINATURA_LIMITE_USUARIOS")
  })

  test("3. Aviso 48h → Vencimento → Regularização do caixa aberto preservada → Modo limitado bloqueia caixa novo", async ({ page }) => {
    const agora = await agoraBanco()
    // 3a. Simula <48h restantes do teste → aviso teste_48h
    await db.subscription.update({
      where: { organizationId: orgId },
      data: {
        trialStartedAt: new Date(agora.getTime() - 140 * H),
        trialEndsAt: new Date(agora.getTime() + 28 * H),
      },
    })
    await entrar(page, EMAIL_TITULAR, SENHA_TITULAR, storeId)
    await fecharModaisIniciais(page)
    await expect(page.getByTestId("saas-faixa-assinatura")).toHaveAttribute("data-aviso", "teste_48h")

    // 3b. Simula vencimento do teste (relógio do banco: trialEndsAt 1h no passado)
    const agora2 = await agoraBanco()
    await db.subscription.update({
      where: { organizationId: orgId },
      data: {
        trialStartedAt: new Date(agora2.getTime() - 169 * H),
        trialEndsAt: new Date(agora2.getTime() - 1 * H),
      },
    })
    await page.reload()
    await expect(page.getByTestId("saas-faixa-assinatura")).toHaveAttribute("data-aviso", "limitado")

    const hdr = { "x-assistec-loja-id": storeId }
    // 3c. Caixa aberto ANTES do vencimento continua podendo fechar (regularização preservada).
    // Caixa Seguro: a ADMIN da loja confirma a própria senha antes de fechar.
    const rReauth = await page.request.post("/api/auth/store-admin-reauth", { headers: hdr, data: { password: SENHA_TITULAR, sessaoId: sessaoCaixaId } })
    expect(rReauth.status(), await rReauth.text()).toBe(200)
    const rFechar = await page.request.post("/api/ops/caixa/fechar", { headers: hdr, data: { sessaoId: sessaoCaixaId, saldoContado: 150 } })
    expect(rFechar.status(), await rFechar.text()).toBe(200)
    expect((await db.sessaoCaixa.findUniqueOrThrow({ where: { id: sessaoCaixaId } })).status).toBe("FECHADA")

    // 3d. Abrir NOVO caixa em modo limitado é recusado (403 ASSINATURA_CAIXA_NOVO_BLOQUEADO) e dados preservados
    const rNovoCaixa = await page.request.post("/api/ops/caixa/abrir", {
      headers: hdr,
      data: { saldoInicial: 50 },
    })
    expect(rNovoCaixa.status()).toBe(403)
    expect((await rNovoCaixa.json()).code).toBe("ASSINATURA_CAIXA_NOVO_BLOQUEADO")
    expect(await db.produto.count({ where: { storeId } })).toBe(1)
    expect(await db.venda.count({ where: { storeId } })).toBe(1)
  })

  test("4. Contratar Pix → Pagamento sintético via webhook → Acesso pleno restaurado + Notificação → Painel Admin → Cancelar → Reativar", async ({ page, request }) => {
    await entrar(page, EMAIL_TITULAR, SENHA_TITULAR, storeId)
    await fecharModaisIniciais(page)
    const hdr = { "x-assistec-loja-id": storeId }

    // 4a. Contratar plano Pix
    const rContratar = await page.request.post("/api/saas/assinatura", {
      headers: hdr,
      data: { acao: "contratar", metodo: "pix", documento: CPF_SINTETICO, confirmacao: true },
    })
    expect(rContratar.status(), await rContratar.text()).toBe(200)

    const cobranca = await db.billingCharge.findFirstOrThrow({
      where: { organizationId: orgId, status: "pendente" },
      orderBy: { createdAt: "desc" },
    })

    // 4b. Confirmar pagamento sintético via webhook real autenticado
    const rLab = await request.post("/api/saas/assinatura/laboratorio", {
      headers: { "x-laboratorio-token": webhookToken },
      data: { acao: "pagar", cobranca: cobranca.id },
    })
    expect(rLab.status(), await rLab.text()).toBe(200)
    const { evento } = (await rLab.json()) as { evento: unknown }

    const rWh = await request.post("/api/webhooks/billing/asaas", {
      headers: { "asaas-access-token": webhookToken },
      data: evento,
    })
    expect(rWh.status(), await rWh.text()).toBe(200)

    // 4c. Confirma acesso pleno restaurado e notificação emitida
    const subAtiva = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(subAtiva.status).toBe("active")
    expect(subAtiva.currentPeriodEnd).not.toBeNull()

    const notifInterna = await db.notificationOutbox.findFirst({
      where: { organizationId: orgId, modelo: "cobranca_pagamento_confirmado" },
    })
    expect(notifInterna).not.toBeNull()

    const rNotif = await page.request.get("/api/saas/notificacoes", { headers: hdr })
    expect(rNotif.status()).toBe(200)
    const notifBody = await rNotif.json()
    expect(notifBody.avisos.some((a: { tipo: string }) => a.tipo === "pagamento_confirmado")).toBe(true)

    // 4d. Cancelar renovação → preserva acesso pleno durante período pago (`cancelAtPeriodEnd = true`)
    const rCancel = await page.request.post("/api/saas/assinatura", {
      headers: hdr,
      data: { acao: "cancelar", confirmacao: true },
    })
    expect(rCancel.status(), await rCancel.text()).toBe(200)
    const subCanc = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(subCanc.status).toBe("canceled")
    expect(subCanc.cancelAtPeriodEnd).toBe(true)
    const rStCanc = await page.request.get(`/api/saas/assinatura/status?storeId=${encodeURIComponent(storeId)}`)
    expect((await rStCanc.json()).status.modo).toBe("pleno")

    // 4e. Reativar assinatura
    const rReat = await page.request.post("/api/saas/assinatura", {
      headers: hdr,
      data: { acao: "reativar", metodo: "pix", documento: CPF_SINTETICO, confirmacao: true },
    })
    expect(rReat.status(), await rReat.text()).toBe(200)
    const subReat = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(subReat.status).toBe("active")
    expect(subReat.provedorSubscriptionId).not.toBeNull()
  })

  test("5. Consultar a MESMA organização no painel administrativo (/dashboard/plataforma) como PLATFORM_ADMIN", async ({ browser }) => {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    try {
      await entrar(page, EMAIL_PLAT_ADMIN, SENHA_PLAT)
      const rDet = await page.request.get(`/api/platform/saas/clientes/${encodeURIComponent(orgId)}`)
      expect(rDet.status(), await rDet.text()).toBe(200)
      const det = await rDet.json()
      expect(det.detalhe.cliente.organizationId).toBe(orgId)
      expect(det.detalhe.cliente.empresa).toBe(NOME_LOJA)
      expect(det.detalhe.cobrancas.length).toBeGreaterThanOrEqual(1)
      expect(det.detalhe.notificacoes.length).toBeGreaterThanOrEqual(1)
      expect(det.detalhe.historico.length).toBeGreaterThanOrEqual(3)

      // Navega à aba Comercial SaaS na UI real
      await page.goto("/dashboard/plataforma")
      await fecharModaisIniciais(page)
      await page.getByTestId("plataforma-tab-comercial").click({ timeout: 20_000 })
      await expect(page.getByTestId("comercial-hub-real")).toBeVisible()
      await expect(page.getByTestId("comercial-banner-demo")).toHaveCount(0)
      await page.getByTestId("comercial-tab-clientes").click({ timeout: 20_000 })
      await expect(page.getByTestId(`cliente-row-${orgId}`)).toBeVisible({ timeout: 15_000 })
    } finally {
      await ctx.close()
    }
  })

  test("6. §6 Regressão de loja legada (loja-1, organizationId=NULL): pleno, sem assinatura, sem limite, sem bloqueio", async ({ browser }) => {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    try {
      await entrar(page, EMAIL_LEGADO, SENHA_LEGADO, "loja-1")
      await fecharModaisIniciais(page)
      const hdr = { "x-assistec-loja-id": "loja-1" }

      // 6a. Status comercial e notificações retornam 200 com comercial: false (sem faixa nem 404)
      const rSt = await page.request.get("/api/saas/assinatura/status?storeId=loja-1")
      expect(rSt.status()).toBe(200)
      expect((await rSt.json()).status).toEqual({ comercial: false })

      const rNotif = await page.request.get("/api/saas/notificacoes", { headers: hdr })
      expect(rNotif.status()).toBe(200)
      expect(await rNotif.json()).toEqual({ ok: true, comercial: false, avisos: [] })

      // 6b. Sem limite de usuários na loja legada (cria 3º usuário livremente)
      for (const n of [1, 2, 3]) {
        const rU = await page.request.post("/api/admin/users", {
          headers: hdr,
          data: { name: `Legado User ${n}`, email: `legado.u${n}.006a@legado.invalid`, role: "OPERADOR", lojaId: "loja-1" },
        })
        expect(rU.status(), await rU.text()).toBeLessThan(300)
      }

      // 6c. Abre caixa livremente na loja legada e organizationId segue NULL
      const rCx = await page.request.post("/api/ops/caixa/abrir", {
        headers: hdr,
        data: { saldoInicial: 200 },
      })
      expect(rCx.status(), await rCx.text()).toBeLessThan(300)

      const loja1 = await db.store.findUniqueOrThrow({ where: { id: "loja-1" }, select: { organizationId: true } })
      expect(loja1.organizationId).toBeNull()
    } finally {
      await ctx.close()
    }
  })
})
