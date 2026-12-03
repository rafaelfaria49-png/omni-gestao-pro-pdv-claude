import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireModuleApi } from "@/lib/auth/module-access"
import { storeIdFromAssistecRequestForRead } from "@/lib/store-id-from-request"
import { resolveBusinessResource } from "@/lib/store-business-capabilities"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"
import { apiGuardLeituraFinanceira, respostaFinanceiraPrivada } from "@/lib/gastos/read-scope"
import { comercialInstalado } from "@/lib/comercial/instalacao"
import { listarPagamentosExistentes } from "@/lib/comercial/venda/pagamentos-existentes"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const revalidate = 0

/**
 * GET /api/comercial/pagamentos-existentes — entradas financeiras recentes (60 dias) ainda não
 * vinculadas, para a venda retroativa "pagamento já registrado" (cenário C). Somente leitura.
 * Exige Financeiro (ver + grant PerfilMembro quando Gestor Money ativo na loja) +
 * permissão de gerente de venda retroativa (pdv.cancelarVenda) + recurso `sales.retroactive` ativo.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const denied = await requireModuleApi(req, "finance")
  if (denied) return respostaFinanceiraPrivada(denied)
  const storeId = storeIdFromAssistecRequestForRead(req)?.trim()
  if (!storeId) {
    return respostaFinanceiraPrivada(
      NextResponse.json({ ok: false, error: "Unidade obrigatória: envie o header x-assistec-loja-id." }, { status: 400 }),
    )
  }
  const deniedFin = await apiGuardLeituraFinanceira(storeId, (p) => p.pdv.cancelarVenda, req)
  if (deniedFin) return respostaFinanceiraPrivada(deniedFin)
  const settings = await prisma.storeSettings.findUnique({ where: { storeId }, select: { printerConfig: true } })
  const capabilities = (settings?.printerConfig as { capabilities?: StoreCapabilitiesV1 } | null)?.capabilities ?? null
  const recurso = resolveBusinessResource(capabilities, "sales.retroactive")
  if (!recurso.operational) {
    return respostaFinanceiraPrivada(
      NextResponse.json(
        { ok: false, code: "RECURSO_DESATIVADO", error: "Venda retroativa desligada nesta unidade. Ative em Configurações → Ramo e recursos.", recurso: "sales.retroactive", faltando: recurso.missing },
        { status: 403 },
      ),
    )
  }
  if (!(await comercialInstalado(prisma))) {
    return respostaFinanceiraPrivada(
      NextResponse.json(
        { ok: false, code: "COMERCIAL_NAO_INSTALADO", error: "Vínculo de pagamento já registrado ainda não instalado no banco desta implantação." },
        { status: 503 },
      ),
    )
  }
  const pagamentos = await listarPagamentosExistentes(prisma, storeId)
  return respostaFinanceiraPrivada(NextResponse.json({ ok: true, pagamentos }))
}
