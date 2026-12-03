import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialOSApi } from "@/lib/comercial/api-gate"
import { estornarCustoOS, regularizarExcedente } from "@/lib/comercial/custos/service"
import { solicitouRegularizacaoExcedente } from "@/lib/comercial/custos/regularizacao-excedente"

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
  if (solicitouRegularizacaoExcedente(body)) {
    return jsonResult(await regularizarExcedente(gate.ctx, { tipo: "os", ordemServicoId: osId }, lancamentoId, body, gate.financeiro))
  }
  return jsonResult(await estornarCustoOS(gate.ctx, osId, lancamentoId, body))
}

export const POST = estornar
export const PATCH = estornar
