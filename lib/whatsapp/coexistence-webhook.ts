/**
 * Coexistence (WhatsApp Business app + Cloud API no mesmo número) — campos de webhook extras:
 *
 * - `smb_message_echoes`: mensagem que a loja mandou PELO CELULAR → aparece no HUB como saída.
 * - `history`: histórico de até 180 dias, enviado UMA vez após `smb_app_data` (sync_type=history).
 * - `smb_app_state_sync`: contatos do app (nome salvo no celular), enviado UMA vez.
 *
 * Tudo idempotente por wamid; nada aqui dispara automação, IA ou envio.
 */
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/generated/prisma"
import { contatoDoRemetente } from "@/lib/whatsapp/contato"
import { lerBsuid } from "@/lib/whatsapp/contato-id"
import { mediaDaMeta, type MidiaGuardada } from "@/lib/whatsapp/midia-mensagem"

type MetaMsgLike = {
  from?: string
  from_user_id?: string
  to?: string
  to_user_id?: string
  recipient_user_id?: string
  id?: string
  timestamp?: string
  type?: string
  text?: { body?: string }
  image?: { caption?: string; id?: string }
  sticker?: { id?: string }
  audio?: { id?: string }
  video?: { caption?: string }
  document?: { caption?: string; filename?: string }
  history_context?: { status?: string }
}

export type CoexMessage = {
  wamid: string
  direction: "inbound" | "outbound"
  /** Telefone do cliente; "" quando ele esconde o número. */
  peerDigits: string
  /** Código do cliente na Meta, quando veio. */
  peerId?: string
  body: string
  messageType: string
  at: Date
  /** Arquivo na Meta, quando a mensagem é foto, figurinha ou áudio. */
  media?: MidiaGuardada
}

/** Telefone só com dígitos. O código da pessoa também tem números, mas não é telefone. */
const digits = (v: unknown) => (lerBsuid(v) ? "" : String(v ?? "").replace(/\D/g, ""))

export function coexBody(m: MetaMsgLike): { body: string; messageType: string } {
  const t = (m.type ?? "unknown").trim() || "unknown"
  if (t === "text") return { body: String(m.text?.body ?? "").trim() || "[Mensagem]", messageType: "text" }
  if (t === "image") return { body: m.image?.caption?.trim() || "[Imagem]", messageType: "image" }
  if (t === "video") return { body: m.video?.caption?.trim() || "[Vídeo]", messageType: "video" }
  if (t === "audio") return { body: "[Áudio]", messageType: "audio" }
  if (t === "sticker") return { body: "[Figurinha]", messageType: "sticker" }
  if (t === "document") {
    const fn = m.document?.filename?.trim()
    return { body: m.document?.caption?.trim() || (fn ? `[Documento: ${fn}]` : "[Documento]"), messageType: "document" }
  }
  // No histórico, a Meta troca foto, áudio e documento por este aviso, sem dizer qual era.
  if (t === "media_placeholder") return { body: "[Arquivo]", messageType: t }
  return { body: `[${t}]`, messageType: t }
}

function toDate(ts: unknown): Date {
  const n = Number(ts)
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date()
}

/** `smb_message_echoes` → mensagens de saída enviadas pelo app do celular. */
export function parseMessageEchoes(value: Record<string, unknown>): CoexMessage[] {
  const list = Array.isArray(value.message_echoes) ? (value.message_echoes as MetaMsgLike[]) : []
  const out: CoexMessage[] = []
  for (const m of list) {
    const wamid = String(m.id ?? "").trim()
    const peerDigits = digits(m.to)
    const peerId = lerBsuid(m.to_user_id) || lerBsuid(m.recipient_user_id) || lerBsuid(m.to)
    if (!wamid || (!peerDigits && !peerId)) continue
    out.push({ wamid, direction: "outbound", peerDigits, ...(peerId ? { peerId } : {}), ...coexBody(m), ...mediaDaMeta(m), at: toDate(m.timestamp) })
  }
  return out
}

/**
 * `history` → mensagens dos dois sentidos. Em cada thread, `thread.id` é o wa_id do cliente;
 * mensagem cujo `from` é o cliente é entrada, o resto é saída da loja.
 */
export function parseHistory(value: Record<string, unknown>): { messages: CoexMessage[]; errorCodes: number[] } {
  const history = Array.isArray(value.history) ? (value.history as Array<Record<string, unknown>>) : []
  const messages: CoexMessage[] = []
  const errorCodes: number[] = []
  for (const h of history) {
    if (Array.isArray(h.errors)) for (const e of h.errors as Array<{ code?: number }>) if (typeof e?.code === "number") errorCodes.push(e.code)
    const threads = Array.isArray(h.threads) ? (h.threads as Array<{ id?: string; context?: { user_id?: string }; messages?: MetaMsgLike[] }>) : []
    for (const th of threads) {
      const peer = digits(th.id)
      const peerId = lerBsuid(th.id) || lerBsuid(th.context?.user_id)
      if (!peer && !peerId) continue
      for (const m of Array.isArray(th.messages) ? th.messages : []) {
        const wamid = String(m.id ?? "").trim()
        if (!wamid) continue
        const inbound = (peer !== "" && digits(m.from) === peer) || (peerId !== "" && (lerBsuid(m.from_user_id) || lerBsuid(m.from)) === peerId)
        messages.push({ wamid, direction: inbound ? "inbound" : "outbound", peerDigits: peer, ...(peerId ? { peerId } : {}), ...coexBody(m), ...mediaDaMeta(m), at: toDate(m.timestamp) })
      }
    }
  }
  return { messages, errorCodes }
}

