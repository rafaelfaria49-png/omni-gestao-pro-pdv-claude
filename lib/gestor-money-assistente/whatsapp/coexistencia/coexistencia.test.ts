/** Coexistence (Embedded Signup v5 + account_update + campos): unitários com Meta e banco simulados. */
import { createHmac } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { PrismaClient } from "@/generated/prisma"
import { interpretarEventoSignup } from "./evento-signup"
import { emitirSessaoCoex, verificarSessaoCoex, VALIDADE_SESSAO_COEX_MS } from "./sessao"
import { AUDITORIA_COEX, concluirOnboardingCoex, configuracaoCoex, type DbOnboarding, type FetchGraph } from "./onboarding"
import { conteudoMarcador, ehMarcadorDesconexao, extrairAccountUpdates, registrarDesconexoesGestao } from "./desconexao"
import { encaminharAccountUpdateGestao } from "./ponte-comercial"
import { cancelarInscricao, CONFIRMACAO_CANCELAMENTO, CONFIRMACAO_INSCRICAO, DESTINOS_FINANCEIROS, inscreverComOverride, validarCallbackFinanceiro } from "./operacao-meta"
import { processarWebhookGestao } from "../webhook"
import { adquirirInstanciaUnica } from "@/workers/gastos/instancia-unica"

const META = "https://www.facebook.com"
const SEGREDO_APP = "segredo-sintetico-do-app-coex"
const TOKEN = "EAAG-token-sintetico-de-negocio-0123456789"
const ENV = { GESTOR_MONEY_ENABLED: "true", GESTOR_MONEY_COEX_SIGNUP: "ligado", GESTOR_MONEY_COEX_APP_ID: "1474396773642791",
  GESTOR_MONEY_COEX_CONFIG_ID: "1323305813272939", GESTOR_MONEY_WHATSAPP_APP_SECRET: SEGREDO_APP, AUTH_SECRET: "auth-secret-sintetico-0123456789",
  NODE_ENV: "test" }
const PNID = "111222333", WABA = "444555666", BIZ = "777888999"

const concluido = (extra: Record<string, unknown> = {}) => ({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
  data: { phone_number_id: PNID, messaging_account_ids: [WABA], is_on_biz_app: true, business_id: BIZ, primary_waac_ids: ["1"], ...extra } })

describe("evento postMessage do Embedded Signup v5", () => {
  it("aceita só origem Meta, evento de Business App e uma conta", () => {
    expect(interpretarEventoSignup(META, JSON.stringify(concluido()))).toEqual({ tipo: "CONCLUIDO", phoneNumberId: PNID, wabaId: WABA, businessId: BIZ })
    expect(interpretarEventoSignup("https://web.facebook.com", concluido()).tipo).toBe("CONCLUIDO")
    expect(interpretarEventoSignup("https://evil.example", concluido()).tipo).toBe("IGNORADO")
    expect(interpretarEventoSignup("https://www.facebook.com.evil.example", concluido()).tipo).toBe("IGNORADO")
    expect(interpretarEventoSignup(META, concluido({ is_on_biz_app: false })).tipo).toBe("NUMERO_FORA_DO_APP")
    expect(interpretarEventoSignup(META, { ...concluido(), event: "FINISH" }).tipo).toBe("NUMERO_FORA_DO_APP")
    expect(interpretarEventoSignup(META, concluido({ messaging_account_ids: [WABA, "5"] })).tipo).toBe("MULTIPLAS_CONTAS")
    expect(interpretarEventoSignup(META, concluido({ phone_number_id: "1; drop" })).tipo).toBe("IGNORADO")
    expect(interpretarEventoSignup(META, { type: "WA_EMBEDDED_SIGNUP", event: "CANCEL", data: { current_step: "PHONE_NUMBER_SETUP" } }))
      .toEqual({ tipo: "CANCELADO", etapa: "PHONE_NUMBER_SETUP" })
    expect(interpretarEventoSignup(META, { type: "WA_EMBEDDED_SIGNUP", event: "ERROR", data: { error_id: 524126 } }))
      .toEqual({ tipo: "ERRO", referencia: "524126" })
    expect(interpretarEventoSignup(META, "não é json").tipo).toBe("IGNORADO")
    expect(interpretarEventoSignup(META, "x".repeat(20_000)).tipo).toBe("IGNORADO")
  })
})

