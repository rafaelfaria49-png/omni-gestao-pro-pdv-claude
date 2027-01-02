/**
 * Consolidação operacional do Fechamento de Caixa (estilo ERP / Gestão Click).
 *
 * Helper **puro** (sem React) que recebe as vendas de uma sessão de caixa e
 * produz três visões reutilizadas pelo modal de fechamento e pelo relatório de
 * caixa — evitando cálculos duplicados/divergentes:
 *
 *  1. `porOrigem`    — receita bruta por origem (PDV/Balcão, Item Avulso, O.S.).
 *  2. `porPagamento` — soma por forma de pagamento (dinheiro, pix, débito…).
 *  3. consolidação   — subtotal bruto, descontos, líquido, recebido à vista,
 *                      a prazo, sangrias, suprimentos, recebimentos de contas
 *                      (PDV F5 / `recebimento_cr`), saldo em dinheiro esperado,
 *                      qtd de vendas, ticket médio.
 *
 * Convenção alinhada ao financeiro já estabilizado (REGRA OFICIAL ÚNICA —
 * GOAL_FATURAMENTO_VALE_ALINHAMENTO, ver `valorAVistaVenda`):
 *  - `MovimentacaoFinanceira(origem:"venda")` lança apenas o valor à vista
 *    (`total − aPrazo − creditoVale`). Aqui, `totalRecebido = totalLiquido − aPrazo
 *    − creditoVale` segue a MESMA definição (carnê é recebimento imediato, igual ao
 *    `upsertVendaInTransaction`; creditoVale abate saldo do cliente, não é dinheiro novo).
 *  - O saldo em dinheiro da gaveta considera **somente** dinheiro físico:
 *    `saldoInicial + dinheiro(vendas) + suprimentos + recebimentos CR em dinheiro − sangrias`.
 *  - `recebimento_cr` (CaixaOperacao) **não** entra em vendas nem em `porOrigem`/`porPagamento`
 *    de vendas — evita inflar faturamento. Soma à gaveta conforme forma (dinheiro no físico).
 *  - `estorno_recebimento_cr` (CaixaOperacao) abate `recebimentosContas`/`recebimentosContasDinheiro`
 *    (GOAL CAIXA-FIX-ESTORNO-OS-002) — sem isso o saldo esperado ficava inflado após um estorno
 *    de recebimento de OS/CR na mesma sessão.
 *  - GOAL CAIXA-FECHAMENTO-ORIGENS-PAGAMENTO-003A: a apresentação passa a separar Vendas da
 *    sessão, Recebido na sessão (por origem e por forma) e Gaveta — ver `recebidoPorOrigem`,
 *    `recebidoPorForma`, `gavetaDinheiro` e `lib/caixa/fechamento-blocos.ts`. Os campos
 *    legados continuam calculados e gravados; nenhuma fórmula de gaveta/saldo mudou.
 */

import type { SaleRecord } from "@/lib/operations-sale-types"
import { isAvulsoSaleLine, isOsVirtualSaleLine } from "@/lib/os-pdv-virtual-lines"
import { escapeHtml } from "@/lib/thermal-print"
import { htmlBlocosFechamento, montarBlocosFechamento } from "@/lib/caixa/fechamento-blocos"
import {
  calcularRecebidoSessao,
  recebimentosDeTotaisLegados,
  type RecebimentosSessao,
  type ResumoGavetaDinheiro,
  type ResumoRecebidoPorForma,
  type ResumoRecebidoPorOrigem,
} from "@/lib/caixa/recebimentos-sessao"

export type OrigemVendaKey = "pdv" | "avulso" | "os"

export interface ResumoOrigemLinha {
  key: OrigemVendaKey
  label: string
  /** Receita bruta (soma de lineTotal das linhas dessa origem). */
  valorBruto: number
  /** Quantidade de linhas (itens) dessa origem. */
  qtdItens: number
}

