import { e164 } from "@/lib/gastos/messaging-types"
import { deploymentEnvironment } from "@/lib/deploy/deployment-runtime.mjs"
import type { Prisma, PrismaClient } from "@/generated/prisma"
import { CONSENTIMENTO_PILOTO_FOUNDER, vinculoAtivoPorTelefone, type GmDb, type VinculoAtivo } from "./vinculo"

export const CREDENCIAL_PILOTO_FOUNDER = "WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED"
export const DESTINO_COMERCIAL_FOUNDER = "+5514998610730"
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
  if (env.GESTOR_MONEY_ENABLED !== "true" || env.GESTOR_MONEY_WHATSAPP_GESTAO !== "ligado" ||
    env.GESTOR_MONEY_WHATSAPP_PILOTO_FOUNDER !== "ligado" ||
    env.GESTOR_MONEY_WHATSAPP_PILOTO_PRIVACIDADE !== "founder-app-exclusivo-v1") return null
  const userId = env.GESTOR_MONEY_WHATSAPP_PILOTO_USER_ID ?? ""
  const remetente = env.GESTOR_MONEY_WHATSAPP_PILOTO_REMETENTE ?? ""
  const telefone = env.GESTOR_MONEY_WHATSAPP_PILOTO_DESTINO ?? ""
  const phoneNumberId = env.GESTOR_MONEY_WHATSAPP_PILOTO_PHONE_ID ?? ""
  const wabaId = env.GESTOR_MONEY_WHATSAPP_PILOTO_WABA_ID ?? ""
  const appId = env.GESTOR_MONEY_WHATSAPP_PILOTO_APP_ID ?? ""
  if (!/^[\w.-]{1,191}$/.test(userId) || !e164.test(remetente) || !e164.test(telefone) || telefone === remetente ||
    ![phoneNumberId, wabaId, appId].every(id => /^\d{1,64}$/.test(id))) return null
  if ((deploymentEnvironment(env) === "production" || env.GASTOS_WORKER_ENV === "producao") && telefone !== DESTINO_COMERCIAL_FOUNDER) return null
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

export async function sessaoFounder(app: GmDb | Prisma.TransactionClient, piloto: PilotoFounder, ocorridoEm?: Date): Promise<VinculoAtivo | null> {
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

/** A revogação e a renovação atualizam esta mesma linha. O relógio é consultado após obter a trava. */
export async function travarSessaoFounder(tx: Prisma.TransactionClient, piloto: PilotoFounder, vinculoId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM gm_assist_vinculos WHERE id=${vinculoId} AND "ativoUsuario"=${piloto.userId}
      AND "ativoTelefone"=${piloto.remetente} AND estado='ATIVO' FOR SHARE`
  return rows.length > 0 && (await sessaoFounder(tx, piloto))?.id === vinculoId
}

/** A ação externa é iniciada sob a mesma trava da revogação. A resposta da rede é aguardada após o commit. */
export async function iniciarAcaoFounder<T>(app: GmDb, piloto: PilotoFounder, vinculoId: string,
  iniciar: () => Promise<T>, verificarEnvio?: (tx: Prisma.TransactionClient) => Promise<boolean>) {
  return app.$transaction(async tx => {
    if (!await travarSessaoFounder(tx, piloto, vinculoId)) return null
    if (verificarEnvio && (!await verificarEnvio(tx) || (await sessaoFounder(tx, piloto))?.id !== vinculoId)) return null
    const iniciada = iniciar()
    // O transporte pode rejeitar enquanto a trava ainda está sendo liberada.
    void iniciada.catch(() => undefined)
    return { iniciada }
  })
}

export async function origemVigenteDoPiloto(fila: PrismaClient, piloto: PilotoFounder, inboxId: string, vinculoId: string) {
  const inbox = await fila.whatsAppGestaoInbox.findUnique({ where: { id: inboxId }, include: { canal: true } })
  if (!inbox?.canal.ativo || inbox.canal.papel !== "GESTAO" || !canalDoPiloto(inbox.canal, piloto) ||
    inbox.canalVersao !== inbox.canal.versao || inbox.remetenteE164 !== piloto.remetente ||
    (inbox.conteudo as { pilotoVinculoId?: unknown } | null)?.pilotoVinculoId !== vinculoId) return false
  return true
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
