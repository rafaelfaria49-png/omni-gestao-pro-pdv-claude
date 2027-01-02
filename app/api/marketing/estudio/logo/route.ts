import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"
import { requireModuleApi } from "@/lib/auth/module-access"
import { gravarFoto, lerFotosConfig } from "@/lib/cadastros/produto-ficha/fotos-storage"
import { lerCorpo, recusar } from "@/lib/marketing/estudio/porta-api"
import { FOTOS_DESLIGADAS, pastaDaLoja } from "@/lib/marketing/estudio/servidor"
import { LOGO_MAX_BYTES } from "@/lib/marketing/estudio/tipos"
import { storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Recebe o logo já redesenhado em PNG pela tela (guarda a transparência). Só vale depois de salvar a marca. */
export async function POST(req: Request) {
  const moduleDenied = await requireModuleApi(req, "marketing")
  if (moduleDenied) return moduleDenied
  const storeId = storeIdFromAssistecRequestForWrite(req)
  if (!storeId) return recusar("Unidade obrigatória.", 400)
  const config = lerFotosConfig()
  if (!config) return recusar(FOTOS_DESLIGADAS, 503)
  try {
    const bytes = await lerCorpo(req, LOGO_MAX_BYTES)
    if (!bytes || !PNG.every((b, i) => bytes[i] === b)) return recusar("Este logo não pôde ser lido. Escolha um arquivo PNG ou JPG.", 415)
    const logoUrl = await gravarFoto(config, `${pastaDaLoja(storeId)}logo/${randomUUID()}.png`, bytes, "image/png")
    return NextResponse.json({ logoUrl }, { status: 201 })
  } catch { return recusar("Não foi possível guardar o logo agora.", 500) }
}