export interface ResumoPagamento {
  dinheiro: number
  pix: number
  cartaoDebito: number
  cartaoCredito: number
  carne: number
  aPrazo: number
  creditoVale: number
  /** Soma de todas as formas (≈ total líquido das vendas). */
  total: number
}

export interface FechamentoResumo {
  porOrigem: ResumoOrigemLinha[]
  porPagamento: ResumoPagamento
  /** Σ lineTotal de todas as linhas (antes de desconto de venda). */
  subtotalBruto: number
  /** subtotalBruto − totalLiquido (descontos aplicados na finalização). */
  descontos: number
  /** Σ Venda.total (após desconto). */
  totalLiquido: number
  /** totalLiquido − aPrazo − creditoVale (recebido à vista; alinhado ao MovimentacaoFinanceira). */
  totalRecebido: number
  /** Σ paymentBreakdown.aPrazo (fiado — vira ContaReceberTitulo). */
  aPrazo: number
  sangrias: number
  suprimentos: number
  /** Σ CaixaOperacao `recebimento_cr` (baixa de título no PDV — não é venda). */
  recebimentosContas: number
  /** Parcela de recebimentos CR em dinheiro (impacta gaveta). */
  recebimentosContasDinheiro: number
  qtdRecebimentosContas: number
  /**
   * Outras entradas operacionais tratadas como RECEITA (hoje sempre 0).
   * Suprimento NÃO entra aqui (é reforço de gaveta, não faturamento).
   */
  outrosRecebimentos: number
  /**
   * Receita total do dia (faturamento) = vendas líquidas (`totalLiquido`)
   * + serviços recebidos (`recebimentosContas`) + `outrosRecebimentos`.
   * NÃO inclui abertura de caixa nem suprimentos; sangria reduz gaveta, não receita.
   *
   * @deprecated na apresentação (GOAL CAIXA-FECHAMENTO-ORIGENS-PAGAMENTO-003A): mistura
   * competência e caixa — a venda à prazo recebida na mesma sessão entra duas vezes.
   * Continua calculado e gravado por compatibilidade com snapshots e histórico.
   */
  receitaTotalDia: number
  /** Devoluções/estornos da sessão (informativo). */
  totalDevolucoes: number
  /**
   * OMNI-PDV-TROCAS-…-P1-002 — reembolsos/sobras de troca pagos em dinheiro na sessão
   * (deduzidos de `saldoDinheiroEsperado`). Ausente quando zero.
   */
  reembolsosDinheiro?: number
  /** Reembolsos Pix da sessão (deduzidos só do saldo movimentado). Ausente quando zero. */
  reembolsosPix?: number
  /**
   * Gastos pagos com o dinheiro do caixa pelo Gestor Money ou Financeiro (negativo = entrou dinheiro).
   * Ausente quando a loja não ligou o caixa a uma conta.
   */
  gastosDinheiro?: number
  saldoInicial: number
  /** Caixa físico esperado: abertura + dinheiro(vendas) + suprimentos + CR(dinheiro) − sangrias. */
  saldoDinheiroEsperado: number
  /** Saldo total movimentado: abertura + recebido(vendas) + suprimentos + CR − sangrias. */
  saldoMovimentadoEsperado: number
  qtdVendas: number
  /** Vendas liquidadas com 2+ formas de pagamento (conceito "múltiplo"). */
  qtdVendasMultiplas: number
  ticketMedio: number
  /**
   * GOAL CAIXA-FECHAMENTO-ORIGENS-PAGAMENTO-003A — "Recebido na sessão" por origem:
   * vendas à vista + contas recebidas + O.S. recebidas − estornos de recebimento.
   */
  recebidoPorOrigem: ResumoRecebidoPorOrigem
  /** GOAL 003A — o mesmo recebido, aberto pela forma usada (vendas à vista + contas/O.S.). */
  recebidoPorForma: ResumoRecebidoPorForma
  /** GOAL 003A — composição do dinheiro esperado na gaveta (mesma fórmula de `saldoDinheiroEsperado`). */
  gavetaDinheiro: ResumoGavetaDinheiro
}

