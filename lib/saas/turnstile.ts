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

/** Segredos de TESTE oficiais da Cloudflare (sempre aprovam/recusam). Só valem no laboratório. */
export const SEGREDO_TESTE_CLOUDFLARE = /^[123]x0{31}AA$/

export function modoTurnstile(env: Env, laboratorio: boolean): ModoTurnstile {
  const segredo = (env.TURNSTILE_SECRET_KEY ?? "").trim()
  // F-06: segredo de teste fora do laboratório desligaria o captcha em silêncio → indisponível.
  if (segredo) return laboratorio || !SEGREDO_TESTE_CLOUDFLARE.test(segredo) ? "real" : "indisponivel"
  return laboratorio ? "teste_local" : "indisponivel"
}

export async function verificarTurnstile(
  token: unknown,
  ctx: { env?: Env; laboratorio: boolean; ip?: string; fetchImpl?: FetchLike; timeoutMs?: number; hostnameEsperado?: string },
): Promise<{ ok: boolean; modo: ModoTurnstile; falhaProvedor?: true }> {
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
    // HTTP != 2xx, corpo ilegível, rede/timeout ou erro interno declarado = falha do PROVEDOR
    // (não do usuário). Continua fechado (ok: false); a rota responde 503 em vez de "robô".
    if (!r.ok) return { ok: false, modo, falhaProvedor: true }
    const j = (await r.json()) as { success?: unknown; "error-codes"?: unknown; hostname?: unknown }
    if (j?.success === true) {
      // F-06: token resolvido em OUTRO site com a mesma chave pública não vale aqui.
      if (ctx.hostnameEsperado && j.hostname !== ctx.hostnameEsperado) return { ok: false, modo }
      return { ok: true, modo }
    }
    const codigos = Array.isArray(j?.["error-codes"]) ? j["error-codes"] : []
    return codigos.includes("internal-error") ? { ok: false, modo, falhaProvedor: true } : { ok: false, modo }
  } catch {
    return { ok: false, modo, falhaProvedor: true }
  } finally {
    clearTimeout(timer)
  }
}
