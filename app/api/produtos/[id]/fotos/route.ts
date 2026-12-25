import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { requireCadastrosHubApi } from "@/lib/cadastros/hub-api-gate"
import { FOTO_ENVIO_MAX_BYTES } from "@/lib/cadastros/produto-ficha/foto-regras"
import { adicionarFoto } from "@/lib/cadastros/produto-ficha/fotos-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const GRANDE = { error: "Foto grande demais. Escolha outra menor." }

/** Recebe UMA foto já reduzida (corpo `image/jpeg`). O limite de corpo das Server Actions é 1 MB. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const moduleDenied = await requireModuleApi(req, "catalog")
  if (moduleDenied) return moduleDenied

  const gate = await requireCadastrosHubApi(req, "write")
  if (!gate.ok) return gate.response

  const { id } = await context.params
  if (!id?.trim()) return NextResponse.json({ error: "ID inválido" }, { status: 400 })
  if ((req.headers.get("content-type") ?? "").split(";")[0].trim() !== "image/jpeg") {
    return NextResponse.json({ error: "Envie a foto em JPG." }, { status: 415 })
  }
  if (Number(req.headers.get("content-length") ?? 0) > FOTO_ENVIO_MAX_BYTES) return NextResponse.json(GRANDE, { status: 413 })

  try {
    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.length > FOTO_ENVIO_MAX_BYTES) return NextResponse.json(GRANDE, { status: 413 })
    const resultado = await adicionarFoto(gate.storeId, id.trim(), bytes)
    if (!resultado.ok) return NextResponse.json({ error: resultado.message }, { status: resultado.status })
    return NextResponse.json({ ok: true, fotos: resultado.fotos })
  } catch {
    return NextResponse.json({ error: "Não foi possível guardar a foto agora. Tente de novo." }, { status: 500 })
  }
}
