import { describe, expect, it, vi } from "vitest"
import { cifrarToken, gerarTokenBruto } from "@/lib/saas/tokens"
import { resolverConfiguracaoEmail } from "@/lib/saas/email/config"
import { criarAdaptadorResend } from "@/lib/saas/email/resend"
import { escaparHtml, modeloExiste, renderizarModelo } from "@/lib/saas/email/modelos"
import {
  MAPA_EVENTO_INTERNO_PARA_EMAIL,
  MODELOS_ROADMAP_005,
  REGUA_ENVIO_REAL_AUTORIZADO,
  categoriaOpcionalDoModelo,
  modeloAutorizadoParaEnvioReal,
  resolverIdentidadeEmailPlataforma,
} from "@/lib/saas/comunicacao/politica"
import {
  gerarTokenDescadastro,
  montarLinkDescadastroSeguro,
  validarTokenDescadastro,
} from "@/lib/saas/comunicacao/descadastro"
import {
  avaliarElegibilidadePura,
  resolverAmbienteComunicacao,
  type ContextoElegibilidadePuro,
} from "@/lib/saas/comunicacao/elegibilidade"
import { avaliarMarcosTemporais } from "@/lib/saas/comunicacao/regua"
import {
  CRON_ORCAMENTO_ETAPAS_MS,
  CRON_ORCAMENTO_GLOBAL_MS,
  calcularPrazoEtapa,
} from "@/lib/saas/cron"
import {
  WHATSAPP_PLATAFORMA_ATIVO,
  validarPreparacaoWhatsAppSaas,
} from "@/lib/saas/comunicacao/whatsapp-contrato"

const SEGREDO = "segredo-sintetico-saas-005-testes-32bytes"
const ENV_BASE = {
  NEXTAUTH_URL: "https://app.omnigestao.invalid",
  AUTH_SECRET: SEGREDO,
  SAAS_EMAIL_REMETENTE: "OmniGestão Pro <avisos@avisos.omnigestao.invalid>",
  SAAS_EMAIL_REPLY_TO: "suporte@omnigestao.invalid",
}

function contextoBase(override: Partial<ContextoElegibilidadePuro> = {}): ContextoElegibilidadePuro {
  const agora = new Date("2026-12-20T12:00:00.000Z")
  return {
    modelo: "saas.regua.teste_vencendo_48h",
    destino: "dono@loja.invalid",
    dados: { ambiente: "laboratorio" },
    agora,
    ambienteAtual: "laboratorio",
    organizacao: {
      id: "org-1",
      contatoEmail: "dono@loja.invalid",
      temMembroAtivoComDestino: true,
      destinatarioPertenceAMembroRevogado: false,
    },
    assinatura: {
      organizationId: "org-1",
      planoId: "vendas_estoque",
      status: "trialing",
      trialEndsAt: new Date(agora.getTime() + 24 * 3_600_000),
      currentPeriodEnd: null,
      graceEndsAt: null,
      suspendedMode: null,
      limitedSince: null,
      limiteUsuariosPorLoja: 2,
      cortesiaAte: null,
      provedorSubscriptionId: null,
      cancelAtPeriodEnd: false,
    },
    cobrancaStatus: null,
    temCobrancaEmAbertoOuVencida: false,
    categoriaOpcionalHabilitada: true,
    ...override,
  }
}

