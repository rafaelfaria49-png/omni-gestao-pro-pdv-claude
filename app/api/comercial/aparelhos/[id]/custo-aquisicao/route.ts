import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialApi } from "@/lib/comercial/api-gate"
import { regularizarCustoAquisicaoUnidade } from "@/lib/comercial/custos/regularizacao-custo"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

/**
 * Regulariza o custo de aquisição DESCONHECIDO da unidade com evidência (documento/título, valor em
 * centavos, justificativa). Auditado e append-only; nunca reescreve custo congelado de venda.
 */
export async function POST(req: Request, { params }: Params): Promise<NextResponse> {
  const gate = await resolveComercialApi(req, true, "commercial.refurbishment")
  if (!gate.ok) return gate.response
  const body = await readJson(req, 20_000)
  if (body === null) return badJson()
  const { id } = await params
  return jsonResult(await regularizarCustoAquisicaoUnidade(gate.ctx, id, body, gate.financeiro))
}
