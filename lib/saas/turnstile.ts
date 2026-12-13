/**
 * Cloudflare Turnstile (D-10) — verificação anti-robô do cadastro público e da recuperação de senha.
 *
 * Modos (falha FECHADA fora do laboratório):
 * - `TURNSTILE_SECRET_KEY` configurada → verificação real em `siteverify` (inclui as chaves de
 *   TESTE oficiais da Cloudflare, ex.: `1x0000000000000000000000000000000AA`, que sempre aprovam).
 * - sem segredo e cadastro em modo LABORATÓRIO → modo de teste local: aceita só o token fictício
 *   documentado pela Cloudflare (`XXXX.DUMMY.TOKEN.XXXX`). Nenhuma chamada externa.
 * - sem segredo fora do laboratório → recusa (cadastro indisponível).
 *
 * A chave pública do widget é `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (pública por natureza). O segredo
 * fica só em env do servidor.
 */

export const TURNSTILE_TOKEN_TESTE = "XXXX.DUMMY.TOKEN.XXXX"
export const TURNSTILE_SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

type Env = Record<string, string | undefined>
type FetchLike = (url: string, init: { method: string; body: URLSearchParams; signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>

export type ModoTurnstile = "real" | "teste_local" | "indisponivel"

export function modoTurnstile(env: Env, laboratorio: boolean): ModoTurnstile {
  if ((env.TURNSTILE_SECRET_KEY ?? "").trim()) return "real"
  return laboratorio ? "teste_local" : "indisponivel"
}

export async function verificarTurnstile(
  token: unknown,
  ctx: { env?: Env; laboratorio: boolean; ip?: string; fetchImpl?: FetchLike; timeoutMs?: number },
): Promise<{ ok: boolean; modo: ModoTurnstile }> {
  const env = ctx.env ?? process.env
  const modo = modoTurnstile(env, ctx.laboratorio)
  if (typeof token !== "string" || !token || token.length > 2048) return { ok: false, modo }
  if (modo === "indisponivel") return { ok: false, modo }
  if (modo === "teste_local") return { ok: token === TURNSTILE_TOKEN_TESTE, modo }
  const body = new URLSearchParams({ secret: (env.TURNSTILE_SECRET_KEY ?? "").trim(), response: token })
  if (ctx.ip && ctx.ip !== "desconhecido") body.set("remoteip", ctx.ip)
  const controle = new AbortController()
  const timer = setTimeout(() => controle.abort(), ctx.timeoutMs ?? 5000)
  try {
    const f = ctx.fetchImpl ?? (fetch as unknown as FetchLike)
    const r = await f(TURNSTILE_SITEVERIFY, { method: "POST", body, signal: controle.signal })
    if (!r.ok) return { ok: false, modo }
    const j = (await r.json()) as { success?: unknown }
    return { ok: j?.success === true, modo }
  } catch {
    return { ok: false, modo }
  } finally {
    clearTimeout(timer)
  }
}
