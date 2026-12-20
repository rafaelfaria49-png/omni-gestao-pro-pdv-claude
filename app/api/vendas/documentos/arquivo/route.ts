import { NextResponse } from "next/server"
import { NO_STORE, resolveDocumentosApi, segredoLinks } from "@/lib/vendas-documentos/api-gate"
import { verificarLink } from "@/lib/vendas-documentos/contrato"
import { gerarPdf, validarRefs } from "@/lib/vendas-documentos/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const texto = (msg: string, status: number) =>
  new NextResponse(msg, { status, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } })

/**
 * GET ?t=… → o PDF, gerado na hora a partir dos snapshots (nada fica gravado em disco). Exige a
 * MESMA sessão e loja que pediram o link e um token válido e não expirado.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const gate = await resolveDocumentosApi(req, false)
  if (!gate.ok) return gate.response
  const v = verificarLink(new URL(req.url).searchParams.get("t") ?? "", segredoLinks())
  if (!v.ok) return texto(v.motivo === "EXPIRADO" ? "Link expirado. Gere o PDF novamente na central de documentos." : "Link inválido.", v.motivo === "EXPIRADO" ? 410 : 403)
  const p = v.payload
  if (p.s !== gate.ctx.storeId || p.u !== gate.userId) return texto("Este link pertence a outra sessão ou loja.", 403)
  const ok = await validarRefs(gate.ctx, p.p, p.d)
  if (!ok.ok) return texto(ok.message, ok.status)
  const pdf = await gerarPdf(gate.ctx, p.p, p.d)
  if (!pdf.ok) return texto(pdf.message, pdf.status)
  return new NextResponse(Buffer.from(pdf.bytes), {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${pdf.arquivo}"`,
      "Referrer-Policy": "no-referrer",
    },
  })
}