/** Rótulo gravado em `porOrigem` (consumido também pelo relatório de caixa). */
const ORIGEM_LABEL: Record<OrigemVendaKey, string> = {
  pdv: "PDV / Balcão",
  avulso: "Item Avulso",
  os: "O.S. / Assistência",
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100 || 0
}

/** Classifica uma linha de venda pela sua origem (a partir do `inventoryId`). */
export function classifyLineOrigem(inventoryId: string): OrigemVendaKey {
  if (isOsVirtualSaleLine(inventoryId)) return "os"
  if (isAvulsoSaleLine(inventoryId)) return "avulso"
  return "pdv"
}

/**
 * Filtra as vendas pertencentes a uma sessão de caixa.
 * - Quando há `sessaoId`, casa por `sale.sessaoId` (preciso).
 * - Sem `sessaoId` (legado), cai para a janela desde `dataAbertura` (ou o dia atual).
 */
/** Linha mínima de `CaixaOperacao` para agregação no fechamento. */
export type CaixaOperacaoLinha = {
  tipo: string
  valor: number
  payload?: unknown
}

function readFormaPagamentoPayload(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return ""
  const raw = (payload as Record<string, unknown>).formaPagamento
  return typeof raw === "string" ? raw.trim().toLowerCase() : ""
}

/**
 * Agrega sangrias, suprimentos e recebimentos CR a partir das operações da sessão (servidor).
 *
 * `estorno_recebimento_cr` (GOAL CAIXA-FIX-ESTORNO-OS-002) abate o líquido de
 * `recebimentosContas`/`recebimentosContasDinheiro` — sem isso, um estorno de recebimento
 * de OS/CR inflava o saldo esperado do caixa. A operação continua íntegra no banco
 * (auditoria/histórico) — só o AGREGADO do fechamento passa a considerar o abatimento.
 */
export function aggregateCaixaOperacoes(operacoes: CaixaOperacaoLinha[]): {
  sangrias: number
  suprimentos: number
  recebimentosContas: number
  recebimentosContasDinheiro: number
  qtdRecebimentosContas: number
} {
  let sangrias = 0
  let suprimentos = 0
  let recebimentosContas = 0
  let recebimentosContasDinheiro = 0
  let qtdRecebimentosContas = 0

  for (const op of operacoes) {
    const v = round2(Number(op.valor) || 0)
    if (!(v > 0)) continue
    const tipo = (op.tipo || "").trim().toLowerCase()
    if (tipo === "sangria") sangrias += v
    else if (tipo === "suprimento") suprimentos += v
    else if (tipo === "recebimento_cr") {
      recebimentosContas += v
      qtdRecebimentosContas += 1
      if (readFormaPagamentoPayload(op.payload) === "dinheiro") {
        recebimentosContasDinheiro += v
      }
    } else if (tipo === "estorno_recebimento_cr") {
      recebimentosContas -= v
      if (readFormaPagamentoPayload(op.payload) === "dinheiro") {
        recebimentosContasDinheiro -= v
      }
    }
  }

  return {
    sangrias: round2(sangrias),
    suprimentos: round2(suprimentos),
    recebimentosContas: round2(Math.max(0, recebimentosContas)),
    recebimentosContasDinheiro: round2(Math.max(0, recebimentosContasDinheiro)),
    qtdRecebimentosContas,
  }
}

export function filterSalesDaSessao(
  sales: SaleRecord[],
  opts: { sessaoId?: string | null; dataAbertura?: Date | null },
): SaleRecord[] {
  const sid = opts.sessaoId?.trim()
  if (sid) return sales.filter((s) => s.sessaoId === sid)
  if (opts.dataAbertura) {
    const desde = opts.dataAbertura.getTime()
    return sales.filter((s) => {
      const t = new Date(s.at).getTime()
      return Number.isFinite(t) && t >= desde
    })
  }
  const hoje = new Date().toISOString().split("T")[0]
  return sales.filter((s) => String(s.at).startsWith(hoje))
}