describe("sessão assinada de onboarding", () => {
  it("vincula ao administrador, expira e recusa adulteração", () => {
    const s = emitirSessaoCoex("admin-1", ENV, 1_000)!
    expect(verificarSessaoCoex(s.estado, "admin-1", ENV, 2_000)).toMatchObject({ ok: true })
    expect(verificarSessaoCoex(s.estado, "admin-2", ENV, 2_000)).toEqual({ ok: false, falha: "OUTRO_USUARIO" })
    expect(verificarSessaoCoex(s.estado, "admin-1", ENV, 1_000 + VALIDADE_SESSAO_COEX_MS)).toEqual({ ok: false, falha: "EXPIRADA" })
    const [carga, assinatura] = s.estado.split(".")
    const forjada = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(carga, "base64url").toString()), adminUserId: "admin-2" })).toString("base64url")
    expect(verificarSessaoCoex(`${forjada}.${assinatura}`, "admin-2", ENV, 2_000)).toEqual({ ok: false, falha: "ASSINATURA" })
    expect(verificarSessaoCoex(s.estado, "admin-1", { ...ENV, AUTH_SECRET: "outro-segredo-0123456789" }, 2_000).ok).toBe(false)
    expect(emitirSessaoCoex("admin-1", {})).toBeNull()
    expect(verificarSessaoCoex(undefined, "admin-1", ENV)).toEqual({ ok: false, falha: "AUSENTE" })
  })
})

type Chamada = { url: string; method: string; headers?: Record<string, string>; body?: string }
function metaSimulada(opts: {
  appId?: string; escopos?: string[]; alvos?: string[]; numeros?: Array<{ id: string; display_phone_number: string }>
  numero?: Record<string, unknown>; inscritos?: string[]; trocaStatus?: number; falhar?: boolean
} = {}) {
  const chamadas: Chamada[] = []
  const fetchFn: FetchGraph = async (url, init) => {
    chamadas.push({ url, method: init?.method ?? "GET", headers: init?.headers, body: init?.body })
    if (opts.falhar) throw new Error("rede")
    const u = new URL(url)
    const json = (status: number, body: unknown) => ({ status, json: async () => body })
    if (u.pathname.endsWith("/oauth/access_token")) return opts.trocaStatus ? json(opts.trocaStatus, { error: { message: "x" } }) : json(200, { access_token: TOKEN })
    if (u.pathname.endsWith("/debug_token")) return json(200, { data: { app_id: opts.appId ?? ENV.GESTOR_MONEY_COEX_APP_ID, is_valid: true,
      scopes: opts.escopos ?? ["whatsapp_business_management", "whatsapp_business_messaging"],
      granular_scopes: (opts.escopos ?? ["whatsapp_business_management", "whatsapp_business_messaging"]).map(scope => ({ scope, target_ids: opts.alvos ?? [WABA] })) } })
    if (u.pathname.endsWith(`/${WABA}/phone_numbers`)) return json(200, { data: opts.numeros ?? [{ id: PNID, display_phone_number: "+55 14 99861-0730" }] })
    if (u.pathname.endsWith(`/${WABA}/subscribed_apps`)) return json(200, { data: (opts.inscritos ?? []).map(id => ({ whatsapp_business_api_data: { id } })) })
    if (u.pathname.endsWith(`/${PNID}`)) return json(200, opts.numero ?? { id: PNID, display_phone_number: "+55 14 99861-0730", is_on_biz_app: true, platform_type: "CLOUD_API" })
    return json(404, {})
  }
  return { fetchFn, chamadas }
}

