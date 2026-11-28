import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialOSApi } from "@/lib/comercial/api-gate"
import { estornarCustoOS } from "@/lib/comercial/custos/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { params: Promise<{ osId: string; lancamentoId: string }> }

/** Reverte um custo da OS (auditável, ativo → estornado; peça extra do estoque volta ao estoque). */
async function estornar(req: Request, { params }: Params): Promise<NextResponse> {
  const gate = await resolveComercialOSApi(req, true)
  if (!gate.ok) return gate.response
  const body = await readJson(req, 10_000)
  if (body === null) return badJson()
  const { osId, lancamentoId } = await params
  return jsonResult(await estornarCustoOS(gate.ctx, osId, lancamentoId, body))
}

export const POST = estornar
export const PATCH = estornar
