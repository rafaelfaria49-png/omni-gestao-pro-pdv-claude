import "server-only"

import { z } from "zod"
import { revalidateFinanceiroContexto } from "@/lib/gastos/access"
import { aplicarOperacaoGasto } from "@/lib/gastos/apply"
import { listarDocumentosVinculadosGasto } from "@/lib/gastos/documentos"
import { storeDoContexto } from "@/lib/gastos/financeiro-scope"
import {
  chaveOperacao, dataCivil, diaSaoPaulo, hashOperacaoGasto, identificadorOperacao,
  MEIOS_PAGAMENTO_GASTO, type PropostaGasto,
} from "@/lib/gastos/operacao-schema"
import { agoraDoBanco, prepararRevisaoGasto } from "@/lib/gastos/operacoes"
import { consultarFinanceiro, filtroConsultaFinanceira } from "@/lib/gastos/query"
import { dataCivilConsulta, inicioDiaConsulta } from "@/lib/gastos/query-calculo"
import { comLeituraFinanceira } from "@/lib/gastos/read-scope"
import type { FinanceiroContextoAutorizado } from "@/lib/gastos/types"
import { LIMITE_CENTAVOS } from "../contracts"
import {
  projetarHistoricoMovimentacoes,
  type DocumentoHistoricoFonte,
  type ObrigacaoHistoricoFonte,
  type PeriodoMovimentacoes,
} from "../transactions"
import { GestorMoneyApiError } from "./auth-boundary"

const PREFIXO_CORRECAO = "gm-corrigir:"
const ajusteBase = {
  movimentoId: identificadorOperacao.max(140),
  chave: chaveOperacao,
  data: dataCivil,
  valorCentavos: z.string().regex(/^\d{1,13}$/)
    .refine(valor => BigInt(valor) > BigInt(0) && BigInt(valor) <= LIMITE_CENTAVOS),
}

export const ajusteMovimentacaoSchema = z.discriminatedUnion("tipo", [
  z.object({ ...ajusteBase, tipo: z.literal("estornar"), motivo: z.string().trim().min(3).max(500) }).strict(),
  z.object({
    ...ajusteBase,
    tipo: z.literal("corrigir"),
    descricao: z.string().trim().min(2).max(500),
    carteiraId: identificadorOperacao,
    categoriaId: identificadorOperacao.optional(),
    formaPagamento: z.enum(MEIOS_PAGAMENTO_GASTO),
  }).strict(),
])

export async function obterHistoricoMovimentacoes(ctx: FinanceiroContextoAutorizado, periodo: PeriodoMovimentacoes) {
  const [consulta, documentos, acessoEdicao, correcoes] = await Promise.all([
    consultarFinanceiro(ctx, filtroConsultaFinanceira(periodo)),
    listarDocumentosVinculadosGasto(ctx),
    revalidateFinanceiroContexto(ctx, "edit"),
    comLeituraFinanceira(ctx, (db, aut) => db.financeiroOperacao.findMany({
      where: { perfilId: aut.perfilId, storeId: storeDoContexto(aut), chave: { startsWith: PREFIXO_CORRECAO },
        estado: "APLICADA", tipo: "GASTO_PAGO" },
      select: { chave: true, pagamento: { select: { movimentoId: true } } },
    })),
  ])
  const hoje = diaSaoPaulo(consulta.asOf)
  const titulos = [...consulta.pagar, ...consulta.receber].flatMap((t): ObrigacaoHistoricoFonte[] => {
    // Alguns títulos legados têm vencimento em branco e continuam servindo de referência ao caixa.
    // Sem data civil verificável, ficam fora da linha cronológica de obrigações.
    let vencimento: string
    try { vencimento = dataCivilConsulta(t.vencimento) } catch { vencimento = "" }
    const status = t.cancelado ? "cancelado" : BigInt(t.restanteCentavos) === BigInt(0) ? "pago"
      : vencimento && vencimento < hoje ? "vencido" : BigInt(t.pagoCentavos) > BigInt(0) ? "parcial" : "aberto"
    const descricao = t.apresentacao.parcela ? `${t.descricao} (${t.apresentacao.parcela})` : t.descricao
    return [{ ...t, descricao, vencimento, status, categoriaNome: t.apresentacao.categoria }]
  })
  return projetarHistoricoMovimentacoes({
    eventos: consulta.eventos, titulos, contas: consulta.contas, periodo, asOf: consulta.asOf, podeEditar: acessoEdicao.ok,
    correcoes: new Map(correcoes.flatMap(op => op.pagamento ? [[op.chave.slice(PREFIXO_CORRECAO.length), op.pagamento.movimentoId]] : [])),
    documentos: documentos.flatMap(({ vinculos, ...documento }) => vinculos.flatMap((v): DocumentoHistoricoFonte[] => {
      if (v.movimentacaoId) return [{ documento, alvoTipo: "MOVIMENTACAO" as const, alvoId: v.movimentacaoId }]
      if (v.pagarTituloId) return [{ documento, alvoTipo: "PAGAR" as const, alvoId: v.pagarTituloId }]
      if (v.receberTituloId) return [{ documento, alvoTipo: "RECEBER" as const, alvoId: v.receberTituloId }]
      return []
    })),
  })
}