function bancoSimulado(conflitos = 0) {
  const auditoria: Array<{ action: string; userLabel: string; detail: string; metadata?: string }> = []
  const db: DbOnboarding = {
    logsAuditoria: {
      create: async ({ data }) => { auditoria.push(data); return data },
      count: async ({ where }) => auditoria.filter(a => a.action === where.action && a.userLabel === where.userLabel).length,
    },
    whatsAppPhoneNumber: { findMany: async () => Array.from({ length: conflitos }, (_, i) => ({ id: String(i) })) },
  }
  return { db, auditoria }
}

const sessao = () => ({ adminUserId: "admin-1", nonce: `n-${Math.random()}`, emitidoEm: Date.now(), expiraEm: Date.now() + 60_000 })
const eventoOk = interpretarEventoSignup(META, concluido())
const CODE = "AQD-code-sintetico-de-uso-unico-0123456789"

describe("conclusão server-side do onboarding Coexistence", () => {
  it("valida tudo na Graph, não devolve nem audita o token e não chama register/sync/POST", async () => {
    const meta = metaSimulada(), banco = bancoSimulado()
    const r = await concluirOnboardingCoex({ sessao: sessao(), evento: eventoOk, code: CODE }, { env: ENV, db: banco.db, fetchFn: meta.fetchFn })
    expect(r).toEqual({ ok: true, dados: { phoneNumberId: PNID, wabaId: WABA, businessId: BIZ, telefoneMascarado: "+5514****0730",
      appsInscritos: [], outrosAppsInscritos: [], isolamentoInscricao: "EXCLUSIVO" } })
    expect(JSON.stringify(r)).not.toContain(TOKEN)
    expect(JSON.stringify(banco.auditoria)).not.toContain(TOKEN)
    expect(JSON.stringify(banco.auditoria)).not.toContain(CODE)
    expect(meta.chamadas.every(c => c.method === "GET")).toBe(true)
    expect(meta.chamadas.some(c => /\/register|smb_app_data|\/messages/.test(c.url))).toBe(false)
    expect(banco.auditoria.filter(a => a.action === AUDITORIA_COEX.validado)).toHaveLength(1)
  })

  it("replay do mesmo estado ou do mesmo code é recusado antes de falar com a Meta", async () => {
    const meta = metaSimulada(), banco = bancoSimulado(), s = sessao()
    expect((await concluirOnboardingCoex({ sessao: s, evento: eventoOk, code: CODE }, { env: ENV, db: banco.db, fetchFn: meta.fetchFn })).ok).toBe(true)
    const antes = meta.chamadas.length
    expect(await concluirOnboardingCoex({ sessao: s, evento: eventoOk, code: CODE + "x" }, { env: ENV, db: banco.db, fetchFn: meta.fetchFn }))
      .toEqual({ ok: false, codigo: "REPLAY" })
    expect(await concluirOnboardingCoex({ sessao: sessao(), evento: eventoOk, code: CODE }, { env: ENV, db: banco.db, fetchFn: meta.fetchFn }))
      .toEqual({ ok: false, codigo: "REPLAY" })
    expect(meta.chamadas.length).toBe(antes)
  })

  it.each([
    ["APP_DIVERGENTE", { appId: "999" }],
    ["ESCOPO_AUSENTE", { escopos: ["whatsapp_business_management"] }],
    ["WABA_NAO_AUTORIZADA", { alvos: ["123"] }],
    ["WABA_NAO_EXCLUSIVA", { numeros: [{ id: PNID, display_phone_number: "+55 14 99861-0730" }, { id: "9", display_phone_number: "+55 11 90000-0000" }] }],
    ["NUMERO_COMERCIAL", { numeros: [{ id: PNID, display_phone_number: "+55 14 99861-0730" }, { id: "9", display_phone_number: "+55 14 99999-8812" }] }],
    ["NUMERO_COMERCIAL", { numeros: [{ id: PNID, display_phone_number: "+55 14 99999-8812" }],
      numero: { id: PNID, display_phone_number: "+55 14 99999-8812", is_on_biz_app: true, platform_type: "CLOUD_API" } }],
    ["NUMERO_DIVERGENTE", { numeros: [{ id: "outro", display_phone_number: "+55 14 99861-0730" }] }],
    ["NUMERO_DIVERGENTE", { numero: { id: PNID, display_phone_number: "+55 11 91234-5678", is_on_biz_app: true, platform_type: "CLOUD_API" } }],
    ["NUMERO_FORA_DO_APP", { numero: { id: PNID, display_phone_number: "+55 14 99861-0730", is_on_biz_app: false, platform_type: "CLOUD_API" } }],
    ["TROCA_FALHOU", { trocaStatus: 400 }],
    ["GRAPH_INDISPONIVEL", { falhar: true }],
  ] as const)("recusa %s", async (codigo, opts) => {
    const banco = bancoSimulado()
    const r = await concluirOnboardingCoex({ sessao: sessao(), evento: eventoOk, code: CODE },
      { env: ENV, db: banco.db, fetchFn: metaSimulada(opts as Parameters<typeof metaSimulada>[0]).fetchFn })
    expect(r).toEqual({ ok: false, codigo })
    expect(banco.auditoria.some(a => a.action === AUDITORIA_COEX.recusado && a.userLabel === `coex:r:${codigo}`)).toBe(true)
    expect(JSON.stringify(banco.auditoria)).not.toContain(TOKEN)
  })

  it("recusa conflito com o cadastro comercial do ERP, evento não concluído, code malformado e flag desligada", async () => {
    const meta = metaSimulada()
    expect(await concluirOnboardingCoex({ sessao: sessao(), evento: eventoOk, code: CODE }, { env: ENV, db: bancoSimulado(1).db, fetchFn: meta.fetchFn }))
      .toEqual({ ok: false, codigo: "CONFLITO_COMERCIAL" })
    expect(await concluirOnboardingCoex({ sessao: sessao(), evento: { tipo: "CANCELADO", etapa: null }, code: CODE },
      { env: ENV, db: bancoSimulado().db, fetchFn: meta.fetchFn })).toEqual({ ok: false, codigo: "EVENTO_INVALIDO" })
    expect(await concluirOnboardingCoex({ sessao: sessao(), evento: eventoOk, code: "curto" }, { env: ENV, db: bancoSimulado().db, fetchFn: meta.fetchFn }))
      .toEqual({ ok: false, codigo: "CODE_INVALIDO" })
    expect(await concluirOnboardingCoex({ sessao: sessao(), evento: eventoOk, code: CODE },
      { env: { ...ENV, GESTOR_MONEY_COEX_SIGNUP: "" }, db: bancoSimulado().db, fetchFn: meta.fetchFn })).toEqual({ ok: false, codigo: "CONFIG" })
  })

  it("produção fixa o destino financeiro do piloto (0730), sem override por env", () => {
    expect(configuracaoCoex({ ...ENV, VERCEL_ENV: "production", GESTOR_MONEY_COEX_DESTINO_E164: "+5511912345678" })?.destinoE164).toBe("+5514998610730")
    expect(configuracaoCoex({ ...ENV, GESTOR_MONEY_COEX_DESTINO_E164: "+5511912345678" })?.destinoE164).toBe("+5511912345678")
    expect(configuracaoCoex({ ...ENV, GESTOR_MONEY_WHATSAPP_APP_SECRET: "" })).toBeNull()
  })
})

