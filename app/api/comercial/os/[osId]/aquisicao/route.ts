import { NextResponse } from "next/server"
import { requireModuleApi } from "@/lib/auth/module-access"
import { badJson, jsonResult, readJson, resolveAparelhoApi } from "@/lib/aparelhos/api-gate"
import { adquirirAparelhoDaOS } from "@/lib/comercial/os-aquisicao"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * Cliente desiste do reparo e vende o aparelho da OS para a loja (VC-08a).
 * Gate: Aparelhos por IMEI (módulo `deviceCatalog`, recurso ligado, loja provada, escrita com header
 * explícito) + módulo de assistência (`service`) para ler a OS. Permissão: `comprarDeCliente`.
 * Resultado: aquisição `compra_cliente` AGUARDANDO APROVAÇÃO (sem transferir propriedade).
 */
export async function POST(req: Request, { params }: { params: Promise<{ osId: string }> }): Promise<NextResponse> {
  const serviceDenied = await requireModuleApi(req, "service")
  if (serviceDenied) return serviceDenied
  const gate = await resolveAparelhoApi(req, "hub", true)
  if (!gate.ok) return gate.response
  const body = await readJson(req, 20_000)
  if (body === null) return badJson()
  const { osId } = await params
  return jsonResult(await adquirirAparelhoDaOS(gate.ctx, osId, body))
}