export function computeFechamentoResumo(input: {
  sales: SaleRecord[]
  sangrias: number
  suprimentos: number
  saldoInicial: number
  totalDevolucoes?: number
  recebimentosContas?: number
  recebimentosContasDinheiro?: number
  qtdRecebimentosContas?: number
  /**
   * Operações da sessão agregadas por origem e forma (`aggregateRecebimentosSessao`).
   * Ausente (chamador legado): deriva dos totais acima, sem separar contas × O.S.
   */
  recebimentos?: RecebimentosSessao
  /** Devoluções da sessão pagas em dinheiro (`resumoDevolucoesCaixa`). Deduz a gaveta. */
  reembolsosDinheiro?: number
  /** Devoluções da sessão pagas em Pix. Deduz só o saldo movimentado (não a gaveta). */
  reembolsosPix?: number
  /** Saiu da conta do caixa por lançamento na sessão (`gastosDinheiroDaSessao`). Deduz a gaveta; negativo soma. */
  gastosDinheiro?: number
}): FechamentoResumo {
  const {
    sales,
    sangrias,
    suprimentos,
    saldoInicial,
    totalDevolucoes = 0,
    recebimentosContas = 0,
    recebimentosContasDinheiro = 0,
    qtdRecebimentosContas = 0,
    recebimentos,
  } = input
  const reembDin = round2(Math.max(0, input.reembolsosDinheiro ?? 0))
  const reembPix = round2(Math.max(0, input.reembolsosPix ?? 0))
  const gastosDin = round2(input.gastosDinheiro ?? 0)

  // Exclui vendas canceladas de TODOS os cálculos financeiros.
  // Vendas canceladas permanecem no array para auditoria/histórico, mas não entram no fechamento.
  const activeSales = sales.filter((s) => s.status !== "cancelada")

  const origemAcc: Record<OrigemVendaKey, { valorBruto: number; qtdItens: number }> = {
    pdv: { valorBruto: 0, qtdItens: 0 },
    avulso: { valorBruto: 0, qtdItens: 0 },
    os: { valorBruto: 0, qtdItens: 0 },
  }
  const pg: ResumoPagamento = {
    dinheiro: 0,
    pix: 0,
    cartaoDebito: 0,
    cartaoCredito: 0,
    carne: 0,
    aPrazo: 0,
    creditoVale: 0,
    total: 0,
  }

  let subtotalBruto = 0
  let totalLiquido = 0
  let qtdVendasMultiplas = 0

  for (const sale of activeSales) {
    for (const line of sale.lines ?? []) {
      const key = classifyLineOrigem(line.inventoryId)
      const lineTotal =
        typeof line.lineTotal === "number" && Number.isFinite(line.lineTotal) ? line.lineTotal : 0
      origemAcc[key].valorBruto += lineTotal
      origemAcc[key].qtdItens += 1
      subtotalBruto += lineTotal
    }

    totalLiquido += typeof sale.total === "number" && Number.isFinite(sale.total) ? sale.total : 0

    const pb = sale.paymentBreakdown
    if (pb) {
      pg.dinheiro += pb.dinheiro ?? 0
      pg.pix += pb.pix ?? 0
      pg.cartaoDebito += pb.cartaoDebito ?? 0
      pg.cartaoCredito += pb.cartaoCredito ?? 0
      pg.carne += pb.carne ?? 0
      pg.aPrazo += pb.aPrazo ?? 0
      pg.creditoVale += pb.creditoVale ?? 0
      const formasUsadas = [
        pb.dinheiro,
        pb.pix,
        pb.cartaoDebito,
        pb.cartaoCredito,
        pb.carne,
        pb.aPrazo,
        pb.creditoVale,
      ].filter((v) => (v ?? 0) > 0.001).length
      if (formasUsadas >= 2) qtdVendasMultiplas += 1
    }
  }

  pg.dinheiro = round2(pg.dinheiro)
  pg.pix = round2(pg.pix)
  pg.cartaoDebito = round2(pg.cartaoDebito)
  pg.cartaoCredito = round2(pg.cartaoCredito)
  pg.carne = round2(pg.carne)
  pg.aPrazo = round2(pg.aPrazo)
  pg.creditoVale = round2(pg.creditoVale)
  pg.total = round2(
    pg.dinheiro + pg.pix + pg.cartaoDebito + pg.cartaoCredito + pg.carne + pg.aPrazo + pg.creditoVale,
  )

  subtotalBruto = round2(subtotalBruto)
  totalLiquido = round2(totalLiquido)
  const descontos = round2(Math.max(0, subtotalBruto - totalLiquido))
  const aPrazo = pg.aPrazo
  // Recebido à vista = REGRA OFICIAL ÚNICA (GOAL_FATURAMENTO_VALE_ALINHAMENTO):
  // total − aPrazo − creditoVale. Igual à entrada `MovimentacaoFinanceira(origem:"venda")`
  // gravada por `valorAVistaVenda`. creditoVale não é dinheiro novo (abate saldo do cliente).
  // O faturamento (`totalLiquido`/`receitaTotalDia`) CONTINUA incluindo o vale — é receita.
  const totalRecebido = round2(totalLiquido - aPrazo - pg.creditoVale)
  const qtdVendas = activeSales.length
  // Ticket médio segue o Histórico: venda devolvida por inteiro não conta.
  const vendasDoTicket = activeSales.filter((s) => s.status !== "devolvida")
  const ticketMedio = vendasDoTicket.length > 0
    ? round2(vendasDoTicket.reduce((s, v) => s + (Number.isFinite(v.total) ? v.total : 0), 0) / vendasDoTicket.length)
    : 0
  const recCr = round2(recebimentosContas)
  const recCrDin = round2(recebimentosContasDinheiro)
  // Receita = faturamento do dia. Vendas líquidas (já sem desconto e sem canceladas)
  // + serviços recebidos (recebimento_cr) + outras entradas operacionais reais.
  // Abertura, suprimento e sangria NÃO afetam a receita (são conferência de gaveta).
  const outrosRecebimentos = 0
  const receitaTotalDia = round2(totalLiquido + recCr + outrosRecebimentos)
  const saldoDinheiroEsperado = round2(
    saldoInicial + pg.dinheiro + suprimentos + recCrDin - sangrias - reembDin - gastosDin,
  )
  const saldoMovimentadoEsperado = round2(
    saldoInicial + totalRecebido + suprimentos + recCr - sangrias - reembDin - reembPix - gastosDin,
  )

  // GOAL 003A — recebido por origem/forma e composição da gaveta. Sem `recebimentos`
  // (chamador legado), deriva dos totais de CR sem separar contas × O.S.
  const { recebidoPorOrigem, recebidoPorForma, gavetaDinheiro } = calcularRecebidoSessao({
    pagamentosVendas: pg,
    vendasAVista: totalRecebido,
    recebimentos:
      recebimentos ??
      recebimentosDeTotaisLegados({
        recebimentosContas: recCr,
        recebimentosContasDinheiro: recCrDin,
        qtdRecebimentosContas,
      }),
    saldoInicial,
    suprimentos,
    sangrias,
    dinheiroEsperado: saldoDinheiroEsperado,
    reembolsosDinheiro: reembDin,
    gastosDinheiro: gastosDin,
  })

  const porOrigem: ResumoOrigemLinha[] = (Object.keys(origemAcc) as OrigemVendaKey[])
    .map((key) => ({
      key,
      label: ORIGEM_LABEL[key],
      valorBruto: round2(origemAcc[key].valorBruto),
      qtdItens: origemAcc[key].qtdItens,
    }))
    .filter((o) => o.qtdItens > 0 || o.valorBruto > 0)

  return {
    porOrigem,
    porPagamento: pg,
    subtotalBruto,
    descontos,
    totalLiquido,
    totalRecebido,
    aPrazo,
    sangrias: round2(sangrias),
    suprimentos: round2(suprimentos),
    recebimentosContas: recCr,
    recebimentosContasDinheiro: recCrDin,
    qtdRecebimentosContas,
    outrosRecebimentos,
    receitaTotalDia,
    totalDevolucoes: round2(totalDevolucoes),
    ...(reembDin > 0 ? { reembolsosDinheiro: reembDin } : {}),
    ...(reembPix > 0 ? { reembolsosPix: reembPix } : {}),
    ...(input.gastosDinheiro === undefined ? {} : { gastosDinheiro: gastosDin }),
    saldoInicial: round2(saldoInicial),
    saldoDinheiroEsperado,
    saldoMovimentadoEsperado,
    qtdVendas,
    qtdVendasMultiplas,
    ticketMedio,
    recebidoPorOrigem,
    recebidoPorForma,
    gavetaDinheiro,
  }
}

