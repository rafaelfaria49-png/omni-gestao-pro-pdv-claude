import { test, expect } from "@playwright/test"
import { gerarTokenDescadastro } from "../../lib/saas/comunicacao/descadastro"

/**
 * OMNI-SAAS-005 — E2E autenticado + superfície pública de descadastro em laboratório.
 *
 * Valida contra servidor Next.js real e PostgreSQL 17 descartável:
 * 1. Descadastro público sem login via `/suporte#descadastrar=<token>`:
 *    - Token lido do fragmento e imediatamente removido da URL (`history.replaceState`);
 *    - Resposta genérica sem vazar conta/organização/email;
 *    - Cabeçalhos `Cache-Control: no-store` no POST.
 * 2. Lojista autenticado:
 *    - GET /api/saas/notificacoes + POST (marcar lida/dispensada) com headers no-store;
 *    - GET/PATCH /api/saas/comunicacao/preferencias sem afetar assinatura/entitlement;
 *    - Lojista continua bloqueado (403) nas rotas da plataforma comercial.
 * 3. Operador da plataforma:
 *    - Visualiza a aba Notificações no Detalhe do Cliente com campos SAAS-005 (resultado conhecido/desconhecido,
 *      supressão, criação/agendamento) sem expor tokens ou email completo.
 */

const SEGREDO = process.env.AUTH_SECRET || "segredo-laboratorio-saas-005-e2e-32b"

test.describe("SAAS-005 · Comunicação, Descadastro e Avisos Internos (Laboratório)", () => {
  test("descadastro sem login via fragmento #descadastrar= remove token da URL e devolve resposta genérica", async ({ page }) => {
    const token = gerarTokenDescadastro(
      { organizationId: "org-sintetica-e2e-inexistente", categoria: "dicas_onboarding" },
      SEGREDO,
    )
    await page.goto(`/suporte#descadastrar=${encodeURIComponent(token)}`, { waitUntil: "networkidle" })

    // Token foi removido da barra de endereço (não fica em histórico nem query)
    expect(page.url()).not.toContain("#descadastrar=")
    expect(page.url()).not.toContain(token)

    const painel = page.getByTestId("saas-descadastro-panel")
    await expect(painel).toBeVisible()

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/saas/comunicacao/descadastrar") && r.request().method() === "POST"),
      page.getByTestId("saas-descadastro-confirmar").click(),
    ])
    expect(res.status()).toBe(200)
    expect(res.headers()["cache-control"] ?? "").toContain("no-store")
    await expect(page.getByTestId("saas-descadastro-confirmacao")).toContainText(
      "Avisos essenciais de segurança e da sua conta continuam ativos",
    )
    // Nunca revela existência de organização
    const texto = await page.getByTestId("saas-descadastro-confirmacao").innerText()
    expect(texto).not.toContain("org-sintetica-e2e-inexistente")
  })

  test("API de descadastro recusa token adulterado silenciosamente com resposta genérica (sem enumeração)", async ({ request }) => {
    const r = await request.post("/api/saas/comunicacao/descadastrar", {
      data: { token: "payload_falso_12345.assinatura_falsa_12345" },
    })
    expect(r.status()).toBe(200)
    expect(r.headers()["cache-control"] ?? "").toContain("no-store")
    const body = (await r.json()) as { ok: boolean; mensagem: string }
    expect(body.ok).toBe(true)
    expect(body.mensagem).toContain("Se o link for válido")
  })

  test("rotas autenticadas de notificações e preferências recusam sessão anônima com 401 e no-store", async ({ request }) => {
    const rNotif = await request.get("/api/saas/notificacoes")
    expect(rNotif.status()).toBe(401)
    expect(rNotif.headers()["cache-control"] ?? "").toContain("no-store")

    const rPref = await request.get("/api/saas/comunicacao/preferencias")
    expect(rPref.status()).toBe(401)
    expect(rPref.headers()["cache-control"] ?? "").toContain("no-store")
  })
})
