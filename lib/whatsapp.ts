/**
 * Cliente minimalista para WhatsApp Cloud API (Meta Graph).
 *
 * Credenciais são resolvidas POR LOJA (F-04/DT-07 · ADR-0006): o caller passa
 * `WhatsAppCloudCredentials` ({ phoneNumberId, accessToken }) da loja correta.
 * Este módulo NÃO lê número/token de env global (apenas a versão da API, não-secreta).
 * Não logar token nem corpo de erro completo (pode conter dados sensíveis).
 */

import { contatoSemTelefone, lerBsuid } from "@/lib/whatsapp/contato-id"

const DEFAULT_API_VERSION = "v21.0"

function graphBase(): string {
  const v = (process.env.WHATSAPP_API_VERSION ?? DEFAULT_API_VERSION).replace(/^v/, "v")
  // Dublê local da Graph API para E2E isolado. Só aceita loopback: nunca desvia o token da loja
  // para outro host.
  const local = (process.env.WHATSAPP_GRAPH_BASE_URL_LOOPBACK ?? "").trim()
  if (local) {
    const u = new URL(local)
    if (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) return `${u.origin}/${v}`
    throw new Error("WHATSAPP_GRAPH_BASE_URL_LOOPBACK aceita somente http://127.0.0.1.")
  }
  return `https://graph.facebook.com/${v}`
}

/**
 * Credenciais Meta resolvidas POR LOJA. O cliente Graph não lê env global de
 * número/token — quem envia injeta as credenciais da loja correta.
 */
export type WhatsAppCloudCredentials = {
  /** Meta `phone_number_id` da loja. */
  phoneNumberId: string
  /** Access token Meta da loja (env ou cofre, ver `store-credentials`). Nunca logar nem devolver ao navegador. */
  accessToken: string
}

/** Somente dígitos; E.164 sem + (ex.: 5511999990000). */
export function normalizeWhatsAppRecipientDigits(raw: string): string {
  return String(raw ?? "").replace(/\D/g, "")
}

/**
 * Valida destino para envio (evita strings absurdas / injection na API).
 * WhatsApp usa 8–15 dígitos no campo `to` (com DDI).
 */
export function assertValidWhatsAppRecipientDigits(digits: string): string {
  // Os números dentro do código da pessoa não são telefone: limpar e enviar iria para outra pessoa.
  if (lerBsuid(digits) || contatoSemTelefone(digits)) throw new Error("Este contato não mostra o telefone.")
  const d = normalizeWhatsAppRecipientDigits(digits)
  if (d.length < 8 || d.length > 15) {
    throw new Error("Telefone de destino inválido (use DDI + número, só dígitos).")
  }
  return d
}

/** Telefone vai em `to`; quem esconde o telefone recebe pelo código, em `recipient`. */
function destinatario(para: string): { to: string } | { recipient_type: "individual"; recipient: string } {
  const bsuid = lerBsuid(para)
  return bsuid ? { recipient_type: "individual", recipient: bsuid } : { to: assertValidWhatsAppRecipientDigits(para) }
}

type GraphSendResponse = {
  messaging_product?: string
  contacts?: unknown
  messages?: Array<{ id?: string }>
  error?: { message?: string; code?: number; error_subcode?: number }
}

export class WhatsAppCloudApiError extends Error {
  readonly status: number
  readonly metaCode?: number
  readonly metaSubcode?: number
  readonly retryAfterMs?: number

  constructor(
    message: string,
    opts: { status: number; metaCode?: number; metaSubcode?: number; retryAfterMs?: number }
  ) {
    super(message)
    this.name = "WhatsAppCloudApiError"
    this.status = opts.status
    this.metaCode = opts.metaCode
    this.metaSubcode = opts.metaSubcode
    this.retryAfterMs = opts.retryAfterMs
  }
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined
  const trimmed = headerValue.trim()
  if (/^\d+$/.test(trimmed)) {
    const secs = Number(trimmed)
    return Number.isFinite(secs) && secs >= 0 ? secs * 1000 : undefined
  }
  const ts = Date.parse(trimmed)
  if (!Number.isFinite(ts)) return undefined
  return Math.max(0, ts - Date.now())
}

