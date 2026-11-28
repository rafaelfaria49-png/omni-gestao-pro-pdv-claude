import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireModuleApi } from "@/lib/auth/module-access"
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise"
import { storeIdFromAssistecRequestForRead } from "@/lib/store-id-from-request"
import { comercialInstalado } from "@/lib/comercial/instalacao"
import { listarPagamentosExistentes } from "@/lib/comercial/venda/pagamentos-existentes"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const revalidate = 0

const NO_STORE = { "Cache-Control": "no-store, private" }

/**
 * GET /api/comercial/pagamentos-existentes — entradas financeiras recentes (60 dias) ainda não
 * vinculadas, para a venda retroativa "pagamento já registrado" (cenário C). Somente leitura.
 * Exige Financeiro (ver) + permissão de gerente de venda retroativa (pdv.cancelarVenda).
 */
export async function GET(req: Request): Promise<NextResponse> {
  const denied = await requireModuleApi(req, "finance")
  if (denied) return denied
  const storeId = storeIdFromAssistecRequestForRead(req)?.trim()
  if (!storeId) return NextResponse.json({ ok: false, error: "Unidade obrigatória: envie o header x-assistec-loja-id." }, { status: 400 })
  const guard = await requireEnterpriseWith(
    storeId,
    (p) => p.financeiro.view && p.pdv.cancelarVenda,
    "Somente gerente com acesso ao Financeiro vincula pagamento já registrado.",
  )
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status })
  if (!(await comercialInstalado(prisma))) {
    return NextResponse.json(
      { ok: false, code: "COMERCIAL_NAO_INSTALADO", error: "Vínculo de pagamento já registrado ainda não instalado no banco desta implantação." },
      { status: 503, headers: NO_STORE },
    )
  }
  const pagamentos = await listarPagamentosExistentes(prisma, storeId)
  return NextResponse.json({ ok: true, pagamentos }, { headers: NO_STORE })
}
