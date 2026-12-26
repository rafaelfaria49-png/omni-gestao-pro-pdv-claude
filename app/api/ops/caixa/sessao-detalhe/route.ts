import { requireModuleApi } from "@/lib/auth/module-access"
import { leituraEmpresaWhere, apiGuardLeituraOperacional, respostaFinanceiraPrivada } from "@/lib/gastos/read-scope"
import { NextResponse } from "next/server"
import { prisma, withPrismaSafe } from "@/lib/prisma"
import { opsLojaIdFromRequest } from "@/lib/ops-api-gate"
import type { PaymentBreakdownFull } from "@/lib/operations-sale-types"
import { classifyLineOrigem, type OrigemVendaKey } from "@/lib/caixa-fechamento-resumo"
import {
  escolherEscopoVendas,
  financeiroDasVendasWhere,
  somarVendasAtivas,
} from "@/lib/caixa/sessao-vendas-escopo"
import { avaliarRecebiveisParaEstorno } from "@/lib/vendas/estorno-recebivel-guard"
import { gastosDinheiroDaSessao } from "@/lib/caixa/gastos-dinheiro-sessao"
import { sumPagamentosHistorico } from "@/lib/vendas/venda-financeiro-resumo"
import { regularizacoesDaSessao, resumoDevolucoesCaixa } from "@/lib/pdv/trocas/troca-caixa"
import { ajustesRetroativosDaSessao } from "@/lib/comercial/venda/regularizacao-caixa-consulta"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/** Item de venda mínimo (GOAL CAIXA-SESSAO-DETALHE-VENDAS-003 — base p/ Conferência de Caixa). */
export type VendaSessaoDetalheItem = {
  id: string
  numero: string
  origem: OrigemVendaKey
  total: number
  formaPagamento: string | null
  clienteNome: string | null
  clienteCpf: string | null
  createdAt: string
  status: string
  terminalId: string | null
  /**
   * `Venda.fiscalStatus` — permite à Conferência desabilitar o estorno com a razão
   * fiscal REAL antes do POST (GOAL CAIXA-CONFERENCIA-VENDAS-ACOES-REAIS-007 §20/§26).
   * O gate autoritativo continua no servidor (`assertVendaFiscalCancelavel`).
   */
  fiscalStatus: string
  /**
   * `true` quando a venda tem Conta a Receber JÁ QUITADA — o menu da Conferência
   * desabilita o estorno com razão real antes do POST (GOAL 007A · BLOCKER-2).
   * O gate autoritativo continua no servidor (`/api/vendas/[id]/cancelar`).
   */
  recebivelQuitado: boolean
}

const FORMA_LABEL: Record<keyof PaymentBreakdownFull, string> = {
  dinheiro: "dinheiro",
  pix: "pix",
  cartaoDebito: "cartao_debito",
  cartaoCredito: "cartao_credito",
  carne: "carne",
  aPrazo: "a_prazo",
  creditoVale: "vale",
}

function readPaymentBreakdown(payload: unknown): PaymentBreakdownFull | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const pb = (payload as Record<string, unknown>).paymentBreakdown
  if (!pb || typeof pb !== "object" || Array.isArray(pb)) return null
  const o = pb as Record<string, unknown>
  const num = (k: string) => (typeof o[k] === "number" && Number.isFinite(o[k]) ? (o[k] as number) : 0)
  return {
    dinheiro: num("dinheiro"),
    pix: num("pix"),
    cartaoDebito: num("cartaoDebito"),
    cartaoCredito: num("cartaoCredito"),
    carne: num("carne"),
    aPrazo: num("aPrazo"),
    creditoVale: num("creditoVale"),
  }
}

function readCustomerCpf(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const v = (payload as Record<string, unknown>).customerCpf
  return typeof v === "string" && v.trim() ? v.trim() : null
}

/** Rótulo único da forma de pagamento (null sem breakdown; "multiplo" com 2+ formas). */
function resolveFormaPagamento(pb: PaymentBreakdownFull | null): string | null {
  if (!pb) return null
  const nonZero = (Object.keys(FORMA_LABEL) as Array<keyof PaymentBreakdownFull>).filter(
    (k) => (pb[k] ?? 0) > 0.009,
  )
  if (nonZero.length === 0) return null
  if (nonZero.length === 1) return FORMA_LABEL[nonZero[0]!]
  return "multiplo"
}

/** Origem dominante da venda pelo maior valor bruto por linha (mesma classificação do fechamento). */
function resolveOrigemVenda(itens: Array<{ inventoryId: string | null; lineTotal: number }>): OrigemVendaKey {
  const acc: Record<OrigemVendaKey, number> = { pdv: 0, avulso: 0, os: 0 }
  for (const it of itens) {
    acc[classifyLineOrigem(it.inventoryId ?? "")] += it.lineTotal
  }
  if (acc.os > acc.pdv && acc.os > acc.avulso) return "os"
  if (acc.avulso > acc.pdv && acc.avulso > acc.os) return "avulso"
  return "pdv"
}