/** `smb_app_state_sync` → contatos (nome salvo no celular). */
export function parseStateSync(value: Record<string, unknown>): Array<{ phoneDigits: string; name: string; remove: boolean }> {
  const list = Array.isArray(value.state_sync) ? (value.state_sync as Array<Record<string, unknown>>) : []
  const out: Array<{ phoneDigits: string; name: string; remove: boolean }> = []
  for (const s of list) {
    if (s.type !== "contact") continue
    const c = (s.contact ?? {}) as { full_name?: string; first_name?: string; phone_number?: string }
    const phoneDigits = digits(c.phone_number)
    if (!phoneDigits) continue
    out.push({ phoneDigits, name: String(c.full_name ?? c.first_name ?? "").trim(), remove: s.action === "remove" })
  }
  return out
}

async function ensureConversation(storeId: string, contactId: string) {
  const open = await prisma.whatsAppConversation.findFirst({
    where: { storeId, contactId, status: "open" },
    orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
    select: { id: true, lastMessageAt: true },
  })
  if (open) return open
  return prisma.whatsAppConversation.create({
    data: { storeId, contactId, status: "open", unreadCount: 0 },
    select: { id: true, lastMessageAt: true },
  })
}

/**
 * Grava mensagens de coexistence com a data ORIGINAL, sem incrementar não lidas e sem
 * disparar nada. Retorna quantas foram gravadas (duplicadas por wamid são ignoradas).
 */
export async function persistCoexMessages(storeId: string, msgs: CoexMessage[], source: "business_app_echo" | "history"): Promise<number> {
  let saved = 0
  for (const m of msgs) {
    const dup = await prisma.whatsAppMessage.findFirst({ where: { storeId, externalMessageId: m.wamid }, select: { id: true } })
    if (dup) continue
    const contato = await contatoDoRemetente(storeId, { telefone: m.peerDigits, bsuid: m.peerId ?? "" })
    if (!contato) continue
    const conv = await ensureConversation(storeId, contato.id)
    const payload = {
      ...(m.media ? { media: m.media } : {}),
      cloud: {
        kind: m.messageType,
        wamid: m.wamid,
        source,
        // Eco do celular: a Meta já confirmou que saiu do app. Histórico: estado desconhecido.
        ...(m.direction === "outbound" && source === "business_app_echo" ? { delivery: { status: "sent", at: m.at.toISOString() } } : {}),
      },
    } as Prisma.InputJsonValue
    await prisma.$transaction(async (tx) => {
      await tx.whatsAppMessage.create({
        data: { storeId, conversationId: conv.id, direction: m.direction, body: m.body, messageType: m.messageType, externalMessageId: m.wamid, payload, createdAt: m.at },
      })
      if (!conv.lastMessageAt || conv.lastMessageAt < m.at) {
        await tx.whatsAppConversation.update({
          where: { id: conv.id },
          data: { lastMessagePreview: m.body.length > 140 ? `${m.body.slice(0, 137)}…` : m.body, lastMessageAt: m.at },
        })
      }
    })
    saved++
  }
  return saved
}

/**
 * O histórico manda primeiro o aviso "tem um arquivo" e depois, em outro webhook, a mensagem com a foto ou o
 * áudio, com o mesmo wamid e fora de `history` (em `messages` ou `message_echoes`). Aqui só se completa o aviso
 * já gravado: nada novo entra na conversa.
 */
async function completarArquivosDoHistorico(storeId: string, value: Record<string, unknown>): Promise<void> {
  const lista = [value.messages, value.message_echoes].flatMap((v) => (Array.isArray(v) ? (v as MetaMsgLike[]) : []))
  for (const m of lista) {
    const wamid = String(m.id ?? "").trim()
    const { body, messageType } = coexBody(m)
    if (!wamid || messageType === "media_placeholder") continue
    const aviso = await prisma.whatsAppMessage.findFirst({
      where: { storeId, externalMessageId: wamid, messageType: "media_placeholder" },
      select: { id: true, payload: true },
    })
    if (!aviso) continue
    const antes = aviso.payload && typeof aviso.payload === "object" && !Array.isArray(aviso.payload) ? aviso.payload : {}
    await prisma.whatsAppMessage.update({
      where: { id: aviso.id },
      data: { body, messageType, payload: { ...antes, ...mediaDaMeta(m) } as Prisma.InputJsonValue },
    })
  }
}

export async function persistStateSync(storeId: string, contacts: ReturnType<typeof parseStateSync>): Promise<number> {
  let n = 0
  for (const c of contacts) {
    if (c.remove || !c.name) continue
    await contatoDoRemetente(storeId, { telefone: c.phoneDigits, bsuid: "", nome: c.name })
    n++
  }
  return n
}

/** Despacha um `change` de coexistence. Retorna false se o campo não é de coexistence. */
export async function handleCoexistenceChange(storeId: string, field: string, value: Record<string, unknown>): Promise<boolean> {
  if (field === "smb_message_echoes") {
    await persistCoexMessages(storeId, parseMessageEchoes(value), "business_app_echo")
    return true
  }
  if (field === "history") {
    await completarArquivosDoHistorico(storeId, value)
    if (!Array.isArray(value.history)) return true
    const { messages, errorCodes } = parseHistory(value)
    const saved = await persistCoexMessages(storeId, messages, "history")
    await prisma.logsAuditoria
      .create({
        data: {
          action: "whatsapp_coexistence_history",
          userLabel: `store:${storeId}`,
          detail: `history: ${saved}/${messages.length} mensagens gravadas${errorCodes.length ? `; erros ${errorCodes.join(",")}` : ""}`,
          source: "webhook",
        },
      })
      .catch(() => {})
    return true
  }
  if (field === "smb_app_state_sync") {
    await persistStateSync(storeId, parseStateSync(value))
    return true
  }
  return false
}
