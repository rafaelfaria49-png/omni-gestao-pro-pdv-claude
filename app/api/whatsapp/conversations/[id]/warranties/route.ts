import { auth } from "@/auth"
import { requireModuleApi } from "@/lib/auth/module-access"
import { canReadClientRegister } from "@/lib/cadastros/client-privacy"
import { NextResponse } from "next/server"
import { garantiasDaConversa } from "@/lib/whatsapp/garantias-cliente"
import { guardWhatsAppApiRead } from "@/lib/whatsapp/whatsapp-api-guard"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const json = (dados: object, status = 200) => NextResponse.json(dados, { status, headers: { "Cache-Control": "private, no-store" } })

/** Garantia de cada OS do cliente ligado à conversa. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const moduleDenied = await requireModuleApi(req, "whatsapp")
  if (moduleDenied) return moduleDenied
  const guard = await guardWhatsAppApiRead(req)
  if (!guard.ok) return guard.response

  try {
    // Mesma regra da ficha do cliente: quem não vê as OS dele também não vê a garantia.
    if (!canReadClientRegister(await auth(), guard.storeId)) return json({ ok: true, garantias: [] })
    const { id } = await ctx.params
    return json({ ok: true, garantias: await garantiasDaConversa(guard.storeId, id) })
  } catch (e) {
    console.error("[whatsapp/warranties]", e instanceof Error ? e.name : "erro")
    return json({ ok: false, error: "Não consegui ler a garantia agora." }, 503)
  }
}
