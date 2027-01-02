/**
 * Supervisor INDIVIDUAL — OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004.
 *
 *  GET  /api/admin/supervisores            → supervisores válidos da loja ativa (id + nome, para a tela
 *                                             escolher quem co-assina), política do PIN global e a
 *                                             situação do PRÓPRIO PIN. Nunca devolve PIN nem hash. Para quem
 *                                             administra a loja: também quem aguarda liberação nela.
 *  POST /api/admin/supervisores { op, … }  → definir_pin | conceder_loja | revogar_loja |
 *                                             revogar_credencial | reativar_credencial | politica_pin_global
 *
 * Toda decisão de permissão está em `lib/auth/supervisor-credentials-admin.ts` (servidor). A loja vem
 * do caminho canônico (header → query → cookie) e precisa estar no acesso da sessão.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { auth } from "@/auth"
import { canAccessStore } from "@/lib/auth/enterprise-permissions"
import { getSessionEntitlement } from "@/lib/auth/session-entitlement"
import { storeIdFromAssistecRequestForRead } from "@/lib/store-id-from-request"
import { prisma } from "@/lib/prisma"
import { legacyGlobalPinAllowedForStore, listarSupervisoresDaLoja } from "@/lib/auth/supervisor-credentials"
import {
  concederLoja,
  definirPinProprio,
  definirPoliticaPinGlobal,
  minhaCredencial,
  pendentesDeLiberacao,
  reativarCredencial,
  revogarCredencial,
  revogarLoja,
  SupervisorGestaoErro,
} from "@/lib/auth/supervisor-credentials-admin"
import { checkContadorRateLimit, registerContadorAuthFailure, registerContadorAuthSuccess } from "@/lib/contador/auth/rate-limit"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const id = z.string().trim().min(1).max(64)
const motivo = z.string().trim().min(3).max(300)
const schema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("definir_pin"), senhaAtual: z.string().min(1).max(200), novoPin: z.string().trim().max(12) }),
  z.object({
    op: z.literal("conceder_loja"),
    adminUserId: id,
    actions: z.array(z.string().trim().max(128)).max(32).optional(),
    expiresAt: z.string().datetime().nullable().optional(),
  }),
  z.object({ op: z.literal("revogar_loja"), adminUserId: id, motivo }),
  z.object({ op: z.literal("revogar_credencial"), adminUserId: id, motivo }),
  z.object({ op: z.literal("reativar_credencial"), adminUserId: id, motivo }),
  z.object({ op: z.literal("politica_pin_global"), legacyGlobalPinAllowed: z.boolean() }),
])

const STATUS: Record<SupervisorGestaoErro["code"], number> = {
  nao_instalado: 503,
  sem_sessao: 401,
  senha_incorreta: 401,
  pin_invalido: 422,
  pin_repetido: 422,
  papel_invalido: 422,
  acao_invalida: 422,
  credencial_revogada: 409,
  sem_credencial: 409,
  sem_permissao: 403,
  sem_pertenca: 422,
  loja_sem_supervisor: 409,
  nao_encontrado: 404,
}

async function contexto(request: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return { erro: NextResponse.json({ error: "auth_required" }, { status: 401 }) } as const
  const ent = await getSessionEntitlement()
  if (!ent.ok) return { erro: NextResponse.json({ error: "auth_required" }, { status: 401 }) } as const
  const storeId = storeIdFromAssistecRequestForRead(request)
  if (!storeId || !canAccessStore(session, storeId)) return { erro: NextResponse.json({ error: "store_forbidden" }, { status: 403 }) } as const
  return { userId, storeId } as const
}

export async function GET(request: Request) {
  const ctx = await contexto(request)
  if ("erro" in ctx) return ctx.erro
  try {
    const [supervisores, pinGlobal, meu, gestao] = await Promise.all([
      listarSupervisoresDaLoja(ctx.storeId),
      legacyGlobalPinAllowedForStore(prisma, ctx.storeId),
      minhaCredencial(ctx.userId),
      pendentesDeLiberacao(ctx.userId, ctx.storeId),
    ])
    return NextResponse.json({ supervisores, pinGlobalAceitoNaLoja: pinGlobal, minhaCredencial: meu, instalado: meu !== null, ...gestao })
  } catch (e) {
    console.error("[admin/supervisores:GET]", e instanceof Error ? e.message : String(e))
    return NextResponse.json({ error: "unavailable" }, { status: 503 })
  }
}

export async function POST(request: Request) {
  const ctx = await contexto(request)
  if ("erro" in ctx) return ctx.erro
  let corpo: z.infer<typeof schema>
  try {
    corpo = schema.parse(await request.json())
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 })
  }
  const ator = { id: ctx.userId }
  try {
    switch (corpo.op) {
      case "definir_pin": {
        // A senha da conta é conferida aqui: mesmo orçamento de tentativas por usuário (namespace próprio).
        const chave = `supervisor-pin-setup:v1:user:${ctx.userId}`
        const lim = checkContadorRateLimit(chave)
        if (lim.limited) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(lim.retryAfterSeconds) } })
        try {
          const r = await definirPinProprio(ator, { senhaAtual: corpo.senhaAtual, novoPin: corpo.novoPin })
          registerContadorAuthSuccess(chave)
          return NextResponse.json({ ok: true, expiraEm: r.expiresAt })
        } catch (e) {
          if (e instanceof SupervisorGestaoErro && e.code === "senha_incorreta") registerContadorAuthFailure(chave)
          throw e
        }
      }
      case "conceder_loja":
        await concederLoja(ator, { adminUserId: corpo.adminUserId, storeId: ctx.storeId, actions: corpo.actions, expiresAt: corpo.expiresAt ? new Date(corpo.expiresAt) : null })
        return NextResponse.json({ ok: true })
      case "revogar_loja":
        await revogarLoja(ator, { adminUserId: corpo.adminUserId, storeId: ctx.storeId, motivo: corpo.motivo })
        return NextResponse.json({ ok: true })
      case "revogar_credencial":
        await revogarCredencial(ator, { adminUserId: corpo.adminUserId, motivo: corpo.motivo })
        return NextResponse.json({ ok: true })
      case "reativar_credencial":
        await reativarCredencial(ator, { adminUserId: corpo.adminUserId, motivo: corpo.motivo })
        return NextResponse.json({ ok: true })
      case "politica_pin_global":
        await definirPoliticaPinGlobal(ator, { storeId: ctx.storeId, legacyGlobalPinAllowed: corpo.legacyGlobalPinAllowed })
        return NextResponse.json({ ok: true })
    }
  } catch (e) {
    if (e instanceof SupervisorGestaoErro) return NextResponse.json({ error: e.code, message: e.message }, { status: STATUS[e.code] })
    console.error("[admin/supervisores:POST]", e instanceof Error ? e.message : String(e))
    return NextResponse.json({ error: "unavailable" }, { status: 503 })
  }
}
