/**
 * Ajuste retroativo AUDITADO de caixa (ADR-0026 · revisão P2-4). Roda DENTRO da transação do motor
 * de venda, só quando o servidor validou `payload.comercial.retroativa`.
 *
 * Cenário B (regularização): a venda e o pagamento ocorreram na data efetiva, numa sessão já
 * FECHADA. O fechamento original (SessaoCaixa.payload, contagem, operador, data, total encerrado)
 * NUNCA é alterado: grava-se um evento por forma de pagamento à vista, ligado à sessão original.
 *
 * Cenário C (pagamento existente): o pagamento JÁ está registrado como entrada financeira. O motor
 * NÃO cria outra entrada nem exige o caixa de hoje; a entrada existente é travada (`FOR UPDATE`),
 * conferida (loja, tipo, valor, sem venda vinculada) e ligada por um vínculo único por loja.
 */
import type { Prisma } from "@/generated/prisma"
import { reaisLegadoParaCentavos } from "@/lib/comercial/custos/money"

export class RegularizacaoCaixaError extends Error {
  readonly saleErrorCode: string
  constructor(code: string, message: string) {
    super(message)
    this.name = "RegularizacaoCaixaError"
    this.saleErrorCode = code
  }
}

export type RetroativaParaCaixa = {
  modo: string
  dataEfetivaVenda: string
  justificativa: string
  operador: string
  sessaoOriginalId?: string
  pagamentoExistente?: { tipo: "movimentacao_financeira"; id: string }
}

/** Formas que entram no caixa (a prazo/carnê viram título; vale abate crédito). */
const FORMAS_CAIXA = ["dinheiro", "pix", "cartaoDebito", "cartaoCredito"] as const

export async function registrarRegularizacaoSessaoTx(
  tx: Prisma.TransactionClient,
  args: { storeId: string; vendaId: string; pedidoId: string; sessaoId: string; paymentBreakdown: Record<string, unknown> | null | undefined; retroativa: RetroativaParaCaixa },
): Promise<number> {
  const pb = args.paymentBreakdown ?? {}
  const linhas = FORMAS_CAIXA
    .map((forma) => ({ forma, centavos: reaisLegadoParaCentavos(Number(pb[forma] ?? 0)) }))
    .filter((l) => l.centavos > 0)
  if (linhas.length === 0) return 0
  const r = await tx.caixaRegularizacao.createMany({
    data: linhas.map((l) => ({
      storeId: args.storeId,
      tipo: "venda_retroativa_sessao_fechada",
      sessaoId: args.sessaoId,
      vendaId: args.vendaId,
      pedidoId: args.pedidoId,
      formaPagamento: l.forma,
      valorCentavos: l.centavos,
      dataEfetiva: args.retroativa.dataEfetivaVenda,
      operador: args.retroativa.operador,
      justificativa: args.retroativa.justificativa,
      idempotencyKey: `regularizacao:${args.pedidoId}:${l.forma}`,
    })),
    skipDuplicates: true,
  })
  return r.count
}

/**
 * Cenário C — trava e liga a entrada financeira JÁ registrada à venda, sem criar outra.
 * Recusa (fail-closed): outra loja, saída, valor divergente, entrada que já pertence a uma venda,
 * ou já vinculada a outra regularização (índice único).
 */