describe("SAAS-005 · Política, Trava de Envio Real e 14 Modelos PT-BR", () => {
  it("mantém trava literal REGUA_ENVIO_REAL_AUTORIZADO = false e bloqueia envio real dos novos modelos mesmo com flags ON", async () => {
    expect(REGUA_ENVIO_REAL_AUTORIZADO).toBe(false)
    expect(modeloAutorizadoParaEnvioReal("saas.regua.boas_vindas")).toBe(false)
    expect(modeloAutorizadoParaEnvioReal("saas.regua.pagamento_confirmado")).toBe(false)
    expect(modeloAutorizadoParaEnvioReal("saas.teste_infra")).toBe(true)

    const fetchImpl = vi.fn(async () => ({ status: 200, json: async () => ({ id: "msg_errado" }) }))
    const cfg = resolverConfiguracaoEmail(
      {
        SAAS_EMAIL_ENVIO: "on",
        RESEND_API_KEY: "re_sintetica_1234567890",
        SAAS_EMAIL_REMETENTE: "no-reply@exemplo.invalid",
        SAAS_EMAIL_DESTINOS_TESTE: "qa@teste.invalid",
      },
      { fetchImpl },
    )
    expect(cfg.modo).toBe("real_restrito")
    const r = await cfg.adaptador.enviar({
      para: "qa@teste.invalid",
      assunto: "Teste",
      texto: "Corpo",
      modelo: "saas.regua.boas_vindas",
      idempotencyKey: "outbox:bloqueio-1",
    })
    expect(r).toMatchObject({ ok: true, provedor: "registro", enviadoDeVerdade: false })
    // P0-1: modelo vazio/desconhecido também falha fechado (nunca dispara Resend)
    const rVazio = await cfg.adaptador.enviar({
      para: "qa@teste.invalid",
      assunto: "Teste",
      texto: "Corpo",
      modelo: "",
      idempotencyKey: "outbox:bloqueio-vazio",
    })
    expect(rVazio).toMatchObject({ ok: true, provedor: "registro", enviadoDeVerdade: false })
    expect(fetchImpl).not.toHaveBeenCalled()
    // P0-3: cobranca_renovacao (paga) mapeia para pagamento_confirmado
    expect(MAPA_EVENTO_INTERNO_PARA_EMAIL["cobranca_renovacao"]).toBe("saas.regua.pagamento_confirmado")
    // SAAS-006A (§4 Ponto B): VERCEL_ENV=production + SAAS_COBRANCA_AMBIENTE=sandbox é contraditório → falha fechado
    expect(resolverAmbienteComunicacao({ VERCEL_ENV: "production", SAAS_COBRANCA_AMBIENTE: "sandbox" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ VERCEL_ENV: "preview", SAAS_COBRANCA_AMBIENTE: "sandbox" })).toBe("sandbox")
  })

  it("renderiza TODOS os 14 modelos do roadmap em PT-BR com texto + HTML, origem oficial e sem dados sensíveis", () => {
    expect(MODELOS_ROADMAP_005).toHaveLength(14)
    const linkCifrado = cifrarToken(gerarTokenBruto(), SEGREDO)

    for (const modelo of MODELOS_ROADMAP_005) {
      expect(modeloExiste(modelo)).toBe(true)
      const render = renderizarModelo(
        modelo,
        {
          organizationId: "org-sintetica-1",
          nome: "Maria <script>alert(1)</script>",
          nomeLoja: "Loja \"R&M\" & Filhos",
          empresa: "Empresa <img src=x onerror=alert(1)>",
          valorCentavos: 6990,
          trialEndsAt: "2026-12-27T12:00:00.000Z",
          currentPeriodEnd: "2027-01-27T12:00:00.000Z",
          graceEndsAt: "2026-12-30T12:00:00.000Z",
          vencimento: "2026-12-27T00:00:00.000Z",
          linkCifrado,
        },
        ENV_BASE,
      )
      expect(render, `modelo ${modelo} não renderizou`).not.toBeNull()
      expect(render!.assunto.length).toBeGreaterThan(8)
      expect(render!.assunto).not.toMatch(/[\r\n]/)
      expect(render!.texto.length).toBeGreaterThan(40)
      expect(render!.html).toBeDefined()
      // Proteção contra XSS no HTML
      expect(render!.html).not.toContain("<script>")
      expect(render!.html).not.toContain("<img src=x")
      // Links exclusivamente da origem oficial
      expect(render!.texto).toContain("https://app.omnigestao.invalid/")
      // Nunca promete Pix Automático
      expect(render!.texto.toLowerCase()).not.toContain("pix automático")
      expect(render!.html!.toLowerCase()).not.toContain("pix automático")

      // Separação rigorosa: descadastro APENAS em modelos opcionais
      const catOpcional = categoriaOpcionalDoModelo(modelo)
      if (catOpcional) {
        expect(render!.texto).toContain("/suporte#descadastrar=")
        expect(render!.html).toContain("/suporte#descadastrar=")
        expect(render!.headers?.["List-Unsubscribe"]).toContain("/suporte#descadastrar=")
      } else {
        expect(render!.texto).not.toContain("#descadastrar=")
        expect(render!.headers?.["List-Unsubscribe"]).toBeUndefined()
      }
    }
  })

  it("escapa HTML e remove injeção CRLF de cabeçalhos no adaptador Resend", async () => {
    expect(escaparHtml(`<b>"O'Brien" & Co</b>`)).toBe("&lt;b&gt;&quot;O&#39;Brien&quot; &amp; Co&lt;/b&gt;")
    const fetchImpl = vi.fn(async () => ({ status: 200, json: async () => ({ id: "m_ok" }) }))
    const adaptador = criarAdaptadorResend({
      apiKey: "re_sintetico",
      remetente: "OmniGestão <avisos@exemplo.invalid>\r\nBcc: atacante@evil.invalid",
      fetchImpl,
    })
    await adaptador.enviar({
      para: "destino@exemplo.invalid",
      assunto: "Assunto\r\nBcc: atacante@evil.invalid",
      texto: "Corpo limpo",
      modelo: "saas.teste_infra",
      replyTo: "suporte@exemplo.invalid\r\nX-Evil: 1",
      headers: {
        "List-Unsubscribe": "<https://app.omnigestao.invalid/suporte#descadastrar=abc>\r\nInjected: yes",
        "X-Header-Nao-Permitido": "bloqueado",
      },
      idempotencyKey: "outbox:crlf-1",
    })
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, { body: string }]
    const payload = JSON.parse(init.body) as {
      from: string
      subject: string
      reply_to?: string
      headers?: Record<string, string>
    }
    expect(payload.from).not.toMatch(/[\r\n]/)
    expect(payload.subject).not.toMatch(/[\r\n]/)
    expect(payload.reply_to).not.toMatch(/[\r\n]/)
    expect(payload.headers?.["List-Unsubscribe"]).not.toMatch(/[\r\n]/)
    expect(payload.headers?.["X-Header-Nao-Permitido"]).toBeUndefined()
  })

  it("valida identidade de email preparada para homologação Resend", () => {
    const id = resolverIdentidadeEmailPlataforma(ENV_BASE)
    expect(id.dominioRemetente).toBe("avisos.omnigestao.invalid")
    expect(id.replyTo).toBe("suporte@omnigestao.invalid")
    expect(id.prontoParaHomologacaoResend).toBe(true)
    expect(id.pendenciasDnsObrigatorias.join(" ")).toContain("SPF")
    expect(id.pendenciasDnsObrigatorias.join(" ")).toContain("DKIM")
    expect(id.pendenciasDnsObrigatorias.join(" ")).toContain("DMARC")
  })
})