async function postMessages(
  creds: WhatsAppCloudCredentials,
  body: unknown,
  signal?: AbortSignal
): Promise<GraphSendResponse> {
  const pnid = (creds?.phoneNumberId ?? "").trim()
  const token = (creds?.accessToken ?? "").trim()
  if (!pnid) throw new Error("WhatsApp Cloud API: phoneNumberId da loja ausente")
  if (!token) throw new Error("WhatsApp Cloud API: accessToken da loja ausente")
  const url = `${graphBase()}/${encodeURIComponent(pnid)}/messages`
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })

  const json = (await res.json().catch(() => ({}))) as GraphSendResponse
  if (!res.ok) {
    const hint = json.error?.message ?? res.statusText
    throw new WhatsAppCloudApiError(
      `WhatsApp Cloud API: falha ao enviar (${res.status}) — ${hint}`,
      {
        status: res.status,
        metaCode: typeof json.error?.code === "number" ? json.error.code : undefined,
        metaSubcode: typeof json.error?.error_subcode === "number" ? json.error.error_subcode : undefined,
        retryAfterMs: parseRetryAfterMs(res.headers.get("retry-after")),
      }
    )
  }
  return json
}

/** Leitura na Graph API com a chave da loja. `caminho` já vem montado e codificado por quem chama. */
export async function graphGet<T>(creds: WhatsAppCloudCredentials, caminho: string, signal?: AbortSignal): Promise<T> {
  return graphJson<T>(creds, caminho, { ...(signal ? { signal } : {}) })
}

export async function graphPost<T>(creds: WhatsAppCloudCredentials, caminho: string, corpo: unknown, signal?: AbortSignal): Promise<T> {
  return graphJson<T>(creds, caminho, { method: "POST", body: JSON.stringify(corpo), ...(signal ? { signal } : {}) })
}

