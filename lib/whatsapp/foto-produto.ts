/** WhatsApp HUB · foto de capa, nome e preço de um produto, lidos do cadastro da loja. Só no servidor. */
import { listarFotos } from "@/lib/cadastros/produto-ficha/fotos-service"
import { prisma } from "@/lib/prisma"

export async function fotoDoProduto(storeId: string, productId: string): Promise<{ ok: true; link: string; legenda: string } | { ok: false; error: string }> {
  const produto = await prisma.produto.findFirst({
    where: { id: productId, storeId, active: true },
    select: { id: true, name: true, price: true },
  })
  if (!produto) return { ok: false, error: "Produto não encontrado nesta loja." }
  const capa = (await listarFotos(storeId, produto.id))[0]
  if (!capa || !/^https:\/\//.test(capa.url)) return { ok: false, error: "Este produto não tem foto para enviar." }
  const preco = produto.price > 0 ? `\n${produto.price.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}` : ""
  return { ok: true, link: capa.url, legenda: `${produto.name}${preco}` }
}
