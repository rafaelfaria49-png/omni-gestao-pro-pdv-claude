import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { z } from "zod"
import { auth } from "@/auth"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { prisma } from "@/lib/prisma"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"
import { resolverOrganizacaoDaSessao } from "@/lib/saas/billing/servidor"
import { validarOrigemMutacao } from "@/lib/saas/plataforma/rbac-core"
import { lerSaasFlags } from "@/lib/saas/flags"
import {
  listarAvisosInternosOrganizacao,
  registrarEstadoAvisoInterno,
} from "@/lib/saas/comunicacao/avisos-internos"

/**
 * GET / POST /api/saas/notificacoes — Avisos comerciais internos do dashboard (SAAS-005 · §8).
 *
 * - GET: lista avisos comerciais ativos da organização ativa do usuário, com estado `nao_lida`,
 *   `lida` ou `dispensada` (avisos obsoletos são filtrados automaticamente).
 * - POST: marca um aviso como `lida` ou `dispensada` para o usuário autenticado.
 * - Marcar como lida/dispensada NUNCA altera direito de uso, assinatura ou mensalidade.
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const HEADERS_SEGUROS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  Vary: "Cookie",
}

async function obterContexto() {
  const session = await auth()
  if (!session?.user?.id) {
    return { ok: false as const, status: 401, codigo: "NAO_AUTENTICADO", mensagem: "Não autenticado." }
  }
  if (isPlatformSession(session) || !lerSaasFlags().entitlementEnforceEfetivo) {
    return { ok: true as const, comercial: false as const }
  }
  const doCookie = (await cookies()).get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value?.trim()
  const storeId = doCookie || session.user.lojaId || session.user.allowedStoreIds?.[0] || ""
  const org = await resolverOrganizacaoDaSessao(prisma, session, storeId)
  if (!org.ok) {
    // Lojas legadas (organizationId NULL) retornam `SEM_ASSINATURA_COMERCIAL` → sem avisos comerciais (200, nunca 404 · P1-10).
    if (org.codigo === "SEM_ASSINATURA_COMERCIAL") return { ok: true as const, comercial: false as const }
    return org
  }
  return { ok: true as const, comercial: true as const, org }
}

export async function GET() {
  const ctx = await obterContexto()
  if (!ctx.ok) {
    return NextResponse.json({ ok: false, codigo: ctx.codigo, error: ctx.mensagem }, { status: ctx.status, headers: HEADERS_SEGUROS })
  }
  if (!ctx.comercial) {
    return NextResponse.json({ ok: true, comercial: false, avisos: [] }, { headers: HEADERS_SEGUROS })
  }
  try {
    const avisos = await listarAvisosInternosOrganizacao(prisma, {
      organizationId: ctx.org.organizationId,
      adminUserId: ctx.org.adminUserId,
    })
    return NextResponse.json({ ok: true, comercial: true, avisos }, { headers: HEADERS_SEGUROS })
  } catch {
    return NextResponse.json({ ok: false, error: "Avisos indisponíveis agora." }, { status: 503, headers: HEADERS_SEGUROS })
  }
}

const postSchema = z.object({
  chave: z.string().trim().min(1).max(160),
  estado: z.enum(["lida", "dispensada"]),
}).strict()

export async function POST(req: Request) {
  const csrf = validarOrigemMutacao(req)
  if (!csrf.ok) {
    return NextResponse.json(
      { ok: false, codigo: "ORIGEM_NAO_AUTORIZADA", error: "Requisição recusada por política de origem (CSRF)." },
      { status: 403, headers: HEADERS_SEGUROS },
    )
  }
  const ct = (req.headers.get("content-type") ?? "").toLowerCase()
  if (!ct.includes("application/json")) {
    return NextResponse.json({ ok: false, error: "Content-Type application/json obrigatório." }, { status: 415, headers: HEADERS_SEGUROS })
  }
  const ctx = await obterContexto()
  if (!ctx.ok) {
    return NextResponse.json({ ok: false, codigo: ctx.codigo, error: ctx.mensagem }, { status: ctx.status, headers: HEADERS_SEGUROS })
  }
  if (!ctx.comercial) {
    return NextResponse.json({ ok: false, error: "Loja sem avisos comerciais ativos." }, { status: 400, headers: HEADERS_SEGUROS })
  }
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "JSON inválido." }, { status: 400, headers: HEADERS_SEGUROS })
  }
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Parâmetros inválidos." }, { status: 400, headers: HEADERS_SEGUROS })
  }
  try {
    // Valida que `chave` pertence a um aviso ativo da organização e bloqueia `dispensada` em avisos obrigatórios (P1-9).
    const ativos = await listarAvisosInternosOrganizacao(prisma, {
      organizationId: ctx.org.organizationId,
      adminUserId: ctx.org.adminUserId,
    })
    const alvo = ativos.find((a) => a.chave === parsed.data.chave)
    if (!alvo) {
      return NextResponse.json(
        { ok: false, codigo: "AVISO_NAO_ENCONTRADO", error: "Aviso não encontrado ou já obsoleto." },
        { status: 404, headers: HEADERS_SEGUROS },
      )
    }
    if (parsed.data.estado === "dispensada" && !alvo.dispensavel) {
      return NextResponse.json(
        { ok: false, codigo: "AVISO_NAO_DISPENSAVEL", error: "Este aviso crítico não pode ser dispensado." },
        { status: 422, headers: HEADERS_SEGUROS },
      )
    }
    const salvo = await registrarEstadoAvisoInterno(prisma, {
      organizationId: ctx.org.organizationId,
      adminUserId: ctx.org.adminUserId,
      chave: parsed.data.chave,
      estado: parsed.data.estado,
    })
    return NextResponse.json({ ok: true, aviso: salvo }, { headers: HEADERS_SEGUROS })
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível atualizar o aviso." }, { status: 503, headers: HEADERS_SEGUROS })
  }
}