export async function GET(req: Request) {
  const moduleDenied = await requireModuleApi(req, "cash")
  if (moduleDenied) return moduleDenied

  const lojaId = opsLojaIdFromRequest(req)
  if (!lojaId) {
    return respostaFinanceiraPrivada(NextResponse.json(
      { error: "Unidade obrigatória: envie o header x-assistec-loja-id." },
      { status: 400 }
    ))
  }

  const denied = await apiGuardLeituraOperacional(
    lojaId,
    (p) => p.hubs.caixaHistorico,
    req,
  )
  if (denied) return respostaFinanceiraPrivada(denied)

  const url = new URL(req.url)
  const sessaoId = url.searchParams.get("sessaoId")
  if (!sessaoId) {
    return respostaFinanceiraPrivada(NextResponse.json({ error: "sessaoId obrigatório." }, { status: 400 }))
  }

  try {
    const sessao = await prisma.sessaoCaixa.findFirst({
      where: { id: sessaoId, storeId: lojaId },
      include: {
        operacoes: {
          orderBy: { at: "asc" },
        },
        devolucoes: {
          select: {
            id: true,
            localId: true,
            tipo: true,
            valorTotal: true,
            creditoEmitido: true,
            clienteNome: true,
            operador: true,
            at: true,
            // Só para o resumo de caixa (forma do reembolso); removido da resposta (contém CPF).
            payload: true,
            _count: { select: { itens: true } },
          },
          orderBy: { at: "asc" },
        },
      },
    })

    if (!sessao) {
      return respostaFinanceiraPrivada(NextResponse.json({ error: "Sessão não encontrada." }, { status: 404 }))
    }

    // Totais de sangria/suprimento/devoluções existentes
    const sangrias = sessao.operacoes
      .filter((o) => o.tipo === "sangria")
      .reduce((s, o) => s + o.valor, 0)
    const suprimentos = sessao.operacoes
      .filter((o) => o.tipo === "suprimento")
      .reduce((s, o) => s + o.valor, 0)
    const recebimentosContas = sessao.operacoes
      .filter((o) => o.tipo === "recebimento_cr")
      .reduce((s, o) => s + o.valor, 0)
    const qtdRecebimentosContas = sessao.operacoes.filter((o) => o.tipo === "recebimento_cr").length
    const totalDevolucoes = sessao.devolucoes.reduce((s, d) => s + d.valorTotal, 0)
    // OMNI-PDV-TROCAS-…-P1-002: dinheiro que SAIU da gaveta por devolução nesta sessão.
    const devolucoesCaixa = resumoDevolucoesCaixa(sessao.devolucoes)

    const fimPeriodo = sessao.fechadaEm ?? new Date()
    const gastosDinheiro = await gastosDinheiroDaSessao(prisma, lojaId, sessao.id)

    // Vendas da sessão (GOAL CAIXA-SESSAO-DETALHE-VENDAS-003 — base p/ Conferência de
    // Caixa). Preferência: casar por `payload.sessaoId` (mesma regra do client
    // `filterSalesDaSessao`); sem isso (sessão legada), cai para terminalId + janela de
    // tempo. Não inventa FK nova.
    //
    // Resolvido ANTES dos totais de propósito: lista e totais precisam sair do MESMO
    // conjunto. Enquanto os totais usavam só a janela `abertaEm..fechadaEm`, uma venda
    // registrada segundos antes do POST de abertura aparecia na lista e ficava fora do
    // fechamento — ver `lib/caixa/sessao-vendas-escopo.ts`.
    const vendasItensSelect = { inventoryId: true, lineTotal: true } as const
    const vendaSelect = {
      id: true,
      pedidoId: true,
      total: true,
      at: true,
      clienteNome: true,
      status: true,
      terminalId: true,
      fiscalStatus: true,
      payload: true,
      itens: { select: vendasItensSelect },
    } as const
    const vendasPorSessaoId = await prisma.venda.findMany({
      where: { storeId: lojaId, payload: { path: ["sessaoId"], equals: sessao.id } },
      select: vendaSelect,
      orderBy: { at: "asc" },
    })
    // P1-003: operações regularizadas DEPOIS do fechamento (exibidas à parte do original).
    const regularizacoes = regularizacoesDaSessao(vendasPorSessaoId, sessao.devolucoes)
    const { vendas: vendaRows, modo: escopoVendasModo } = escolherEscopoVendas(
      vendasPorSessaoId,
      vendasPorSessaoId.length > 0
        ? []
        : await prisma.venda.findMany({
            where: {
              storeId: lojaId,
              at: { gte: sessao.abertaEm, lte: fimPeriodo },
              ...(sessao.terminalId ? { terminalId: sessao.terminalId } : {}),
            },
            select: vendaSelect,
            orderBy: { at: "asc" },
          }),
    )

    // Total de vendas a partir do ledger financeiro (MovimentacaoFinanceira origem="venda"),
    // ligado às vendas da sessão por `referenciaId = pedidoId` — e não mais por janela de
    // `createdAt`, que excluía venda legítima da própria sessão.
    const vendasAtivas = somarVendasAtivas(vendaRows)
    const financeiroWhere = financeiroDasVendasWhere(lojaId, vendasAtivas.pedidoIds)
    const movFinAgg = financeiroWhere
      ? await prisma.movimentacaoFinanceira.aggregate({
          where: leituraEmpresaWhere(lojaId, financeiroWhere),
          _sum: { valor: true },
          _count: true,
        })
      : { _sum: { valor: null as number | null }, _count: 0 }
    const totalVendas = Math.round((movFinAgg._sum.valor ?? 0) * 100) / 100
    const totalVendasCount = movFinAgg._count

    // Mesmo conjunto, agora somado pelo valor da própria venda (inclui o que não gera
    // entrada imediata no ledger, como a parcela à prazo).
    const totalVendasTerminal = sessao.terminalId ? vendasAtivas.total : null
    const totalVendasCountTerminal = sessao.terminalId ? vendasAtivas.count : null

    // Info do terminal (gracioso se a tabela ainda não existir).
    const terminal = sessao.terminalId
      ? await withPrismaSafe(
          async (db) =>
            (await db.pdvTerminal.findFirst({
              where: { id: sessao.terminalId!, storeId: lojaId },
              select: { id: true, code: true, name: true },
            })) as { id: string; code: string; name: string } | null,
          null as { id: string; code: string; name: string } | null,
        )
      : null

    // Recebíveis quitados das vendas à prazo da sessão — UMA consulta para a lista
    // inteira (nada de um request por linha: a Conferência pode ter muitas vendas).
    // Só entram vendas que realmente geraram título, e o `LIKE` é ancorado no prefixo
    // indexável `pdv-aprazo-<pedido>`; sessão sem venda à prazo não consulta nada.
    const pedidosComTitulo = vendaRows
      .filter((v) => (readPaymentBreakdown(v.payload)?.aPrazo ?? 0) > 0.009)
      .map((v) => v.pedidoId)
    const quitadoPorPedido = new Map<string, boolean>()
    if (pedidosComTitulo.length > 0) {
      const titulos = await prisma.contaReceberTitulo.findMany({
        where: leituraEmpresaWhere(lojaId, {
          storeId: lojaId,
          OR: pedidosComTitulo.map((pid) => ({ localKey: { startsWith: `pdv-aprazo-${pid}` } })),
        }),
        select: { localKey: true, status: true, valor: true, payload: true },
      })
      for (const pid of pedidosComTitulo) {
        const doPedido = titulos.filter((t) => (t.localKey ?? "").startsWith(`pdv-aprazo-${pid}`))
        quitadoPorPedido.set(
          pid,
          avaliarRecebiveisParaEstorno(
            doPedido.map((t) => ({
              status: t.status,
              valor: t.valor,
              pago: sumPagamentosHistorico(t.payload),
            })),
          ).bloqueado,
        )
      }
    }

    const vendas: VendaSessaoDetalheItem[] = vendaRows.map((v) => ({
      id: v.id,
      numero: v.pedidoId,
      origem: resolveOrigemVenda(v.itens),
      total: v.total,
      formaPagamento: resolveFormaPagamento(readPaymentBreakdown(v.payload)),
      clienteNome: v.clienteNome,
      clienteCpf: readCustomerCpf(v.payload),
      createdAt: v.at.toISOString(),
      status: v.status,
      terminalId: v.terminalId,
      fiscalStatus: v.fiscalStatus,
      recebivelQuitado: quitadoPorPedido.get(v.pedidoId) === true,
    }))

    return respostaFinanceiraPrivada(NextResponse.json({
      ok: true,
      sessao: { ...sessao, devolucoes: sessao.devolucoes.map(({ payload: _payload, ...d }) => d) },
      regularizacoes,
      // ADR-0026 / P2-4: ajustes retroativos auditados (fechamento original preservado).
      ajustesRetroativos: await ajustesRetroativosDaSessao(lojaId, { id: sessao.id, saldoFinal: sessao.saldoFinal ?? null }),
      terminal,
      vendas,
      totais: {
        sangrias,
        suprimentos,
        recebimentosContas: Math.round(recebimentosContas * 100) / 100,
        qtdRecebimentosContas,
        totalDevolucoes,
        devolucoesCaixa,
        ...(gastosDinheiro === null ? {} : { gastosDinheiro }),
        totalVendas,
        totalVendasCount,
        totalVendasTerminal,
        totalVendasCountTerminal,
        /** Como o conjunto foi resolvido: `vinculo` (payload.sessaoId) ou `janela` (legado). */
        escopoVendasModo,
      },
    }))
  } catch {
    return respostaFinanceiraPrivada(NextResponse.json({ ok: false, error: "Não foi possível consultar os dados." }, { status: 503 }))
  }
}
