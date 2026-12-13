import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialApi } from "@/lib/comercial/api-gate"
import { regularizarAparelhoVendidoAntes } from "@/lib/comercial/venda/regularizacao-aparelho"

export const dynamic = "force-dynamic"

/** Cenário D: vincula aparelho vendido antes da implantação a uma venda já registrada (sem estoque/caixa). */
export async function POST(req: Request): Promise<NextResponse> {
  const gate = await resolveComercialApi(req, true, "commercial.implantationMode")
  if (!gate.ok) return gate.response
  const body = await readJson(req, 4_000_000)
  if (body === null) return badJson()
  return jsonResult(await regularizarAparelhoVendidoAntes(gate.ctx, body))
}
