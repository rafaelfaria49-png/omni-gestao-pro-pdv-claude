/**
 * Conclusão server-side do Embedded Signup v5 (Coexistence) do canal financeiro do Gestor Money.
 *
 * O evento do navegador é só uma pista: TODO dado é revalidado na Graph API com o token de negócio obtido pela
 * troca do authorization code. O token vive apenas nesta função — nunca é devolvido, logado ou persistido.
 * A credencial operacional do canal continua sendo a referência de env (`WHATSAPP_CANAL_TOKEN_*`) do G006.
 *
 * Não faz: `/register` (proibido em Coexistence), `smb_app_data` (sem sincronizar contatos/histórico),
 * `subscribed_apps` POST (inscrição é passo de operador, fora desta função), envio de mensagem ou escrita em canal.
 */
import { DESTINO_COMERCIAL_FOUNDER } from "../piloto-founder"
import { deploymentEnvironment } from "@/lib/deploy/deployment-runtime.mjs"
import type { EventoSignupCoexistencia } from "./evento-signup"
import { hashAuditoria, type SessaoCoex } from "./sessao"

type Env = Record<string, string | undefined>
export type FetchGraph = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number; json(): Promise<unknown>
}>

/** Últimos dígitos do número comercial protegido (atendimento 8812). Defesa extra além da allowlist do destino. */
export const SUFIXOS_COMERCIAIS_PROTEGIDOS = ["8812"] as const
export const ESCOPOS_OBRIGATORIOS = ["whatsapp_business_management", "whatsapp_business_messaging"] as const
export const AUDITORIA_COEX = {
  tentativa: "gm_coex_onboarding_tentativa",
  validado: "gm_coex_onboarding_validado",
  recusado: "gm_coex_onboarding_recusado",
} as const

export type ConfigCoex = { appId: string; configId: string; appSecret: string; graphVersion: string; destinoE164: string }

export function signupCoexLigado(env: Env) {
  return env.GESTOR_MONEY_ENABLED === "true" && env.GESTOR_MONEY_COEX_SIGNUP === "ligado"
}

export function configuracaoCoex(env: Env): ConfigCoex | null {
  if (!signupCoexLigado(env)) return null
  const appId = env.GESTOR_MONEY_COEX_APP_ID?.trim() ?? ""
  const configId = env.GESTOR_MONEY_COEX_CONFIG_ID?.trim() ?? ""
  const appSecret = env.GESTOR_MONEY_WHATSAPP_APP_SECRET?.trim() ?? ""
  const graphVersion = env.GESTOR_MONEY_COEX_GRAPH_VERSION?.trim() || "v25.0"
  const producao = deploymentEnvironment(env) === "production" || env.NODE_ENV === "production"
  // Em produção o destino é fixo (piloto Founder). Fora dela, testes podem apontar outro E.164.
  const destinoE164 = producao ? DESTINO_COMERCIAL_FOUNDER : (env.GESTOR_MONEY_COEX_DESTINO_E164?.trim() || DESTINO_COMERCIAL_FOUNDER)
  if (![appId, configId].every(v => /^\d{1,64}$/.test(v)) || appSecret.length < 16 || !/^v\d{1,2}\.\d$/.test(graphVersion) ||
    !/^\+[1-9]\d{7,14}$/.test(destinoE164)) return null
  return { appId, configId, appSecret, graphVersion, destinoE164 }
}

/** Banco mínimo usado aqui (runtime web): auditoria e leitura do mapa comercial. */
export type DbOnboarding = {
  logsAuditoria: {
    create(args: { data: { action: string; userLabel: string; detail: string; metadata?: string; source: string } }): Promise<unknown>
    count(args: { where: { action: string; userLabel: string } }): Promise<number>
  }
  whatsAppPhoneNumber: {
    findMany(args: { where: { OR: Array<Record<string, unknown>> }; select: { id: true } }): Promise<Array<{ id: string }>>
  }
}

export type CodigoRecusa =
  | "CONFIG" | "EVENTO_INVALIDO" | "CODE_INVALIDO" | "REPLAY" | "TROCA_FALHOU" | "TOKEN_INVALIDO" | "APP_DIVERGENTE"
  | "ESCOPO_AUSENTE" | "WABA_NAO_AUTORIZADA" | "WABA_NAO_EXCLUSIVA" | "NUMERO_DIVERGENTE" | "NUMERO_FORA_DO_APP"
  | "NUMERO_COMERCIAL" | "CONFLITO_COMERCIAL" | "GRAPH_INDISPONIVEL"

export type ResultadoOnboarding =
  | { ok: true; dados: {
      phoneNumberId: string; wabaId: string; businessId: string | null; telefoneMascarado: string
      appsInscritos: string[]; outrosAppsInscritos: string[]; isolamentoInscricao: "EXCLUSIVO" | "REVISAR"
    } }
  | { ok: false; codigo: CodigoRecusa }

