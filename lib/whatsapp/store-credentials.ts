import { prisma } from "@/lib/prisma"
import type { WhatsAppCloudCredentials } from "@/lib/whatsapp"
import { abrirToken, chaveDoCofre } from "@/lib/whatsapp/token-cofre"

export type LinhaDeCredencial = {
  phoneNumberId: string | null
  tokenEnvKey: string | null
  storeId?: string
  /** Chave que o cliente autorizou na Meta, cifrada. */
  tokenCifrado?: string | null
  tokenExpiraEm?: Date | null
}

function tokenGuardado(row: LinhaDeCredencial, phoneNumberId: string, env: Record<string, string | undefined>, agora: Date): string {
  if (!row.tokenCifrado || !row.storeId) return ""
  if (row.tokenExpiraEm && row.tokenExpiraEm <= agora) return ""
  const chave = chaveDoCofre(env)
  return (chave && abrirToken(row.tokenCifrado, { storeId: row.storeId, phoneNumberId }, chave))?.trim() ?? ""
}

/**
 * Decisão pura: extrai as credenciais Meta da linha do mapa + ambiente, sem I/O.
 * Testável isoladamente (precedente: `resolveSeedStoreId` em loja-ativa-seed).
 *
 * A chave guardada da própria loja vem primeiro (ADR-0028); sem ela, vale a env nomeada em `tokenEnvKey`.
 * Retorna `null` quando falta número ou chave — o caller NÃO deve enviar nem cair em configuração global
 * (F-04/DT-07 · ADR-0006).
 */
export function resolveCredentialsFromRow(
  row: LinhaDeCredencial | null,
  env: Record<string, string | undefined> = process.env,
  agora: Date = new Date()
): WhatsAppCloudCredentials | null {
  if (!row) return null
  const phoneNumberId = (row.phoneNumberId ?? "").trim()
  if (!phoneNumberId) return null
  const tokenEnvKey = (row.tokenEnvKey ?? "").trim()
  const accessToken = tokenGuardado(row, phoneNumberId, env, agora) || (tokenEnvKey ? (env[tokenEnvKey] ?? "").trim() : "")
  if (!accessToken) return null
  return { phoneNumberId, accessToken }
}

/**
 * Resolve as credenciais Meta (phone_number_id + access token) da loja via mapa `WhatsAppPhoneNumber`.
 * Retorna `null` se a loja não tem número ATIVO ou não há chave válida.
 */
export async function resolveStoreWhatsAppCredentials(
  storeId: string
): Promise<WhatsAppCloudCredentials | null> {
  return (await resolveStoreWhatsAppAccount(storeId))?.creds ?? null
}

/** Igual à anterior, com a conta (WABA) do número: modelos de mensagem e situação são da conta. */
export async function resolveStoreWhatsAppAccount(
  storeId: string
): Promise<{ creds: WhatsAppCloudCredentials; wabaId: string } | null> {
  const id = (storeId ?? "").trim()
  if (!id) return null
  const row = await prisma.whatsAppPhoneNumber.findFirst({
    where: { storeId: id, active: true },
    orderBy: { createdAt: "asc" },
    select: { phoneNumberId: true, tokenEnvKey: true, storeId: true, tokenCifrado: true, tokenExpiraEm: true, wabaId: true },
  })
  const creds = resolveCredentialsFromRow(row)
  return creds && row ? { creds, wabaId: row.wabaId } : null
}