const accountUpdate = (event: string, extra: Record<string, unknown> = {}) => ({ object: "whatsapp_business_account", entry: [{ id: WABA, time: 1764763200,
  changes: [{ field: "account_update", value: { event, waba_info: { waba_id: WABA, owner_business_id: BIZ }, ...extra } }] }] })

describe("account_update de Coexistence", () => {
  it("extrai desconexão com chave estável e marcador fechado", () => {
    const p = accountUpdate("PARTNER_REMOVED", { disconnection_info: { reason: "PRIMARY_INACTIVITY", initiated_by: "SYSTEM" } })
    const [u] = extrairAccountUpdates(p)
    expect(u).toMatchObject({ wabaId: WABA, evento: "PARTNER_REMOVED", motivo: "PRIMARY_INACTIVITY", iniciadoPor: "SYSTEM",
      ocorridoEm: "2025-12-03T12:00:00.000Z" })
    expect(extrairAccountUpdates(p)[0].chave).toBe(u.chave)
    expect(ehMarcadorDesconexao(conteudoMarcador(u))).toBe(true)
    expect(ehMarcadorDesconexao({ tipo: "tecnico", meta: "account_update" })).toBe(false)
    expect(extrairAccountUpdates({ entry: [{ id: WABA, changes: [{ field: "account_update", value: { event: "x; drop" } }] }] })).toEqual([])
    expect(extrairAccountUpdates({ entry: [{ id: WABA, changes: [{ field: "messages", value: { event: "PARTNER_REMOVED" } }] }] })).toEqual([])
  })

  it("ACCOUNT_RECONNECTED e WABA sem canal financeiro nunca reativam nem gravam", async () => {
    const findMany = vi.fn(async () => [])
    const ingress = { whatsAppCanal: { findMany } } as unknown as PrismaClient
    expect(await registrarDesconexoesGestao(ingress, accountUpdate("ACCOUNT_RECONNECTED"))).toEqual({ registradas: 0, ignoradas: 1, canaisAfetados: [] })
    expect(findMany).not.toHaveBeenCalled()
    expect(await registrarDesconexoesGestao(ingress, accountUpdate("ACCOUNT_OFFBOARDED"))).toEqual({ registradas: 0, ignoradas: 1, canaisAfetados: [] })
    expect(findMany).toHaveBeenCalledWith({ where: { wabaId: WABA, papel: "GESTAO", ativo: true } })
  })

  it("ponte comercial audita, nunca lança e não toca o fluxo comercial sem ingresso", async () => {
    const create = vi.fn(async () => ({}))
    expect(await encaminharAccountUpdateGestao(accountUpdate("PARTNER_REMOVED"), { auditoria: { logsAuditoria: { create } }, ingress: () => null }))
      .toEqual({ eventos: 1, registradas: 0 })
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "whatsapp_meta_account_update", detail: "PARTNER_REMOVED" }) })
    const quebrado = { whatsAppCanal: { findMany: vi.fn(async () => { throw new Error("db") }) } } as unknown as PrismaClient
    await expect(encaminharAccountUpdateGestao(accountUpdate("PARTNER_REMOVED"), { auditoria: { logsAuditoria: { create } }, ingress: () => quebrado }))
      .resolves.toEqual({ eventos: 1, registradas: 0, falhou: true })
    expect(create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ action: "gm_coex_desconexao_falha_registro" }) })
    expect(await encaminharAccountUpdateGestao({ entry: [{ id: "1", changes: [{ field: "messages", value: {} }] }] },
      { auditoria: { logsAuditoria: { create } }, ingress: () => { throw new Error("não deveria") } })).toEqual({ eventos: 0, registradas: 0 })
  })
})

