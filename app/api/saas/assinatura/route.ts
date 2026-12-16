import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { z } from "zod"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"
import { conciliarOrganizacao } from "@/lib/saas/billing/conciliacao"
import { cancelarRenovacao, contratarAssinatura } from "@/lib/saas/billing/contratacao"
import { montarPainelAssinatura, obterCobranca, resolverOrganizacaoDaSessao } from "@/lib/saas/billing/servidor"

/**
 * /api/saas/assinatura — "Minha assinatura" (SAAS-003).
 *
 * GET: painel com dados REAIS da organização da loja ativa (qualquer membro da loja pode ver).
 * POST: `contratar` | `reativar` | `cancelar` | `verificar`. Só ADMIN da loja com papel OWNER/BILLING
 * na organização. A organização vem da loja ativa da sessão (cookie conferido contra a sessão);
 * corpo estrito: preço, plano, organização e loja NUNCA vêm do cliente. Permitido em qualquer modo
 * (limitado/bloqueado/suspenso): contratar e pagar é sempre possível (arquitetura §6.3 item 5).
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 30
const NO_STORE = { "Cache-Control": "no-store" }

async function contexto() {
  const session = await auth()
  const doCookie = (await cookies()).get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value?.trim()
  const storeId = doCookie || session?.user?.lojaId || session?.user?.allowedStoreIds?.[0] || ""
  return resolverOrganizacaoDaSessao(prisma, session, storeId)
}

export async function GET() {
  const ctx = await contexto()
  if (!ctx.ok) return NextResponse.json({ ok: false, codigo: ctx.codigo, error: ctx.mensagem }, { status: ctx.status, headers: NO_STORE })
  try {
    const cobranca = await obterCobranca(prisma)
    const painel = await montarPainelAssinatura(prisma, ctx, cobranca)
    if (!painel) return NextResponse.json({ ok: false, codigo: "SEM_ASSINATURA", error: "A organização não tem assinatura." }, { status: 404, headers: NO_STORE })
    return NextResponse.json({ ok: true, painel }, { headers: NO_STORE })
  } catch {
    return NextResponse.json({ ok: false, codigo: "INDISPONIVEL", error: "Assinatura indisponível agora. Tente de novo." }, { status: 503, headers: NO_STORE })
  }
}

const pedidoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("contratar"), metodo: z.enum(["pix", "cartao"]), documento: z.string().trim().max(30).optional(), confirmacao: z.literal(true) }).strict(),
  z.object({ acao: z.literal("reativar"), metodo: z.enum(["pix", "cartao"]), documento: z.string().trim().max(30).optional(), confirmacao: z.literal(true) }).strict(),
  z.object({ acao: z.literal("cancelar"), confirmacao: z.literal(true) }).strict(),
  z.object({ acao: z.literal("verificar") }).strict(),
])

export async function POST(req: Request) {
  const ctx = await contexto()
  if (!ctx.ok) return NextResponse.json({ ok: false, codigo: ctx.codigo, error: ctx.mensagem }, { status: ctx.status, headers: NO_STORE })
  if (!ctx.podeGerenciar) {
    return NextResponse.json({ ok: false, codigo: "SEM_PERMISSAO", error: "Só o administrador responsável pela assinatura pode alterar a cobrança." }, { status: 403, headers: NO_STORE })
  }
  let corpo: unknown
  try {
    corpo = await req.json()
  } catch {
    return NextResponse.json({ ok: false, codigo: "JSON_INVALIDO", error: "Pedido inválido." }, { status: 400, headers: NO_STORE })
  }
  const p = pedidoSchema.safeParse(corpo)
  if (!p.success) return NextResponse.json({ ok: false, codigo: "PEDIDO_INVALIDO", error: "Pedido inválido." }, { status: 400, headers: NO_STORE })
  const cobranca = await obterCobranca(prisma)
  if (!cobranca.ok) {
    return NextResponse.json({ ok: false, codigo: "COBRANCA_DESLIGADA", error: "A contratação online ainda não está disponível. Fale com a equipe OmniGestão." }, { status: 503, headers: NO_STORE })
  }
  const alvo = { organizationId: ctx.organizationId, adminUserId: ctx.adminUserId }
  try {
    if (p.data.acao === "verificar") {
      const r = await conciliarOrganizacao(prisma, cobranca.adaptador, ctx.organizationId, `loja:${ctx.adminUserId}`)
      return NextResponse.json({ ok: r.erro === null, codigo: r.erro ? "VERIFICACAO_INCOMPLETA" : "VERIFICADA", conciliacao: { cobrancas: r.cobrancas, transicoes: r.transicoes, revisoes: r.revisoes.length } }, { status: r.erro ? 202 : 200, headers: NO_STORE })
    }
    if (p.data.acao === "cancelar") {
      const r = await cancelarRenovacao(prisma, cobranca.adaptador, alvo)
      return r.ok ? NextResponse.json({ ok: true, estado: r.estado }, { headers: NO_STORE }) : NextResponse.json({ ok: false, codigo: r.codigo, error: r.mensagem }, { status: r.status, headers: NO_STORE })
    }
    const urlBase = (process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin).replace(/\/+$/, "")
    const r = await contratarAssinatura(prisma, cobranca.adaptador, alvo, { metodo: p.data.metodo, documento: p.data.documento ?? null, urlBase })
    if (!r.ok) return NextResponse.json({ ok: false, codigo: r.codigo, error: r.mensagem }, { status: r.status, headers: NO_STORE })
    return NextResponse.json({ ok: true, estado: r.estado, checkoutUrl: r.checkoutUrl ?? null }, { headers: NO_STORE })
  } catch {
    console.error(JSON.stringify({ event: "saas_billing_acao_falhou", v: 1, acao: p.data.acao }))
    return NextResponse.json({ ok: false, codigo: "FALHA_INTERNA", error: "Não foi possível concluir agora. Nada foi cobrado em duplicidade; tente de novo." }, { status: 500, headers: NO_STORE })
  }
}
