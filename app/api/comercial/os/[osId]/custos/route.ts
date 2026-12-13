import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialOSApi } from "@/lib/comercial/api-gate"
import { lancarCustoOS } from "@/lib/comercial/custos/service"
import { obterCustosOS } from "@/lib/comercial/os-custos"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { params: Promise<{ osId: string }> }

/** Custos e margem da OS (VC-08): receita, materiais, serviços, gerencial, margem bruta/estimada. */
export async function GET(req: Request, { params }: Params): Promise<NextResponse> {
  const gate = await resolveComercialOSApi(req, false)
  if (!gate.ok) return gate.response
  const { osId } = await params
  return jsonResult(await obterCustosOS(gate.ctx, osId, gate.financeiro))
}

/** Lança um custo na OS (idempotente por operationId). Nunca altera orçamento, receita ou recebíveis. */
export async function POST(req: Request, { params }: Params): Promise<NextResponse> {
  const gate = await resolveComercialOSApi(req, true)
  if (!gate.ok) return gate.response
  const body = await readJson(req, 20_000)
  if (body === null) return badJson()
  const { osId } = await params
  return jsonResult(await lancarCustoOS(gate.ctx, osId, body, gate.financeiro))
}
