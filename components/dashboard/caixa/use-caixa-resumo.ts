"use client"

import { useEffect, useMemo, useState } from "react"
import { useCaixa } from "./caixa-provider"
import { useOperationsStore } from "@/lib/operations-store"
import { useLojaAtiva } from "@/lib/loja-ativa"
import {
  aggregateCaixaOperacoes,
  computeFechamentoResumo,
  filterSalesDaSessao,
  type CaixaOperacaoLinha,
  type FechamentoResumo,
} from "@/lib/caixa-fechamento-resumo"
import { aggregateRecebimentosSessao } from "@/lib/caixa/recebimentos-sessao"
import type { SaleRecord } from "@/lib/operations-sale-types"
import type { VendaSessaoDetalheItem } from "@/app/api/ops/caixa/sessao-detalhe/route"

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
}

/** Operação de caixa completa (para exibição na Conferência) — superset de `CaixaOperacaoLinha`. */
export interface CaixaOperacaoDetalhe extends CaixaOperacaoLinha {
  id: string
  at: string
  motivo?: string
  operador?: string
}

export interface CaixaResumoView {
  /** Resumo autoritativo da sessão (vendas canceladas já excluídas dos totais). */
  resumo: FechamentoResumo
  /** Vendas da sessão — inclui canceladas (para auditoria visual na lista). */
  sessionSales: SaleRecord[]
  /** Vendas canceladas da sessão (fora de todos os totais). */
  canceladas: SaleRecord[]
  qtdCanceladas: number
  totalCanceladas: number
  /** Entradas gravadas no fechamento = recebido à vista + suprimentos + contas/O.S. recebidas (CR, líquido). */
  entradas: number
  /** Saídas = sangrias. */
  saidas: number
  /** Entradas e saídas como aparecem no topo: somam devoluções pagas e o que o Gestor Money pôs ou tirou do caixa, para a conta fechar com o saldo. */
  tela: { entradas: number; saidas: number }
  /** Saldo movimentado esperado (abertura + recebido + supr. + CR − sangrias). */
  saldoEsperado: number
  opsCarregando: boolean
  /** Operações de caixa completas da sessão (sangria/suprimento/recebimento_cr/estorno) — para Conferência. */
  operacoesSessao: CaixaOperacaoDetalhe[]
  /** Vendas da sessão vindas do servidor (`sessao-detalhe`) — mais ricas que `sessionSales` (numero/origem/cpf). */
  vendasSessao: VendaSessaoDetalheItem[]
}

/**
 * Fonte ÚNICA dos números do caixa — compartilhada pela barra de status, pelo resumo
 * expansível e pelo modal de fechamento. Recalcula sempre a partir das vendas
 * autoritativas da sessão (status vindo do servidor) + operações de caixa do servidor:
 * vendas canceladas NUNCA entram em nenhum total. Garante que Resumo do Caixa,
 * Fechamento e Financeiro mostrem exatamente os mesmos valores.
 *
 * @param active     só busca/recalcula quando o consumidor está visível.
 * @param refreshKey incrementar força nova busca de vendas + operações (ex.: após sangria).
 */
