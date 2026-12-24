/**
 * Fotos do produto: arquivo no R2 e registro em `product_media`. SERVER-ONLY.
 * Quem chama já autorizou a loja; aqui toda consulta continua presa ao `storeId`.
 */
import { randomUUID } from "node:crypto"
import { orderProdutoMedia } from "@/lib/catalog/produto-media"
import { prisma } from "@/lib/prisma"
import { FOTOS_MAX, FOTOS_NAO_LIGADAS, type FotoSalva } from "./foto-regras"
import { apagarFoto, chaveDaFoto, chaveDaUrl, gravarFoto, lerFotosConfig } from "./fotos-storage"
import { limparJpeg } from "./jpeg"

export type FotosResultado = { ok: true; fotos: FotoSalva[] } | { ok: false; status: number; message: string }

const NAO_ENCONTRADO = { ok: false as const, status: 404, message: "Produto não encontrado nesta loja." }
const LIMITE = { ok: false as const, status: 409, message: `Cada produto aceita até ${FOTOS_MAX} fotos.` }
const FALHOU = { ok: false as const, status: 502, message: "Não foi possível guardar a foto agora. Tente de novo." }

type Leitor = Pick<typeof prisma, "productMedia">

/** Ordem única do sistema (capa primeiro); a primeira é a capa mesmo sem marcação. */
export async function listarFotos(storeId: string, productId: string, db: Leitor = prisma): Promise<FotoSalva[]> {
  const linhas = await db.productMedia.findMany({
    where: { storeId, productId },
    select: { id: true, url: true, isPrimary: true, type: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  })
  return (orderProdutoMedia(linhas) as typeof linhas).map((f, i) => ({ id: f.id, url: f.url, capa: i === 0 }))
}

/** Trava o produto da loja: duas gravações ao mesmo tempo não passam do limite nem criam duas capas. */
async function travarProduto(tx: Pick<typeof prisma, "$queryRaw">, storeId: string, productId: string): Promise<boolean> {
  const linhas = await tx.$queryRaw<unknown[]>`SELECT "id" FROM "estoque_produtos" WHERE "id" = ${productId} AND "storeId" = ${storeId} FOR UPDATE`
  return linhas.length > 0
}

export async function adicionarFoto(storeId: string, productId: string, arquivo: Uint8Array): Promise<FotosResultado> {
  const config = lerFotosConfig()
  if (!config) return { ok: false, status: 503, message: FOTOS_NAO_LIGADAS }
  const jpeg = limparJpeg(arquivo)
  if (!jpeg) return { ok: false, status: 415, message: "Esta foto não pôde ser lida. Tire outra ou escolha um arquivo JPG, PNG ou WebP." }

  // Conferir antes de enviar evita arquivo órfão nos casos comuns.
  const produto = await prisma.produto.findFirst({ where: { id: productId, storeId }, select: { id: true } })
  if (!produto) return NAO_ENCONTRADO
  if ((await prisma.productMedia.count({ where: { storeId, productId } })) >= FOTOS_MAX) return LIMITE

  const chave = chaveDaFoto(storeId, productId, randomUUID())
  let url: string
  try { url = await gravarFoto(config, chave, jpeg.bytes) } catch { return FALHOU }

  let resultado: FotosResultado
  try {
    resultado = await prisma.$transaction(async (tx): Promise<FotosResultado> => {
      if (!(await travarProduto(tx, storeId, productId))) return NAO_ENCONTRADO
      const existentes = await tx.productMedia.count({ where: { storeId, productId } })
      if (existentes >= FOTOS_MAX) return LIMITE
      await tx.productMedia.create({ data: { storeId, productId, url, type: "image", source: "manual", isPrimary: existentes === 0 } })
      return { ok: true, fotos: await listarFotos(storeId, productId, tx) }
    })
  } catch { resultado = FALHOU }
  if (!resultado.ok) await apagarFoto(config, chave).catch(() => undefined)
  return resultado
}

export async function removerFoto(storeId: string, productId: string, fotoId: string): Promise<FotosResultado> {
  const removida = await prisma.$transaction(async (tx) => {
    if (!(await travarProduto(tx, storeId, productId))) return null
    const foto = await tx.productMedia.findFirst({ where: { id: fotoId, storeId, productId }, select: { url: true, isPrimary: true } })
    if (foto) {
      await tx.productMedia.deleteMany({ where: { id: fotoId, storeId, productId } })
      const [proxima] = foto.isPrimary ? await listarFotos(storeId, productId, tx) : []
      if (proxima) await tx.productMedia.updateMany({ where: { id: proxima.id, storeId, productId }, data: { isPrimary: true } })
    }
    return { url: foto?.url ?? null, fotos: await listarFotos(storeId, productId, tx) }
  })
  if (!removida) return NAO_ENCONTRADO
  const config = lerFotosConfig()
  const chave = config && removida.url ? chaveDaUrl(removida.url, storeId, config) : null
  if (config && chave) await apagarFoto(config, chave).catch(() => undefined)
  return { ok: true, fotos: removida.fotos }
}

export async function definirCapa(storeId: string, productId: string, fotoId: string): Promise<FotosResultado> {
  return prisma.$transaction(async (tx): Promise<FotosResultado> => {
    if (!(await travarProduto(tx, storeId, productId))) return NAO_ENCONTRADO
    const foto = await tx.productMedia.findFirst({ where: { id: fotoId, storeId, productId }, select: { id: true } })
    if (!foto) return { ok: false, status: 404, message: "Esta foto não existe mais." }
    await tx.productMedia.updateMany({ where: { storeId, productId, id: { not: fotoId } }, data: { isPrimary: false } })
    await tx.productMedia.updateMany({ where: { storeId, productId, id: fotoId }, data: { isPrimary: true } })
    return { ok: true, fotos: await listarFotos(storeId, productId, tx) }
  })
}
