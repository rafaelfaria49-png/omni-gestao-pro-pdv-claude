/**
 * Sessão de onboarding Coexistence: correlação assinada entre o administrador autenticado e UMA execução do
 * Embedded Signup. Sem schema novo — o estado é um token HMAC curto, e o uso único é garantido pela auditoria
 * (`onboarding.ts`, rótulos `coex:n:<hash>`).
 *
 * - Chave derivada de `AUTH_SECRET` (ou `NEXTAUTH_SECRET`) por HMAC com separação de domínio; sem segredo → null.
 * - Validade de 15 min (o code da Meta vale 5 min a partir do fim do fluxo; o resto cobre o preenchimento).
 * - Vinculada ao `adminUserId`: o token de outro usuário é recusado.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"

export const VALIDADE_SESSAO_COEX_MS = 15 * 60_000
const DOMINIO = "gm-coexistence-onboarding-v1"

type Env = Record<string, string | undefined>

function chave(env: Env): Buffer | null {
  const base = env.AUTH_SECRET?.trim() || env.NEXTAUTH_SECRET?.trim() || ""
  if (base.length < 16) return null
  return createHmac("sha256", base).update(DOMINIO).digest()
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url")

export type SessaoCoex = { adminUserId: string; nonce: string; emitidoEm: number; expiraEm: number }

export function emitirSessaoCoex(adminUserId: string, env: Env, agora = Date.now()): { estado: string; expiraEm: number } | null {
  const k = chave(env)
  if (!k || !/^[\w.-]{1,191}$/.test(adminUserId)) return null
  const corpo: SessaoCoex = { adminUserId, nonce: randomBytes(18).toString("base64url"), emitidoEm: agora, expiraEm: agora + VALIDADE_SESSAO_COEX_MS }
  const carga = b64(JSON.stringify(corpo))
  const assinatura = b64(createHmac("sha256", k).update(carga).digest())
  return { estado: `${carga}.${assinatura}`, expiraEm: corpo.expiraEm }
}

export type FalhaSessao = "AUSENTE" | "ASSINATURA" | "EXPIRADA" | "OUTRO_USUARIO" | "CONFIG"

export function verificarSessaoCoex(estado: unknown, adminUserId: string, env: Env, agora = Date.now()):
  { ok: true; sessao: SessaoCoex } | { ok: false; falha: FalhaSessao } {
  const k = chave(env)
  if (!k) return { ok: false, falha: "CONFIG" }
  if (typeof estado !== "string" || estado.length > 1024) return { ok: false, falha: "AUSENTE" }
  const [carga, assinatura, ...resto] = estado.split(".")
  if (!carga || !assinatura || resto.length) return { ok: false, falha: "AUSENTE" }
  const esperada = createHmac("sha256", k).update(carga).digest()
  const recebida = Buffer.from(assinatura, "base64url")
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return { ok: false, falha: "ASSINATURA" }
  let sessao: SessaoCoex
  try { sessao = JSON.parse(Buffer.from(carga, "base64url").toString("utf8")) as SessaoCoex } catch { return { ok: false, falha: "ASSINATURA" } }
  if (typeof sessao?.expiraEm !== "number" || typeof sessao.emitidoEm !== "number" || typeof sessao.nonce !== "string") {
    return { ok: false, falha: "ASSINATURA" }
  }
  if (agora >= sessao.expiraEm || agora < sessao.emitidoEm - 5_000) return { ok: false, falha: "EXPIRADA" }
  if (sessao.adminUserId !== adminUserId) return { ok: false, falha: "OUTRO_USUARIO" }
  return { ok: true, sessao }
}

/** Hash curto para auditoria/replay: nunca grava nonce ou code em claro. */
export function hashAuditoria(valor: string): string {
  return createHash("sha256").update(`${DOMINIO}:${valor}`).digest("hex").slice(0, 32)
}
