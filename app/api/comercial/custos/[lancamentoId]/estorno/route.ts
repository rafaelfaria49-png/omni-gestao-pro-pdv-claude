import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialApi } from "@/lib/comercial/api-gate"
import { estornarCusto, regularizarExcedente } from "@/lib/comercial/custos/service"
import { orientarRecusaCusto } from "@/lib/comercial/custos/orientacao-recusas"
import { solicitouRegularizacaoExcedente } from "@/lib/comercial/custos/regularizacao-excedente"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ lancamentoId: string }> }

/** Reverte um custo aplicado (auditável; material do estoque retorna ao estoque). */
export async function POST(req: Request, { params }: Params): Promise<NextResponse> {
  const gate = await resolveComercialApi(req, true, "commercial.refurbishment")
  if (!gate.ok) return gate.response
  const body = await readJson(req, 10_000)
  if (body === null) return badJson()
  const { lancamentoId } = await params
  if (solicitouRegularizacaoExcedente(body)) {
    return jsonResult(await regularizarExcedente(gate.ctx, { tipo: "aparelho" }, lancamentoId, body, gate.financeiro))
  }
  // Recusa definitiva (ex.: custo já congelado na venda) mantém o código e ganha o próximo passo.
  return jsonResult(orientarRecusaCusto(await estornarCusto(gate.ctx, lancamentoId, body)))
}