/**
 * Receita total do dia (faturamento) a partir de um resumo já calculado.
 *
 * @deprecated na apresentação (GOAL CAIXA-FECHAMENTO-ORIGENS-PAGAMENTO-003A) — conta duas vezes a
 * venda à prazo recebida na mesma sessão. As telas usam `montarBlocosFechamento`
 * (`lib/caixa/fechamento-blocos.ts`); a função fica por compatibilidade.
 *
 * Centraliza a definição única usada pelo modal de fechamento E pela reimpressão
 * do histórico — inclusive para sessões antigas cujo `resumoFechamento` persistido
 * não tinha os campos `outrosRecebimentos`/`receitaTotalDia` (recalcula com segurança
 * a partir de `totalLiquido` + `recebimentosContas`).
 *
 * Regras: abertura de caixa e suprimento NÃO são receita; sangria reduz a gaveta,
 * não a receita; desconto já está refletido em `totalLiquido` (vendas líquidas);
 * vendas canceladas já foram excluídas do agregado.
 */
export function receitaTotalDoDia(
  resumo: Pick<FechamentoResumo, "totalLiquido" | "recebimentosContas"> & { outrosRecebimentos?: number },
): number {
  return round2(
    (Number(resumo.totalLiquido) || 0) +
      (Number(resumo.recebimentosContas) || 0) +
      (Number(resumo.outrosRecebimentos) || 0),
  )
}