export async function aplicarAjusteMovimentacao(ctx: FinanceiroContextoAutorizado, ajuste: z.infer<typeof ajusteMovimentacaoSchema>) {
  const { movimento, agora } = await comLeituraFinanceira(ctx, async (db, aut) => ({
    agora: await agoraDoBanco(db),
    movimento: await db.movimentacaoFinanceira.findFirst({
      where: { id: ajuste.movimentoId, perfilId: aut.perfilId, storeId: storeDoContexto(aut), tipo: "saida" },
      select: {
        id: true, ocorridoEm: true, createdAt: true, compensadoGastosCentavos: true,
        pagamentoFinanceiro: { select: {
          id: true, tipo: true, valorCentavos: true, operacao: { select: { tipo: true } },
        } },
      },
    }),
  }))
  const pagamento = movimento?.pagamentoFinanceiro
  if (!movimento || pagamento?.tipo !== "PAGAMENTO") {
    throw new GestorMoneyApiError("pagamento_indisponivel", 404, "Este lançamento não tem um pagamento elegível para ajuste.")
  }
  const quandoRegistrado = movimento.ocorridoEm ?? movimento.createdAt
  const dataOriginal = diaSaoPaulo(quandoRegistrado)
  if (quandoRegistrado > agora || ajuste.data > diaSaoPaulo(agora) || (ajuste.tipo === "estornar" && ajuste.data < dataOriginal)) {
    throw new GestorMoneyApiError("data_ajuste_invalida", 422, "Escolha uma data válida para o ajuste.")
  }
  const inicioDoDia = inicioDiaConsulta(ajuste.data)
  const dataPagamento = ajuste.tipo === "estornar" && ajuste.data === dataOriginal
    ? quandoRegistrado.toISOString() : inicioDoDia.toISOString()
  let proposta: PropostaGasto
  let chave: string
  if (ajuste.tipo === "estornar") {
    chave = `gm-estornar:${hashOperacaoGasto(ajuste.chave)}`
    proposta = { tipo: "ESTORNAR_PAGAMENTO", pagamentoId: pagamento.id, moeda: "BRL",
      dataPagamento, valorCentavos: ajuste.valorCentavos, motivo: ajuste.motivo }
  } else {
    if (pagamento.operacao.tipo !== "GASTO_PAGO" || !movimento.compensadoGastosCentavos.eq(pagamento.valorCentavos)) {
      throw new GestorMoneyApiError("correcao_indisponivel", 409, "A correção está disponível após o estorno integral de uma despesa.")
    }
    chave = `${PREFIXO_CORRECAO}${movimento.id}`
    proposta = {
      tipo: "GASTO_PAGO", moeda: "BRL", descricao: ajuste.descricao, valorCentavos: ajuste.valorCentavos,
      dataGasto: ajuste.data, dataPagamento, carteiraId: ajuste.carteiraId, categoriaId: ajuste.categoriaId,
      formaPagamento: ajuste.formaPagamento,
    }
  }
  const grupoChave = `gm-ajuste:${hashOperacaoGasto({ chave, tentativa: ajuste.chave })}`
  const revisao = await prepararRevisaoGasto(ctx, { grupoChave, proposta })
  const resultado = await aplicarOperacaoGasto(ctx, { revisaoId: revisao.id, versaoEsperada: revisao.versao, chave })
  return {
    ok: true as const,
    operacaoId: resultado.operacaoId,
    contratoG004: proposta.tipo,
    mensagem: ajuste.tipo === "estornar" ? "Estorno registrado. O lançamento original continua no histórico." : "Despesa corrigida registrada.",
  }
}
