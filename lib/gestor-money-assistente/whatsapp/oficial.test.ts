import { describe, expect, it, vi } from "vitest"
import { WhatsAppCloudApiError } from "@/lib/whatsapp"
import { decidirFalha } from "@/lib/gastos/retry"
import { autorizarDatasourceWorker, carregarConfigWorker } from "@/lib/gastos/worker"
import { mesmaBaseWorkerEApp } from "./worker-assistente"
import {
  META_CODE_FORA_JANELA_24H,
  transporteMetaGestao,
  transporteResultadoG006,
  transporteSimulado,
} from "./transporte"
import { handshakeGestao } from "./webhook"

const ENV_OFICIAL_OK = {
  GESTOR_MONEY_ENABLED: "true",
  GESTOR_MONEY_WHATSAPP_GESTAO: "ligado",
  GESTOR_MONEY_WHATSAPP_ENVIO_REAL: "habilitado",
}

const MSG_BASE = {
  canalId: "00000000-0000-4000-8000-000000000001",
  phoneNumberId: "1058404930697254",
  destinatarioE164: "+5514998610730",
  texto: "Resumo financeiro pronto.",
  credenciais: { phoneNumberId: "1058404930697254", accessToken: "tok-test" },
  respostaRef: "resp-12345678",
}

describe("canal oficial Meta — transporte, templates, worker e handshake", () => {
  it("transporteMetaGestao envia texto via Graph API quando habilitado e retorna externalMessageId", async () => {
    const enviarTexto = vi.fn().mockResolvedValue({ messages: [{ id: "wamid.META.1" }] })
    const t = transporteMetaGestao({ env: ENV_OFICIAL_OK, enviarTexto })
    expect(t.modo).toBe("META")
    const r = await t.enviar(MSG_BASE)
    expect(r).toEqual({ tipo: "ACEITO", externalMessageId: "wamid.META.1" })
    expect(enviarTexto).toHaveBeenCalledWith(MSG_BASE.credenciais, "5514998610730", MSG_BASE.texto, undefined)
  })

  it("classifica HTTP 429 com Retry-After como REJEICAO_429 retentável", async () => {
    const enviarTexto = vi.fn().mockRejectedValue(
      new WhatsAppCloudApiError("rate limit", { status: 429, retryAfterMs: 12_000 })
    )
    const t = transporteMetaGestao({ env: ENV_OFICIAL_OK, enviarTexto })
    const r = await t.enviar(MSG_BASE)
    expect(r).toEqual({
      tipo: "FALHA",
      falha: { tipo: "HTTP", status: 429, rejeicaoComprovada: true, retryAfterMs: 12_000 },
    })
    if (r.tipo === "FALHA") {
      const dec = decidirFalha(r.falha, 1, true, 0.5)
      expect(dec.acao).toBe("RETRY")
      expect(dec.codigo).toBe("REJEICAO_429")
      expect(dec.esperaMs).toBeGreaterThanOrEqual(12_000)
    }
  })

  it("classifica 401/403 como DLQ AUTH_401_403 e 500 como INCERTO após cruzar fronteira", async () => {
    const t401 = transporteMetaGestao({
      env: ENV_OFICIAL_OK,
      enviarTexto: vi.fn().mockRejectedValue(new WhatsAppCloudApiError("unauth", { status: 401 })),
    })
    const r401 = await t401.enviar(MSG_BASE)
    expect(r401.tipo).toBe("FALHA")
    if (r401.tipo === "FALHA") {
      expect(decidirFalha(r401.falha, 1, true)).toMatchObject({ acao: "DLQ", codigo: "AUTH_401_403" })
    }

    const t500 = transporteMetaGestao({
      env: ENV_OFICIAL_OK,
      enviarTexto: vi.fn().mockRejectedValue(new WhatsAppCloudApiError("server", { status: 503 })),
    })
    const r500 = await t500.enviar(MSG_BASE)
    expect(r500.tipo).toBe("FALHA")
    if (r500.tipo === "FALHA") {
      expect(decidirFalha(r500.falha, 1, true)).toMatchObject({ acao: "INCERTO", codigo: "HTTP_5XX" })
    }
  })

  it("fora da janela de 24h (código Meta 131047): usa template aprovado configurado ou falha limpo sem loop", async () => {
    const err24h = new WhatsAppCloudApiError("outside 24h window", {
      status: 400,
      metaCode: META_CODE_FORA_JANELA_24H,
    })
    const enviarTemplate = vi.fn().mockResolvedValue({ messages: [{ id: "wamid.TPL.1" }] })
    const tComTpl = transporteMetaGestao({
      env: {
        ...ENV_OFICIAL_OK,
        GESTOR_MONEY_WHATSAPP_TEMPLATE_RETOMADA: "gestor_money_retomada",
        GESTOR_MONEY_WHATSAPP_TEMPLATE_IDIOMA: "pt_BR",
      },
      enviarTexto: vi.fn().mockRejectedValue(err24h),
      enviarTemplate,
    })
    const ok = await tComTpl.enviar(MSG_BASE)
    expect(ok).toEqual({ tipo: "ACEITO", externalMessageId: "wamid.TPL.1" })
    expect(enviarTemplate).toHaveBeenCalledWith(
      MSG_BASE.credenciais,
      { toDigits: "5514998610730", templateName: "gestor_money_retomada", languageCode: "pt_BR" },
      undefined
    )

    const tSemTpl = transporteMetaGestao({
      env: ENV_OFICIAL_OK,
      enviarTexto: vi.fn().mockRejectedValue(err24h),
    })
    const sem = await tSemTpl.enviar(MSG_BASE)
    expect(sem).toEqual({ tipo: "FALHA", falha: { tipo: "HTTP", status: 400 } })
  })

  it("transporteResultadoG006 suporta tanto SIMULADO quanto META", async () => {
    const sim = transporteResultadoG006(transporteSimulado())
    expect(sim.modo).toBe("SIMULADO")

    const enviarTexto = vi.fn().mockResolvedValue({ messages: [{ id: "wamid.OUTBOX.1" }] })
    const meta = transporteResultadoG006(transporteMetaGestao({ env: ENV_OFICIAL_OK, enviarTexto }))
    expect(meta.modo).toBe("META")
    const r = await meta.enviar({
      canalId: MSG_BASE.canalId,
      phoneNumberId: MSG_BASE.phoneNumberId,
      wabaId: "2424357994736049",
      appId: "1474396773642791",
      destinatarioE164: MSG_BASE.destinatarioE164,
      credenciais: MSG_BASE.credenciais,
      payload: {
        versao: "g006-1",
        tipo: "RESULTADO_PERSISTIDO",
        operacaoId: "op12345678",
        resultado: { valorCentavos: "4500" },
      },
    })
    expect(r).toEqual({ tipo: "ACEITO", externalMessageId: "wamid.OUTBOX.1" })
    expect(enviarTexto).toHaveBeenCalledWith(
      MSG_BASE.credenciais,
      "5514998610730",
      expect.stringContaining("R$ 45,00"),
      undefined
    )
  })

  it("carregarConfigWorker aplica fail-closed para modo OFICIAL e ambiente producao", () => {
    const prodUrl = "postgresql://omni_gastos_worker:segredo@ep-prod.sa-east-1.aws.neon.tech/omnigestao_prod?sslmode=require"
    const baseProd = {
      GASTOS_WORKER_ENV: "producao",
      GASTOS_WORKER_MODE: "OFICIAL",
      GASTOS_WORKER_DATABASE_URL: prodUrl,
      GASTOS_WORKER_APPROVED_DATABASE: "omnigestao_prod",
      GASTOS_WORKER_PROD_CONFIRMED: "true",
      ...ENV_OFICIAL_OK,
    }
    const cfg = carregarConfigWorker(baseProd, "24.11.0")
    expect(cfg.ambiente).toBe("producao")
    expect(cfg.modo).toBe("OFICIAL")

    // Sem GASTOS_WORKER_PROD_CONFIRMED=true → recusa
    expect(() => carregarConfigWorker({ ...baseProd, GASTOS_WORKER_PROD_CONFIRMED: "false" }, "24.11.0")).toThrow()
    // Sem GESTOR_MONEY_WHATSAPP_ENVIO_REAL=habilitado → recusa
    expect(() => carregarConfigWorker({ ...baseProd, GESTOR_MONEY_WHATSAPP_ENVIO_REAL: "" }, "24.11.0")).toThrow()
    // SIMULADO em produção → recusa
    expect(() => carregarConfigWorker({ ...baseProd, GASTOS_WORKER_MODE: "SIMULADO" }, "24.11.0")).toThrow()
    // OFICIAL em teste → recusa
    expect(() =>
      carregarConfigWorker(
        {
          ...ENV_OFICIAL_OK,
          GASTOS_WORKER_ENV: "teste",
          GASTOS_WORKER_MODE: "OFICIAL",
          GASTOS_WORKER_DATABASE_URL: "postgresql://omni_gastos_worker@127.0.0.1:55516/gastos_g006_test",
        },
        "24.11.0"
      )
    ).toThrow()
  })

  it("handshakeGestao valida verify_token em tempo constante (tamanhos diferentes = 403)", () => {
    const env = { ...ENV_OFICIAL_OK, GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN: "segredo-exato-123" }
    expect(
      handshakeGestao(new URL("https://x/?hub.mode=subscribe&hub.verify_token=curto&hub.challenge=ch"), env).status
    ).toBe(403)
    expect(
      handshakeGestao(new URL("https://x/?hub.mode=subscribe&hub.verify_token=segredo-exato-123&hub.challenge=ch"), env)
    ).toEqual({ status: 200, body: "ch" })
  })

  it("hardening P1-1: autorizarDatasourceWorker(producao) bloqueia sslmode duplicado, loopback, protocolo inválido e mesmaBaseWorkerEApp exige mesmo banco/host", () => {
    const boa = "postgresql://omni_runtime_v2:segredo@ep-prod-pooler.sa-east-1.aws.neon.tech/omnigestao_prod?sslmode=require"
    expect(() => autorizarDatasourceWorker("producao", boa)).not.toThrow()
    expect(() =>
      autorizarDatasourceWorker(
        "producao",
        "postgresql://omni_runtime_v2:segredo@ep-prod.sa-east-1.aws.neon.tech/omnigestao_prod?sslmode=require&sslmode=disable"
      )
    ).toThrow()
    expect(() =>
      autorizarDatasourceWorker("producao", "http://omni_runtime_v2:segredo@ep-prod.sa-east-1.aws.neon.tech/omnigestao_prod?sslmode=require")
    ).toThrow()
    expect(() =>
      autorizarDatasourceWorker("producao", "postgresql://omni_runtime_v2:segredo@127.0.0.2/omnigestao_prod?sslmode=require")
    ).toThrow()
    expect(() =>
      autorizarDatasourceWorker("producao", "postgresql://omni_runtime_v2:segredo@0.0.0.0/omnigestao_prod?sslmode=require")
    ).toThrow()
    expect(() =>
      autorizarDatasourceWorker("producao", "postgresql://omni_runtime_v2:segredo@ep-prod.sa-east-1.aws.neon.tech/omnigestao_prod?sslmode=require&schema=outro")
    ).toThrow()

    const workerUrl = "postgresql://omni_gastos_worker:s@ep-prod.sa-east-1.aws.neon.tech/omnigestao_prod?sslmode=require"
    expect(mesmaBaseWorkerEApp(workerUrl, boa)).toBe(true)
    expect(
      mesmaBaseWorkerEApp(
        workerUrl,
        "postgresql://omni_runtime_v2:s@ep-prod.sa-east-1.aws.neon.tech/outro_banco?sslmode=require"
      )
    ).toBe(false)
    expect(
      mesmaBaseWorkerEApp(
        workerUrl,
        "postgresql://omni_runtime_v2:s@ep-outro.sa-east-1.aws.neon.tech/omnigestao_prod?sslmode=require"
      )
    ).toBe(false)
  })
})
