import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/generated/prisma"
import {
  addMessage,
  findOrCreateOpenConversation,
  logWebhookPayload,
  resolveStoreIdByPhoneNumberId,
} from "@/lib/whatsapp/whatsapp-service"
import {
  normalizeMetaStatusEvent,
  readDeliveryRecord,
  shouldApplyDeliveryStatus,
  withDeliveryRecord,
  type MetaStatusEvent,
} from "@/lib/whatsapp/delivery-status"
import { contatoDoRemetente } from "@/lib/whatsapp/contato"
import { lerBsuid } from "@/lib/whatsapp/contato-id"
import { handleCoexistenceChange } from "@/lib/whatsapp/coexistence-webhook"
import { mediaDaMeta } from "@/lib/whatsapp/midia-mensagem"

const MAX_AUDIT = 4000

type MetaMsg = {
  from?: string
  /** Código da pessoa na Meta; é só o que vem quando ela esconde o telefone. */
  from_user_id?: string
  id?: string
  timestamp?: string
  type?: string
  text?: { body?: string }
  image?: { caption?: string; mime_type?: string; sha256?: string; id?: string }
  video?: { caption?: string }
  audio?: { mime_type?: string; id?: string }
  document?: { caption?: string; filename?: string }
  sticker?: { mime_type?: string; id?: string }
  interactive?: { type?: string; button_reply?: { title?: string; id?: string }; list_reply?: { title?: string; id?: string } }
  button?: { text?: string; payload?: string }
}

function metaBodyFromMessage(m: MetaMsg): { body: string; messageType: string } {
  const t = (m.type ?? "unknown").trim() || "unknown"
  if (t === "text" && m.text?.body) {
    return { body: String(m.text.body), messageType: "text" }
  }
  if (t === "image") {
    const cap = m.image?.caption?.trim()
    return { body: cap || "[Imagem]", messageType: "image" }
  }
  if (t === "video") {
    const cap = m.video?.caption?.trim()
    return { body: cap || "[Vídeo]", messageType: "video" }
  }
  if (t === "audio") {
    return { body: "[Áudio]", messageType: "audio" }
  }
  if (t === "document") {
    const cap = m.document?.caption?.trim()
    const fn = m.document?.filename?.trim()
    return { body: cap || (fn ? `[Documento: ${fn}]` : "[Documento]"), messageType: "document" }
  }
  if (t === "sticker") {
    return { body: "[Figurinha]", messageType: "sticker" }
  }
  if (t === "interactive") {
    const ir = m.interactive?.button_reply ?? m.interactive?.list_reply
    const title = ir?.title?.trim() || ir?.id?.trim()
    return { body: title || "[Interativo]", messageType: "interactive" }
  }
  if (t === "button" && m.button?.text) {
    return { body: String(m.button.text), messageType: "button" }
  }
  return { body: `[${t}]`, messageType: t }
}

function maskId(id: string): string {
  if (!id || id.length < 4) return "***"
  if (id.length <= 7) return `${id.slice(0, 2)}***`
  return `${id.slice(0, 4)}***${id.slice(-3)}`
}

/**
 * Processa payload JSON do webhook Cloud API (após validação opcional de assinatura).
 * Idempotente por `externalMessageId` (wamid).
 */
