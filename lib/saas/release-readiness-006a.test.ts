import { describe, expect, it, vi } from "vitest"
import { ATIVACAO_COMERCIAL_LIBERADA, lerSaasFlags, pendenciasAberturaPublica } from "@/lib/saas/flags"
import { COBRANCA_PRODUCAO_LIBERADA, PIX_AUTOMATICO_HOMOLOGADO, CARTAO_SANDBOX_HOMOLOGADO, resolverAmbienteCobranca } from "@/lib/saas/billing/ambiente"
import { REGUA_ENVIO_REAL_AUTORIZADO, modeloAutorizadoParaEnvioReal } from "@/lib/saas/comunicacao/politica"
import { WHATSAPP_PLATAFORMA_ATIVO } from "@/lib/saas/comunicacao/whatsapp-contrato"
import { TEXTOS_JURIDICOS_APROVADOS, normalizarWhatsapp } from "@/lib/saas/cadastro/contrato"
import { resolverConfiguracaoEmail } from "@/lib/saas/email/config"
import { criarAdaptadorResend } from "@/lib/saas/email/resend"
import { avaliarElegibilidadePura, resolverAmbienteComunicacao } from "@/lib/saas/comunicacao/elegibilidade"
import {
  gerarConviteRollout,
  resolverConfiguracaoRollout,
  validarConviteRollout,
} from "@/lib/saas/cadastro/rollout"
import { avaliarAlertasOperacionaisSaas } from "@/lib/saas/observabilidade"

const SEGREDO = "segredo-saas-006a-testes-unitarios-32b"

describe("SAAS-006A · Travas Literais de Ativação Comercial (§4, §9, §10, §16)", () => {
  it("mantém TODAS as travas literais comerciais desligadas antes da homologação externa", () => {
    expect(ATIVACAO_COMERCIAL_LIBERADA).toBe(false)
    expect(COBRANCA_PRODUCAO_LIBERADA).toBe(false)
    expect(PIX_AUTOMATICO_HOMOLOGADO).toBe(false)
    expect(CARTAO_SANDBOX_HOMOLOGADO).toBe(false)
    expect(REGUA_ENVIO_REAL_AUTORIZADO).toBe(false)
    expect(WHATSAPP_PLATAFORMA_ATIVO).toBe(false)
    expect(TEXTOS_JURIDICOS_APROVADOS).toBe(false)

    // Mesmo com todas as envs ligadas, cadastroPublico segue false
    const flags = lerSaasFlags({
      SAAS_CADASTRO_PUBLICO: "on",
      SAAS_ENTITLEMENT_ENFORCE: "on",
      SAAS_PROXY_CONFIAVEL: "vercel",
      VERCEL: "1",
    })
    expect(flags.cadastroPublico).toBe(false)
    expect(pendenciasAberturaPublica({
      SAAS_ENTITLEMENT_ENFORCE: "on",
      SAAS_PROXY_CONFIAVEL: "vercel",
      VERCEL: "1",
    })).toEqual(["ativacao_comercial"])
  })
})

