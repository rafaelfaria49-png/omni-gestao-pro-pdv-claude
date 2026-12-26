import "server-only"
/**
 * GM-CONEXOES-ANDROID-001 — portões HTTP da Central de Conexões.
 * Desligado (404) sem `GESTOR_MONEY_ENABLED=true` E `GESTOR_MONEY_DISPOSITIVOS=ligado`.
 * Web: sessão NextAuth (requireEnterpriseSession). Aparelho: `Authorization: Bearer gmd_…`.
 * Respostas sempre privadas (no-store) e sem detalhe interno.
 */
import type { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireEnterpriseSession } from "@/lib/auth/guard-enterprise"
import { gestorMoneyAtivo } from "@/lib/gastos/ativacao"
import { listarPerfisAutorizadosServidor, respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { extrairTokenDispositivo } from "./codigo"
import { autenticarDispositivo, type DispositivoAutenticado } from "./servico"

export function dispositivosLigados(env: Record<string, string | undefined> = process.env): boolean {
  return gestorMoneyAtivo(env) && env.GESTOR_MONEY_DISPOSITIVOS === "ligado"
}

export function respostaDesligado(): NextResponse {
  return respostaPrivadaJson({ ok: false, code: "module_disabled", error: "Recurso indisponível." }, 404)
}

export function erro(status: number, code: string, error: string): NextResponse {
  return respostaPrivadaJson({ ok: false, code, error }, status)
}

/**
 * Sessão web + pelo menos um perfil do Gestor Money autorizado (G001). Assim a central só existe
 * para quem já usa o módulo (respeita o piloto por loja e a revogação de membros).
 */
export async function exigirUsuarioWeb(): Promise<{ ok: true; userId: string } | { ok: false; response: NextResponse }> {
  if (!dispositivosLigados()) return { ok: false, response: respostaDesligado() }
  const s = await requireEnterpriseSession()
  if (!s.ok) return { ok: false, response: erro(401, "nao_autenticado", "Entre novamente.") }
  const perfis = await listarPerfisAutorizadosServidor()
  if (!perfis.ok) return { ok: false, response: perfis.response }
  if (perfis.perfis.length === 0) return { ok: false, response: erro(403, "sem_perfil", "Sua conta não usa o Gestor Money.") }
  return { ok: true, userId: s.session.user.id }
}

export async function exigirDispositivo(
  req: NextRequest,
): Promise<{ ok: true; dispositivo: DispositivoAutenticado } | { ok: false; response: NextResponse }> {
  if (!dispositivosLigados()) return { ok: false, response: respostaDesligado() }
  const d = await autenticarDispositivo(prisma, extrairTokenDispositivo(req.headers))
  if (!d) return { ok: false, response: erro(401, "dispositivo_revogado", "Este celular não está mais conectado.") }
  return { ok: true, dispositivo: d }
}

export async function lerJson(req: NextRequest, maxBytes = 64 * 1024): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? "0")
  if (len > maxBytes) return undefined
  const txt = await req.text()
  if (txt.length > maxBytes) return undefined
  try {
    return JSON.parse(txt)
  } catch {
    return undefined
  }
}

/**
 * Limite simples por IP para tentativas de pareamento (por instância). A defesa principal é a
 * entropia do código (40 bits), a validade de 10 min e o uso único; isto só corta força bruta barata.
 */
const tentativas = new Map<string, { n: number; desde: number }>()
export const LIMITE_TENTATIVAS_IP = 10
const JANELA_IP_MS = 15 * 60_000

/**
 * IP para o limite de tentativas. O 1º item de X-Forwarded-For vem do cliente (falsificável); por isso valem,
 * nesta ordem: o cabeçalho da Vercel, o `X-Real-IP` que o Nginx do self-host grava com `$remote_addr` e,
 * por último, o item que o proxy ACRESCENTOU (o último de X-Forwarded-For).
 */
export function ipDaRequisicao(req: Pick<NextRequest, "headers">): string {
  const vercel = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
  const real = req.headers.get("x-real-ip")?.trim()
  const ultimoSalto = req.headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean).at(-1)
  return vercel || real || ultimoSalto || "desconhecido"
}

export function tentativaPermitida(ip: string, agora = Date.now()): boolean {
  if (tentativas.size > 5000) tentativas.clear()
  const t = tentativas.get(ip)
  if (!t || agora - t.desde > JANELA_IP_MS) {
    tentativas.set(ip, { n: 1, desde: agora })
    return true
  }
  t.n++
  return t.n <= LIMITE_TENTATIVAS_IP
}
