import { NextResponse } from "next/server"
import { falhaJson, lerJson, NO_STORE, resolveDocumentosApi } from "@/lib/vendas-documentos/api-gate"
import { parseDocRefs } from "@/lib/vendas-documentos/contrato"
import { enviarPorWhatsApp } from "@/lib/vendas-documentos/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST { pedidoId, documentos, unificado, telefone, confirmado: true, reenvioDe? } → envia pelo
 * WhatsApp oficial da loja e registra no WhatsApp HUB. Reenvio usa os documentos e o número do
 * envio original.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const gate = await resolveDocumentosApi(req, true)
  if (!gate.ok) return gate.response
  const body = await lerJson(req)
  const pedidoId = typeof body?.pedidoId === "string" ? body.pedidoId.trim() : ""
  const reenvioDe = typeof body?.reenvioDe === "string" ? body.reenvioDe.trim() : ""
  const refs = reenvioDe ? [] : parseDocRefs(body?.documentos)
  if (!pedidoId || !refs) return NextResponse.json({ ok: false, code: "VALIDACAO", error: "Informe a venda e os documentos." }, { status: 400, headers: NO_STORE })
  const r = await enviarPorWhatsApp(gate.ctx, {
    pedidoId,
    refs,
    unificado: body?.unificado === true,
    telefone: typeof body?.telefone === "string" ? body.telefone : "",
    confirmado: body?.confirmado === true,
    reenvioDe: reenvioDe || null,
  })
  if (!r.ok) return falhaJson(r)
  return NextResponse.json(r, { headers: NO_STORE })
}
