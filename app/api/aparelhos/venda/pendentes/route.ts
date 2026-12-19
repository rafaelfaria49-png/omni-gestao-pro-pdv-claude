import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson, resolveAparelhoApi } from "@/lib/aparelhos/api-gate"
import { identificarAparelhoPendente, listarVendasSemImei } from "@/lib/aparelhos/identificar-pendente"

export const dynamic = "force-dynamic"

/** Vendas com aparelho vendido sem IMEI, aguardando identificação (PDV-APARELHO-IMEI-OPCIONAL-001). */
export async function GET(req: Request): Promise<NextResponse> {
  const gate = await resolveAparelhoApi(req, "venda", false)
  if (!gate.ok) return gate.response
  return jsonResult(await listarVendasSemImei(gate.ctx))
}

/** Vincula a unidade exata a uma linha pendente: garantia emitida, sem nova baixa de estoque. */
export async function POST(req: Request): Promise<NextResponse> {
  const body = await readJson(req, 10_000)
  if (body === null || typeof body !== "object") return badJson()
  const gate = await resolveAparelhoApi(req, "venda", true)
  if (!gate.ok) return gate.response
  return jsonResult(await identificarAparelhoPendente(gate.ctx, body))
}