export async function vincularPagamentoExistenteTx(
  tx: Prisma.TransactionClient,
  args: { storeId: string; vendaId: string; pedidoId: string; valorImediato: number; retroativa: RetroativaParaCaixa },
): Promise<void> {
  const origem = args.retroativa.pagamentoExistente
  if (!origem || origem.tipo !== "movimentacao_financeira" || !origem.id) {
    throw new RegularizacaoCaixaError("PAGAMENTO_EXISTENTE_INVALIDO", "Informe o pagamento já registrado a vincular.")
  }
  const rows = await tx.$queryRaw<Array<{ id: string; storeId: string; tipo: string; valor: number; origem: string; referenciaId: string | null }>>`
    SELECT "id", "storeId", "tipo", "valor", "origem", "referenciaId" FROM "movimentacoes_financeiras"
    WHERE "id" = ${origem.id} AND "storeId" = ${args.storeId} FOR UPDATE`
  const mov = rows[0]
  if (!mov) throw new RegularizacaoCaixaError("PAGAMENTO_EXISTENTE_NAO_ENCONTRADO", "Pagamento não encontrado nesta loja.")
  if (mov.tipo !== "entrada") throw new RegularizacaoCaixaError("PAGAMENTO_EXISTENTE_INVALIDO", "O registro escolhido não é uma entrada.")
  // Allowlist (revisão final P2-2): só recebimento MANUAL avulso, sem referência. Transferência,
  // suprimento, importação, recebimento de título ou venda nunca viram "pagamento do cliente".
  if (mov.origem !== "manual" || mov.referenciaId) {
    throw new RegularizacaoCaixaError("PAGAMENTO_EXISTENTE_NAO_ELEGIVEL", "Só um recebimento manual avulso (sem vínculo) pode ser ligado a esta venda.")
  }
  if (reaisLegadoParaCentavos(mov.valor) !== reaisLegadoParaCentavos(args.valorImediato)) {
    throw new RegularizacaoCaixaError("PAGAMENTO_EXISTENTE_VALOR_DIVERGENTE", "O valor à vista da venda difere do pagamento já registrado.")
  }
  const ja = await tx.caixaRegularizacao.findFirst({
    where: { storeId: args.storeId, origemPagamentoTipo: "movimentacao_financeira", origemPagamentoId: mov.id },
    select: { pedidoId: true },
  })
  if (ja && ja.pedidoId !== args.pedidoId) {
    throw new RegularizacaoCaixaError("PAGAMENTO_EXISTENTE_JA_VINCULADO", `Este pagamento já foi vinculado à venda ${ja.pedidoId}.`)
  }
  await tx.caixaRegularizacao.createMany({
    data: [{
      storeId: args.storeId,
      tipo: "pagamento_existente_vinculado",
      vendaId: args.vendaId,
      pedidoId: args.pedidoId,
      formaPagamento: "vinculado",
      valorCentavos: reaisLegadoParaCentavos(mov.valor),
      dataEfetiva: args.retroativa.dataEfetivaVenda,
      operador: args.retroativa.operador,
      justificativa: args.retroativa.justificativa,
      idempotencyKey: `pagamento-existente:${args.pedidoId}`,
      origemPagamentoTipo: "movimentacao_financeira",
      origemPagamentoId: mov.id,
    }],
    skipDuplicates: true,
  })
}

/**
 * Resumo para a conferência da sessão (revisão final P2-8): o total encerrado da sessão é o DINHEIRO
 * contado (saldoFinal); só ajustes em dinheiro somam a ele. Pix/cartões regularizados ficam em linha
 * própria — nunca inflam o dinheiro da gaveta.
 */
export function resumoSessaoComRegularizacoes(totalOriginalReais: number | null, regs: ReadonlyArray<{ valorCentavos: number; formaPagamento?: string }>) {
  const ajustes = regs.reduce((s, r) => s + r.valorCentavos, 0)
  const ajustesDinheiro = regs.filter((r) => r.formaPagamento === "dinheiro").reduce((s, r) => s + r.valorCentavos, 0)
  const original = totalOriginalReais == null ? null : reaisLegadoParaCentavos(totalOriginalReais)
  return {
    totalOriginalCentavos: original,
    ajustesCentavos: ajustes,
    ajustesDinheiroCentavos: ajustesDinheiro,
    ajustesOutrasFormasCentavos: ajustes - ajustesDinheiro,
    totalRegularizadoCentavos: original == null ? null : original + ajustesDinheiro,
  }
}