export async function processMetaWhatsAppWebhookPayload(raw: unknown,
  opcoes: { /** A rota já tratou `account_update` de forma síncrona (antes do 200). */ accountUpdateTratado?: boolean } = {}): Promise<void> {
  if (!raw || typeof raw !== "object") return

  const entries = (raw as { entry?: unknown[] }).entry
  if (!Array.isArray(entries)) return

  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue
    const wabaId = String((entry as { id?: string }).id ?? "").trim()
    const changes = (entry as { changes?: unknown[] }).changes
    if (!Array.isArray(changes)) continue

    for (const ch of changes) {
      if (!ch || typeof ch !== "object") continue
      const value = (ch as { value?: Record<string, unknown> }).value
      if (!value || typeof value !== "object") continue

      // Coexistence do Gestor Money: `account_update` sempre chega ao callback do app (sem override). Repassa só a
      // desconexão ao canal financeiro; o fluxo comercial abaixo segue idêntico. A ponte nunca lança.
      if ((ch as { field?: unknown }).field === "account_update" && !opcoes.accountUpdateTratado) {
        const { encaminharAccountUpdateGestao } = await import("@/lib/gestor-money-assistente/whatsapp/coexistencia/ponte-comercial")
        const { clienteIngressGestorMoney } = await import("@/lib/gestor-money-assistente/whatsapp/ingress-db")
        await encaminharAccountUpdateGestao({ entry: [{ ...(entry as object), changes: [ch] }] },
          { auditoria: prisma, ingress: clienteIngressGestorMoney }).catch(() => undefined)
      }
      // Mesmo aviso para o número da loja: a chave guardada deixou de valer. Vem sem número, só com a conta.
      if ((ch as { field?: unknown }).field === "account_update") {
        const { ehDesconexao, extrairAccountUpdates } = await import("@/lib/gestor-money-assistente/whatsapp/coexistencia/desconexao")
        const { registrarDesconexaoDaMeta } = await import("@/lib/whatsapp/coexistence-onboarding")
        for (const u of extrairAccountUpdates({ entry: [{ ...(entry as object), changes: [ch] }] })) {
          if (ehDesconexao(u.evento)) await registrarDesconexaoDaMeta(u.wabaId, u.evento).catch(() => undefined)
        }
      }

      const phoneNumberId = String((value as { metadata?: { phone_number_id?: string } }).metadata?.phone_number_id ?? "").trim()

      // ── Roteamento multi-loja por phone_number_id (F-04/DT-07 · ADR-0006) ──
      // Número não mapeado/inativo → NÃO grava, NÃO cai em loja-1; audita e segue (rota responde 200).
      const storeId = await resolveStoreIdByPhoneNumberId(phoneNumberId)
      if (!storeId) {
        console.warn("[whatsapp-webhook:REAL_SAVE_SKIP]", JSON.stringify({
          reason: phoneNumberId ? "phone_number_id_unmapped" : "phone_number_id_absent",
          receivedMasked: phoneNumberId ? maskId(phoneNumberId) : null,
          wabaIdMasked: wabaId ? maskId(wabaId) : null,
          hint: "Número não mapeado a nenhuma loja — descartado sem fallback loja-1. Cadastrar em whatsapp_phone_numbers.",
        }))
        await prisma.logsAuditoria.create({
          data: {
            action: "whatsapp_meta_webhook_unmapped_phone_number",
            userLabel: phoneNumberId ? `pnid:${maskId(phoneNumberId)}` : "pnid:absent",
            detail: `phone_number_id ${phoneNumberId ? maskId(phoneNumberId) : "(ausente)"} sem loja mapeada — payload descartado (sem fallback loja-1).`,
            source: "webhook",
          },
        }).catch(() => { /* best-effort: auditoria não pode derrubar o webhook */ })
        continue
      }

      const field = String((ch as { field?: unknown }).field ?? "")

      // O lote pode conter números de outras lojas ou do canal financeiro.
      // Persiste no log da loja somente a mudança que foi roteada para ela.
      // `history`/`smb_app_state_sync` (sync único, grande, com PII) não vão inteiros para o log bruto.
      try {
        if (field !== "history" && field !== "smb_app_state_sync") await logWebhookPayload(storeId, {
          object: (raw as { object?: unknown }).object ?? "whatsapp_business_account",
          entry: [{ id: wabaId, changes: [ch] }],
        })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        await prisma.logsAuditoria.create({
          data: {
            action: "whatsapp_meta_webhook_log_fail",
            userLabel: `store:${storeId}`,
            detail: msg.slice(0, MAX_AUDIT),
            source: "webhook",
          },
        }).catch(() => { /* best-effort */ })
      }

      // Coexistence: eco do celular, histórico e contatos (idempotente, sem automação).
      try {
        if (await handleCoexistenceChange(storeId, field, value)) continue
      } catch (e) {
        console.error("[whatsapp-webhook:COEX_FAIL]", JSON.stringify({ field, storeId, error: String(e instanceof Error ? e.message : e).slice(0, 200) }))
        continue
      }

      const contacts = Array.isArray((value as { contacts?: unknown[] }).contacts)
        ? ((value as { contacts: unknown[] }).contacts as Array<{ wa_id?: string; user_id?: string; profile?: { name?: string; username?: string } }>)
        : []

      const messages = Array.isArray((value as { messages?: unknown[] }).messages)
        ? ((value as { messages: unknown[] }).messages as MetaMsg[])
        : []

      for (const msg of messages) {
        const from = lerBsuid(msg.from) ? "" : String(msg.from ?? "").replace(/\D/g, "")
        const bsuid = lerBsuid(msg.from_user_id) || lerBsuid(msg.from)
        if (!from && !bsuid) {
          console.warn("[whatsapp-webhook:REAL_SAVE_SKIP]", JSON.stringify({
            reason: "empty_from",
            wamid: msg.id ?? null,
            storeId,
          }))
          continue
        }

        const fromMasked = from.length > 6 ? `${from.slice(0, 4)}****${from.slice(-4)}` : "****"
        const wamid = String(msg.id ?? "").trim()

        if (wamid) {
          const dup = await prisma.whatsAppMessage.findFirst({
            where: { storeId, externalMessageId: wamid },
            select: { id: true },
          })
          if (dup) {
            console.info("[whatsapp-webhook:REAL_SAVE_SKIP]", JSON.stringify({
              reason: "duplicate_wamid",
              wamid: wamid.slice(0, 30),
              fromMasked,
              storeId,
            }))
            continue
          }
        }

        const perfil = contacts.find((c) =>
          (from !== "" && String(c.wa_id ?? "").replace(/\D/g, "") === from) || (bsuid !== "" && lerBsuid(c.user_id) === bsuid))?.profile
        const usuario = perfil?.username?.trim().replace(/^@/, "")
        const profileName = perfil?.name?.trim() || (usuario ? `@${usuario}` : "")

        const { body, messageType } = metaBodyFromMessage(msg)
        const safeBody = body.trim() || "[Mensagem]"

        const contact = await contatoDoRemetente(storeId, { telefone: from, bsuid, nome: profileName || undefined, trocarNome: true })
        if (!contact) continue

        const conv = await findOrCreateOpenConversation(storeId, contact.id, from)

        const payload: Prisma.InputJsonValue = {
          meta: { rawType: msg.type, timestamp: msg.timestamp },
          ...mediaDaMeta(msg),
        } as Prisma.InputJsonValue

        console.info("[whatsapp-webhook:REAL_SAVE_ATTEMPT]", JSON.stringify({
          fromMasked,
          wamid: wamid ? wamid.slice(0, 30) : null,
          msgType: messageType,
          safeBodyLen: safeBody.length,
          storeId,
          convId: conv.id,
          contactId: contact.id,
        }))

        try {
          const saved = await addMessage(storeId, conv.id, {
            direction: "inbound",
            body: safeBody,
            messageType,
            externalMessageId: wamid,
            payload,
          })
          console.info("[whatsapp-webhook:REAL_SAVE_SUCCESS]", JSON.stringify({
            msgId: saved.id,
            fromMasked,
            wamid: wamid ? wamid.slice(0, 30) : null,
            storeId,
            convId: conv.id,
          }))
          if (messageType === "text") {
            const { responderSozinho } = await import("@/lib/whatsapp/resposta-automatica/servico")
            const segundos = Number(msg.timestamp)
            await responderSozinho({ storeId, conversationId: conv.id, texto: safeBody, enviadaEm: segundos > 0 ? new Date(segundos * 1000) : new Date() })
          }
        } catch (e) {
          const m = e instanceof Error ? e.message : String(e)
          console.error("[whatsapp-webhook:REAL_SAVE_SKIP]", JSON.stringify({
            reason: "addMessage_failed",
            error: m.slice(0, 200),
            fromMasked,
            storeId,
            convId: conv.id,
          }))
          await prisma.logsAuditoria.create({
            data: {
              action: "whatsapp_meta_inbound_persist_fail",
              userLabel: `wa:${from || bsuid}`,
              detail: m.slice(0, MAX_AUDIT),
              source: "webhook",
            },
          })
        }
      }

      const statuses = Array.isArray((value as { statuses?: unknown[] }).statuses)
        ? ((value as { statuses: unknown[] }).statuses as MetaStatusEvent[])
        : []
      for (const ev of statuses) {
        await applyOutboundDeliveryStatus(storeId, ev).catch((e) => {
          console.error("[whatsapp-webhook:STATUS_FAIL]", String(e instanceof Error ? e.message : e).slice(0, 200))
        })
      }
    }
  }
}