/**
 * Detalhamento opcional da conferência de dinheiro físico por denominação
 * (calculadora de cédulas/moedas do fechamento de caixa). Só é preenchido quando
 * o operador usa a calculadora e aplica o total no campo "dinheiro contado" —
 * metadado auditável, sem participar de nenhuma regra de cálculo do resumo.
 * `valor`/`subtotal`/`total` em reais; `quantidade` inteiro ≥ 0.
 */
export interface DinheiroContadoDetalhado {
  total: number
  denominacoes: Array<{ valor: number; quantidade: number; subtotal: number }>
}

/**
 * Snapshot dos dados já calculados no momento em que o fechamento de caixa é
 * confirmado pelo servidor — fonte única para o diálogo pós-fechamento
 * (GOAL CAIXA-FECHAMENTO-COMPROVANTE-POS-FECHAMENTO-001). Não busca nada novo:
 * é o mesmo `resumo` que o modal já enviou no payload de `/api/ops/caixa/fechar`,
 * mais o `fechadaEm` devolvido pelo servidor.
 *
 * `totalDevolucoes` fica de fora — não está disponível no payload atual do
 * fechamento (só existe via `/api/ops/caixa/sessao-detalhe`, fora do escopo
 * deste GOAL para evitar uma nova chamada de rede logo após o fechamento).
 */
