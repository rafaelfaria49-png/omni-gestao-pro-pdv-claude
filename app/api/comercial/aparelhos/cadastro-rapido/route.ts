import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialApi } from "@/lib/comercial/api-gate"
import { cadastrarEVenderAgora } from "@/lib/comercial/cadastro-rapido"
import { resolveBusinessResource } from "@/lib/store-business-capabilities"

export const dynamic = "force-dynamic"

/**
 * Cadastro rápido durante a venda: cria, confere, libera e reserva a unidade numa transação e
 * devolve `{ aparelho, produtoId, reservaToken }` para a linha `deviceSale` do carrinho.
 * Idempotente por `operationId`. Venda abandonada → a unidade fica no estoque disponível.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const gate = await resolveComercialApi(req, true, "sales.quickDeviceRegistration")
  if (!gate.ok) return gate.response
  const body = await readJson(req, 50_000)
  if (body === null) return badJson()
  const implantacaoAtiva = resolveBusinessResource(gate.capabilities, "commercial.implantationMode").operational
  return jsonResult(await cadastrarEVenderAgora(gate.ctx, body, { implantacaoAtiva }))
}
