import { NextResponse } from "next/server"
import { requireModuleApi } from "@/lib/auth/module-access"
import { recusar } from "@/lib/marketing/estudio/porta-api"
import { salvarArte } from "@/lib/marketing/estudio/servidor"
import { ARTE_MAX_BYTES, MODELOS } from "@/lib/marketing/estudio/tipos"
import { storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Guarda a arte pronta: o arquivo em JPG e a ficha em JSON, no mesmo formulário. */
export async function POST(req: Request) {
  const moduleDenied = await requireModuleApi(req, "marketing")
  if (moduleDenied) return moduleDenied
  const storeId = storeIdFromAssistecRequestForWrite(req)
  if (!storeId) return recusar("Unidade obrigatória.", 400)
  if (Number(req.headers.get("content-length") ?? 0) > ARTE_MAX_BYTES + 20_000) return recusar("Arte grande demais.", 413)
  try {
    const form = await req.formData()
    const arquivo = form.get("arte")
    const ficha = JSON.parse(String(form.get("ficha") ?? "{}")) as Record<string, unknown>
    if (!(arquivo instanceof Blob) || arquivo.size > ARTE_MAX_BYTES) return recusar("Arte inválida.", 400)
    const tipo = ficha.itemTipo === "produto" || ficha.itemTipo === "servico" ? ficha.itemTipo : null
    const r = await salvarArte(storeId, new Uint8Array(await arquivo.arrayBuffer()), {
      titulo: String(ficha.titulo ?? "").trim(), legenda: String(ficha.legenda ?? "").trim(),
      formato: ficha.formato === "story" ? "story" : "feed",
      modelo: MODELOS.find((m) => m === ficha.modelo) ?? "cor",
      item: tipo && typeof ficha.itemId === "string" ? { tipo, id: ficha.itemId.slice(0, 120) } : null,
    })
    return r.ok ? NextResponse.json({ arte: r.value }, { status: 201 }) : recusar(r.message, 503)
  } catch { return recusar("Não foi possível guardar a arte agora. Você ainda pode baixar.", 500) }
}