const digitos = (s: string) => s.replace(/\D/g, "")
const mascarar = (e164: string) => `+${digitos(e164).slice(0, 4)}****${digitos(e164).slice(-4)}`

class Recusa extends Error { constructor(readonly codigo: CodigoRecusa) { super(codigo) } }

async function graph(fetchFn: FetchGraph, url: string, token: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  let r: Awaited<ReturnType<FetchGraph>>
  try { r = await fetchFn(url, { headers: { Authorization: `Bearer ${token}` }, signal }) } catch { throw new Recusa("GRAPH_INDISPONIVEL") }
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>
  if (r.status >= 500 || r.status === 429) throw new Recusa("GRAPH_INDISPONIVEL")
  if (r.status !== 200) throw new Recusa("TOKEN_INVALIDO")
  return body
}

/**
 * Valida e conclui o onboarding. `evento` precisa ser `CONCLUIDO` (já interpretado com origem Meta).
 * Ordem: uso único (nonce+code) → troca do code → debug_token → ativos da WABA → número → isolamento comercial.
 */
export async function concluirOnboardingCoex(input: {
  sessao: SessaoCoex; evento: EventoSignupCoexistencia; code: unknown
}, deps: { env: Env; db: DbOnboarding; fetchFn: FetchGraph; signal?: AbortSignal }): Promise<ResultadoOnboarding> {
  const config = configuracaoCoex(deps.env)
  if (!config) return { ok: false, codigo: "CONFIG" }
  if (input.evento.tipo !== "CONCLUIDO") return { ok: false, codigo: "EVENTO_INVALIDO" }
  const code = input.code
  if (typeof code !== "string" || !/^[A-Za-z0-9_\-.~%]{16,2048}$/.test(code)) return { ok: false, codigo: "CODE_INVALIDO" }
  const { phoneNumberId, wabaId, businessId } = input.evento
  const rotuloNonce = `coex:n:${hashAuditoria(input.sessao.nonce)}`
  const rotuloCode = `coex:c:${hashAuditoria(code)}`
  const usuario = `admin:${hashAuditoria(input.sessao.adminUserId).slice(0, 12)}`

  // Uso único: registra antes de qualquer chamada externa e confere a contagem depois (corrida → ambas recusam).
  for (const userLabel of [rotuloNonce, rotuloCode]) {
    await deps.db.logsAuditoria.create({ data: { action: AUDITORIA_COEX.tentativa, userLabel, detail: usuario, source: "gestor-money-coex" } })
  }
  const [usosNonce, usosCode] = await Promise.all([rotuloNonce, rotuloCode].map(userLabel =>
    deps.db.logsAuditoria.count({ where: { action: AUDITORIA_COEX.tentativa, userLabel } })))
  if (usosNonce !== 1 || usosCode !== 1) return recusar(deps, usuario, "REPLAY", { phoneNumberId, wabaId })

  const base = `https://graph.facebook.com/${config.graphVersion}`
  try {
    // 1) Troca do code (vale 5 min, uso único na Meta). Segredo só aqui, no backend.
    const troca = new URL(`${base}/oauth/access_token`)
    troca.searchParams.set("client_id", config.appId)
    troca.searchParams.set("client_secret", config.appSecret)
    troca.searchParams.set("code", code)
    let rTroca: Awaited<ReturnType<FetchGraph>>
    try { rTroca = await deps.fetchFn(troca.toString(), { signal: deps.signal }) } catch { throw new Recusa("GRAPH_INDISPONIVEL") }
    const corpoTroca = (await rTroca.json().catch(() => ({}))) as { access_token?: unknown }
    if (rTroca.status !== 200 || typeof corpoTroca.access_token !== "string" || corpoTroca.access_token.length < 20) throw new Recusa("TROCA_FALHOU")
    const token = corpoTroca.access_token

    // 2) debug_token com app token: app, validade, escopos e ativos concedidos.
    const dbg = new URL(`${base}/debug_token`)
    dbg.searchParams.set("input_token", token)
    const info = ((await graph(deps.fetchFn, dbg.toString(), `${config.appId}|${config.appSecret}`, deps.signal)).data ?? {}) as {
      app_id?: unknown; is_valid?: unknown; scopes?: unknown; granular_scopes?: Array<{ scope?: unknown; target_ids?: unknown }>
    }
    if (info.is_valid !== true) throw new Recusa("TOKEN_INVALIDO")
    if (String(info.app_id ?? "") !== config.appId) throw new Recusa("APP_DIVERGENTE")
    const escopos = Array.isArray(info.scopes) ? info.scopes.map(String) : []
    if (!ESCOPOS_OBRIGATORIOS.every(e => escopos.includes(e))) throw new Recusa("ESCOPO_AUSENTE")
    for (const escopo of ESCOPOS_OBRIGATORIOS) {
      const g = (info.granular_scopes ?? []).find(s => s?.scope === escopo)
      const alvos = Array.isArray(g?.target_ids) ? g.target_ids.map(String) : []
      if (!alvos.includes(wabaId)) throw new Recusa("WABA_NAO_AUTORIZADA")
    }

    // 3) WABA exclusiva do número financeiro: exatamente 1 número, o do evento.
    const numeros = new URL(`${base}/${wabaId}/phone_numbers`)
    numeros.searchParams.set("fields", "id,display_phone_number,is_on_biz_app,platform_type")
    const lista = ((await graph(deps.fetchFn, numeros.toString(), token, deps.signal)).data ?? []) as Array<{
      id?: unknown; display_phone_number?: unknown; is_on_biz_app?: unknown; platform_type?: unknown
    }>
    if (!Array.isArray(lista) || !lista.some(n => String(n?.id) === phoneNumberId)) throw new Recusa("NUMERO_DIVERGENTE")
    const qualquerComercial = lista.some(n => SUFIXOS_COMERCIAIS_PROTEGIDOS.some(s => digitos(String(n?.display_phone_number ?? "")).endsWith(s)))
    if (qualquerComercial) throw new Recusa("NUMERO_COMERCIAL")
    if (lista.length !== 1) throw new Recusa("WABA_NAO_EXCLUSIVA")

    // 4) O número em si: Coexistence ativa e igual ao destino financeiro autorizado.
    const tel = new URL(`${base}/${phoneNumberId}`)
    tel.searchParams.set("fields", "id,display_phone_number,is_on_biz_app,platform_type")
    const numero = await graph(deps.fetchFn, tel.toString(), token, deps.signal) as {
      id?: unknown; display_phone_number?: unknown; is_on_biz_app?: unknown; platform_type?: unknown
    }
    const exibido = digitos(String(numero.display_phone_number ?? ""))
    if (String(numero.id) !== phoneNumberId) throw new Recusa("NUMERO_DIVERGENTE")
    if (SUFIXOS_COMERCIAIS_PROTEGIDOS.some(s => exibido.endsWith(s))) throw new Recusa("NUMERO_COMERCIAL")
    if (exibido !== digitos(config.destinoE164)) throw new Recusa("NUMERO_DIVERGENTE")
    if (numero.is_on_biz_app !== true || numero.platform_type !== "CLOUD_API") throw new Recusa("NUMERO_FORA_DO_APP")

    // 5) Isolamento do cadastro comercial (ERP): nem o número, nem a WABA podem existir em whatsapp_phone_numbers.
    const conflitos = await deps.db.whatsAppPhoneNumber.findMany({
      where: { OR: [{ phoneNumberId }, { wabaId }, { displayPhone: { contains: exibido.slice(-8) } }] }, select: { id: true },
    })
    if (conflitos.length) throw new Recusa("CONFLITO_COMERCIAL")

    // 6) Leitura dos apps inscritos (sem inscrever nada). Inscrição com override é passo de operador.
    const inscritos = ((await graph(deps.fetchFn, `${base}/${wabaId}/subscribed_apps`, token, deps.signal)).data ?? []) as Array<{
      whatsapp_business_api_data?: { id?: unknown }
    }>
    const appsInscritos = (Array.isArray(inscritos) ? inscritos : []).map(a => String(a?.whatsapp_business_api_data?.id ?? "")).filter(Boolean)
    const outrosAppsInscritos = appsInscritos.filter(id => id !== config.appId)

    const dados = {
      phoneNumberId, wabaId, businessId, telefoneMascarado: mascarar(config.destinoE164),
      appsInscritos, outrosAppsInscritos, isolamentoInscricao: outrosAppsInscritos.length ? "REVISAR" as const : "EXCLUSIVO" as const,
    }
    await deps.db.logsAuditoria.create({ data: { action: AUDITORIA_COEX.validado, userLabel: rotuloNonce, detail: usuario,
      metadata: JSON.stringify({ phoneNumberId, wabaId, businessId, outrosAppsInscritos }), source: "gestor-money-coex" } })
    return { ok: true, dados }
  } catch (e) {
    return recusar(deps, usuario, e instanceof Recusa ? e.codigo : "GRAPH_INDISPONIVEL", { phoneNumberId, wabaId })
  }
}

async function recusar(deps: { db: DbOnboarding }, usuario: string, codigo: CodigoRecusa, ids: { phoneNumberId: string; wabaId: string }):
  Promise<ResultadoOnboarding> {
  await deps.db.logsAuditoria.create({ data: { action: AUDITORIA_COEX.recusado, userLabel: `coex:r:${codigo}`, detail: usuario,
    metadata: JSON.stringify(ids), source: "gestor-money-coex" } }).catch(() => undefined)
  return { ok: false, codigo }
}