describe("webhook financeiro: allowlist de campos e eventos mistos", () => {
  const ENV_GESTAO = { GESTOR_MONEY_ENABLED: "true", GESTOR_MONEY_WHATSAPP_GESTAO: "ligado", GESTOR_MONEY_WHATSAPP_APP_SECRET: SEGREDO_APP }
  const assinar = (raw: string) => "sha256=" + createHmac("sha256", SEGREDO_APP).update(raw).digest("hex")
  const msg = { id: "wamid.x", from: "5511999990000", timestamp: "1764763200", type: "text", text: { body: "/gestor oi" } }

  it("history, ecos e sync de contatos nunca consultam canal nem gravam; WABA/número desconhecidos são ignorados", async () => {
    const findUnique = vi.fn(async () => null), findMany = vi.fn(async () => [])
    const ingress = { whatsAppCanal: { findUnique, findMany } } as unknown as PrismaClient
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [
      { id: WABA, changes: [
        { field: "history", value: { metadata: { phone_number_id: PNID }, messages: [msg], history: [{ threads: [{ messages: [msg] }] }] } },
        { field: "smb_message_echoes", value: { metadata: { phone_number_id: PNID }, message_echoes: [msg], messages: [msg] } },
        { field: "smb_app_state_sync", value: { metadata: { phone_number_id: PNID }, state_sync: [{ type: "contact" }] } },
        { field: "account_update", value: { event: "ACCOUNT_RECONNECTED", waba_info: { waba_id: WABA } } },
      ] },
      { id: "999", changes: [{ field: "messages", value: { metadata: { phone_number_id: "000" }, messages: [msg] } }] },
    ] })
    const r = await processarWebhookGestao({ rawBody: raw, assinatura: assinar(raw), env: ENV_GESTAO, ingress })
    expect(r).toEqual({ status: 200, body: { ok: true, persistidas: 0, ignoradas: 3 }, motivos: ["CAMPO_IGNORADO", "CAMPO_IGNORADO", "CANAL_INVALIDO"] })
    expect(findUnique).toHaveBeenCalledTimes(1)
    expect(findUnique).toHaveBeenCalledWith({ where: { phoneNumberId: "000" } })
    expect(findMany).not.toHaveBeenCalled()
  })

  it("assinatura inválida: 401 sem tocar no banco", async () => {
    const findUnique = vi.fn()
    const raw = JSON.stringify(accountUpdate("PARTNER_REMOVED"))
    expect((await processarWebhookGestao({ rawBody: raw, assinatura: assinar(raw + " "), env: ENV_GESTAO,
      ingress: { whatsAppCanal: { findUnique, findMany: findUnique } } as unknown as PrismaClient })).status).toBe(401)
    expect(findUnique).not.toHaveBeenCalled()
  })
})

