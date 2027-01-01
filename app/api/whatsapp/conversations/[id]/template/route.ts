import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { enviarModelo, ModeloError } from "@/lib/whatsapp/modelos-servico"
import { guardWhatsAppApiWrite } from "@/lib/whatsapp/whatsapp-api-guard"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/** Envia um modelo aprovado nesta conversa: `{ nome, idioma, valores }`. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireModuleApi(req, "whatsapp")
  if (denied) return denied
  const guard = await guardWhatsAppApiWrite(req)
  if (!guard.ok) return guard.response
  const o = (await req.json().catch(() => null)) as { nome?: unknown; idioma?: unknown; valores?: unknown } | null
  if (typeof o?.nome !== "string" || typeof o.idioma !== "string") return NextResponse.json({ ok: false, error: "Escolha um modelo." }, { status: 400 })
  try {
    const { id } = await ctx.params
    const r = await enviarModelo(guard.storeId, id, { nome: o.nome, idioma: o.idioma, valores: Array.isArray(o.valores) ? o.valores.map(String) : [] })
    return NextResponse.json({ ok: true, messageId: r.message.id, wamid: r.wamid, texto: r.message.body })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: e instanceof ModeloError ? 409 : 400 })
  }
}