/**
 * Aplica `sent/delivered/read/failed` à mensagem de saída da MESMA loja (por wamid).
 * Status de wamid desconhecido (ex.: enviado pelo celular no Coexistence) é ignorado.
 */
async function applyOutboundDeliveryStatus(storeId: string, ev: MetaStatusEvent): Promise<void> {
  const n = normalizeMetaStatusEvent(ev)
  if (!n) return
  const msg = await prisma.whatsAppMessage.findFirst({
    where: { storeId, externalMessageId: n.wamid, direction: "outbound" },
    select: { id: true, payload: true },
  })
  if (!msg) return
  const current = readDeliveryRecord(msg.payload)?.status ?? null
  if (!shouldApplyDeliveryStatus(current, n.record.status)) return
  await prisma.whatsAppMessage.update({
    where: { id: msg.id },
    data: { payload: withDeliveryRecord(msg.payload, n.record) as Prisma.InputJsonValue },
  })
  if (n.record.status === "failed") {
    const err = n.record.errors?.[0]
    await prisma.logsAuditoria
      .create({
        data: {
          action: "whatsapp_meta_outbound_failed",
          userLabel: `store:${storeId}`,
          detail: `wamid ${maskId(n.wamid)} falhou na Meta: ${err?.code ?? "?"} ${err?.title ?? ""}`.slice(0, MAX_AUDIT),
          source: "webhook",
        },
      })
      .catch(() => { /* best-effort */ })
  }
}
