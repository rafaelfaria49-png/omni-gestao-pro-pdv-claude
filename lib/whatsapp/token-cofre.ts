/**
 * Chave do WhatsApp de cada loja, guardada cifrada no banco (ADR-0028).
 *
 * AES-256-GCM com a chave do cofre só no servidor (`WHATSAPP_TOKEN_ENCRYPTION_KEY`, 32 bytes em base64). O texto
 * cifrado fica amarrado à loja e ao número: copiado para outra linha, não abre. Perdeu a chave do cofre, cada loja
 * conecta o WhatsApp de novo; nenhuma conversa se perde.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

export type DonoDoToken = { storeId: string; phoneNumberId: string }

const contexto = (d: DonoDoToken) => Buffer.from(JSON.stringify(["omni-whatsapp-token-v1", d.storeId, d.phoneNumberId]))

export function chaveDoCofre(env: Record<string, string | undefined> = process.env): Buffer | null {
  const bruta = (env.WHATSAPP_TOKEN_ENCRYPTION_KEY ?? "").trim()
  if (!bruta) return null
  const chave = Buffer.from(bruta, "base64")
  return chave.length === 32 ? chave : null
}

export function guardarToken(token: string, dono: DonoDoToken, chave: Buffer): string {
  const iv = randomBytes(12)
  const cifra = createCipheriv("aes-256-gcm", chave, iv)
  cifra.setAAD(contexto(dono))
  const corpo = Buffer.concat([cifra.update(token, "utf8"), cifra.final()])
  return ["v1", iv.toString("base64url"), corpo.toString("base64url"), cifra.getAuthTag().toString("base64url")].join(".")
}

/** `null` quando não abre: chave trocada, linha copiada de outra loja ou texto alterado. */
export function abrirToken(guardado: string, dono: DonoDoToken, chave: Buffer): string | null {
  const [versao, iv, corpo, selo, sobra] = guardado.split(".")
  if (versao !== "v1" || !iv || !corpo || !selo || sobra !== undefined) return null
  try {
    const decifra = createDecipheriv("aes-256-gcm", chave, Buffer.from(iv, "base64url"))
    decifra.setAAD(contexto(dono))
    decifra.setAuthTag(Buffer.from(selo, "base64url"))
    return Buffer.concat([decifra.update(Buffer.from(corpo, "base64url")), decifra.final()]).toString("utf8")
  } catch {
    return null
  }
}