describe("SAAS-005 · Token de Descadastro Seguro (HMAC + Escopo Mínimo)", () => {
  it("gera e valida token válido, recusa adulteração, expiração e segredo errado", () => {
    const agora = new Date("2026-12-20T12:00:00.000Z")
    const token = gerarTokenDescadastro(
      { organizationId: "org-123", categoria: "dicas_onboarding", agora, validadeSegundos: 3600 },
      SEGREDO,
    )
    const link = montarLinkDescadastroSeguro("https://app.omnigestao.invalid", token)
    expect(link).toContain("/suporte#descadastrar=")
    expect(link).not.toContain("?token=")

    const ok = validarTokenDescadastro(token, SEGREDO, new Date(agora.getTime() + 1800_000))
    expect(ok).toMatchObject({ ok: true, organizationId: "org-123", categoria: "dicas_onboarding" })

    // Adulteração do payload
    const [corpo, mac] = token.split(".")
    const adulterado = `${Buffer.from(JSON.stringify({ v: 1, o: "org-outra", c: "dicas_onboarding", e: 9999999999 })).toString("base64url")}.${mac}`
    expect(validarTokenDescadastro(adulterado, SEGREDO, agora)).toEqual({ ok: false, motivo: "assinatura_invalida" })

    // Adulteração da assinatura
    expect(validarTokenDescadastro(`${corpo}.assinatura_invalida`, SEGREDO, agora)).toEqual({ ok: false, motivo: "assinatura_invalida" })

    // Segredo errado
    expect(validarTokenDescadastro(token, "outro-segredo-completamente-diferente", agora)).toEqual({ ok: false, motivo: "assinatura_invalida" })

    // Expirado
    expect(validarTokenDescadastro(token, SEGREDO, new Date(agora.getTime() + 7200_000))).toEqual({ ok: false, motivo: "expirado" })
  })
})