async function graphJson<T>(creds: WhatsAppCloudCredentials, caminho: string, init: RequestInit): Promise<T> {
  const res = await fetch(`${graphBase()}/${caminho}`, {
    ...init,
    headers: { Authorization: `Bearer ${creds.accessToken}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
  })
  const json = (await res.json().catch(() => ({}))) as T & { error?: GraphSendResponse["error"] & { error_user_msg?: string } }
  if (!res.ok) {
    throw new WhatsAppCloudApiError(`WhatsApp Cloud API: ${json.error?.error_user_msg ?? json.error?.message ?? res.statusText}`, {
      status: res.status,
      metaCode: typeof json.error?.code === "number" ? json.error.code : undefined,
      metaSubcode: typeof json.error?.error_subcode === "number" ? json.error.error_subcode : undefined,
      retryAfterMs: parseRetryAfterMs(res.headers.get("retry-after")),
    })
  }
  return json
}

export async function sendTextMessage(
  creds: WhatsAppCloudCredentials,
  toDigits: string,
  text: string,
  signal?: AbortSignal
): Promise<GraphSendResponse> {
  const para = destinatario(toDigits)
  const body = (text ?? "").trim()
  if (!body) throw new Error("Texto vazio")
  return postMessages(
    creds,
    {
      messaging_product: "whatsapp",
      ...para,
      type: "text",
      text: { preview_url: false, body },
    },
    signal
  )
}

export type TemplateComponent = {
  type: string
  parameters?: unknown[]
  sub_type?: string
  index?: string | number
}

export async function sendTemplateMessage(
  creds: WhatsAppCloudCredentials,
  input: {
    toDigits: string
    templateName: string
    languageCode: string
    components?: TemplateComponent[]
  },
  signal?: AbortSignal
): Promise<GraphSendResponse> {
  const para = destinatario(input.toDigits)
  const name = (input.templateName ?? "").trim()
  if (!name) throw new Error("templateName obrigatório")
  const languageCode = (input.languageCode ?? "").trim() || "pt_BR"
  return postMessages(
    creds,
    {
      messaging_product: "whatsapp",
      ...para,
      type: "template",
      template: {
        name,
        language: { code: languageCode },
        ...(input.components && input.components.length > 0 ? { components: input.components } : {}),
      },
    },
    signal
  )
}

export async function sendMediaMessage(
  creds: WhatsAppCloudCredentials,
  input: {
    toDigits: string
    mediaType: "image" | "document" | "audio" | "video"
    /** URL HTTPS pública acessível pela Meta. */
    link: string
    caption?: string
    filename?: string
  }
): Promise<GraphSendResponse> {
  const para = destinatario(input.toDigits)
  const link = (input.link ?? "").trim()
  if (!link.startsWith("https://")) throw new Error("link deve ser HTTPS")
  const cap = (input.caption ?? "").trim()

  const payload: Record<string, unknown> = {
    messaging_product: "whatsapp",
    ...para,
    type: input.mediaType,
    [input.mediaType]: {
      link,
      ...(cap ? { caption: cap } : {}),
      ...(input.mediaType === "document" && (input.filename ?? "").trim()
        ? { filename: (input.filename ?? "").trim() }
        : {}),
    },
  }
  return postMessages(creds, payload)
}

/**
 * Sobe um arquivo para a Meta (`/{phone_number_id}/media`) e devolve o `media id`. O arquivo fica
 * PRIVADO na Meta (só acessível com o token da loja) e expira pela política dela — nenhum link
 * público é criado (OMNI-PDV-DOCUMENTOS-WHATSAPP-001).
 */
export async function uploadMedia(
  creds: WhatsAppCloudCredentials,
  input: { bytes: Uint8Array; mimeType: string; filename: string },
  signal?: AbortSignal
): Promise<string> {
  const pnid = (creds?.phoneNumberId ?? "").trim()
  const token = (creds?.accessToken ?? "").trim()
  if (!pnid) throw new Error("WhatsApp Cloud API: phoneNumberId da loja ausente")
  if (!token) throw new Error("WhatsApp Cloud API: accessToken da loja ausente")
  const form = new FormData()
  form.append("messaging_product", "whatsapp")
  form.append("type", input.mimeType)
  form.append("file", new Blob([input.bytes as BlobPart], { type: input.mimeType }), input.filename)
  const res = await fetch(`${graphBase()}/${encodeURIComponent(pnid)}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    ...(signal ? { signal } : {}),
  })
  const json = (await res.json().catch(() => ({}))) as { id?: string; error?: GraphSendResponse["error"] }
  if (!res.ok || typeof json.id !== "string" || !json.id) {
    throw new WhatsAppCloudApiError(`WhatsApp Cloud API: falha ao subir o arquivo (${res.status}) — ${json.error?.message ?? res.statusText}`, {
      status: res.status,
      metaCode: typeof json.error?.code === "number" ? json.error.code : undefined,
      metaSubcode: typeof json.error?.error_subcode === "number" ? json.error.error_subcode : undefined,
    })
  }
  return json.id
}

/** Documento já enviado à Meta por `uploadMedia` (por id, nunca por link). */
export async function sendDocumentByMediaId(
  creds: WhatsAppCloudCredentials,
  input: { toDigits: string; mediaId: string; filename: string; caption?: string },
  signal?: AbortSignal
): Promise<GraphSendResponse> {
  const para = destinatario(input.toDigits)
  const id = (input.mediaId ?? "").trim()
  if (!id) throw new Error("mediaId obrigatório")
  const cap = (input.caption ?? "").trim()
  return postMessages(
    creds,
    {
      messaging_product: "whatsapp",
      ...para,
      type: "document",
      document: { id, filename: input.filename, ...(cap ? { caption: cap } : {}) },
    },
    signal
  )
}

/** Foto já enviada à Meta por `uploadMedia` (por id, nunca por link). */
export async function sendImageByMediaId(
  creds: WhatsAppCloudCredentials,
  input: { toDigits: string; mediaId: string; caption?: string },
  signal?: AbortSignal
): Promise<GraphSendResponse> {
  const para = destinatario(input.toDigits)
  const id = (input.mediaId ?? "").trim()
  if (!id) throw new Error("mediaId obrigatório")
  const cap = (input.caption ?? "").trim()
  return postMessages(creds, { messaging_product: "whatsapp", ...para, type: "image", image: { id, ...(cap ? { caption: cap } : {}) } }, signal)
}

export function firstOutboundWamid(res: GraphSendResponse): string {
  const id = res.messages?.[0]?.id
  return typeof id === "string" ? id : ""
}
