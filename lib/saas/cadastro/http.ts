import "server-only"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { resolverConfiguracaoEmail } from "@/lib/saas/email/config"
import { processarOutbox } from "@/lib/saas/outbox"
import { segredoAplicacao } from "@/lib/saas/tokens"
import { verificarTurnstile } from "@/lib/saas/turnstile"
import { resolverDisponibilidadeCadastro, type DisponibilidadeCadastro } from "./disponibilidade"
import type { Contexto } from "./servico"

/** Infra comum das rotas públicas do SAAS-001B (cadastro, verificação, senha). */

export const SEM_CACHE = { "Cache-Control": "no-store, max-age=0", "X-Robots-Tag": "noindex" }
export const LIMITE_CORPO_BYTES = 8_000

export function json(corpo: unknown, status: number) {
  return NextResponse.json(corpo, { status, headers: SEM_CACHE })
}

export function indisponivel() {
  return json({ ok: false, codigo: "INDISPONIVEL", mensagem: "O cadastro automático ainda não está aberto. Fale com a equipe pela página Vendas e Estoque." }, 503)
}

export function ipDaRequisicao(headers: Headers): string {
  const xff = headers.get("x-forwarded-for")?.split(",")[0]?.trim()
  return xff || headers.get("x-real-ip")?.trim() || "desconhecido"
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

/** Disponibilidade (flag) + segredo; nada toca o banco quando o cadastro está desligado. */
export function prepararRota(req: Request): PreparoRota {
  const disponibilidade = resolverDisponibilidadeCadastro()
  if (!disponibilidade.habilitado) return { ok: false, resposta: indisponivel() }
  const segredo = segredoAplicacao()
  if (!segredo) return { ok: false, resposta: indisponivel() }
  const ip = ipDaRequisicao(req.headers)
  const laboratorio = disponibilidade.modo === "laboratorio"
  return {
    ok: true,
    disponibilidade,
    ctx: { segredo, ip, verificarCaptcha: async (token) => (await verificarTurnstile(token, { laboratorio, ip })).ok },
  }
}

export function statusDe(r: { ok: boolean; codigo?: string }): number {
  if (r.ok) return 202
  return r.codigo === "INVALIDO" || r.codigo === "CAPTCHA" ? 400 : r.codigo === "LIMITE" ? 429 : 503
}

/**
 * Envio imediato dos transacionais (verificação, senha) logo depois do commit — arquitetura §8.
 * Lote pequeno e prazo curto; o que sobrar sai no cron. Em modo registro (padrão) nada é enviado
 * de verdade; em `real_restrito` só os destinos de teste recebem. Nunca lança.
 */
export async function enviarTransacionaisAgora(): Promise<void> {
  try {
    await processarOutbox(prisma, resolverConfiguracaoEmail().adaptador, { lote: 3, limiteTotal: 3, prazoMs: 8_000 })
  } catch {
    console.error(JSON.stringify({ event: "saas_envio_imediato_failed", v: 1 }))
  }
}

export { prisma }