export interface FechamentoPosSnapshot {
  loja: string
  sessaoId: string | null
  terminalLabel: string
  operadores: string[]
  dataAbertura: string | null
  fechadaEm: string | null
  saldoInicial: number
  totalEntradas: number
  totalSaidas: number
  saldoDinheiroEsperado: number
  saldoMovimentadoEsperado: number | null
  valorContado: number | null
  diferenca: number | null
  observacao: string
  resumo: FechamentoResumo
  /** Detalhamento por denominação (opcional — só quando a calculadora foi usada). */
  dinheiroContadoDetalhado?: DinheiroContadoDetalhado | null
}

function fmtBRL(v: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    Number.isFinite(v) ? v : 0,
  )
}

function fmtDataHora(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("pt-BR")
}

/**
 * Gera o HTML (conteúdo interno, sem `<html>`/`<body>`) do comprovante de
 * fechamento de caixa — consumido por `openThermalHtmlPrint` (`lib/thermal-print.ts`).
 * Função pura: não lê DOM, não formata moeda fora de `fmtBRL`, não busca dados.
 */
export function buildComprovanteFechamentoHtml(s: FechamentoPosSnapshot): string {
  // Vendas da sessão × Recebido (origem e forma) × Gaveta — GOAL 003A. Tolera snapshot antigo.
  const blocosHtml = htmlBlocosFechamento(montarBlocosFechamento(s.resumo))

  const operadoresHtml = s.operadores.length ? escapeHtml(s.operadores.join(", ")) : "—"

  // Bloco opcional: detalhamento da conferência de dinheiro (calculadora de
  // cédulas/moedas). Só aparece quando o operador usou a calculadora — lista
  // apenas as denominações com quantidade > 0.
  const detalhe = s.dinheiroContadoDetalhado
  const denomsComQtd = detalhe?.denominacoes.filter((d) => d.quantidade > 0) ?? []
  const conferenciaHtml = denomsComQtd.length
    ? `<hr><strong>CONFERÊNCIA DE DINHEIRO</strong>${denomsComQtd
        .map((d) => `<p>${fmtBRL(d.valor)} x ${d.quantidade} = ${fmtBRL(d.subtotal)}</p>`)
        .join("")}<p>Total contado: ${fmtBRL(detalhe?.total ?? 0)}</p>`
    : ""

  return `
    <div style="text-align:center;font-weight:700">FECHAMENTO DE CAIXA</div>
    <div style="font-size:10px;text-align:center;margin:4px 0">${escapeHtml(s.loja)}</div>
    <div style="border-top:1px dashed #000;margin:6px 0"></div>
    <p>Sessão: ${s.sessaoId ? escapeHtml(s.sessaoId) : "—"}</p>
    <p>Terminal: ${escapeHtml(s.terminalLabel)}</p>
    <p>Operador(es): ${operadoresHtml}</p>
    <p>Abertura: ${fmtDataHora(s.dataAbertura)}</p>
    <p>Fechamento: ${fmtDataHora(s.fechadaEm)}</p>
    ${blocosHtml}
    ${s.valorContado != null ? `<p>Dinheiro contado: ${fmtBRL(s.valorContado)}</p>` : ""}
    ${s.diferenca != null ? `<p>Diferença: ${fmtBRL(s.diferenca)}</p>` : ""}
    ${conferenciaHtml}
    ${s.observacao ? `<p>Obs: ${escapeHtml(s.observacao)}</p>` : ""}
    <hr style="border-top:2px solid #000">
    <div style="text-align:center;font-size:10px;margin-top:6px">Emitido em ${new Date().toLocaleString("pt-BR")}</div>
    <div style="height:14mm" aria-hidden="true"></div>
  `
}
