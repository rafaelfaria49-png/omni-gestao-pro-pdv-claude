import "server-only"
import { isIP } from "node:net"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { resolverConfiguracaoEmail } from "@/lib/saas/email/config"
import { processarOutbox } from "@/lib/saas/outbox"
import { MODELOS_TRANSACIONAIS_IMEDIATOS } from "@/lib/saas/comunicacao/politica"
import { segredoAplicacao, urlBaseAplicacao } from "@/lib/saas/tokens"
import { modoTurnstile, verificarTurnstile } from "@/lib/saas/turnstile"
import { proxyConfiavel } from "@/lib/saas/ambiente-deploy"
import { resolverDisponibilidadeCadastro, type DisponibilidadeCadastro } from "./disponibilidade"
import { atestarBancoLaboratorio } from "./laboratorio"
import { ErroProvedorCaptcha, type Contexto } from "./servico"

/** Infra comum das rotas públicas do SAAS-001B (cadastro, verificação, senha). */

export const SEM_CACHE = { "Cache-Control": "no-store, max-age=0", "X-Robots-Tag": "noindex" }
export const LIMITE_CORPO_BYTES = 8_000

/** Origem sem cabeçalho de IP confiável (fora da Vercel): todos compartilham o mesmo balde. */
export const ORIGEM_SEM_PROXY_CONFIAVEL = "origem-sem-proxy-confiavel"

type Env = Record<string, string | undefined>

export function json(corpo: unknown, status: number) {
  return NextResponse.json(corpo, { status, headers: SEM_CACHE })
}

export function indisponivel() {
  return json({ ok: false, codigo: "INDISPONIVEL", mensagem: "O cadastro automático ainda não está aberto. Fale com a equipe pela página Vendas e Estoque." }, 503)
}

/**
 * IP de origem para limites por origem (R-02).
 * - Na Vercel a borda REESCREVE `x-real-ip`/`x-forwarded-for` com o IP do cliente: confiável.
 * - Fora dela (`next start` local, laboratório) o `next start` só preenche `x-forwarded-for` se o
 *   cliente não mandou um (`??=`) — o valor é forjável. Então nenhum cabeçalho é aceito: todas as
 *   requisições caem num balde único (mais restritivo, nunca mais permissivo).
 * - AWS self-host: só com `SAAS_PROXY_CONFIAVEL=nginx`, e só `x-real-ip` (o Nginx o sobrescreve com
 *   `$remote_addr`; `x-forwarded-for` é acrescido e o 1º valor é do cliente — nunca lido).
 * Valor que não seja um IP literal vira "desconhecido" (balde único também).
 */
export function ipDaRequisicao(headers: Headers, env: Env = process.env): string {
  const proxy = proxyConfiavel(env)
  if (!proxy) return ORIGEM_SEM_PROXY_CONFIAVEL
  const candidato =
    proxy === "nginx"
      ? headers.get("x-real-ip")?.trim() || ""
      : headers.get("x-real-ip")?.trim() || headers.get("x-forwarded-for")?.split(",")[0]?.trim() || ""
  const v = isIP(candidato)
  if (v === 4) return candidato
  // F-05: um cliente IPv6 controla ao menos um /64 inteiro — o balde por origem é o /64.
  if (v === 6) return prefixoIpv6_64(candidato)
  return "desconhecido"
}

/** Expande um IPv6 e devolve o prefixo /64 ("2001:db8:0:0::/64"). IPv4 mapeado vira o IPv4. */
export function prefixoIpv6_64(ip: string): string {
  const semZona = ip.split("%")[0].toLowerCase()
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(semZona)
  if (v4) return v4[1]
  const [esq, dir = ""] = semZona.split("::")
  const a = esq ? esq.split(":") : []
  const b = semZona.includes("::") && dir ? dir.split(":") : []
  const grupos = semZona.includes("::") ? [...a, ...Array(8 - a.length - b.length).fill("0"), ...b] : a
  return grupos.slice(0, 4).map((g) => parseInt(g || "0", 16).toString(16)).join(":") + "::/64"
}

/** Lê JSON com teto de tamanho; corpo grande ou inválido = null. */
export async function lerCorpo(req: Request): Promise<{ corpo: unknown; grande: boolean }> {
  const texto = await req.text().catch(() => "")
  if (texto.length > LIMITE_CORPO_BYTES) return { corpo: null, grande: true }
  try { return { corpo: JSON.parse(texto), grande: false } } catch { return { corpo: null, grande: false } }
}

export type PreparoRota =
  | { ok: true; disponibilidade: Extract<DisponibilidadeCadastro, { habilitado: true }>; ctx: Contexto }
  | { ok: false; resposta: NextResponse }

/**
 * Disponibilidade (flags + ambiente) + segredo + captcha configurado. Nada toca o banco quando o
 * cadastro está desligado. Em LABORATÓRIO, antes de qualquer gravação, a identidade do banco é
 * atestada dentro da conexão (`laboratorio.ts`); falhou → 503.
 */
export async function prepararRota(req: Request): Promise<PreparoRota> {
  const disponibilidade = resolverDisponibilidadeCadastro()
  if (!disponibilidade.habilitado) return { ok: false, resposta: indisponivel() }
  const segredo = segredoAplicacao()
  if (!segredo) return { ok: false, resposta: indisponivel() }
  const laboratorio = disponibilidade.modo === "laboratorio"
  // Sem chave do Turnstile fora do laboratório: indisponível (não "você é um robô").
  if (modoTurnstile(process.env, laboratorio) === "indisponivel") return { ok: false, resposta: indisponivel() }
  if (laboratorio && !(await atestarBancoLaboratorio(prisma))) return { ok: false, resposta: indisponivel() }
  const ip = ipDaRequisicao(req.headers)
  return {
    ok: true,
    disponibilidade,
    ctx: {
      segredo,
      ip,
      verificarCaptcha: async (token) => {
        const hostnameEsperado = laboratorio ? undefined : (() => { const b = urlBaseAplicacao(); return b ? new URL(b).hostname : undefined })()
        const r = await verificarTurnstile(token, { laboratorio, ip: isIP(ip) ? ip : undefined, hostnameEsperado })
        // Provedor fora do ar/timeout: falha FECHADA, mas como indisponibilidade (503), não CAPTCHA.
        if (r.falhaProvedor) throw new ErroProvedorCaptcha()
        return r.ok
      },
    },
  }
}

export function statusDe(r: { ok: boolean; codigo?: string }): number {
  if (r.ok) return 202
  return r.codigo === "INVALIDO" || r.codigo === "CAPTCHA" ? 400 : r.codigo === "LIMITE" || r.codigo === "ROLLOUT_LIMITE" ? 429 : r.codigo === "ROLLOUT" ? 403 : 503
}

/**
 * Envio imediato dos transacionais (verificação, senha) logo depois do commit — arquitetura §8.
 * Lote pequeno e prazo curto; o que sobrar sai no cron. Em modo registro (padrão) nada é enviado
 * de verdade; em `real_restrito` só os destinos de teste recebem. Nunca lança.
 */
export async function enviarTransacionaisAgora(): Promise<void> {
  try {
    await processarOutbox(prisma, resolverConfiguracaoEmail().adaptador, {
      lote: 3,
      limiteTotal: 3,
      prazoMs: 8_000,
      modelosPermitidos: MODELOS_TRANSACIONAIS_IMEDIATOS,
    })
  } catch {
    console.error(JSON.stringify({ event: "saas_envio_imediato_failed", v: 1 }))
  }
}

export { prisma }
