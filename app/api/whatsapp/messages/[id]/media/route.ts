import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { criarDownloaderMidiaMeta } from "@/lib/gestor-money-assistente/multimodal/midia-seguranca"
import { prisma } from "@/lib/prisma"
import { lerMidia } from "@/lib/whatsapp/midia-mensagem"
import { resolveStoreWhatsAppCredentials } from "@/lib/whatsapp/store-credentials"
import { guardWhatsAppApiRead } from "@/lib/whatsapp/whatsapp-api-guard"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/** `final` = tentar de novo não resolve; a tela não oferece o botão. */
const falha = (error: string, status: number, final: boolean) =>
  NextResponse.json({ ok: false, error, final }, { status, headers: { "Cache-Control": "no-store" } })

/**
 * Foto, figurinha ou áudio de uma mensagem da loja, buscado na Meta na hora.
 * O token fica no servidor e o conteúdo é conferido pelos bytes, não pelo tipo declarado.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const moduleDenied = await requireModuleApi(req, "whatsapp")
  if (moduleDenied) return moduleDenied
  const guard = await guardWhatsAppApiRead(req)
  if (!guard.ok) return guard.response

  try {
    const { id } = await ctx.params
    const mensagem = await prisma.whatsAppMessage.findFirst({
      where: { id, storeId: guard.storeId },
      select: { messageType: true, payload: true },
    })
    const midia = mensagem && lerMidia(mensagem)
    if (!midia?.id) return falha("Este arquivo só está no WhatsApp do celular.", 404, true)
    if (midia.vencida) return falha("O WhatsApp já apagou este arquivo daqui. Veja no celular.", 410, true)

    const credenciais = await resolveStoreWhatsAppCredentials(guard.storeId)
    if (!credenciais) return falha("Não dá para abrir agora: o WhatsApp desta loja não está conectado.", 409, true)

    const r = await criarDownloaderMidiaMeta().baixar({
      mediaId: midia.id,
      tipoEsperado: midia.tipo === "audio" ? "AUDIO" : "DOCUMENTO",
      credenciais,
      signal: req.signal,
    })
    if (!r.ok) {
      console.warn("[whatsapp/media]", r.codigo)
      return r.transitorio
        ? falha("O WhatsApp demorou para responder.", 503, false)
        : falha("Não consegui abrir este arquivo. Veja no WhatsApp do celular.", 502, true)
    }
    if (!r.midia.mimeReal.startsWith(midia.tipo === "audio" ? "audio/" : "image/")) {
      return falha("Não consegui abrir este arquivo. Veja no WhatsApp do celular.", 502, true)
    }
    return new Response(new Uint8Array(r.midia.bytes), {
      headers: {
        "Content-Type": r.midia.mimeReal,
        "Content-Length": String(r.midia.tamanhoBytes),
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    })
  } catch (e) {
    console.error("[whatsapp/media]", e instanceof Error ? e.name : "erro")
    return falha("Não consegui abrir este arquivo agora.", 500, false)
  }
}
