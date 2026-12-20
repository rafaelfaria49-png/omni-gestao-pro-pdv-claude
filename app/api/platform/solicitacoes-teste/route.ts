import { NextResponse } from "next/server"
import { z } from "zod"
import { auth } from "@/auth"
import { resolverOperadorPlataforma, validarOrigemMutacao } from "@/lib/saas/plataforma/rbac"
import { prisma } from "@/lib/prisma"
import { STATUS_SOLICITACAO, atualizarStatusSolicitacao, type SolicitacaoDb } from "@/lib/comercial/solicitacao-teste"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const SEM_CACHE = { "Cache-Control": "no-store" }
const NEGADO = () => NextResponse.json({ ok: false, error: "Somente a plataforma vê solicitações comerciais." }, { status: 403, headers: SEM_CACHE })

/** Caixa de entrada da equipe: solicitações da página `/gestao-lojas`. Só sessão da plataforma. */
export async function GET() {
  const session = await auth()
  const authRes = await resolverOperadorPlataforma(prisma, session, { falharSeTabelaAusente: false })
  if (!authRes.ok) return NEGADO()
  // Só as abertas (a caixa de entrada mostra apenas estas): pedidos antigos ainda abertos
  // não somem atrás de 200 encerrados.
  const solicitacoes = await prisma.solicitacaoTesteComercial.findMany({
    where: { status: { in: ["recebida", "em_contato"] } },
    orderBy: { createdAt: "desc" }, take: 500,
    select: { id: true, protocolo: true, nome: true, nomeLoja: true, email: true, whatsapp: true, ramo: true, planoInteresse: true, mensagem: true, status: true, createdAt: true },
  })
  return NextResponse.json({ ok: true, solicitacoes }, { headers: SEM_CACHE })
}

const patchSchema = z.object({ id: z.string().min(1).max(64), status: z.enum(STATUS_SOLICITACAO) }).strict()

export async function PATCH(req: Request) {
  if (!validarOrigemMutacao(req).ok) return NextResponse.json({ ok: false, error: "Requisição recusada por política de origem (CSRF)." }, { status: 403, headers: SEM_CACHE })
  const session = await auth()
  const authRes = await resolverOperadorPlataforma(prisma, session, { falharSeTabelaAusente: false })
  if (!authRes.ok || authRes.operador.papel !== "PLATFORM_ADMIN") return NEGADO()
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Dados inválidos." }, { status: 400, headers: SEM_CACHE })
  const r = await atualizarStatusSolicitacao(prisma as unknown as SolicitacaoDb, { ...parsed.data, por: session?.user?.email ?? "plataforma" })
  return NextResponse.json(r, { status: r.ok ? 200 : 409, headers: SEM_CACHE })
}
