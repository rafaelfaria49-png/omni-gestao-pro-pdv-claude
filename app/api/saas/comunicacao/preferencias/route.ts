import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { z } from "zod"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"
import { resolverOrganizacaoDaSessao } from "@/lib/saas/billing/servidor"
import { validarOrigemMutacao } from "@/lib/saas/plataforma/rbac-core"
import { CATEGORIAS_OPCIONAIS, ROTULOS_CATEGORIA_OPCIONAL } from "@/lib/saas/comunicacao/politica"
import {
  atualizarPreferenciaComunicacao,
  listarPreferenciasComunicacao,
} from "@/lib/saas/comunicacao/descadastro"

/**
 * GET / PATCH /api/saas/comunicacao/preferencias — Preferências de comunicação opcional da loja (SAAS-005 · §7).
 *
 * - GET: qualquer membro autenticado da loja vê as preferências opcionais da organização.
 * - PATCH: apenas ADMIN da loja com papel OWNER ou BILLING altera categorias OPCIONAIS.
 * - Comunicações essenciais (segurança, senha, cobrança/contrato) são informadas como não desativáveis.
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
  const doCookie = (await cookies()).get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value?.trim()
  const storeId = doCookie || session?.user?.lojaId || session?.user?.allowedStoreIds?.[0] || ""
  return resolverOrganizacaoDaSessao(prisma, session, storeId)
}

export async function GET() {
  const ctx = await obterContexto()
  if (!ctx.ok) {
    return NextResponse.json({ ok: false, codigo: ctx.codigo, error: ctx.mensagem }, { status: ctx.status, headers: HEADERS_SEGUROS })
  }
  try {
    const preferenciasEmail = await listarPreferenciasComunicacao(prisma, ctx.organizationId, "email")
    return NextResponse.json(
      {
        ok: true,
        podeEditar: ctx.podeGerenciar,
        essenciaisSempreAtivas: [
          "Verificação de conta e recuperação de senha",
          "Avisos contratuais de vencimento do teste, faturas, carência e cancelamento",
        ],
        preferencias: preferenciasEmail.map((p) => ({
          ...p,
          titulo: ROTULOS_CATEGORIA_OPCIONAL[p.categoria].titulo,
          descricao: ROTULOS_CATEGORIA_OPCIONAL[p.categoria].descricao,
        })),
      },
      { headers: HEADERS_SEGUROS },
    )
  } catch {
    return NextResponse.json({ ok: false, error: "Preferências indisponíveis agora." }, { status: 503, headers: HEADERS_SEGUROS })
  }
}

const patchSchema = z.object({
  canal: z.enum(["email"]).default("email"),
  categoria: z.enum(CATEGORIAS_OPCIONAIS),
  habilitado: z.boolean(),
}).strict()

export async function PATCH(req: Request) {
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
  if (!ctx.podeGerenciar) {
    return NextResponse.json(
      { ok: false, codigo: "SEM_PERMISSAO", error: "Apenas o administrador responsável pela organização pode alterar preferências." },
      { status: 403, headers: HEADERS_SEGUROS },
    )
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "JSON inválido." }, { status: 400, headers: HEADERS_SEGUROS })
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Parâmetros inválidos." }, { status: 400, headers: HEADERS_SEGUROS })
  }

  try {
    const res = await atualizarPreferenciaComunicacao(prisma, {
      organizationId: ctx.organizationId,
      canal: parsed.data.canal,
      categoria: parsed.data.categoria,
      habilitado: parsed.data.habilitado,
      origemAlteracao: "painel_loja",
      atorId: ctx.adminUserId,
    })
    return NextResponse.json({ ok: true, ...res }, { headers: HEADERS_SEGUROS })
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível salvar a preferência." }, { status: 503, headers: HEADERS_SEGUROS })
  }
}
