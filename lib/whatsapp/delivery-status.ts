/**
 * Status de entrega de mensagens de saída (Meta Cloud API → `value.statuses[]` do webhook).
 *
 * Sem coluna nova: o status vive em `payload.cloud.delivery` da `WhatsAppMessage`.
 * Regra: o status só avança (sent → delivered → read); `failed` vence qualquer status
 * anterior exceto `read` (a Meta não falha uma mensagem já lida).
 */

export type WhatsAppDeliveryStatus = "sent" | "delivered" | "read" | "failed"

export type WhatsAppDeliveryError = { code?: number; title?: string }

export type WhatsAppDeliveryRecord = {
  status: WhatsAppDeliveryStatus
  /** ISO do evento Meta (timestamp do status). */
  at: string
  errors?: WhatsAppDeliveryError[]
}

/** Como o HUB deve exibir uma mensagem de saída. */
export type WhatsAppOutboundDisplay =
  | "internal" // registro interno (automação/sistema) — nunca foi à Meta
  | "accepted" // Meta aceitou (tem wamid), sem confirmação de envio ainda
  | WhatsAppDeliveryStatus

const RANK: Record<WhatsAppDeliveryStatus, number> = { sent: 1, delivered: 2, read: 3, failed: 0 }

export function parseDeliveryStatus(v: unknown): WhatsAppDeliveryStatus | null {
  return v === "sent" || v === "delivered" || v === "read" || v === "failed" ? v : null
}

/** Decide se `incoming` deve substituir `current`. */
export function shouldApplyDeliveryStatus(
  current: WhatsAppDeliveryStatus | null,
  incoming: WhatsAppDeliveryStatus
): boolean {
  if (!current) return true
  if (incoming === current) return false
  if (incoming === "failed") return current !== "read"
  if (current === "failed") return false
  return RANK[incoming] > RANK[current]
}

export type MetaStatusEvent = {
  id?: string
  status?: string
  timestamp?: string
  recipient_id?: string
  errors?: Array<{ code?: number; title?: string; message?: string }>
}

/** Normaliza um item de `value.statuses[]`; null se não for aplicável. */
export function normalizeMetaStatusEvent(
  ev: MetaStatusEvent
): { wamid: string; record: WhatsAppDeliveryRecord } | null {
  const wamid = String(ev?.id ?? "").trim()
  const status = parseDeliveryStatus(ev?.status)
  if (!wamid || !status) return null
  const ts = Number(ev.timestamp)
  const at = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : new Date().toISOString()
  const errors = Array.isArray(ev.errors)
    ? ev.errors.slice(0, 3).map((e) => ({
        code: typeof e?.code === "number" ? e.code : undefined,
        title: String(e?.title ?? e?.message ?? "").slice(0, 200) || undefined,
      }))
    : undefined
  return { wamid, record: { status, at, ...(errors && errors.length ? { errors } : {}) } }
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

export function readDeliveryRecord(payload: unknown): WhatsAppDeliveryRecord | null {
  const d = asObj(asObj(asObj(payload).cloud).delivery)
  const status = parseDeliveryStatus(d.status)
  if (!status) return null
  return {
    status,
    at: typeof d.at === "string" ? d.at : "",
    ...(Array.isArray(d.errors) ? { errors: d.errors as WhatsAppDeliveryError[] } : {}),
  }
}

/** Retorna o novo payload com `cloud.delivery` (e histórico curto), preservando o resto. */
export function withDeliveryRecord(payload: unknown, record: WhatsAppDeliveryRecord): Record<string, unknown> {
  const root = asObj(payload)
  const cloud = asObj(root.cloud)
  const history = Array.isArray(cloud.deliveryHistory) ? (cloud.deliveryHistory as unknown[]).slice(-9) : []
  return {
    ...root,
    cloud: { ...cloud, delivery: record, deliveryHistory: [...history, { status: record.status, at: record.at }] },
  }
}

/** Estado de exibição de uma mensagem de saída. */
export function outboundDisplayStatus(msg: { externalMessageId?: string | null; payload?: unknown }): WhatsAppOutboundDisplay {
  const rec = readDeliveryRecord(msg.payload)
  if (rec) return rec.status
  return (msg.externalMessageId ?? "").trim() ? "accepted" : "internal"
}
