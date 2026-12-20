import { NextResponse } from "next/server"
import { auth } from "@/auth"
import { resolverOperadorPlataforma, validarOrigemMutacao } from "@/lib/saas/plataforma/rbac"
import { provisionClient, provisionClientSchema } from "@/lib/auth/provision-client"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/generated/prisma"
import { vincularProvisionamento, type SolicitacaoDb } from "@/lib/comercial/solicitacao-teste"
import { z } from "zod"
import bcrypt from "bcryptjs"
import { generateTemporaryPassword } from "@/lib/auth/password-policy"
import { lerSaasFlags } from "@/lib/saas/flags"
import { provisionarComercialAssistido } from "@/lib/saas/provisionamento-comercial"
import { ehRecusaPorAssinatura } from "@/lib/saas/escrita-permitida"

/** SAAS-002: conta comercial (Organization + teste) só com pedido explícito e flag própria. */
const comercialSchema = z.object({
  whatsapp: z.string().trim().regex(/^[\d\s()+-]{10,20}$/),
  documento: z.string().trim().regex(/^[\d./-]{11,18}$/).nullable().optional(),
}).strict()

/** Pedido ligado não pôde ser fechado: a transação é desfeita e nenhuma conta nasce. */
class PedidoNaoVinculado extends Error {}

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export async function POST(req: Request) {
  if (!validarOrigemMutacao(req).ok) return NextResponse.json({ ok: false, error: "Requisição recusada por política de origem (CSRF)." }, { status: 403 })
  const session = await auth()
  const authRes = await resolverOperadorPlataforma(prisma, session, { falharSeTabelaAusente: false })
  if (!authRes.ok || authRes.operador.papel !== "PLATFORM_ADMIN") return NextResponse.json({ ok: false, error: "Somente administradores da plataforma podem provisionar clientes." }, { status: 403 })
  const body = await req.json().catch(() => null)
  // `solicitacaoId` (opcional) liga a conta ao pedido da página `/gestao-lojas`; o resto segue o schema estrito existente.
  const { solicitacaoId, modalidade, comercial, ...resto } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  if (modalidade !== undefined && modalidade !== "comercial") return NextResponse.json({ ok: false, error: "Modalidade de provisionamento inválida." }, { status: 400 })
  if (modalidade === "comercial") {
    // Distinção explícita: o provisionamento assistido comum (abaixo) continua criando loja SEM
    // organização (legado/pleno). O comercial cria Organization + Subscription + TrialGrant.
    const flags = lerSaasFlags()
    if (!flags.provisionamentoComercial) return NextResponse.json({ ok: false, error: "Provisionamento comercial desligado neste ambiente. Nada foi criado.", code: "PROVISIONAMENTO_COMERCIAL_DESLIGADO" }, { status: 403 })
    // Loja comercial sem enforcement nasceria sem limite de vagas e sem modo limitado (P2-09).
    if (!flags.entitlementEnforceEfetivo) return NextResponse.json({ ok: false, error: "Provisionamento comercial exige o controle de assinatura ligado (SAAS_ENTITLEMENT_ENFORCE). Nada foi criado.", code: "ENFORCEMENT_DESLIGADO" }, { status: 403 })
    if (solicitacaoId !== undefined) return NextResponse.json({ ok: false, error: "Provisionamento comercial não liga pedido da landing nesta versão." }, { status: 400 })
    const base = provisionClientSchema.safeParse(resto)
    const extra = comercialSchema.safeParse(comercial ?? null)
    if (!base.success || !extra.success) return NextResponse.json({ ok: false, error: "Dados de provisionamento inválidos." }, { status: 400 })
    const temporaryPassword = generateTemporaryPassword()
    const passwordHash = await bcrypt.hash(temporaryPassword, 12)
    try {
      const r = await prisma.$transaction((tx) => provisionarComercialAssistido(tx, {
        storeName: base.data.storeName, name: base.data.name, email: base.data.email, branch: base.data.branch,
        whatsapp: extra.data.whatsapp, documento: extra.data.documento ?? null, passwordHash,
      }, { por: session?.user?.id ?? "plataforma" }))
      return NextResponse.json({ ok: true, modalidade: "comercial", ...r, temporaryPassword }, { status: 201, headers: { "Cache-Control": "no-store" } })
    } catch (e) {
      if (ehRecusaPorAssinatura(e)) return NextResponse.json({ ok: false, error: e.message, code: e.codigo }, { status: 409 })
      if ((e as { code?: unknown })?.code === "P2002") return NextResponse.json({ ok: false, error: "Não foi possível provisionar. Confira se o email já está cadastrado." }, { status: 409 })
      return NextResponse.json({ ok: false, error: "Não foi possível provisionar agora. Nada foi criado. Tente de novo." }, { status: 503 })
    }
  }
  const parsed = provisionClientSchema.safeParse(resto)
  if (comercial !== undefined || !parsed.success || (solicitacaoId !== undefined && (typeof solicitacaoId !== "string" || !solicitacaoId || solicitacaoId.length > 64))) {
    return NextResponse.json({ ok: false, error: "Dados de provisionamento inválidos." }, { status: 400 })
  }
  // Checagem rápida antes do bcrypt; a garantia de verdade é o vínculo dentro da transação, abaixo.
  if (typeof solicitacaoId === "string") {
    const pedido = await prisma.solicitacaoTesteComercial.findUnique({ where: { id: solicitacaoId }, select: { status: true, email: true } })
    if (!pedido || (pedido.status !== "recebida" && pedido.status !== "em_contato")) {
      return NextResponse.json({ ok: false, error: "O pedido ligado já foi encerrado ou não existe. Nada foi criado. Recarregue a lista." }, { status: 409 })
    }
    // Conta ligada ao pedido é a da pessoa do pedido: o servidor garante, não só a tela.
    if (pedido.email.trim().toLowerCase() !== parsed.data.email.toLowerCase()) {
      return NextResponse.json({ ok: false, error: "O email não é o do pedido ligado. Nada foi criado. Desligue do pedido para usar outro email." }, { status: 400 })
    }
  }
  // Loja, usuário e fechamento do pedido numa só transação: ou os três gravam, ou nenhum.
  // Dois operadores no mesmo pedido usam o mesmo email (garantido acima): o UNIQUE de email
  // barra a segunda conta, e o compare-and-set do pedido só fecha uma vez.
  const vincular = typeof solicitacaoId === "string"
    ? async (tx: Prisma.TransactionClient, c: { store: { id: string }; user: { id: string } }) => {
        const r = await vincularProvisionamento(tx as unknown as SolicitacaoDb, { id: solicitacaoId, por: session?.user?.email ?? "plataforma", storeId: c.store.id, userId: c.user.id })
        if (!r.ok) throw new PedidoNaoVinculado(r.erro)
      }
    : undefined
  let created: Awaited<ReturnType<typeof provisionClient>>
  try {
    created = await provisionClient(parsed.data, vincular ? { aoCriar: vincular } : undefined)
  } catch (e) {
    if (e instanceof PedidoNaoVinculado) return NextResponse.json({ ok: false, error: "O pedido ligado já foi encerrado ou mudou. Nada foi criado. Recarregue a lista." }, { status: 409 })
    // Mapear por `code`: `instanceof` de erro do Prisma falha no bundle do Next.
    if ((e as { code?: unknown })?.code === "P2002") return NextResponse.json({ ok: false, error: "Não foi possível provisionar. Confira se o email já está cadastrado." }, { status: 409 })
    return NextResponse.json({ ok: false, error: "Não foi possível provisionar agora. Nada foi criado. Tente de novo." }, { status: 503 })
  }
  return NextResponse.json({ ok: true, ...created, ...(vincular ? { solicitacao: { ok: true } } : {}) }, { status: 201, headers: { "Cache-Control": "no-store" } })
}
