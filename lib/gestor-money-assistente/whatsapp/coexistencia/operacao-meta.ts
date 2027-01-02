/**
 * Operações Graph do OPERADOR para os números financeiros autorizados (usadas por `scripts/gestor-money-whatsapp-ops.ts`).
 *
 * - `verificarNumeroFinanceiro`: somente leitura (estado Coexistence, WABA exclusiva, apps inscritos, override atual).
 * - `cancelarInscricao`: corta o tráfego — `DELETE /<WABA>/subscribed_apps`, com as mesmas recusas.
 * - `inscreverComOverride`: passo que liga — `POST /<WABA>/subscribed_apps` com `override_callback_uri`,
 *   num só request, para que `messages`/`history`/`smb_*` do número financeiro nunca passem pelo callback comercial.
 *   Recusa sem confirmação explícita, sem WABA exclusiva, com número comercial protegido ou callback fora do domínio.
 * Nunca chama `/register`, `smb_app_data` nem envia mensagens. Nunca imprime token.
 */
import { DESTINO_COMERCIAL_FOUNDER } from "../piloto-founder"
import { SUFIXOS_COMERCIAIS_PROTEGIDOS, type FetchGraph } from "./onboarding"

export const CAMINHO_CALLBACK_FINANCEIRO = "/api/gestor-money/whatsapp/webhook"
export const CONFIRMACAO_INSCRICAO = "INSCREVER_OVERRIDE_FINANCEIRO"
export const CONFIRMACAO_CANCELAMENTO = "CANCELAR_INSCRICAO_FINANCEIRA"

const digitos = (s: string) => s.replace(/\D/g, "")

export type VerificacaoNumero = {
  wabaId: string; phoneNumberId: string; exclusiva: boolean; numeroComercial: boolean; isOnBizApp: boolean | null
  platformType: string | null; appsInscritos: string[]; overrideCallback: string | null; finalTelefone: string | null
  /** Só para comparação interna; o CLI imprime apenas `finalTelefone`. */
  telefoneCompleto: string | null
}

async function ler(fetchFn: FetchGraph, url: string, token: string) {
  const r = await fetchFn(url, { headers: { Authorization: `Bearer ${token}` } })
  if (r.status !== 200) throw new Error(`GRAPH_${r.status}`)
  return (await r.json()) as Record<string, unknown>
}

export async function verificarNumeroFinanceiro(input: { wabaId: string; phoneNumberId: string; token: string; graphVersion: string },
  fetchFn: FetchGraph): Promise<VerificacaoNumero> {
  if (![input.wabaId, input.phoneNumberId].every(v => /^\d{1,64}$/.test(v))) throw new Error("ID_INVALIDO")
  const base = `https://graph.facebook.com/${input.graphVersion}`
  const lista = ((await ler(fetchFn, `${base}/${input.wabaId}/phone_numbers?fields=id,display_phone_number`, input.token)).data ?? []) as
    Array<{ id?: unknown; display_phone_number?: unknown }>
  const numero = await ler(fetchFn, `${base}/${input.phoneNumberId}?fields=id,display_phone_number,is_on_biz_app,platform_type,webhook_configuration`,
    input.token) as { display_phone_number?: unknown; is_on_biz_app?: unknown; platform_type?: unknown; webhook_configuration?: Record<string, unknown> }
  const apps = ((await ler(fetchFn, `${base}/${input.wabaId}/subscribed_apps`, input.token)).data ?? []) as Array<{
    whatsapp_business_api_data?: { id?: unknown }; override_callback_uri?: unknown }>
  const todos = lista.map(n => digitos(String(n?.display_phone_number ?? "")))
  const exibido = digitos(String(numero.display_phone_number ?? ""))
  const cfg = numero.webhook_configuration ?? {}
  return {
    wabaId: input.wabaId, phoneNumberId: input.phoneNumberId,
    exclusiva: lista.length === 1 && String(lista[0]?.id) === input.phoneNumberId,
    numeroComercial: [...todos, exibido].some(d => SUFIXOS_COMERCIAIS_PROTEGIDOS.some(s => d.endsWith(s))),
    isOnBizApp: typeof numero.is_on_biz_app === "boolean" ? numero.is_on_biz_app : null,
    platformType: typeof numero.platform_type === "string" ? numero.platform_type : null,
    appsInscritos: apps.map(a => String(a?.whatsapp_business_api_data?.id ?? "")).filter(Boolean),
    overrideCallback: typeof cfg.whatsapp_business_account === "string" ? cfg.whatsapp_business_account
      : typeof cfg.phone_number === "string" ? cfg.phone_number : null,
    finalTelefone: exibido ? exibido.slice(-4) : null,
    telefoneCompleto: exibido || null,
  }
}

/** Host oficial do callback financeiro. Fora dele (typo, domínio parecido) a inscrição é recusada. */
export const HOST_CALLBACK_FINANCEIRO_PADRAO = "omni-gestao-pro.vercel.app"

/**
 * Números financeiros que podem ser inscritos, por final do telefone. Outro número = recusa.
 * - `0730`: em uso no celular (Coexistence), piloto antigo na Vercel.
 * - `3858`: chip exclusivo da API, SEM aplicativo no celular; atendido pela produção self-host.
 */
