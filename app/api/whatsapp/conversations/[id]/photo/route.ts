import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { FOTO_ENVIO_MAX_BYTES } from "@/lib/cadastros/produto-ficha/foto-regras"
import { limparJpeg } from "@/lib/cadastros/produto-ficha/jpeg"
import { ForaDoPrazoError } from "@/lib/whatsapp/janela"
import { LEGENDA_MAX } from "@/lib/whatsapp/midia-mensagem"
import { guardWhatsAppApiWrite } from "@/lib/whatsapp/whatsapp-api-guard"
import { sendCloudApiPhotoAndRecord } from "@/lib/whatsapp/whatsapp-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const recusa = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status })

/** Envia ao cliente UMA foto que o navegador já reduziu (`foto`, JPG) com `legenda` opcional. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const moduleDenied = await requireModuleApi(req, "whatsapp")
  if (moduleDenied) return moduleDenied
  const guard = await guardWhatsAppApiWrite(req)
  if (!guard.ok) return guard.response

  // Folga de 64 KB para a legenda e as bordas do formulário.
  if (Number(req.headers.get("content-length") ?? 0) > FOTO_ENVIO_MAX_BYTES + 65_536) return recusa("Foto grande demais.", 413)
  const form = await req.formData().catch(() => null)
  const foto = form?.get("foto")
  const legenda = String(form?.get("legenda") ?? "").trim()
  if (!(foto instanceof Blob)) return recusa("Escolha uma foto.", 400)
  if (foto.size > FOTO_ENVIO_MAX_BYTES) return recusa("Foto grande demais.", 413)
  if (legenda.length > LEGENDA_MAX) return recusa(`A legenda passa de ${LEGENDA_MAX} letras.`, 400)
  // Confere que é JPG de verdade e tira os dados escondidos, como o lugar onde foi tirada.
  const limpa = limparJpeg(new Uint8Array(await foto.arrayBuffer()))
  if (!limpa) return recusa("Não consegui ler esta foto. Escolha outra.", 415)

  try {
    const { id } = await ctx.params
    const r = await sendCloudApiPhotoAndRecord(guard.storeId, id, { jpeg: limpa.bytes, caption: legenda })
    return NextResponse.json({ ok: true, messageId: r.message.id, wamid: r.wamid })
  } catch (e) {
    return recusa(e instanceof Error ? e.message : String(e), e instanceof ForaDoPrazoError ? 409 : 400)
  }
}
