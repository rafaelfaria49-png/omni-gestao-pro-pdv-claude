/**
 * Embedded Signup v5 (Coexistence) — leitura defensiva do evento `postMessage` da Meta.
 *
 * Seguro para o navegador e para o servidor: sem segredo, sem I/O. O servidor revalida tudo pela Graph API
 * (`onboarding.ts`); este módulo só descarta cedo o que não tem a forma oficial.
 *
 * Contrato oficial v5 (developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5):
 * - `type: "WA_EMBEDDED_SIGNUP"`; `event` = `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` quando `is_on_biz_app=true`,
 *   `FINISH` quando o número não está no WhatsApp Business App, `CANCEL` ou `ERROR`.
 * - `data.messaging_account_ids` substitui `waba_id`; `data.phone_number_id`, `data.is_on_biz_app`, `data.business_id`.
 */
import { z } from "zod"

/** Origens que a Meta usa para o `postMessage` do Embedded Signup. Qualquer outra é ignorada. */
export const ORIGENS_EMBEDDED_SIGNUP = ["https://www.facebook.com", "https://web.facebook.com"] as const

const idNumerico = z.string().regex(/^[0-9]{1,64}$/)

const finalizadoSchema = z.object({
  type: z.literal("WA_EMBEDDED_SIGNUP"),
  event: z.enum(["FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", "FINISH"]),
  data: z.object({
    phone_number_id: idNumerico,
    messaging_account_ids: z.array(idNumerico).min(1).max(10),
    is_on_biz_app: z.boolean(),
    business_id: idNumerico.optional(),
  }).passthrough(),
}).passthrough()

const canceladoSchema = z.object({
  type: z.literal("WA_EMBEDDED_SIGNUP"),
  event: z.literal("CANCEL"),
  data: z.object({ current_step: z.string().max(120).optional() }).passthrough().optional(),
}).passthrough()

const erroSchema = z.object({
  type: z.literal("WA_EMBEDDED_SIGNUP"),
  event: z.literal("ERROR"),
  data: z.object({ error_id: z.union([z.string(), z.number()]).optional() }).passthrough().optional(),
}).passthrough()

export type EventoSignupCoexistencia =
  | { tipo: "CONCLUIDO"; phoneNumberId: string; wabaId: string; businessId: string | null }
  | { tipo: "NUMERO_FORA_DO_APP" }
  | { tipo: "MULTIPLAS_CONTAS" }
  | { tipo: "CANCELADO"; etapa: string | null }
  | { tipo: "ERRO"; referencia: string | null }
  | { tipo: "IGNORADO" }

export function origemPermitida(origem: string): boolean {
  return (ORIGENS_EMBEDDED_SIGNUP as readonly string[]).includes(origem)
}

/**
 * Converte o `MessageEvent` (origem + data) num resultado fechado. Nunca lança.
 * `CONCLUIDO` exige: origem Meta, evento de Business App, `is_on_biz_app === true` e exatamente uma conta de mensagens.
 */
export function interpretarEventoSignup(origem: string, bruto: unknown): EventoSignupCoexistencia {
  if (!origemPermitida(origem)) return { tipo: "IGNORADO" }
  let dado: unknown = bruto
  if (typeof bruto === "string") {
    if (bruto.length > 16_384) return { tipo: "IGNORADO" }
    try { dado = JSON.parse(bruto) } catch { return { tipo: "IGNORADO" } }
  }
  const fim = finalizadoSchema.safeParse(dado)
  if (fim.success) {
    const { event, data } = fim.data
    // Coexistence só é válida com o número ativo no WhatsApp Business App; o par evento/flag precisa concordar.
    if (event !== "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" || data.is_on_biz_app !== true) return { tipo: "NUMERO_FORA_DO_APP" }
    if (data.messaging_account_ids.length !== 1) return { tipo: "MULTIPLAS_CONTAS" }
    return { tipo: "CONCLUIDO", phoneNumberId: data.phone_number_id, wabaId: data.messaging_account_ids[0], businessId: data.business_id ?? null }
  }
  const cancel = canceladoSchema.safeParse(dado)
  if (cancel.success) return { tipo: "CANCELADO", etapa: cancel.data.data?.current_step ?? null }
  const erro = erroSchema.safeParse(dado)
  if (erro.success) {
    const ref = erro.data.data?.error_id
    return { tipo: "ERRO", referencia: ref === undefined ? null : String(ref).slice(0, 64) }
  }
  return { tipo: "IGNORADO" }
}
