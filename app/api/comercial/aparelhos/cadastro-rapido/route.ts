import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialApi } from "@/lib/comercial/api-gate"
import { cadastrarEVenderAgora, decidirDestinoCadastroRapido } from "@/lib/comercial/cadastro-rapido"
import { resolveBusinessResource } from "@/lib/store-business-capabilities"

export const dynamic = "force-dynamic"

/**
 * Cria a unidade pendente e devolve a reserva privada para a linha `deviceSale`.
 * Idempotente por `operationId`. A conclusão da venda faz a entrada no estoque.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const gate = await resolveComercialApi(req, true, "sales.quickDeviceRegistration")
  if (!gate.ok) return gate.response
  const body = await readJson(req, 50_000)
  if (body === null) return badJson()
  const implantacaoAtiva = resolveBusinessResource(gate.capabilities, "commercial.implantationMode").operational
  return jsonResult(await cadastrarEVenderAgora(gate.ctx, body, { implantacaoAtiva }))
}

export async function PATCH(req: Request): Promise<NextResponse> {
  const gate = await resolveComercialApi(req, true, "sales.quickDeviceRegistration")
  if (!gate.ok) return gate.response
  const body = await readJson(req, 4_000)
  if (body === null) return badJson()
  return jsonResult(await decidirDestinoCadastroRapido(gate.ctx, body))
}
