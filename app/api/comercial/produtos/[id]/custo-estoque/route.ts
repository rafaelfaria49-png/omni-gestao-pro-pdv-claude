import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialApi } from "@/lib/comercial/api-gate"
import { regularizarCustoEstoqueProduto } from "@/lib/comercial/custos/regularizacao-custo"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

/**
 * Resolve, com evidência, a marcação de custo desconhecido do saldo inicial de implantação do
 * produto. Não cria movimento de estoque nem altera o custo médio (o ledger não tem ajuste de custo):
 * recusa `CUSTO_MEDIO_DILUIDO` enquanto o saldo desconhecido ainda compõe o custo médio.
 */
export async function POST(req: Request, { params }: Params): Promise<NextResponse> {
  const gate = await resolveComercialApi(req, true, "commercial.refurbishment")
  if (!gate.ok) return gate.response
  const body = await readJson(req, 20_000)
  if (body === null) return badJson()
  const { id } = await params
  return jsonResult(await regularizarCustoEstoqueProduto(gate.ctx, id, body, gate.financeiro))
}