export function useCaixaResumo(active: boolean, refreshKey = 0): CaixaResumoView {
  const { caixa, sessaoId } = useCaixa()
  const { sales, refreshSalesFromServer } = useOperationsStore()
  const { lojaAtivaId } = useLojaAtiva()
  const [ops, setOps] = useState<CaixaOperacaoDetalhe[]>([])
  const [vendasSessao, setVendasSessao] = useState<VendaSessaoDetalheItem[]>([])
  const [opsOk, setOpsOk] = useState(false)
  /** Reembolsos de devolução da sessão por forma (servidor) — OMNI-PDV-TROCAS-…-P1-002. */
  const [devCaixa, setDevCaixa] = useState<{ reembolsosDinheiro: number; reembolsosPix: number; gastosDinheiro?: number }>({ reembolsosDinheiro: 0, reembolsosPix: 0 })
  const [opsCarregando, setOpsCarregando] = useState(false)

  // Reconcilia o status autoritativo das vendas (cancelamentos feitos na tela Vendas).
  useEffect(() => {
    if (!active) return
    void refreshSalesFromServer()
  }, [active, refreshKey, refreshSalesFromServer])

  // Operações da sessão no servidor (sangria / suprimento / recebimento_cr / estorno) + vendas.
  useEffect(() => {
    if (!active || !sessaoId?.trim() || !lojaAtivaId) {
      setOps([])
      setDevCaixa({ reembolsosDinheiro: 0, reembolsosPix: 0 })
      setVendasSessao([])
      setOpsOk(false)
      return
    }
    let cancelled = false
    setOpsCarregando(true)
    void fetch(`/api/ops/caixa/sessao-detalhe?sessaoId=${encodeURIComponent(sessaoId)}`, {
      credentials: "include",
      headers: { "x-assistec-loja-id": lojaAtivaId },
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: {
        sessao?: { operacoes?: CaixaOperacaoDetalhe[] }
        vendas?: VendaSessaoDetalheItem[]
        totais?: { gastosDinheiro?: number; devolucoesCaixa?: { reembolsosDinheiro?: number; reembolsosPix?: number } }
      }) => {
        if (cancelled) return
        setDevCaixa({
          reembolsosDinheiro: Number(j.totais?.devolucoesCaixa?.reembolsosDinheiro) || 0,
          reembolsosPix: Number(j.totais?.devolucoesCaixa?.reembolsosPix) || 0,
          ...(typeof j.totais?.gastosDinheiro === "number" ? { gastosDinheiro: j.totais.gastosDinheiro } : {}),
        })
        const o = j.sessao?.operacoes
        setOps(
          Array.isArray(o)
            ? o.map((x) => ({
                id: x.id,
                tipo: x.tipo,
                valor: x.valor,
                payload: x.payload,
                at: x.at,
                motivo: x.motivo,
                operador: x.operador,
              }))
            : [],
        )
        setVendasSessao(Array.isArray(j.vendas) ? j.vendas : [])
        setOpsOk(true)
      })
      .catch(() => {
        if (cancelled) return
        setOps([])
        setDevCaixa({ reembolsosDinheiro: 0, reembolsosPix: 0 })
        setVendasSessao([])
        setOpsOk(false)
      })
      .finally(() => {
        if (!cancelled) setOpsCarregando(false)
      })
    return () => {
      cancelled = true
    }
  }, [active, sessaoId, lojaAtivaId, refreshKey])

  return useMemo<CaixaResumoView>(() => {
    const sessionSales = filterSalesDaSessao(sales, {
      sessaoId,
      dataAbertura: caixa.dataAbertura,
    })
    const opsAgg = aggregateCaixaOperacoes(ops)
    // Usa as operações do servidor só quando a busca confirmou (mesmo vazia). Se a busca
    // falhou ou ainda não há sessão registrada, cai para o acumulador local (offline-safe).
    const usarOpsServidor = !!sessaoId?.trim() && opsOk && !opsCarregando
    // Σ total da sessão (inclui canceladas) — usado só para extrair suprimentos do
    // acumulador no modo fallback, igual ao comportamento legado do fechamento.
    const totalSessao = sessionSales.reduce((s, v) => s + (v.total ?? 0), 0)
    const sangrias = usarOpsServidor ? opsAgg.sangrias : caixa.totalSaidas
    const suprimentos = usarOpsServidor
      ? opsAgg.suprimentos
      : Math.max(0, caixa.totalEntradas - totalSessao)
    const resumo = computeFechamentoResumo({
      sales: sessionSales,
      sangrias,
      suprimentos,
      saldoInicial: caixa.saldoInicial,
      recebimentosContas: opsAgg.recebimentosContas,
      recebimentosContasDinheiro: opsAgg.recebimentosContasDinheiro,
      qtdRecebimentosContas: opsAgg.qtdRecebimentosContas,
      // Mesmas operações, separadas por origem (contas × O.S.) e por forma (GOAL 003A).
      recebimentos: aggregateRecebimentosSessao(ops),
      // Só com o servidor confirmado: sem a sessão do servidor não há reembolso conhecido.
      ...(usarOpsServidor ? devCaixa : {}),
    })
    const canceladas = sessionSales.filter((s) => s.status === "cancelada")
    const totalCanceladas = round2(canceladas.reduce((s, v) => s + (v.total ?? 0), 0))
    const entradas = round2(resumo.totalRecebido + resumo.suprimentos + resumo.recebimentosContas)
    const gastos = resumo.gastosDinheiro ?? 0
    const devolucoes = (resumo.reembolsosDinheiro ?? 0) + (resumo.reembolsosPix ?? 0)
    return {
      resumo,
      sessionSales,
      canceladas,
      qtdCanceladas: canceladas.length,
      totalCanceladas,
      entradas,
      saidas: resumo.sangrias,
      tela: { entradas: round2(entradas + Math.max(0, -gastos)), saidas: round2(resumo.sangrias + devolucoes + Math.max(0, gastos)) },
      saldoEsperado: resumo.saldoMovimentadoEsperado,
      opsCarregando,
      operacoesSessao: ops,
      vendasSessao,
    }
  }, [
    sales,
    sessaoId,
    caixa.dataAbertura,
    caixa.totalSaidas,
    caixa.totalEntradas,
    caixa.saldoInicial,
    ops,
    opsOk,
    opsCarregando,
    vendasSessao,
    devCaixa,
  ])
}