describe("inscrição com override (passo do operador)", () => {
  const base = { wabaId: WABA, phoneNumberId: PNID, token: TOKEN, graphVersion: "v25.0", appId: ENV.GESTOR_MONEY_COEX_APP_ID,
    callbackUrl: "https://omni-gestao-pro.vercel.app/api/gestor-money/whatsapp/webhook", verifyToken: "verify-token-sintetico-123" }

  it("simula sem confirmação e só faz um POST com override quando confirmado", async () => {
    const meta = metaSimulada()
    const simulado = await inscreverComOverride({ ...base, confirmacao: "" }, meta.fetchFn)
    expect(simulado).toMatchObject({ ok: true, simulado: true, verificacao: { exclusiva: true, numeroComercial: false, isOnBizApp: true } })
    expect(meta.chamadas.some(c => c.method === "POST")).toBe(false)
    const real = metaSimulada()
    let inscrito = false
    const fetchComPost: FetchGraph = async (url, init) => {
      if (init?.method === "POST") { inscrito = true; real.chamadas.push({ url, method: "POST", body: init.body }); return { status: 200, json: async () => ({ success: true }) } }
      if (inscrito && new URL(url).pathname.endsWith(`/${PNID}`)) return { status: 200, json: async () => ({ id: PNID, display_phone_number: "+55 14 99861-0730",
        is_on_biz_app: true, platform_type: "CLOUD_API", webhook_configuration: { whatsapp_business_account: base.callbackUrl } }) }
      return real.fetchFn(url, init)
    }
    // Sem read-back do override na Meta: recusa mesmo com POST aceito.
    const semReadBack: FetchGraph = async (url, init) => init?.method === "POST" ? { status: 200, json: async () => ({ success: true }) } : metaSimulada().fetchFn(url, init)
    expect(await inscreverComOverride({ ...base, confirmacao: CONFIRMACAO_INSCRICAO }, semReadBack)).toEqual({ ok: false, codigo: "OVERRIDE_NAO_CONFIRMADO" })
    expect(await inscreverComOverride({ ...base, confirmacao: CONFIRMACAO_INSCRICAO }, fetchComPost)).toMatchObject({ ok: true, simulado: false })
    const posts = real.chamadas.filter(c => c.method === "POST")
    expect(posts).toHaveLength(1)
    expect(posts[0].url).toBe(`https://graph.facebook.com/v25.0/${WABA}/subscribed_apps`)
    expect(JSON.parse(posts[0].body!)).toEqual({ override_callback_uri: base.callbackUrl, verify_token: base.verifyToken })
  })

  it.each([
    ["NUMERO_COMERCIAL", { numeros: [{ id: PNID, display_phone_number: "+55 14 99999-8812" }] }],
    ["WABA_NAO_EXCLUSIVA", { numeros: [{ id: PNID, display_phone_number: "+55 14 99861-0730" }, { id: "2", display_phone_number: "+55 11 9" }] }],
    ["OUTROS_APPS_INSCRITOS", { inscritos: ["2202427980234937"] }],
    ["NUMERO_DIVERGENTE", { numeros: [{ id: PNID, display_phone_number: "+55 11 91234-5678" }],
      numero: { id: PNID, display_phone_number: "+55 11 91234-5678", is_on_biz_app: true, platform_type: "CLOUD_API" } }],
    ["NUMERO_FORA_DO_APP", { numero: { id: PNID, display_phone_number: "+55 14 99861-0730", is_on_biz_app: false, platform_type: "CLOUD_API" } }],
  ] as const)("recusa %s mesmo com confirmação", async (codigo, opts) => {
    const meta = metaSimulada(opts as Parameters<typeof metaSimulada>[0])
    expect(await inscreverComOverride({ ...base, confirmacao: CONFIRMACAO_INSCRICAO }, meta.fetchFn)).toEqual({ ok: false, codigo })
    expect(meta.chamadas.some(c => c.method === "POST")).toBe(false)
  })

  it("3858: só na produção self-host e só fora do aplicativo do celular; liga e desliga com read-back", async () => {
    const alvo = { ...base, ...DESTINOS_FINANCEIROS["3858"], callbackUrl: "https://app.omnigestaopro.tech/api/gestor-money/whatsapp/webhook", confirmacao: CONFIRMACAO_INSCRICAO }
    const numero = { id: PNID, display_phone_number: "+55 14 97602-3858", is_on_biz_app: false, platform_type: "CLOUD_API" }
    const numeros = [{ id: PNID, display_phone_number: "+55 14 97602-3858" }]
    const escritas: string[] = []
    let override: string | null = null
    const meta: FetchGraph = async (url, init) => {
      if (init?.method) { escritas.push(`${init.method} ${new URL(url).pathname}`); override = init.method === "POST" ? alvo.callbackUrl : null
        return { status: 200, json: async () => ({ success: true }) } }
      const p = new URL(url).pathname
      if (p.endsWith("/phone_numbers")) return { status: 200, json: async () => ({ data: numeros }) }
      if (p.endsWith("/subscribed_apps")) return { status: 200, json: async () => ({ data: override ? [{ whatsapp_business_api_data: { id: base.appId } }] : [] }) }
      return { status: 200, json: async () => ({ ...numero, ...(override ? { webhook_configuration: { whatsapp_business_account: override } } : {}) }) }
    }
    expect(await inscreverComOverride({ ...alvo, callbackUrl: base.callbackUrl }, meta)).toEqual({ ok: false, codigo: "CALLBACK_INVALIDO" })
    expect(await inscreverComOverride({ ...alvo, ...DESTINOS_FINANCEIROS["0730"], callbackUrl: base.callbackUrl }, meta)).toEqual({ ok: false, codigo: "NUMERO_DIVERGENTE" })
    expect(await inscreverComOverride({ ...alvo, confirmacao: "" }, meta)).toMatchObject({ ok: true, simulado: true })
    expect(escritas).toEqual([])
    expect(await inscreverComOverride(alvo, meta)).toMatchObject({ ok: true, simulado: false, verificacao: { overrideCallback: alvo.callbackUrl } })
    expect(await cancelarInscricao({ ...alvo, confirmacao: "" }, meta)).toMatchObject({ ok: true, simulado: true })
    expect(await cancelarInscricao({ ...alvo, confirmacao: CONFIRMACAO_CANCELAMENTO }, meta)).toMatchObject({ ok: true, simulado: false })
    expect(escritas).toEqual([`POST /v25.0/${WABA}/subscribed_apps`, `DELETE /v25.0/${WABA}/subscribed_apps`])
    // Se um dia o chip for posto num celular, para e avisa em vez de assumir o webhook.
    const noCelular: FetchGraph = async (url, init) => { const r = await meta(url, init); return { ...r, json: async () => ({ ...(await r.json() as object), is_on_biz_app: true }) } }
    expect(await inscreverComOverride(alvo, noCelular)).toEqual({ ok: false, codigo: "NUMERO_NO_CELULAR" })
  })

  it("desligar também recusa o número da loja (8812) e outra WABA", async () => {
    const m = metaSimulada({ numeros: [{ id: PNID, display_phone_number: "+55 14 99999-8812" }] } as Parameters<typeof metaSimulada>[0])
    expect(await cancelarInscricao({ ...base, ...DESTINOS_FINANCEIROS["3858"], confirmacao: CONFIRMACAO_CANCELAMENTO }, m.fetchFn)).toEqual({ ok: false, codigo: "NUMERO_COMERCIAL" })
    const outro = metaSimulada()
    expect(await cancelarInscricao({ ...base, ...DESTINOS_FINANCEIROS["3858"], confirmacao: CONFIRMACAO_CANCELAMENTO }, outro.fetchFn)).toEqual({ ok: false, codigo: "NUMERO_DIVERGENTE" })
    expect([...m.chamadas, ...outro.chamadas].some(c => c.method && c.method !== "GET")).toBe(false)
  })

  it("callback só no caminho financeiro https", () => {
    expect(validarCallbackFinanceiro(base.callbackUrl)).toBe(true)
    expect(validarCallbackFinanceiro("https://omni-gestao-pro.vercel.app/api/webhooks/whatsapp")).toBe(false)
    expect(validarCallbackFinanceiro("http://omni-gestao-pro.vercel.app/api/gestor-money/whatsapp/webhook")).toBe(false)
    expect(validarCallbackFinanceiro(base.callbackUrl + "?x=1")).toBe(false)
    expect(validarCallbackFinanceiro("https://omni-gestao-pro.vercel.app.evil.tld/api/gestor-money/whatsapp/webhook")).toBe(false)
    expect(validarCallbackFinanceiro("https://omni-gestao-pro.vercel.app:8443/api/gestor-money/whatsapp/webhook")).toBe(false)
  })
})

