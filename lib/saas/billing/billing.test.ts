import { describe, expect, it, vi } from "vitest"
import { AdaptadorAsaasSandbox, mapearCobranca, mapearStatusCobranca } from "./asaas"
import { resolverAmbienteCobranca, tokenWebhookValido } from "./ambiente"
import { planejarContratacao } from "./contratacao"
import { diaSaoPaulo, fimDaCarencia, periodoDaCobranca, primeiroVencimento, somarUmMes } from "./datas"
import { decidirEfeitoCobranca, type AssinaturaCobravel } from "./maquina"
import { tokenConfere, validarEventoAsaas } from "./webhook"
import type { CobrancaProvedor } from "./tipos"

const TOKEN = "tok-webhook-unitario-saas-003-abcdefghijk"
const LAB = { SAAS_COBRANCA: "on", SAAS_COBRANCA_AMBIENTE: "laboratorio", SAAS_LABORATORIO_ID: "lab-unitario-0000000001", ASAAS_WEBHOOK_TOKEN: TOKEN, DATABASE_URL: "postgresql://u@127.0.0.1:5432/saas_lab_unit", DIRECT_URL: "postgresql://u@127.0.0.1:5432/saas_lab_unit" }
const CHAVE_SANDBOX = "$aact_hmlg_000000000000000000000000"

describe("ambiente de cobrança", () => {
  it("desligado por padrão; produção literal-off; sandbox só com chave de homologação; laboratório só isolado", () => {
    expect(resolverAmbienteCobranca({})).toEqual({ ok: false, motivo: "flag_desligada" })
    expect(resolverAmbienteCobranca({ ...LAB, SAAS_COBRANCA_AMBIENTE: "producao" })).toEqual({ ok: false, motivo: "producao_desligada" })
    expect(resolverAmbienteCobranca({ ...LAB, SAAS_COBRANCA_AMBIENTE: "" })).toEqual({ ok: false, motivo: "ambiente_ausente" })
    expect(resolverAmbienteCobranca(LAB)).toMatchObject({ ok: true, ambiente: { modo: "laboratorio" } })
    expect(resolverAmbienteCobranca({ ...LAB, VERCEL: "1" })).toEqual({ ok: false, motivo: "laboratorio_fora_de_ambiente_isolado" })
    expect(resolverAmbienteCobranca({ ...LAB, DATABASE_URL: "postgresql://u@db.example.com:5432/saas_lab_unit", DIRECT_URL: "postgresql://u@db.example.com:5432/saas_lab_unit" })).toEqual({ ok: false, motivo: "laboratorio_fora_de_ambiente_isolado" })
    const sb = { SAAS_COBRANCA: "on", SAAS_COBRANCA_AMBIENTE: "sandbox", ASAAS_WEBHOOK_TOKEN: TOKEN }
    expect(resolverAmbienteCobranca({ ...sb, ASAAS_API_KEY: "$aact_prod_000000000000000000000000" })).toEqual({ ok: false, motivo: "chave_sandbox_invalida" })
    expect(resolverAmbienteCobranca({ ...sb, ASAAS_API_KEY: CHAVE_SANDBOX, VERCEL_ENV: "production" })).toEqual({ ok: false, motivo: "sandbox_em_producao" })
    expect(resolverAmbienteCobranca({ ...sb, ASAAS_API_KEY: CHAVE_SANDBOX })).toMatchObject({ ok: true, ambiente: { modo: "sandbox" } })
    expect(resolverAmbienteCobranca({ ...sb, ASAAS_API_KEY: CHAVE_SANDBOX, ASAAS_WEBHOOK_TOKEN: "curto" })).toEqual({ ok: false, motivo: "token_webhook_ausente" })
    expect(tokenWebhookValido("a".repeat(31))).toBe(false)
    expect(tokenWebhookValido(`${"a".repeat(31)} b`)).toBe(false)
  })
})