describe("SAAS-006A · Isolamento Absoluto de Ambientes e Configurações Contraditórias (§4 Pontos A e B)", () => {
  it("Ponto B: VERCEL_ENV=production NUNCA aceita SAAS_COBRANCA_AMBIENTE=sandbox/laboratorio ou sinais de laboratório", () => {
    expect(resolverAmbienteComunicacao({ VERCEL_ENV: "production", SAAS_COBRANCA_AMBIENTE: "sandbox" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ VERCEL_ENV: "production", SAAS_COBRANCA_AMBIENTE: "laboratorio" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ VERCEL_ENV: "production", SAAS_LABORATORIO_ID: "lab-1234567890abcdef" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ VERCEL_ENV: "production", SAAS_CADASTRO_LABORATORIO: "on" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ VERCEL_ENV: "production" })).toBe("producao")

    // Preview na Vercel com sinal de laboratório ou produção também falha fechado
    expect(resolverAmbienteComunicacao({ VERCEL: "1", VERCEL_ENV: "preview", SAAS_COBRANCA_AMBIENTE: "laboratorio" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ VERCEL: "1", VERCEL_ENV: "preview", SAAS_COBRANCA_AMBIENTE: "producao" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ VERCEL: "1", VERCEL_ENV: "preview", SAAS_COBRANCA_AMBIENTE: "sandbox" })).toBe("sandbox")

    // Local com SAAS_COBRANCA_AMBIENTE=producao falha fechado
    expect(resolverAmbienteComunicacao({ SAAS_COBRANCA_AMBIENTE: "producao" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ SAAS_COBRANCA_AMBIENTE: "laboratorio" })).toBe("laboratorio")

    // Cobrança em produção com sandbox falha fechado
    expect(resolverAmbienteCobranca({ SAAS_COBRANCA: "on", SAAS_COBRANCA_AMBIENTE: "sandbox", VERCEL_ENV: "production" })).toEqual({
      ok: false,
      motivo: "sandbox_em_producao",
    })
  })

  it("Ponto A + B: email falha fechado em ambiente contraditório ou de laboratório, e bloqueia todos os modelos novos", async () => {
    const fetchImpl = vi.fn(async () => ({ status: 200, json: async () => ({ id: "msg_nunca" }) }))
    const baseEnv = {
      SAAS_EMAIL_ENVIO: "on",
      RESEND_API_KEY: "re_sintetica_1234567890",
      SAAS_EMAIL_REMETENTE: "OmniGestão <avisos@exemplo.invalid>",
      SAAS_EMAIL_DESTINOS_TESTE: "qa@teste.invalid",
    }

    // 1. Produção + Sandbox contraditório → registro (ambiente_contraditorio)
    const cfgContrad = resolverConfiguracaoEmail({ ...baseEnv, VERCEL_ENV: "production", SAAS_COBRANCA_AMBIENTE: "sandbox" }, { fetchImpl })
    expect(cfgContrad.modo).toBe("registro")
    expect(cfgContrad.motivo).toBe("ambiente_contraditorio")

    // 2. Laboratório com flags de email ON → registro (laboratorio_bloqueia_envio_real)
    const cfgLab = resolverConfiguracaoEmail({ ...baseEnv, SAAS_COBRANCA_AMBIENTE: "laboratorio" }, { fetchImpl })
    expect(cfgLab.modo).toBe("registro")
    expect(cfgLab.motivo).toBe("laboratorio_bloqueia_envio_real")

    // 3. Mesmo em real_restrito limpo, NENHUM modelo novo da régua sai pelo Resend
    const cfgLimpo = resolverConfiguracaoEmail({ ...baseEnv, VERCEL: "1", VERCEL_ENV: "preview", SAAS_COBRANCA_AMBIENTE: "sandbox" }, { fetchImpl })
    expect(cfgLimpo.modo).toBe("real_restrito")
    expect(modeloAutorizadoParaEnvioReal("saas.regua.boas_vindas")).toBe(false)
    const resRegua = await cfgLimpo.adaptador.enviar({
      para: "qa@teste.invalid",
      assunto: "A",
      texto: "B",
      modelo: "saas.regua.boas_vindas",
      idempotencyKey: "k-regua",
    })
    expect(resRegua).toMatchObject({ ok: true, provedor: "registro", enviadoDeVerdade: false })
    expect(fetchImpl).not.toHaveBeenCalled()

    // 4. Elegibilidade em ambiente contraditório suprime incondicionalmente
    const agora = new Date("2026-12-20T12:00:00.000Z")
    const dec = avaliarElegibilidadePura({
      modelo: "saas.regua.teste_vencendo_48h",
      destino: "a@b.invalid",
      dados: {},
      agora,
      ambienteAtual: "bloqueado_contradicao",
      organizacao: { id: "o1", contatoEmail: "a@b.invalid", temMembroAtivoComDestino: true, destinatarioPertenceAMembroRevogado: false },
      assinatura: {
        organizationId: "o1", planoId: "vendas_estoque", status: "trialing",
        trialEndsAt: new Date(agora.getTime() + 12 * 3_600_000), currentPeriodEnd: null, graceEndsAt: null,
        suspendedMode: null, limitedSince: null, limiteUsuariosPorLoja: 2, cortesiaAte: null,
        provedorSubscriptionId: null, cancelAtPeriodEnd: false,
      },
      cobrancaStatus: null,
      temCobrancaEmAbertoOuVencida: false,
      categoriaOpcionalHabilitada: true,
    })
    expect(dec).toEqual({ elegivel: false, motivo: "ambiente_incompativel" })
  })
})