describe("SAAS-005 · Elegibilidade Dinâmica e Anti-Explosão do Cron", () => {
  it("cobre todos os cenários de supressão e elegibilidade pura (§5)", () => {
    expect(avaliarElegibilidadePura(contextoBase())).toEqual({ elegivel: true })

    // Cliente contratou durante o teste
    expect(
      avaliarElegibilidadePura(
        contextoBase({
          assinatura: { ...contextoBase().assinatura, status: "active", provedorSubscriptionId: "sub_123" },
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "ja_contratou_ou_ativo" })

    // Teste prorrogado além de 48h
    const agora = contextoBase().agora
    expect(
      avaliarElegibilidadePura(
        contextoBase({
          assinatura: { ...contextoBase().assinatura, trialEndsAt: new Date(agora.getTime() + 5 * 86_400_000) },
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "teste_prorrogado" })

    // Cliente pagou antes do lembrete
    expect(
      avaliarElegibilidadePura(
        contextoBase({
          modelo: "saas.regua.pagamento_pendente",
          cobrancaStatus: "paga",
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "cobranca_ja_paga" })

    // P1-7: pagamento_pendente suprimido quando já em past_due/vencida (evita duplicidade com mensalidade_vencida)
    expect(
      avaliarElegibilidadePura(
        contextoBase({
          modelo: "saas.regua.pagamento_pendente",
          assinatura: { ...contextoBase().assinatura, status: "past_due" },
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" })

    // P1-7: renovacao_proxima suprimida quando período já avançou (pagamento antecipado)
    expect(
      avaliarElegibilidadePura(
        contextoBase({
          modelo: "saas.regua.renovacao_proxima",
          dados: { ambiente: "laboratorio", currentPeriodEnd: new Date(agora.getTime() + 2 * 86_400_000).toISOString() },
          assinatura: {
            ...contextoBase().assinatura,
            status: "active",
            currentPeriodEnd: new Date(agora.getTime() + 32 * 86_400_000),
          },
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "cobranca_ja_paga" })

    // Assinatura cancelada não recebe renovação próxima
    expect(
      avaliarElegibilidadePura(
        contextoBase({
          modelo: "saas.regua.renovacao_proxima",
          assinatura: { ...contextoBase().assinatura, status: "canceled", cancelAtPeriodEnd: true },
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "assinatura_cancelada" })

    // Suspensão administrativa respeitada
    expect(
      avaliarElegibilidadePura(
        contextoBase({
          assinatura: { ...contextoBase().assinatura, status: "suspended", suspendedMode: "limitado" },
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "organizacao_suspensa" })

    // Cortesia ativa não recebe aviso de vencimento ou cobrança
    expect(
      avaliarElegibilidadePura(
        contextoBase({
          assinatura: { ...contextoBase().assinatura, cortesiaAte: new Date(agora.getTime() + 10 * 86_400_000) },
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "cortesia_ativa" })

    // Destinatário alterado ou revogado
    expect(
      avaliarElegibilidadePura(
        contextoBase({ destino: "antigo@loja.invalid" }),
      ),
    ).toEqual({ elegivel: false, motivo: "destinatario_alterado_ou_revogado" })

    expect(
      avaliarElegibilidadePura(
        contextoBase({
          organizacao: { ...contextoBase().organizacao, destinatarioPertenceAMembroRevogado: true },
        }),
      ),
    ).toEqual({ elegivel: false, motivo: "destinatario_alterado_ou_revogado" })

    // Descadastro opcional suprime dicas_dia_3, mas NUNCA suprime redefinição de senha nem teste_vencendo_48h
    expect(
      avaliarElegibilidadePura(
        contextoBase({ modelo: "saas.regua.dicas_dia_3", categoriaOpcionalHabilitada: false }),
      ),
    ).toEqual({ elegivel: false, motivo: "descadastro_opcional" })
    expect(
      avaliarElegibilidadePura(
        contextoBase({ modelo: "saas.regua.teste_vencendo_48h", categoriaOpcionalHabilitada: false }),
      ),
    ).toEqual({ elegivel: true })
    expect(
      avaliarElegibilidadePura(
        contextoBase({ modelo: "saas.senha.redefinir", categoriaOpcionalHabilitada: false }),
      ),
    ).toEqual({ elegivel: true })

    // Isolamento de ambiente (laboratório nunca envia em produção)
    expect(
      avaliarElegibilidadePura(
        contextoBase({ dados: { ambiente: "laboratorio" }, ambienteAtual: "producao" }),
      ),
    ).toEqual({ elegivel: false, motivo: "ambiente_incompativel" })
  })

  it("cron atrasado no Dia 6 NÃO gera rajada de boas-vindas/D1/D3 — apenas teste_vencendo_48h", () => {
    const inicio = new Date("2026-12-01T10:00:00.000Z")
    const fim = new Date("2026-12-08T10:00:00.000Z")
    const dia6 = new Date("2026-12-07T10:00:00.000Z")

    const candidatos = avaliarMarcosTemporais(
      { id: "org-1", nome: "Loja A", createdAt: inicio },
      {
        id: "sub-1",
        planoId: "vendas_estoque",
        status: "trialing",
        trialStartedAt: inicio,
        trialEndsAt: fim,
        currentPeriodEnd: null,
        graceEndsAt: null,
        suspendedMode: null,
        limitedSince: null,
        limiteUsuariosPorLoja: 2,
        cortesiaAte: null,
        precoContratadoCentavos: 6990,
        provedorSubscriptionId: null,
        cancelAtPeriodEnd: false,
      },
      dia6,
      "laboratorio",
    )
    expect(candidatos.map((c) => c.modelo)).toEqual(["saas.regua.teste_vencendo_48h"])
  })
})

describe("SAAS-005 · Orçamento Global do Cron e Preparação WhatsApp", () => {
  it("mantém orçamento global abaixo de maxDuration=60s com soma de etapas limitada", () => {
    expect(CRON_ORCAMENTO_GLOBAL_MS).toBeLessThanOrEqual(45_000)
    const somaEtapas = Object.values(CRON_ORCAMENTO_ETAPAS_MS).reduce((a, b) => a + b, 0)
    expect(somaEtapas).toBeLessThanOrEqual(CRON_ORCAMENTO_GLOBAL_MS)
    expect(calcularPrazoEtapa(10_000, 13_000, 8_000)).toBe(13_000)
    expect(calcularPrazoEtapa(10_000, 30_000, 8_000)).toBe(18_000)
  })

  it("mantém WhatsApp oficial da plataforma estritamente desligado (somente contratos)", () => {
    expect(WHATSAPP_PLATAFORMA_ATIVO).toBe(false)
    expect(
      validarPreparacaoWhatsAppSaas({
        dedupeKey: "wa:test:1",
        organizationId: "org-1",
        destinoE164: "+5511999999999",
        modeloInterno: "saas.regua.teste_vencendo_48h",
        parametros: { empresa: "Teste" },
        consentimentoVerificado: false,
      }),
    ).toEqual({ ok: false, motivo: "WHATSAPP_PLATAFORMA_DESLIGADO_SAAS_005" })
  })
})