describe("webhook: token e formato", () => {
  it("token em tempo constante: exato passa; prefixo, sufixo, vazio e ausente falham", () => {
    expect(tokenConfere(TOKEN, TOKEN)).toBe(true)
    expect(tokenConfere(TOKEN.slice(0, -1), TOKEN)).toBe(false)
    expect(tokenConfere(`${TOKEN}x`, TOKEN)).toBe(false)
    expect(tokenConfere("", TOKEN)).toBe(false)
    expect(tokenConfere(null, TOKEN)).toBe(false)
    expect(tokenConfere(TOKEN, "")).toBe(false)
  })

  it("valida id, tipo e recurso; status/valor do corpo nunca são lidos", () => {
    expect(validarEventoAsaas({ id: "evt_1", event: "PAYMENT_RECEIVED", payment: { id: "pay_1", value: 1, status: "RECEIVED" } })).toEqual({
      ok: true, evento: { eventoId: "evt_1", tipo: "PAYMENT_RECEIVED", recursoTipo: "payment", recursoId: "pay_1" },
    })
    expect(validarEventoAsaas({ id: "evt_2", event: "CHECKOUT_PAID", checkout: { id: "chk_1" } })).toMatchObject({ ok: true, evento: { recursoTipo: "checkout" } })
    expect(validarEventoAsaas({ id: "evt_3", event: "SUBSCRIPTION_DELETED", subscription: { id: "sub_1" } })).toMatchObject({ ok: true, evento: { recursoTipo: "subscription" } })
    expect(validarEventoAsaas({ id: "evt_4", event: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CREATED" })).toMatchObject({ ok: true, evento: { recursoTipo: "pix_automatico", recursoId: null } })
    expect(validarEventoAsaas({ id: "evt_5", event: "ACCOUNT_STATUS_UPDATED" })).toEqual({ ok: true, ignorar: true, motivo: "tipo_nao_tratado" })
    expect(validarEventoAsaas(null)).toEqual({ ok: false, erro: "corpo_invalido" })
    expect(validarEventoAsaas([])).toEqual({ ok: false, erro: "corpo_invalido" })
    expect(validarEventoAsaas({ id: "e 1", event: "PAYMENT_RECEIVED", payment: { id: "p" } })).toEqual({ ok: false, erro: "id_invalido" })
    expect(validarEventoAsaas({ id: "e1", event: "payment_received", payment: { id: "p" } })).toEqual({ ok: false, erro: "tipo_invalido" })
    expect(validarEventoAsaas({ id: "e1", event: "PAYMENT_RECEIVED" })).toEqual({ ok: false, erro: "recurso_ausente" })
    expect(validarEventoAsaas({ id: "e1", event: "PAYMENT_RECEIVED", payment: { id: "../../x" } })).toEqual({ ok: false, erro: "recurso_invalido" })
    expect(validarEventoAsaas({ id: "e1", event: "PAYMENT_RECEIVED", payment: "pay_1" })).toEqual({ ok: false, erro: "recurso_invalido" })
  })
})

describe("datas (fuso fixo -03:00)", () => {
  it("período, carência de 3 dias e mês com dia inexistente", () => {
    expect(somarUmMes("2026-01-31")).toBe("2026-02-28")
    expect(somarUmMes("2026-12-15")).toBe("2027-01-15")
    const p = periodoDaCobranca("2026-12-15")
    expect(p.inicio.toISOString()).toBe("2026-12-15T03:00:00.000Z")
    expect(p.fim.toISOString()).toBe("2027-01-15T03:00:00.000Z")
    expect(fimDaCarencia("2026-12-15").toISOString()).toBe("2026-12-19T03:00:00.000Z")
    expect(diaSaoPaulo(new Date("2026-12-15T02:59:59Z"))).toBe("2026-12-14")
  })

  it("1º vencimento: dia do fim do teste se vigente, senão hoje", () => {
    const agora = new Date("2026-12-14T15:00:00Z")
    expect(primeiroVencimento(agora, new Date("2026-12-18T15:00:00Z"))).toBe("2026-12-18")
    expect(primeiroVencimento(agora, new Date("2026-12-10T15:00:00Z"))).toBe("2026-12-14")
    expect(primeiroVencimento(agora, null)).toBe("2026-12-14")
  })
})

describe("planejarContratacao (D-13 e reativação)", () => {
  const agora = new Date("2026-12-14T15:00:00Z")
  const base = {
    id: "s", status: "trialing", statusAntesSuspensao: null, version: 1, trialEndsAt: new Date("2026-12-18T15:00:00Z"), currentPeriodEnd: null, graceEndsAt: null,
    planoId: "vendas-e-estoque", planoVersao: 1, geracaoCobranca: 0, provedor: null, provedorAmbiente: null, provedorCustomerId: null, provedorSubscriptionId: null, metodoPagamento: null, agora,
  }
  it("teste vigente mantém os dias; preço = loja × lojas; já contratada não recria", () => {
    expect(planejarContratacao(base, 2, 6990)).toEqual({ modo: "teste", primeiroVencimento: "2026-12-18", valorCentavos: 13980, para: "trialing", graceEndsAt: fimDaCarencia("2026-12-18") })
    expect(planejarContratacao({ ...base, provedorSubscriptionId: "sub" }, 1, 6990)).toMatchObject({ ok: false, codigo: "JA_CONTRATADA" })
    expect(planejarContratacao(base, 0, 6990)).toMatchObject({ ok: false, codigo: "SEM_LOJAS" })
  })
  it("vencido → imediata; cancelada no período → reativação no fim do período; suspensa usa o status anterior", () => {
    expect(planejarContratacao({ ...base, status: "trial_expired", trialEndsAt: new Date("2026-12-10T15:00:00Z") }, 1, 6990)).toMatchObject({ modo: "imediata", primeiroVencimento: "2026-12-14", para: "pending_payment", graceEndsAt: null })
    expect(planejarContratacao({ ...base, status: "canceled", trialEndsAt: null, currentPeriodEnd: new Date("2027-01-02T03:00:00Z") }, 1, 6990)).toMatchObject({ modo: "reativacao", primeiroVencimento: "2027-01-02", para: "active" })
    expect(planejarContratacao({ ...base, status: "suspended", statusAntesSuspensao: "trialing" }, 1, 6990)).toMatchObject({ modo: "teste" })
    expect(planejarContratacao({ ...base, status: "active", trialEndsAt: null }, 1, 6990)).toMatchObject({ ok: false, codigo: "ESTADO_NAO_CONTRATAVEL" })
  })
})

describe("máquina de estados da cobrança", () => {
  const agora = new Date("2026-12-14T15:00:00Z")
  const sub: AssinaturaCobravel = {
    status: "pending_payment", statusAntesSuspensao: null, trialEndsAt: new Date("2026-12-10T15:00:00Z"), currentPeriodStart: null, currentPeriodEnd: null, graceEndsAt: null,
    precoContratadoCentavos: 6990, provedor: "laboratorio", provedorAmbiente: "laboratorio", provedorCustomerId: "cus_1", provedorSubscriptionId: "sub_1",
  } as AssinaturaCobravel
  const cob = (extra: Partial<CobrancaProvedor> = {}): CobrancaProvedor => ({
    id: "pay_1", assinaturaId: "sub_1", clienteId: "cus_1", valorCentavos: 6990, moeda: "BRL", status: "paga", statusProvedor: "RECEIVED", metodo: "pix", vencimento: "2026-12-14", pagoEm: agora, referenciaExterna: "omni:o:0", ...extra,
  })
  const ctx = { provedor: "laboratorio" as const, ambiente: "laboratorio" as const, agora, assinaturasDaOrg: new Set(["sub_1"]), periodoAplicadoFim: null }

  it("pago → active com período e carência do próximo vencimento", () => {
    const e = decidirEfeitoCobranca(sub, cob(), ctx)
    expect(e.transicao).toMatchObject({ para: "active", campos: { status: "active", limitedSince: null, currentPeriodEnd: new Date("2027-01-14T03:00:00.000Z"), graceEndsAt: fimDaCarencia("2027-01-14") } })
    expect(e.notificacao).toBe("cobranca_pagamento_confirmado")
  })
  it("valor divergente/parcial, outro cliente, assinatura desconhecida e outro ambiente nunca liberam", () => {
    expect(decidirEfeitoCobranca(sub, cob({ valorCentavos: 6989 }), ctx)).toMatchObject({ status: "divergente", transicao: null, revisao: "valor_divergente" })
    expect(decidirEfeitoCobranca(sub, cob({ clienteId: "cus_2" }), ctx)).toMatchObject({ gravar: false, transicao: null })
    expect(decidirEfeitoCobranca(sub, cob({ assinaturaId: "sub_x" }), ctx)).toMatchObject({ gravar: false, transicao: null })
    expect(decidirEfeitoCobranca(sub, cob(), { ...ctx, ambiente: "sandbox" })).toMatchObject({ transicao: null, revisao: "ambiente_divergente" })
  })
  it("suspensa: o pagamento vai para statusAntesSuspensao; o status segue suspended", () => {
    const e = decidirEfeitoCobranca({ ...sub, status: "suspended", statusAntesSuspensao: "pending_payment" }, cob(), ctx)
    expect(e.transicao).toMatchObject({ para: "suspended", campos: { statusAntesSuspensao: "active" } })
    expect(e.transicao!.campos.status).toBeUndefined()
    expect("limitedSince" in e.transicao!.campos).toBe(false)
  })
  it("pagamento repetido do mesmo período não reaplica; em análise não é prova", () => {
    expect(decidirEfeitoCobranca(sub, cob(), { ...ctx, periodoAplicadoFim: new Date("2027-01-14T03:00:00Z") }).transicao).toBeNull()
    expect(decidirEfeitoCobranca(sub, cob({ status: "em_analise" }), ctx)).toMatchObject({ transicao: null, revisao: "status_nao_conclusivo" })
  })
})

describe("adaptador Asaas Sandbox (fetch simulado — nenhuma chamada real)", () => {
  const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

  it("origem fixa do Sandbox, cabeçalho access_token, sem redirect; caminho inválido recusado", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => resposta(200, { data: [] }))
    const a = new AdaptadorAsaasSandbox({ apiKey: CHAVE_SANDBOX, fetch: f as never })
    await a.buscarClientesPorReferencia("omni-org:o")
    const [url, init] = f.mock.calls[0]
    expect(url.startsWith("https://api-sandbox.asaas.com/v3/customers?")).toBe(true)
    expect(new URL(url).searchParams.get("externalReference")).toBe("omni-org:o")
    expect((init!.headers as Record<string, string>).access_token).toBe(CHAVE_SANDBOX)
    expect(init!.redirect).toBe("error")
    expect(() => AdaptadorAsaasSandbox.montarUrl("//evil.example.com/x")).toThrow()
    expect(() => AdaptadorAsaasSandbox.montarUrl("/x?y=1")).toThrow()
  })

  it("timeout/rede/5xx → desconhecido; 4xx/429 → recusado com código saneado", async () => {
    const abort = Object.assign(new Error("x"), { name: "AbortError" })
    const casos: [() => Promise<Response>, unknown][] = [
      [async () => { throw abort }, { ok: false, tipo: "desconhecido", codigo: "timeout" }],
      [async () => { throw new Error("ECONNRESET") }, { ok: false, tipo: "desconhecido", codigo: "rede" }],
      [async () => resposta(503, {}), { ok: false, tipo: "desconhecido", codigo: "http_503" }],
      [async () => resposta(429, {}), { ok: false, tipo: "recusado", codigo: "limite_requisicoes" }],
      [async () => resposta(400, { errors: [{ code: "invalid_cpfCnpj", description: "segredo" }] }), { ok: false, tipo: "recusado", codigo: "invalid_cpfCnpj" }],
      [async () => resposta(400, { errors: [{ code: "<script>" }] }), { ok: false, tipo: "recusado", codigo: "http_400" }],
      [async () => new Response("não-json", { status: 200 }), { ok: false, tipo: "desconhecido", codigo: "resposta_invalida" }],
    ]
    for (const [f, esperado] of casos) {
      const a = new AdaptadorAsaasSandbox({ apiKey: CHAVE_SANDBOX, fetch: f as never })
      expect(await a.criarCliente({ nome: "x", documento: "52998224725", referenciaExterna: "omni-org:o" })).toMatchObject(esperado as object)
    }
  })

  it("assinatura Pix: valor em reais, vencimento, Pix Automático DESLIGADO, sem notificação do provedor; checkout de cartão recusado sem homologação", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => resposta(200, { id: "sub_1", customer: "cus_1", status: "ACTIVE", value: 69.9, nextDueDate: "2026-12-18", cycle: "MONTHLY", billingType: "PIX", externalReference: "omni:o:0" }))
    const a = new AdaptadorAsaasSandbox({ apiKey: CHAVE_SANDBOX, fetch: f as never })
    const r = await a.criarAssinaturaPix({ clienteId: "cus_1", valorCentavos: 6990, primeiroVencimento: "2026-12-18", descricao: "d", referenciaExterna: "omni:o:0" })
    expect(r).toMatchObject({ ok: true, valor: { id: "sub_1", valorCentavos: 6990 } })
    const corpo = JSON.parse(String(f.mock.calls[0][1]!.body))
    expect(corpo).toMatchObject({ billingType: "PIX", value: 69.9, nextDueDate: "2026-12-18", cycle: "MONTHLY", pixAutomaticAuthorizationMode: "DISABLED" })
    expect(a.capacidades.cartaoRecorrente).toBe(false)
    expect(await a.criarCheckoutCartao({ clienteId: "c", valorCentavos: 1, primeiroVencimento: "2026-12-18", descricao: "d", referenciaExterna: "r", urls: { sucesso: "s", cancelado: "c", expirado: "e" } })).toMatchObject({ ok: false, codigo: "cartao_nao_homologado" })
    expect(f).toHaveBeenCalledTimes(1)
  })

  it("mapeamento de status: só RECEIVED/CONFIRMED sem estorno são pagos; baixa manual e análise exigem revisão", () => {
    expect(mapearStatusCobranca("RECEIVED", false, false)).toBe("paga")
    expect(mapearStatusCobranca("CONFIRMED", false, true)).toBe("estorno_parcial")
    expect(mapearStatusCobranca("RECEIVED_IN_CASH", false, false)).toBe("em_analise")
    expect(mapearStatusCobranca("AWAITING_RISK_ANALYSIS", false, false)).toBe("em_analise")
    expect(mapearStatusCobranca("CHARGEBACK_REQUESTED", false, false)).toBe("contestada")
    expect(mapearStatusCobranca("REFUNDED", false, false)).toBe("estornada")
    expect(mapearStatusCobranca("PENDING", true, false)).toBe("removida")
    expect(mapearCobranca({ id: "pay_1", customer: "cus_1", value: 69.901, status: "RECEIVED", dueDate: "2026-12-14", billingType: "PIX" })).toBeNull()
  })

  it("cancelar: 404 ou deleted=true encerram; resposta sem confirmação é desconhecida", async () => {
    const um = (st: number, c: unknown) => new AdaptadorAsaasSandbox({ apiKey: CHAVE_SANDBOX, fetch: (async () => resposta(st, c)) as never })
    expect(await um(404, {}).cancelarAssinatura("sub_1")).toEqual({ ok: true, valor: { removida: true } })
    expect(await um(200, { deleted: true, id: "sub_1" }).cancelarAssinatura("sub_1")).toEqual({ ok: true, valor: { removida: true } })
    expect(await um(200, { id: "sub_1" }).cancelarAssinatura("sub_1")).toMatchObject({ ok: false, tipo: "desconhecido" })
  })
})
