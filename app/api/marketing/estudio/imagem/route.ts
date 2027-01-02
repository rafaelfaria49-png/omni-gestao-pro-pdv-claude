import { NextResponse } from "next/server"
import { requireModuleApi } from "@/lib/auth/module-access"
import { lerFotosConfig } from "@/lib/cadastros/produto-ficha/fotos-storage"
import { recusar } from "@/lib/marketing/estudio/porta-api"
import { carregarMarca } from "@/lib/marketing/estudio/servidor"
import { prisma } from "@/lib/prisma"
import { storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX = 12 * 1024 * 1024

async function enderecoDaImagem(storeId: string, origem: string | null, id: string): Promise<string | null> {
  if (origem === "logo") return (await carregarMarca(storeId)).marca.logoUrl || null
  if (!id) return null
  if (origem === "cadastro") return (await prisma.productMedia.findFirst({ where: { id, storeId }, select: { url: true } }))?.url ?? null
  if (origem === "recorte" || origem === "cenario") {
    const job = await prisma.marketingMediaJob.findFirst({ where: { id, storeId }, select: { meta: true } })
    const url = (job?.meta as { imageUrl?: unknown } | null)?.imageUrl
    return typeof url === "string" ? url : null
  }
  return null
}

/**
 * Entrega a foto pelo mesmo endereço do sistema: sem isso o navegador deixa ver, mas não deixa
 * baixar a arte pronta. Só busca no nosso bucket; link de outro site nunca é aberto pelo servidor.
 */
export async function GET(req: Request) {
  const moduleDenied = await requireModuleApi(req, "marketing")
  if (moduleDenied) return moduleDenied
  const storeId = storeIdFromAssistecRequestForWrite(req)
  if (!storeId) return recusar("Unidade obrigatória.", 400)
  const busca = new URL(req.url).searchParams
  const url = await enderecoDaImagem(storeId, busca.get("origem"), busca.get("id")?.trim().slice(0, 120) ?? "")
  if (!url) return recusar("Foto não encontrada.", 404)

  // Cadastros antigos guardam a foto dentro do próprio registro.
  const embutida = /^data:(image\/(?:jpeg|png|webp));base64,([\w+/=]+)$/.exec(url)
  if (embutida) return resposta(Buffer.from(embutida[2], "base64"), embutida[1])

  const config = lerFotosConfig()
  if (!config || !url.startsWith(`${config.publicBaseUrl}/`)) {
    return recusar("Esta foto está em outro site. Tire uma foto nova ou escolha do aparelho.", 422)
  }
  try {
    const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) })
    const tipo = r.headers.get("content-type")?.split(";")[0].trim() ?? ""
    if (!r.ok || !/^image\/(?:jpeg|png|webp)$/.test(tipo) || Number(r.headers.get("content-length") ?? 0) > MAX) return recusar("Foto não encontrada.", 404)
    const bytes = await r.arrayBuffer()
    return bytes.byteLength > MAX ? recusar("Foto grande demais.", 413) : resposta(bytes, tipo)
  } catch { return recusar("Não foi possível abrir a foto agora.", 502) }
}

const resposta = (corpo: ArrayBuffer | Buffer, tipo: string) => new NextResponse(corpo as BodyInit, {
  headers: { "Content-Type": tipo, "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff" },
})