describe("SAAS-006A · Hardening F-04, Rollout Gradual (Convites/Teto) e Observabilidade (§3, §9, §12)", () => {
  it("F-04: normalizarWhatsapp remove zeros iniciais do DDD evitando bypass de TrialGrant", () => {
    expect(normalizarWhatsapp("011999990000")).toBe("5511999990000")
    expect(normalizarWhatsapp("(011) 99999-0000")).toBe("5511999990000")
    expect(normalizarWhatsapp("005511999990000")).toBe("5511999990000")
  })

  it("Rollout gradual: gera, valida, expira e revoga convite HMAC sem contornar captcha/verificação", () => {
    const agora = new Date("2026-12-20T12:00:00.000Z")
    const expira = new Date(agora.getTime() + 3_600_000)
    const convite = gerarConviteRollout({ id: "conv_piloto_01", lote: "onda-1", expiraEm: expira }, SEGREDO)

    expect(validarConviteRollout(convite, SEGREDO, { agora })).toMatchObject({ ok: true, id: "conv_piloto_01", lote: "onda-1" })
    expect(validarConviteRollout(convite, SEGREDO, { agora, convitesRevogados: new Set(["conv_piloto_01"]) })).toEqual({ ok: false, motivo: "revogado" })
    expect(validarConviteRollout(convite, SEGREDO, { agora: new Date(expira.getTime() + 60_000) })).toEqual({ ok: false, motivo: "expirado" })
    expect(validarConviteRollout(convite, "outro-segredo-invalido-0123456789", { agora })).toEqual({ ok: false, motivo: "assinatura_invalida" })
    expect(resolverConfiguracaoRollout({})).toMatchObject({ modo: "fechado", ativacaoComercialLiberada: false })
  })

  it("Observabilidade (§12): dispara alertas determinísticos sem PII e Resend respeita timeoutMs por chamada", async () => {
    const alertas = avaliarAlertasOperacionaisSaas({
      cronDecorridoMs: 42_000,
      cronInterrompidoPorPrazo: true,
      outboxFalhas: 4,
      outboxDesconhecidos: 2,
      cobrancaErrosOuRevisoes: 1,
      webhookReagendados: 5,
      cadastroErros: 12,
      provisionamentoFalhas: 1,
      autorizacaoRecusas: 25,
    })
    expect(alertas).toHaveLength(9)
    expect(alertas.map((a) => a.codigo)).toContain("CRON_INTERROMPIDO_POR_PRAZO")
    expect(alertas.map((a) => a.codigo)).toContain("OUTBOX_RESULTADOS_DESCONHECIDOS")

    let recebeuSignal: AbortSignal | undefined
    const adaptador = criarAdaptadorResend({
      apiKey: "re_sintetico",
      remetente: "no-reply@exemplo.invalid",
      timeoutMs: 10_000,
      fetchImpl: async (_u, init) => {
        recebeuSignal = init.signal
        return { status: 200, json: async () => ({ id: "ok_1" }) }
      },
    })
    await adaptador.enviar({
      para: "qa@teste.invalid",
      assunto: "Teste",
      texto: "Corpo",
      modelo: "saas.teste_infra",
      timeoutMs: 1_500,
      idempotencyKey: "k-timeout",
    })
    expect(recebeuSignal).toBeDefined()
  })
})
