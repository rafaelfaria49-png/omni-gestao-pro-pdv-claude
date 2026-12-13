/**
 * Cenário C da venda retroativa (ADR-0026): candidatos a "pagamento já registrado" — entradas
 * financeiras da loja que ainda não pertencem a uma venda/título nem a outro vínculo comercial.
 *
 * O filtro espelha a recusa do motor (`vincularPagamentoExistenteTx`): só `tipo = entrada`, nunca
 * `origem = venda`, e `referenciaId` preenchido só é aceito quando a origem é `manual`. Entradas já
 * ligadas a uma regularização (`caixa_regularizacoes.origemPagamentoId`) saem da lista. O motor
 * continua sendo a autoridade (FOR UPDATE + índice único) — esta lista só ajuda a escolher.
 */
import type { prisma as prismaClient } from "@/lib/prisma"
import { leituraEmpresaWhere } from "@/lib/gastos/read-scope"

export const PAGAMENTOS_EXISTENTES_DIAS = 60
export const PAGAMENTOS_EXISTENTES_MAX = 50

export type PagamentoExistenteView = {
  id: string
  descricao: string
  valor: number
  createdAt: string
  carteira: string | null
}

type MovLike = {
  id: string
  tipo: string
  origem: string
  referenciaId: string | null
  descricao: string
  valor: number
  createdAt: Date
  carteira?: { nome: string } | null
}

/** Mesma regra do motor para "entrada que pode ser vinculada". Puro. */
export function movimentacaoVinculavel(m: Pick<MovLike, "tipo" | "origem" | "referenciaId" | "valor">): boolean {
  if (m.tipo !== "entrada") return false
  // Allowlist (mesma regra do motor): só recebimento manual avulso, sem referência.
  if (m.origem !== "manual" || m.referenciaId) return false
  return Number.isFinite(m.valor) && m.valor > 0
}

/** Filtra, remove já vinculadas, ordena (mais recente primeiro) e limita. Puro. */
export function filtrarPagamentosExistentes(
  movs: readonly MovLike[],
  jaVinculados: ReadonlySet<string>,
  max = PAGAMENTOS_EXISTENTES_MAX,
): PagamentoExistenteView[] {
  return movs
    .filter((m) => movimentacaoVinculavel(m) && !jaVinculados.has(m.id))
    .slice()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, max)
    .map((m) => ({
      id: m.id,
      descricao: m.descricao,
      valor: m.valor,
      createdAt: m.createdAt.toISOString(),
      carteira: m.carteira?.nome ?? null,
    }))
}

export async function listarPagamentosExistentes(
  db: typeof prismaClient,
  storeId: string,
  agora: Date = new Date(),
): Promise<PagamentoExistenteView[]> {
  const desde = new Date(agora.getTime() - PAGAMENTOS_EXISTENTES_DIAS * 24 * 60 * 60 * 1000)
  const movs = await db.movimentacaoFinanceira.findMany({
    where: leituraEmpresaWhere(storeId, {
      tipo: "entrada",
      origem: "manual",
      referenciaId: null,
      createdAt: { gte: desde },
    }),
    orderBy: { createdAt: "desc" },
    // Folga para as já vinculadas, removidas depois.
    take: PAGAMENTOS_EXISTENTES_MAX * 4,
    select: {
      id: true, tipo: true, origem: true, referenciaId: true, descricao: true, valor: true, createdAt: true,
      carteira: { select: { nome: true } },
    },
  })
  if (movs.length === 0) return []
  const vinculos = await db.caixaRegularizacao.findMany({
    where: { storeId, origemPagamentoTipo: "movimentacao_financeira", origemPagamentoId: { in: movs.map((m) => m.id) } },
    select: { origemPagamentoId: true },
  })
  const ja = new Set(vinculos.map((v) => v.origemPagamentoId).filter((id): id is string => !!id))
  return filtrarPagamentosExistentes(movs, ja)
}
