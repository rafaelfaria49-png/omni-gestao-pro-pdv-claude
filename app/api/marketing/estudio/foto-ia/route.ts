import { after, NextResponse } from "next/server"
import { requireModuleApi } from "@/lib/auth/module-access"
import { FOTO_ENVIO_MAX_BYTES } from "@/lib/cadastros/produto-ficha/foto-regras"
import { limparJpeg } from "@/lib/cadastros/produto-ficha/jpeg"
import { fazerFotoIa, reservarFotoIa, situacaoFotoIa, type PedidoFotoIa } from "@/lib/marketing/estudio/foto-ia"
import { lerCorpo, recusar } from "@/lib/marketing/estudio/porta-api"
import { abrirItem } from "@/lib/marketing/estudio/servidor"
import { requireAdmin } from "@/lib/require-admin"
import { storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

/** Corpo: a foto em JPG. Query: modo, tipo, id, nome (só no anúncio livre) e cenario. Responde na hora com o número do pedido. */
export async function POST(req: Request) {
  const moduleDenied = await requireModuleApi(req, "marketing")
  if (moduleDenied) return moduleDenied
  const storeId = storeIdFromAssistecRequestForWrite(req)
  if (!storeId) return recusar("Unidade obrigatória.", 400)
  // Gasta a conta de IA da loja: mesma regra das imagens que já existiam no Marketing.
  const dono = await requireAdmin()
  if (!dono.ok) return recusar("Só o dono da loja pode usar a foto com IA.", 403)

  const busca = new URL(req.url).searchParams
  const modo = busca.get("modo") === "cenario" ? "cenario" : busca.get("modo") === "recorte" ? "recorte" : null
  const tipo = busca.get("tipo")
  if (!modo || (tipo !== "produto" && tipo !== "servico" && tipo !== "assunto")) return recusar("Pedido inválido.", 400)

  try {
    const bytes = await lerCorpo(req, FOTO_ENVIO_MAX_BYTES)
    const foto = bytes && limparJpeg(bytes)
    if (!foto) return recusar("Esta foto não pôde ser lida. Escolha outra.", 415)
    const item = tipo === "assunto" ? null : await abrirItem(storeId, tipo, busca.get("id")?.trim() ?? "")
    if (tipo !== "assunto" && !item) return recusar("Este item não está mais no cadastro.", 404)
    const pedido: PedidoFotoIa = {
      storeId, modo, foto, itemId: item?.id ?? "", nome: item?.nome ?? (busca.get("nome") ?? "").slice(0, 120),
      cenario: (busca.get("cenario") ?? "").slice(0, 160),
    }
    const vaga = await reservarFotoIa(pedido)
    if (!vaga.ok) return recusar(vaga.message, 409)
    after(() => fazerFotoIa(vaga.value, pedido))
    return NextResponse.json({ pedido: vaga.value }, { status: 202 })
  } catch { return recusar("Não foi possível pedir a foto agora. Nada foi cobrado.", 500) }
}

export async function GET(req: Request) {
  const moduleDenied = await requireModuleApi(req, "marketing")
  if (moduleDenied) return moduleDenied
  const storeId = storeIdFromAssistecRequestForWrite(req)
  if (!storeId) return recusar("Unidade obrigatória.", 400)
  const id = new URL(req.url).searchParams.get("pedido")?.trim().slice(0, 120)
  if (!id) return recusar("Pedido inválido.", 400)
  try {
    return NextResponse.json(await situacaoFotoIa(storeId, id), { headers: { "Cache-Control": "no-store" } })
  } catch { return recusar("Não foi possível ver o andamento agora.", 500) }
}
