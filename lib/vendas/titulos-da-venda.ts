import "server-only"
import type { Prisma } from "@/generated/prisma"
import { travarTituloContaReceber, travarTitulosECarteirasParaEstornoReceber } from "@/lib/financeiro/services/contas-receber-service"
import { ehTituloDaVenda, titulosDaVendaWhere } from "@/lib/pdv/trocas/troca-recebimento"

type EscopoVenda = { storeId: string; pedidoId: string; contaReceberTituloId?: string | null }
type DbTitulos = Pick<Prisma.TransactionClient, "contaReceberTitulo" | "venda">

export class VinculoTituloVendaInvalido extends Error {
  readonly code = "vinculo_titulo_invalido"

  constructor() {
    super("O vínculo do título com a venda mudou, é compartilhado ou é ambíguo. Confira as parcelas no Financeiro.")
  }
}

function outroPedidoPossivel(titulo: { id: string; localKey: string | null }, pedidoId: string): string | null {
  if (!titulo.localKey || !ehTituloDaVenda(titulo, pedidoId, null)) return null
  const chave = titulo.localKey.slice("pdv-aprazo-".length)
  const outro = chave === pedidoId ? chave.replace(/-[0-9]+$/, "") : chave
  return outro && outro !== pedidoId ? outro : null
}

function temReferenciaContraria(payload: Prisma.JsonValue, pedidoId: string): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.vendas === undefined) return false
  if (!Array.isArray(payload.vendas)) return true
  return payload.vendas.some((ref) => {
    if (!ref || typeof ref !== "object" || Array.isArray(ref)) return true
    return (ref.saleId ?? ref.pedidoId) !== pedidoId
      || (ref.saleId != null && ref.pedidoId != null && ref.saleId !== ref.pedidoId)
  })
}

export async function consultarTitulosDaVenda(db: DbTitulos, venda: EscopoVenda, tituloId?: string) {
  const { storeId, pedidoId, contaReceberTituloId } = venda
  const candidatos = await db.contaReceberTitulo.findMany({
    where: { ...titulosDaVendaWhere(storeId, pedidoId, contaReceberTituloId), ...(tituloId ? { id: tituloId } : {}) },
    include: { vendas: { select: { storeId: true, pedidoId: true } } },
    orderBy: { id: "asc" },
  })

  // Uma chave legada pode ser a primeira parcela de um pedido e a chave
  // exata de outro. Sem FK exclusiva, a venda vizinha torna o vínculo ambíguo.
  const alternativas = new Map<string, string>()
  for (const titulo of candidatos) {
    if (titulo.vendas.length) continue
    const outro = outroPedidoPossivel(titulo, pedidoId)
    if (outro) alternativas.set(titulo.id, outro)
  }
  const vizinhos = alternativas.size ? await db.venda.findMany({
    where: { storeId, pedidoId: { in: [...new Set(alternativas.values())] } },
    select: { pedidoId: true },
  }) : []
  const pedidosVizinhos = new Set(vizinhos.map((vizinho) => vizinho.pedidoId))

  return candidatos.filter((titulo) => {
    const mesmaVenda = (ref: { storeId: string; pedidoId: string }) => ref.storeId === storeId && ref.pedidoId === pedidoId
    const vinculado = titulo.vendas.some(mesmaVenda)
    if (!vinculado && (titulo.vendas.length || !ehTituloDaVenda(titulo, pedidoId, null))) return false
    const alternativo = alternativas.get(titulo.id)
    if ((alternativo && pedidosVizinhos.has(alternativo))
      || titulo.vendas.some((ref) => !mesmaVenda(ref))
      || temReferenciaContraria(titulo.payload, pedidoId)) {
      throw new VinculoTituloVendaInvalido()
    }
    return true
  })
}

/** Revalida a pertença sob as mesmas travas que protegem o título de alterações financeiras. */
export async function travarTitulosDaVenda(
  tx: Prisma.TransactionClient,
  venda: EscopoVenda,
  { tituloId, compensar = false }: { tituloId?: string; compensar?: boolean } = {},
) {
  const candidatos = await consultarTitulosDaVenda(tx, venda, tituloId)
  if (!candidatos.length) return candidatos
  if (compensar) {
    await travarTitulosECarteirasParaEstornoReceber(tx, venda.storeId, candidatos.map((titulo) => titulo.id))
  } else {
    for (const titulo of candidatos) {
      if (!(await travarTituloContaReceber(tx, venda.storeId, { id: titulo.id }))) throw new VinculoTituloVendaInvalido()
    }
  }
  const atuais = await consultarTitulosDaVenda(tx, venda, tituloId)
  if (atuais.length !== candidatos.length || atuais.some((titulo, i) => titulo.id !== candidatos[i].id)) {
    throw new VinculoTituloVendaInvalido()
  }
  return atuais
}
