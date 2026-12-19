import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { auth } from "@/auth"
import { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"
import { obterCobranca, resolverOrganizacaoDaSessao } from "@/lib/saas/billing/servidor"

/**
 * GET /api/saas/assinatura/pix?cobranca=<id> — QR/copia-e-cola da cobrança Pix em aberto (leitura).
 * A cobrança precisa ser da organização da loja ativa; o id do provedor nunca vem do cliente.
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
const NO_STORE = { "Cache-Control": "no-store" }

export async function GET(req: Request) {
  const session = await auth()
  const storeId = (await cookies()).get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value?.trim() || session?.user?.lojaId || ""
  const ctx = await resolverOrganizacaoDaSessao(prisma, session, storeId)
  if (!ctx.ok) return NextResponse.json({ ok: false, codigo: ctx.codigo, error: ctx.mensagem }, { status: ctx.status, headers: NO_STORE })
  // Só quem gerencia a assinatura (ADMIN + OWNER/BILLING) gera Pix: funcionário não dispara chamadas ao provedor.
  if (!ctx.podeGerenciar) return NextResponse.json({ ok: false, codigo: "SEM_PERMISSAO_COBRANCA", error: "Só o responsável pela assinatura pode gerar o pagamento." }, { status: 403, headers: NO_STORE })
  const id = new URL(req.url).searchParams.get("cobranca")?.trim() ?? ""
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return NextResponse.json({ ok: false, codigo: "PEDIDO_INVALIDO", error: "Cobrança inválida." }, { status: 400, headers: NO_STORE })
  const cobranca = await obterCobranca(prisma)
  if (!cobranca.ok) return NextResponse.json({ ok: false, codigo: "COBRANCA_DESLIGADA", error: "Cobrança indisponível." }, { status: 503, headers: NO_STORE })
  const [c] = await prisma.$queryRaw<{ provedorChargeId: string; provedor: string; ambiente: string }[]>(Prisma.sql`
    SELECT "provedorChargeId", "provedor", "ambiente" FROM "billing_charges"
     WHERE "id" = ${id} AND "organizationId" = ${ctx.organizationId} AND "status" IN ('pendente', 'vencida') AND "metodo" = 'pix'`)
  if (!c || c.provedor !== cobranca.adaptador.provedor || c.ambiente !== cobranca.adaptador.ambiente) {
    return NextResponse.json({ ok: false, codigo: "COBRANCA_INEXISTENTE", error: "Não há cobrança Pix em aberto com este código." }, { status: 404, headers: NO_STORE })
  }
  const qr = await cobranca.adaptador.obterPixQrCode(c.provedorChargeId)
  if (!qr.ok) return NextResponse.json({ ok: false, codigo: "PIX_INDISPONIVEL", error: "Não foi possível obter o Pix agora. Tente de novo." }, { status: 502, headers: NO_STORE })
  return NextResponse.json({ ok: true, pix: { ...qr.valor, sintetico: cobranca.ambiente.modo === "laboratorio" } }, { headers: NO_STORE })
}