export const DESTINOS_FINANCEIROS = Object.freeze({
  "0730": { destinoE164: DESTINO_COMERCIAL_FOUNDER, hostCallback: HOST_CALLBACK_FINANCEIRO_PADRAO, coexistence: true },
  "3858": { destinoE164: "+5514976023858", hostCallback: "app.omnigestaopro.tech", coexistence: false },
} as const)
export type FinalDestinoFinanceiro = keyof typeof DESTINOS_FINANCEIROS

export function validarCallbackFinanceiro(url: string, hostPermitido = HOST_CALLBACK_FINANCEIRO_PADRAO): boolean {
  try {
    const u = new URL(url)
    return u.protocol === "https:" && u.hostname === hostPermitido && !u.port && !u.username && !u.password &&
      u.pathname === CAMINHO_CALLBACK_FINANCEIRO && !u.search && !u.hash && url.length <= 200
  } catch { return false }
}

export type ResultadoInscricao = { ok: true; simulado: boolean; verificacao: VerificacaoNumero } | { ok: false; codigo: string }

type AlvoFinanceiro = {
  wabaId: string; phoneNumberId: string; token: string; graphVersion: string; appId: string; confirmacao: string
  /** E.164 do número financeiro autorizado (padrão: 0730). O CLI só passa valores de `DESTINOS_FINANCEIROS`. */
  destinoE164?: string
  /** `true` (padrão) = o número precisa estar no WhatsApp Business do celular; `false` = precisa NÃO estar. */
  coexistence?: boolean
}

/** Recusas comuns a ligar e desligar. `null` = alvo certo. */
function recusaDoAlvo(input: AlvoFinanceiro, v: VerificacaoNumero): string | null {
  if (v.numeroComercial) return "NUMERO_COMERCIAL"
  // Só o número financeiro autorizado: impede mover o webhook de outra WABA (ex.: de outra loja) por engano.
  if (!v.telefoneCompleto || v.telefoneCompleto !== digitos(input.destinoE164 ?? DESTINO_COMERCIAL_FOUNDER)) return "NUMERO_DIVERGENTE"
  if (!v.exclusiva) return "WABA_NAO_EXCLUSIVA"
  if (v.appsInscritos.some(id => id !== input.appId)) return "OUTROS_APPS_INSCRITOS"
  return null
}

export async function inscreverComOverride(input: AlvoFinanceiro & { callbackUrl: string; verifyToken: string; hostCallback?: string },
  fetchFn: FetchGraph): Promise<ResultadoInscricao> {
  if (!validarCallbackFinanceiro(input.callbackUrl, input.hostCallback)) return { ok: false, codigo: "CALLBACK_INVALIDO" }
  if (input.verifyToken.length < 16) return { ok: false, codigo: "VERIFY_TOKEN_INVALIDO" }
  const v = await verificarNumeroFinanceiro(input, fetchFn)
  const recusa = recusaDoAlvo(input, v)
  if (recusa) return { ok: false, codigo: recusa }
  if (v.platformType !== "CLOUD_API") return { ok: false, codigo: "NUMERO_FORA_DO_APP" }
  if (input.coexistence === false ? v.isOnBizApp === true : v.isOnBizApp !== true) {
    return { ok: false, codigo: input.coexistence === false ? "NUMERO_NO_CELULAR" : "NUMERO_FORA_DO_APP" }
  }
  if (input.confirmacao !== CONFIRMACAO_INSCRICAO) return { ok: true, simulado: true, verificacao: v }
  const r = await fetchFn(`https://graph.facebook.com/${input.graphVersion}/${input.wabaId}/subscribed_apps`, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ override_callback_uri: input.callbackUrl, verify_token: input.verifyToken }),
  })
  const corpo = (await r.json().catch(() => ({}))) as { success?: unknown }
  if (r.status !== 200 || corpo.success !== true) return { ok: false, codigo: `GRAPH_${r.status}` }
  const depois = await verificarNumeroFinanceiro(input, fetchFn)
  // Read-back: a Meta precisa refletir exatamente o callback financeiro pedido.
  if (depois.overrideCallback !== input.callbackUrl) return { ok: false, codigo: "OVERRIDE_NAO_CONFIRMADO" }
  return { ok: true, simulado: false, verificacao: depois }
}

/** Desliga: a Meta para de entregar mensagens deste número. O envio pela API e os outros números não mudam. */
export async function cancelarInscricao(input: AlvoFinanceiro, fetchFn: FetchGraph): Promise<ResultadoInscricao> {
  const v = await verificarNumeroFinanceiro(input, fetchFn)
  const recusa = recusaDoAlvo(input, v)
  if (recusa) return { ok: false, codigo: recusa }
  if (input.confirmacao !== CONFIRMACAO_CANCELAMENTO) return { ok: true, simulado: true, verificacao: v }
  const r = await fetchFn(`https://graph.facebook.com/${input.graphVersion}/${input.wabaId}/subscribed_apps`,
    { method: "DELETE", headers: { Authorization: `Bearer ${input.token}` } })
  const corpo = (await r.json().catch(() => ({}))) as { success?: unknown }
  if (r.status !== 200 || corpo.success !== true) return { ok: false, codigo: `GRAPH_${r.status}` }
  const depois = await verificarNumeroFinanceiro(input, fetchFn)
  if (depois.appsInscritos.length) return { ok: false, codigo: "INSCRICAO_AINDA_ATIVA" }
  return { ok: true, simulado: false, verificacao: depois }
}
