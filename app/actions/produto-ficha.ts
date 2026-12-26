"use server"
import { requireModuleAction } from "@/lib/auth/module-access"

/**
 * Apoio da ficha de produto (Cadastros HUB): conferir código e SKU antes de preencher,
 * organizar fotos e rascunhar a descrição. Salvar o produto continua em `upsertProduto`.
 */
import { requireCadastrosActionAccess } from "@/lib/cadastros/cadastros-action-access"
import {
  candidatosDoCodigo,
  normalizarCodigoDigitado,
  type ConferenciaProduto,
  type ProdutoExistenteResumo,
} from "@/lib/cadastros/produto-ficha/conferencia"
import { escreverDescricao, type DadosDescricao } from "@/lib/cadastros/produto-ficha/descricao-ia"
import { montarFornecedores, unirTags, type FornecedorOpcao } from "@/lib/cadastros/produto-ficha/escolhas"
import type { FotoSalva } from "@/lib/cadastros/produto-ficha/foto-regras"
import { definirCapa, listarFotos, removerFoto, type FotosResultado } from "@/lib/cadastros/produto-ficha/fotos-service"
import { lerFotosConfig } from "@/lib/cadastros/produto-ficha/fotos-storage"
import { pickPrimaryImage } from "@/lib/catalog/produto-media"
import { prisma } from "@/lib/prisma"
import { resolveLlmEnv } from "@/lib/resolve-llm-env"

const texto = (value: unknown) => (typeof value === "string" ? value : "")

export async function conferirProdutoExistente(
  storeId: string,
  input: { codigo?: string; sku?: string; ignorarId?: string },
): Promise<ConferenciaProduto> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId
  const codigos = candidatosDoCodigo(texto(input?.codigo))
  const sku = normalizarCodigoDigitado(texto(input?.sku))
  const ignorarId = texto(input?.ignorarId).trim()

  const buscar = async (where: { barcode: { in: string[] } } | { sku: string }): Promise<ProdutoExistenteResumo | null> => {
    const p = await prisma.produto.findFirst({
      where: { storeId, ...(ignorarId ? { id: { not: ignorarId } } : {}), ...where },
      select: {
        id: true, name: true, sku: true, barcode: true, stock: true, price: true, active: true,
        media: { select: { url: true, isPrimary: true, type: true, createdAt: true } },
      },
    })
    if (!p) return null
    return { id: p.id, nome: p.name, sku: p.sku, barras: p.barcode, estoque: p.stock, preco: p.price, ativo: p.active, foto: pickPrimaryImage(p.media) }
  }
  try {
    const [porCodigo, porSku] = await Promise.all([
      codigos.length ? buscar({ barcode: { in: codigos } }) : null,
      sku ? buscar({ sku }) : null,
    ])
    return { ok: true, porCodigo, porSku }
  } catch {
    return { ok: false, message: "Não foi possível conferir o código agora. Ele será conferido de novo ao salvar." }
  }
}

/** `fornecedores` ausente = a leitura falhou; a ficha avisa em vez de mostrar uma lista vazia. */
export type ApoioFicha = { fotosLigadas: boolean; iaLigada: boolean; fotos: FotoSalva[]; fotosErro?: boolean; fornecedores?: FornecedorOpcao[]; tags?: string[] }

async function lerFornecedores(storeId: string): Promise<{ fornecedores?: FornecedorOpcao[] }> {
  try {
    const [cadastro, uso] = await Promise.all([
      prisma.fornecedor.findMany({ where: { storeId }, select: { name: true, document: true, active: true }, take: 2000 }),
      prisma.produto.groupBy({ by: ["supplierName"], where: { storeId, supplierName: { not: "" } }, _count: { _all: true } }),
    ])
    return { fornecedores: montarFornecedores(cadastro, uso.map((u) => ({ nome: u.supplierName, total: u._count._all }))) }
  } catch { return {} }
}

/** Tags em uso nos produtos + "Tags globais" de Categorias e marcas. */
async function lerTagsDaLoja(storeId: string): Promise<{ tags?: string[] }> {
  try {
    const [usadas, globais] = await Promise.all([
      prisma.$queryRaw<Array<{ tag: string }>>`
        SELECT t.valor AS "tag" FROM "estoque_produtos" p
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(p."metadata" -> 'atributos' -> 'tags') = 'array' THEN p."metadata" -> 'atributos' -> 'tags' ELSE '[]'::jsonb END) AS t(valor)
        WHERE p."storeId" = ${storeId} AND btrim(t.valor) <> ''
        GROUP BY 1 ORDER BY count(*) DESC LIMIT 60`,
      prisma.categoriaCadastro.findMany({ where: { storeId, type: "geral", active: true }, select: { name: true }, take: 200 }),
    ])
    return { tags: unirTags(globais.map((g) => g.name), usadas.map((u) => u.tag)) }
  } catch { return {} }
}

export async function carregarApoioFicha(storeId: string, produtoId?: string): Promise<ApoioFicha> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId
  const id = texto(produtoId).trim()
  const lerFotos = async (): Promise<Pick<ApoioFicha, "fotos" | "fotosErro">> => {
    if (!id) return { fotos: [] }
    try { return { fotos: await listarFotos(storeId, id) } } catch { return { fotos: [], fotosErro: true } }
  }
  const [fotos, fornecedores, tags] = await Promise.all([lerFotos(), lerFornecedores(storeId), lerTagsDaLoja(storeId)])
  return { fotosLigadas: lerFotosConfig() !== null, iaLigada: resolveLlmEnv().ok, ...fotos, ...fornecedores, ...tags }
}

const FOTO_FALHOU: FotosResultado = { ok: false, status: 500, message: "Não foi possível alterar as fotos agora. Tente de novo." }

export async function removerFotoProduto(storeId: string, produtoId: string, fotoId: string): Promise<FotosResultado> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId
  try { return await removerFoto(storeId, texto(produtoId), texto(fotoId)) } catch { return FOTO_FALHOU }
}

export async function definirCapaProduto(storeId: string, produtoId: string, fotoId: string): Promise<FotosResultado> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId
  try { return await definirCapa(storeId, texto(produtoId), texto(fotoId)) } catch { return FOTO_FALHOU }
}

export async function escreverDescricaoProduto(
  storeId: string,
  dados: DadosDescricao,
): Promise<{ ok: true; descricao: string } | { ok: false; message: string }> {
  await requireModuleAction(storeId, "catalog")

  await requireCadastrosActionAccess(storeId, "hub")
  if (texto(dados?.nome).trim().length < 3) return { ok: false, message: "Informe o nome do produto antes de pedir a descrição." }
  if (!resolveLlmEnv().ok) return { ok: false, message: "A IA ainda não está ligada neste servidor. Escreva a descrição à mão." }
  try {
    const descricao = await escreverDescricao(dados)
    if (descricao) return { ok: true, descricao }
  } catch { /* detalhe do provedor não vai para a tela */ }
  return { ok: false, message: "A IA não conseguiu escrever agora. Tente de novo ou escreva à mão." }
}
