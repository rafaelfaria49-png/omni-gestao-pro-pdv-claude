import { NextResponse } from "next/server"
import { falhaJson, NO_STORE, resolveDocumentosApi } from "@/lib/vendas-documentos/api-gate"
import { catalogoDaVenda } from "@/lib/vendas-documentos/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET ?pedidoId=… → documentos disponíveis, telefone do cadastro do cliente e envios já feitos. */
export async function GET(req: Request): Promise<NextResponse> {
  const gate = await resolveDocumentosApi(req, false)
  if (!gate.ok) return gate.response
  const r = await catalogoDaVenda(gate.ctx, new URL(req.url).searchParams.get("pedidoId") ?? "")
  if (!r.ok) return falhaJson(r)
  return NextResponse.json(r, { headers: NO_STORE })
}
