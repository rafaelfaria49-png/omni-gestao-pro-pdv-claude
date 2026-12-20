import { NextResponse } from "next/server"
import { falhaJson, lerJson, NO_STORE, resolveDocumentosApi, segredoLinks } from "@/lib/vendas-documentos/api-gate"
import { assinarLink, parseDocRefs } from "@/lib/vendas-documentos/contrato"
import { validarRefs } from "@/lib/vendas-documentos/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST { pedidoId, documentos: DocRef[] } → link PRIVADO e temporário para baixar UM PDF com os
 * documentos pedidos (um documento = individual; vários = PDF único). O link só abre na mesma
 * sessão e loja, expira em minutos e não leva nome, CPF, IMEI nem telefone.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const gate = await resolveDocumentosApi(req, true)
  if (!gate.ok) return gate.response
  const body = await lerJson(req)
  const pedidoId = typeof body?.pedidoId === "string" ? body.pedidoId.trim() : ""
  const refs = parseDocRefs(body?.documentos)
  if (!pedidoId || !refs) return NextResponse.json({ ok: false, code: "VALIDACAO", error: "Informe a venda e os documentos." }, { status: 400, headers: NO_STORE })
  const v = await validarRefs(gate.ctx, pedidoId, refs)
  if (!v.ok) return falhaJson(v)
  const secret = segredoLinks()
  if (!secret) return NextResponse.json({ ok: false, code: "CONFIG", error: "Assinatura de links indisponível nesta implantação." }, { status: 503, headers: NO_STORE })
  const { token, expiraEm } = assinarLink({ s: gate.ctx.storeId, u: gate.userId, p: pedidoId, d: refs }, secret)
  const url = `/api/vendas/documentos/arquivo?${new URLSearchParams({ t: token, storeId: gate.ctx.storeId }).toString()}`
  return NextResponse.json({ ok: true, url, expiraEm: expiraEm.toISOString() }, { headers: NO_STORE })
}
