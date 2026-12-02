import { e164 } from "@/lib/gastos/messaging-types"
import { CONSENTIMENTO_PILOTO_FOUNDER, vinculoAtivoPorTelefone, type GmDb, type VinculoAtivo } from "./vinculo"

export const CREDENCIAL_PILOTO_FOUNDER = "WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED"
const DESTINO_COMERCIAL_FOUNDER = "+5514998610730"
export const VALIDADE_SESSAO_FOUNDER_MS = 30 * 60_000
export const CHAVE_RESPOSTA_PILOTO = "piloto-founder:"

type Env = Record<string, string | undefined>
type Canal = { credencialRef: string; phoneNumberId: string; wabaId: string; appId: string; telefoneE164: string }

export type PilotoFounder = {
  userId: string
  remetente: string
  telefone: string
  phoneNumberId: string
  wabaId: string
  appId: string
}

export function configuracaoPilotoFounder(env: Env): PilotoFounder | null {
  if (env.GESTOR_MONEY_WHATSAPP_PILOTO_FOUNDER !== "ligado" ||
    env.GESTOR_MONEY_WHATSAPP_PILOTO_PRIVACIDADE !== "founder-app-exclusivo-v1") return null
  const userId = env.GESTOR_MONEY_WHATSAPP_PILOTO_USER_ID ?? ""
  const remetente = env.GESTOR_MONEY_WHATSAPP_PILOTO_REMETENTE ?? ""
  const telefone = env.GESTOR_MONEY_WHATSAPP_PILOTO_DESTINO ?? ""
  const phoneNumberId = env.GESTOR_MONEY_WHATSAPP_PILOTO_PHONE_ID ?? ""
  const wabaId = env.GESTOR_MONEY_WHATSAPP_PILOTO_WABA_ID ?? ""
  const appId = env.GESTOR_MONEY_WHATSAPP_PILOTO_APP_ID ?? ""
  if (!/^[\w.-]{1,191}$/.test(userId) || !e164.test(remetente) || !e164.test(telefone) || telefone === remetente ||
    ![phoneNumberId, wabaId, appId].every(id => /^\d{1,64}$/.test(id))) return null
  if (env.VERCEL_ENV === "production" && telefone !== DESTINO_COMERCIAL_FOUNDER) return null
  return { userId, remetente, telefone, phoneNumberId, wabaId, appId }
}

export function canalReservadoAoPiloto(canal: Canal, env: Env) {
  return canal.credencialRef === CREDENCIAL_PILOTO_FOUNDER ||
    canal.telefoneE164 === DESTINO_COMERCIAL_FOUNDER ||
    canal.phoneNumberId === env.GESTOR_MONEY_WHATSAPP_PILOTO_PHONE_ID ||
    canal.telefoneE164 === env.GESTOR_MONEY_WHATSAPP_PILOTO_DESTINO
}

export function canalDoPiloto(canal: Canal, piloto: PilotoFounder | null): piloto is PilotoFounder {
  return piloto !== null && canal.credencialRef === CREDENCIAL_PILOTO_FOUNDER &&
    canal.phoneNumberId === piloto.phoneNumberId && canal.wabaId === piloto.wabaId &&
    canal.appId === piloto.appId && canal.telefoneE164 === piloto.telefone
}

export async function sessaoFounder(app: GmDb, piloto: PilotoFounder, ocorridoEm?: Date): Promise<VinculoAtivo | null> {
  const vinculo = await vinculoAtivoPorTelefone(app, piloto.remetente)
  if (vinculo?.adminUserId !== piloto.userId || vinculo.consentimentoVersao !== CONSENTIMENTO_PILOTO_FOUNDER) return null
  const [relogio] = await app.$queryRaw<Array<{ agora: Date }>>`SELECT clock_timestamp() AS agora`
  const inicio = vinculo.consentidoEm.getTime()
  const agora = relogio.agora.getTime()
  if (agora < inicio || agora >= inicio + VALIDADE_SESSAO_FOUNDER_MS) return null
  // A Meta envia timestamps com resolução de segundos; a resposta citada ancora o vínculo exato.
  if (ocorridoEm && (ocorridoEm.getTime() < Math.floor(inicio / 1000) * 1000 || ocorridoEm.getTime() > agora + 5000)) return null
  return vinculo
}

export async function respostaDoPiloto(app: GmDb, input: {
  canalId: string; externalMessageId?: string | null; vinculo: VinculoAtivo; ocorridoEm: Date
}) {
  if (!input.externalMessageId) return null
  const resposta = await app.gmAssistResposta.findUnique({
    where: { externalMessageId: input.externalMessageId },
    select: { chave: true, canalId: true, vinculoId: true, destinatarioE164: true, estado: true, respostaId: true, atualizadoEm: true },
  })
  if (!resposta || resposta.estado !== "ENVIADA" || !resposta.chave.startsWith(CHAVE_RESPOSTA_PILOTO) ||
    resposta.canalId !== input.canalId || resposta.vinculoId !== input.vinculo.id ||
    resposta.destinatarioE164 !== input.vinculo.telefoneE164 ||
    input.ocorridoEm.getTime() < Math.floor(resposta.atualizadoEm.getTime() / 1000) * 1000) return null
  return resposta
}