describe("worker: instância única", () => {
  const dirs: string[] = []
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

  it("recusa segunda instância viva, retoma trava órfã e libera só a própria", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-worker-")); dirs.push(dir)
    const caminho = join(dir, "worker.lock")
    const a = adquirirInstanciaUnica(caminho, { pid: 101, vivo: () => true })!
    expect(a).not.toBeNull()
    expect(adquirirInstanciaUnica(caminho, { pid: 202, vivo: pid => pid === 101 })).toBeNull()
    a.liberar()
    const b = adquirirInstanciaUnica(caminho, { pid: 202, vivo: () => true })
    expect(b).not.toBeNull()
    writeFileSync(caminho, JSON.stringify({ pid: 303 }))
    expect(adquirirInstanciaUnica(caminho, { pid: 404, vivo: pid => pid !== 303 })).not.toBeNull()
    b!.liberar() // não remove a trava que agora é do 404
    expect(adquirirInstanciaUnica(caminho, { pid: 505, vivo: () => true })).toBeNull()
    // PID reaproveitado após reboot: trava anterior ao boot é órfã mesmo com o PID "vivo".
    writeFileSync(caminho, JSON.stringify({ pid: 606, inicioMs: 1_000 }))
    expect(adquirirInstanciaUnica(caminho, { pid: 707, vivo: () => true, agora: () => 10_000_000, boot: () => 5_000_000 })).not.toBeNull()
    expect(() => adquirirInstanciaUnica("relativo.lock")).toThrow()
  })
})
