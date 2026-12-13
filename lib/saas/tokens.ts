import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto"

/**
 * Tokens de uso único do SaaS (SAAS-001B · arquitetura §5.2 · padrão do convite do contador).
 *
 * - 32 bytes aleatórios (256 bits), base64url. O BANCO guarda só `sha256(token)` em hex.
 * - O token bruto só existe (a) na memória do processo que o criou e (b) no email.
 * - Na outbox o link viaja CIFRADO (AES-256-GCM, chave derivada por HKDF do `AUTH_SECRET` com
 *   rótulo próprio): logs, auditoria e a tabela `notification_outbox` nunca veem o token puro.
 *   O link é montado só no envio (`abrirLinkCifrado`). Trocar o `AUTH_SECRET` invalida links em
 *   trânsito — o cliente pede reenvio.
 */

const TOKEN_BYTES = 32
const TOKEN_FORMATO = /^[A-Za-z0-9_-]{43}$/

export function gerarTokenBruto(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url")
}

export function formatoTokenValido(token: unknown): token is string {
  return typeof token === "string" && TOKEN_FORMATO.test(token)
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex")
}

/** HMAC de identificadores (IP, email) para limites e trilhas — nunca o valor cru. */
export function hmacIdentificador(segredo: string, escopo: string, valor: string): string {
  return createHmac("sha256", segredo).update(`${escopo}|${valor}`).digest("hex")
}

export function iguaisTempoConstante(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest()
  const hb = createHash("sha256").update(b).digest()
  return timingSafeEqual(ha, hb)
}

type Env = Record<string, string | undefined>

export function segredoAplicacao(env: Env = process.env): string | null {
  const s = (env.AUTH_SECRET || env.NEXTAUTH_SECRET || "").trim()
  return s.length >= 16 ? s : null
}

function chaveCifra(segredo: string): Buffer {
  return Buffer.from(hkdfSync("sha256", Buffer.from(segredo, "utf8"), Buffer.alloc(0), Buffer.from("omni-saas-link-v1", "utf8"), 32))
}

const PREFIXO = "v1."

/** Cifra o token para guardar no `dados` da outbox. Formato: v1.<iv>.<tag>.<cifra> (base64url). */
export function cifrarToken(token: string, segredo: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv("aes-256-gcm", chaveCifra(segredo), iv)
  const cifra = Buffer.concat([c.update(token, "utf8"), c.final()])
  return PREFIXO + [iv, c.getAuthTag(), cifra].map((b) => b.toString("base64url")).join(".")
}

/** Decifra; qualquer adulteração, segredo trocado ou formato inválido devolve null. */
export function decifrarToken(cifrado: unknown, segredo: string): string | null {
  if (typeof cifrado !== "string" || !cifrado.startsWith(PREFIXO)) return null
  const partes = cifrado.slice(PREFIXO.length).split(".")
  if (partes.length !== 3) return null
  try {
    const [iv, tag, cifra] = partes.map((p) => Buffer.from(p, "base64url"))
    if (iv.length !== 12 || tag.length !== 16) return null
    const d = createDecipheriv("aes-256-gcm", chaveCifra(segredo), iv)
    d.setAuthTag(tag)
    const token = Buffer.concat([d.update(cifra), d.final()]).toString("utf8")
    return formatoTokenValido(token) ? token : null
  } catch {
    return null
  }
}

/** URL base pública da aplicação para links de email. Sem valor válido = sem link (falha fechado). */
export function urlBaseAplicacao(env: Env = process.env): string | null {
  const bruto = (env.SAAS_APP_URL || env.NEXTAUTH_URL || env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "")
  try {
    const u = new URL(bruto)
    if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) return null
    return u.origin
  } catch {
    return null
  }
}

/** Monta o link com o token no FRAGMENTO (`#t=`): não vai em Referer nem em log de acesso. */
export function montarLinkComToken(base: string, caminho: string, token: string): string {
  return `${base}${caminho}#t=${token}`
}
