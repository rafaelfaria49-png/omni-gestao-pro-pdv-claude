import { NextResponse } from "next/server"
import { requireModuleApi } from "@/lib/auth/module-access"
import { apiGuardEnterpriseOrOps } from "@/lib/auth/api-enterprise-guard"
import { opsLojaIdFromRequestForWrite } from "@/lib/ops-api-gate"
import { prisma } from "@/lib/prisma"
import { lerGarantiasGravadas } from "@/lib/comercial/garantias/contrato"
import { dbToDateKey } from "@/lib/aparelhos/warranty"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * Pós-venda (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-07): garantias de UMA venda da loja.
 * - `itens`: garantias detalhadas por item gravadas pelo servidor em `payload.comercial.garantias`.
 * - `aparelhos`: termos de garantia dos aparelhos por IMEI (`AparelhoVenda`) da mesma venda.
 * Somente leitura; loja provada pelo servidor (header/query explícito). Não depende do recurso estar
 * ligado HOJE: garantia já concedida continua consultável.
 */
export async function GET(req: Request) {
  const moduleDenied = await requireModuleApi(req, "sales")
  if (moduleDenied) return moduleDenied
  const storeId = opsLojaIdFromRequestForWrite(req)
  if (!storeId) {
    return NextResponse.json({ ok: false, error: "Unidade obrigatória: envie o header x-assistec-loja-id ou query storeId / lojaId." }, { status: 400 })
  }
  const denied = await apiGuardEnterpriseOrOps(storeId, (p) => p.hubs.vendas, "Sem permissão para consultar vendas.")
  if (denied) return denied

  const pedidoId = (new URL(req.url).searchParams.get("pedidoId") ?? "").trim().slice(0, 64)
  if (!pedidoId) return NextResponse.json({ ok: false, code: "VALIDACAO", error: "Informe o número da venda (pedidoId)." }, { status: 400 })

  const venda = await prisma.venda.findFirst({ where: { storeId, pedidoId }, select: { id: true, pedidoId: true, at: true, payload: true } })
  if (!venda) return NextResponse.json({ ok: false, code: "NAO_ENCONTRADA", error: "Venda não encontrada nesta loja." }, { status: 404 })

  const itens = lerGarantiasGravadas(venda.payload)
  const aparelhos = (await aparelhosInstalados())
    ? await prisma.aparelhoVenda.findMany({
      where: { storeId, vendaId: venda.id },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, numeroGarantia: true, status: true, dataEntrega: true, legalDias: true, legalFim: true,
        contratualDias: true, contratualFim: true, coberturaFim: true, fabricanteInfo: true, fabricanteFim: true,
        aparelho: { select: { codigoInterno: true, marca: true, modelo: true } },
      },
    })
    : []
  return NextResponse.json({
    ok: true,
    venda: { pedidoId: venda.pedidoId, at: venda.at.toISOString() },
    itens,
    aparelhos: aparelhos.map((a) => ({
      id: a.id, numeroGarantia: a.numeroGarantia, status: a.status,
      aparelho: a.aparelho ? { codigoInterno: a.aparelho.codigoInterno, marca: a.aparelho.marca, modelo: a.aparelho.modelo } : null,
      inicio: dbToDateKey(a.dataEntrega), legalDias: a.legalDias, legalFim: dbToDateKey(a.legalFim),
      contratualDias: a.contratualDias, contratualFim: dbToDateKey(a.contratualFim), coberturaFim: dbToDateKey(a.coberturaFim),
      fabricante: a.fabricanteInfo ? { texto: a.fabricanteInfo, fim: dbToDateKey(a.fabricanteFim) } : null,
    })),
  }, { headers: { "Cache-Control": "no-store, private" } })
}

let instalado = false
/** Base sem a migration de aparelhos: lista vazia (nunca 500). Só memoriza o positivo. */
async function aparelhosInstalados(): Promise<boolean> {
  if (instalado) return true
  const r = await prisma.$queryRaw<Array<{ t: string | null }>>`SELECT to_regclass('public.aparelhos_vendas')::text AS t`
  instalado = !!r[0]?.t
  return instalado
}
