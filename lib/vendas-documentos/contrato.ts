/**
 * OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — contratos puros (sem I/O) da central de documentos da venda:
 * referência de documento, link privado assinado com expiração e telefone do destinatário.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

/** Documento da venda. `av` = AparelhoVenda.id; `linha` = aparelho vendido sem IMEI (pendente). */
export type DocRef =
  | { t: "comprovante" }
  | { t: "garantia" | "entrega"; av: string }
  | { t: "garantia" | "entrega"; linha: number }

export function chaveDoc(r: DocRef): string {
  if (r.t === "comprovante") return "comprovante"
  return "av" in r ? `${r.t}:av:${r.av}` : `${r.t}:linha:${r.linha}`
}

/** Valida a lista vinda do cliente: formato estrito, sem duplicados, até 20 itens. */
export function parseDocRefs(raw: unknown): DocRef[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) return null
  const out: DocRef[] = []
  const vistos = new Set<string>()
  for (const v of raw) {
    if (!v || typeof v !== "object") return null
    const o = v as Record<string, unknown>
    let ref: DocRef
    if (o.t === "comprovante") ref = { t: "comprovante" }
    else if (o.t === "garantia" || o.t === "entrega") {
      if (typeof o.av === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(o.av)) ref = { t: o.t, av: o.av }
      else if (typeof o.linha === "number" && Number.isInteger(o.linha) && o.linha >= 0 && o.linha < 10_000) ref = { t: o.t, linha: o.linha }
      else return null
    } else return null
    const k = chaveDoc(ref)
    if (vistos.has(k)) continue
    vistos.add(k)
    out.push(ref)
  }
  return out
}

const NOME_DOC: Record<DocRef["t"], string> = { comprovante: "Comprovante", garantia: "Garantia", entrega: "Termo-entrega" }

/** Nome de arquivo sem dado pessoal: só tipo + número da venda (+ índice). */
export function nomeArquivo(pedidoId: string, refs: DocRef[], indice?: number): string {
  const venda = pedidoId.replace(/[^A-Za-z0-9-]/g, "").slice(0, 40) || "venda"
  if (refs.length !== 1) return `Documentos-${venda}.pdf`
  return `${NOME_DOC[refs[0]!.t]}-${venda}${indice !== undefined && refs[0]!.t !== "comprovante" ? `-${indice + 1}` : ""}.pdf`
}

// ─── Link privado assinado ────────────────────────────────────────────────────────────────────

export const LINK_VALIDADE_SEGUNDOS = 10 * 60

export type LinkPayload = { v: 1; s: string; u: string; p: string; d: DocRef[]; e: number }

function chave(secret: string): Buffer {
  return createHmac("sha256", secret).update("omni:vendas-documentos:link:v1").digest()
}

function b64url(b: Buffer | string): string {
  return Buffer.from(b).toString("base64url")
}

/**
 * Token opaco para baixar o PDF. Leva só ids técnicos (loja, usuário, venda, documentos) e a
 * expiração — nunca nome, CPF, IMEI ou telefone. Vale apenas para a MESMA sessão (usuário + loja).
 */
export function assinarLink(p: Omit<LinkPayload, "v" | "e">, secret: string, agora = Date.now(), validade = LINK_VALIDADE_SEGUNDOS): { token: string; expiraEm: Date } {
  if (!secret) throw new Error("Segredo de assinatura ausente.")
  const e = Math.floor(agora / 1000) + validade
  const corpo = b64url(JSON.stringify({ v: 1, ...p, e } satisfies LinkPayload))
  const assinatura = b64url(createHmac("sha256", chave(secret)).update(corpo).digest())
  return { token: `${corpo}.${assinatura}`, expiraEm: new Date(e * 1000) }
}

export type LinkVerificado = { ok: true; payload: LinkPayload } | { ok: false; motivo: "INVALIDO" | "EXPIRADO" }

export function verificarLink(token: string, secret: string, agora = Date.now()): LinkVerificado {
  if (!secret || typeof token !== "string" || token.length > 4096) return { ok: false, motivo: "INVALIDO" }
  const [corpo, assinatura, extra] = token.split(".")
  if (!corpo || !assinatura || extra !== undefined) return { ok: false, motivo: "INVALIDO" }
  const esperado = createHmac("sha256", chave(secret)).update(corpo).digest()
  const recebido = Buffer.from(assinatura, "base64url")
  if (recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) return { ok: false, motivo: "INVALIDO" }
  let payload: LinkPayload
  try { payload = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8")) as LinkPayload } catch { return { ok: false, motivo: "INVALIDO" } }
  if (payload?.v !== 1 || typeof payload.e !== "number" || !parseDocRefs(payload.d)) return { ok: false, motivo: "INVALIDO" }
  if (payload.e * 1000 <= agora) return { ok: false, motivo: "EXPIRADO" }
  return { ok: true, payload }
}

// ─── Telefone ─────────────────────────────────────────────────────────────────────────────────

/**
 * Telefone do cadastro → dígitos E.164 sem "+" para a Meta. Número brasileiro sem DDI (10/11
 * dígitos com DDD) ganha 55; com DDI já presente é mantido. Retorna null se não for plausível.
 */
export function telefoneParaWhatsApp(raw: string | null | undefined): string | null {
  const txt = String(raw ?? "").trim()
  // Número estrangeiro só com DDI explícito ("+" ou "00"); sem DDI é sempre brasileiro com DDD.
  const internacional = /^(\+|00)/.test(txt)
  let d = txt.replace(/\D/g, "")
  if (!d) return null
  if (d.startsWith("00")) d = d.slice(2)
  if (!internacional && (d.length === 10 || d.length === 11)) d = `55${d}`
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return d
  if (internacional && !d.startsWith("55") && d.length >= 8 && d.length <= 15) return d
  return null
}

/** "+55 (11) 98765-4321" para conferência do operador. */
export function formatarTelefone(digits: string): string {
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    const ddd = digits.slice(2, 4)
    const n = digits.slice(4)
    return `+55 (${ddd}) ${n.slice(0, n.length - 4)}-${n.slice(-4)}`
  }
  return `+${digits}`
}

/** Para listas e auditoria: só os 4 últimos dígitos. */
export function mascararTelefone(digits: string): string {
  return digits.length <= 4 ? "****" : `••••${digits.slice(-4)}`
}
