/**
 * Ponte mínima do webhook COMERCIAL para a desconexão do canal financeiro.
 *
 * `account_update` não respeita `override_callback_uri` (contrato Meta): chega sempre ao callback do app, que
 * hoje é o comercial (`/api/webhooks/whatsapp`, HMAC já verificado lá). Esta ponte:
 * - só age sobre `account_update`; nunca lê, grava ou altera mensagens/lojas do atendimento;
 * - registra auditoria técnica (WABA mascarada + evento) com o runtime web;
 * - com o canal de gestão ligado e o papel de ingresso configurado, grava o marcador de desconexão;
 * - nunca lança: falha aqui não pode afetar o atendimento comercial.
 */
import type { PrismaClient } from "@/generated/prisma"
import { ehDesconexao, extrairAccountUpdates, registrarDesconexoesGestao } from "./desconexao"

type Auditoria = { logsAuditoria: { create(args: { data: { action: string; userLabel: string; detail: string; source: string } }): Promise<unknown> } }

const mascarar = (id: string) => (id.length > 7 ? `${id.slice(0, 4)}***${id.slice(-3)}` : "***")

export async function encaminharAccountUpdateGestao(envelope: unknown, deps: {
  auditoria: Auditoria; ingress: () => PrismaClient | null
}): Promise<{ eventos: number; registradas: number; falhou?: true }> {
  const eventos = extrairAccountUpdates(envelope)
  if (!eventos.length) return { eventos: 0, registradas: 0 }
  for (const e of eventos) {
    await deps.auditoria.logsAuditoria.create({ data: { action: "whatsapp_meta_account_update", userLabel: `waba:${mascarar(e.wabaId)}`,
      detail: `${e.evento}${e.motivo ? `:${e.motivo}` : ""}`, source: "webhook" } }).catch(() => undefined)
  }
  if (!eventos.some(e => ehDesconexao(e.evento))) return { eventos: eventos.length, registradas: 0 }
  let ingress: PrismaClient | null = null
  try { ingress = deps.ingress() } catch { ingress = null }
  if (!ingress) return { eventos: eventos.length, registradas: 0 }
  try {
    const r = await registrarDesconexoesGestao(ingress, envelope)
    return { eventos: eventos.length, registradas: r.registradas }
  } catch {
    await deps.auditoria.logsAuditoria.create({ data: { action: "gm_coex_desconexao_falha_registro", userLabel: "ingress",
      detail: "Marcador de desconexão não gravado; operador deve desativar o canal (deactivate-channel).", source: "webhook" } })
      .catch(() => undefined)
    // O chamador síncrono devolve 500 para a Meta reentregar (sem isso a desconexão se perderia).
    return { eventos: eventos.length, registradas: 0, falhou: true }
  }
}
