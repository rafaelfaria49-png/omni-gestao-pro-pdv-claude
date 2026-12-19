import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { provedorLaboratorioGlobal } from "@/lib/saas/billing/laboratorio"
import { obterCobranca } from "@/lib/saas/billing/servidor"
import { tokenConfere } from "@/lib/saas/billing/webhook"

/**
 * POST /api/saas/assinatura/laboratorio — CONTROLE DO PROVEDOR SINTÉTICO (SAAS-003).
 *
 * Existe só para homologação em laboratório: simula o que o provedor faria (pagar, vencer, estornar,
 * aprovar/recusar checkout, gerar a próxima cobrança) e devolve o evento que ele enviaria — que o
 * teste então entrega ao webhook real. Indisponível (404) fora do laboratório atestado; exige o
 * mesmo token do webhook. Nunca altera assinatura, cobrança ou loja no banco: só o estado do
 * provedor sintético em memória.
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
const NO_STORE = { "Cache-Control": "no-store" }

const pedidoSchema = z.object({
  acao: z.enum(["pagar", "vencer", "estornar", "estornar_parcial", "contestar", "recusar_cartao", "alterar_valor", "gerar_proxima", "aprovar_checkout", "recusar_checkout"]),
  cobranca: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
  checkout: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
  storeId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
  valorCentavos: z.number().int().positive().max(10_000_000).optional(),
}).strict()

export async function POST(req: Request) {
  const cobranca = await obterCobranca(prisma)
  if (!cobranca.ok || cobranca.ambiente.modo !== "laboratorio") return NextResponse.json({ ok: false }, { status: 404, headers: NO_STORE })
  if (!tokenConfere(req.headers.get("x-laboratorio-token"), cobranca.ambiente.webhookToken)) return NextResponse.json({ ok: false }, { status: 401, headers: NO_STORE })
  const p = pedidoSchema.safeParse(await req.json().catch(() => null))
  if (!p.success) return NextResponse.json({ ok: false, erro: "pedido_invalido" }, { status: 400, headers: NO_STORE })
  const lab = provedorLaboratorioGlobal()
  const d = p.data
  try {
    // Nossa cobrança (id interno) ou a do provedor sintético.
    const idCobranca = async () => {
      const [c] = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT "provedorChargeId" AS "id" FROM "billing_charges" WHERE ("id" = ${d.cobranca ?? ""} OR "provedorChargeId" = ${d.cobranca ?? ""}) AND "provedor" = 'laboratorio'`)
      return c?.id ?? d.cobranca ?? ""
    }
    switch (d.acao) {
      case "pagar": return NextResponse.json({ ok: true, evento: lab.pagar(await idCobranca()) }, { headers: NO_STORE })
      case "vencer": return NextResponse.json({ ok: true, evento: lab.vencer(await idCobranca()) }, { headers: NO_STORE })
      case "estornar": return NextResponse.json({ ok: true, evento: lab.estornar(await idCobranca()) }, { headers: NO_STORE })
      case "estornar_parcial": return NextResponse.json({ ok: true, evento: lab.estornarParcial(await idCobranca()) }, { headers: NO_STORE })
      case "contestar": return NextResponse.json({ ok: true, evento: lab.contestar(await idCobranca()) }, { headers: NO_STORE })
      case "recusar_cartao": return NextResponse.json({ ok: true, evento: lab.recusarCartao(await idCobranca()) }, { headers: NO_STORE })
      case "alterar_valor": return NextResponse.json({ ok: true, evento: lab.alterarValor(await idCobranca(), d.valorCentavos ?? 1) }, { headers: NO_STORE })
      case "aprovar_checkout": return NextResponse.json({ ok: true, evento: lab.aprovarCheckout(d.checkout ?? "") }, { headers: NO_STORE })
      case "recusar_checkout": return NextResponse.json({ ok: true, evento: lab.recusarCheckout(d.checkout ?? "") }, { headers: NO_STORE })
      case "gerar_proxima": {
        const [s] = await prisma.$queryRaw<{ id: string | null }[]>(Prisma.sql`
          SELECT sub."provedorSubscriptionId" AS "id" FROM "stores" st JOIN "subscriptions" sub ON sub."organizationId" = st."organizationId" WHERE st."id" = ${d.storeId ?? ""}`)
        return NextResponse.json({ ok: true, ...lab.gerarProxima(s?.id ?? "") }, { headers: NO_STORE })
      }
    }
  } catch (e) {
    return NextResponse.json({ ok: false, erro: e instanceof Error && /^LAB_[A-Z_]+$/.test(e.message) ? e.message : "falha" }, { status: 409, headers: NO_STORE })
  }
}
