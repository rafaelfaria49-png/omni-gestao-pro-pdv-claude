import { describe, expect, it } from "vitest"
import {
  exportarHistoricoCsv,
  filtrarHistoricoMovimentacoes,
  periodoMovimentacoesAtual,
  projetarHistoricoMovimentacoes,
  totaisMovimentacoes,
  type EventoHistoricoFonte,
  type ObrigacaoHistoricoFonte,
} from "./transactions"

const asOf = "2026-11-29T18:00:00.000Z"
const periodo = { dataInicio: "2026-11-01", dataFim: "2026-11-30" }
const contas = [{ id: "banco", nome: "Banco diário" }, { id: "caixa", nome: "Caixa" }]
const evento: EventoHistoricoFonte = {
  movimentoId: "mov-pagar", tipo: "saida", origem: "pagar", dia: "2026-11-27", ocorridoEm: "2026-11-27T16:00:00.000Z",
  descricao: "Pagamento mensal", carteiraId: "banco", categoriaId: "energia", categoria: "Energia",
  valorCentavos: "7000", despesaCentavos: "7000", receitaCentavos: "0", transferencia: false,
}
const titulo: ObrigacaoHistoricoFonte = {
  id: "titulo-energia", natureza: "PAGAR", descricao: "Conta de energia", contraparte: "Energia Sintética",
  categoriaId: "energia", categoriaNome: "Energia", carteiraId: "banco", valorCentavos: "9000",
  pagoCentavos: "7000", restanteCentavos: "2000", vencimento: "2026-11-30", status: "parcial",
}
const filtrosBase = { busca: "", contaId: "", categoriaId: "", situacao: "", tipo: "" } as const

describe("Histórico de movimentações", () => {
  it("inicia o mês pelo calendário de São Paulo e inclui obrigações a vencer", () => {
    expect(periodoMovimentacoesAtual("2026-12-01T02:50:00.000Z")).toEqual(periodo)
    const linhas = projetarHistoricoMovimentacoes({
      eventos: [{ ...evento, pagarTituloId: titulo.id }],
      titulos: [titulo, { ...titulo, id: "quitado", status: "pago" }],
      asOf, periodo, contas, documentos: [],
    })
    expect(linhas.map(linha => [linha.classe, linha.situacao, linha.valorCentavos])).toEqual([
      ["a_pagar", "parcial", "2000"], ["pagamento", "realizado", "7000"],
    ])
    expect(filtrarHistoricoMovimentacoes(linhas, { ...filtrosBase, tipo: "saida" }).map(linha => linha.id)).toEqual(["mov-pagar"])
  })

  it("exibe alocações de um pagamento em uma movimentação e deduplica os comprovantes vinculados", () => {
    const documento = { id: "doc", nomeArquivo: "energia.pdf", bytes: 635, estado: "DISPONIVEL" } as const
    const linhas = projetarHistoricoMovimentacoes({
      eventos: [
        { ...evento, pagarTituloId: titulo.id, pagamentoGastoTipo: "PAGAR_FATURA", compensadoCentavos: "3000" },
        { ...evento, categoriaId: "casa", categoria: "Moradia", valorCentavos: "5000", despesaCentavos: "5000" },
      ],
      titulos: [titulo], asOf, periodo, contas, podeEditar: true,
      documentos: [{ documento, alvoTipo: "MOVIMENTACAO", alvoId: evento.movimentoId }, { documento, alvoTipo: "PAGAR", alvoId: titulo.id }],
    })
    expect(linhas.find(linha => linha.id === evento.movimentoId)).toMatchObject({
      classe: "pagamento", situacao: "parcialmente_estornado", documentos: [documento],
      valorCentavos: "12000", estornavelCentavos: "9000",
      categorias: [{ id: "energia", nome: "Energia" }, { id: "casa", nome: "Moradia" }],
    })
    expect(filtrarHistoricoMovimentacoes(linhas, { ...filtrosBase, categoriaId: "casa" })).toHaveLength(1)
  })

  it("mostra a venda de duas formas em uma linha com as duas contas, e o acerto de saldo fora dos totais", () => {
    const venda = { ...evento, movimentoId: "venda", tipo: "entrada" as const, origem: "venda", descricao: "Venda", categoriaId: null, despesaCentavos: "0" }
    const linhas = projetarHistoricoMovimentacoes({ titulos: [], asOf, periodo, contas, documentos: [], eventos: [
      { ...venda, carteiraId: "caixa", formaPagamento: "dinheiro", valorCentavos: "5000", receitaCentavos: "5000" },
      { ...venda, carteiraId: "banco", formaPagamento: "credito", valorCentavos: "15000", receitaCentavos: "15000" },
      { ...evento, movimentoId: "acerto", tipo: "entrada", origem: "transferencia_ajuste", descricao: "Acerto de saldo", transferencia: true, categoriaId: null, valorCentavos: "900", despesaCentavos: "0" },
    ] })
    expect(linhas).toHaveLength(2)
    expect(linhas.find(l => l.id === "venda")).toMatchObject({ valorCentavos: "20000", formaPagamento: "misto", sentidos: [{ id: "caixa" }, { id: "banco" }] })
    expect(linhas.find(l => l.id === "acerto")).toMatchObject({ classe: "acerto", valorCentavos: "900" })
    expect(totaisMovimentacoes(linhas)).toMatchObject(totaisMovimentacoes(linhas.filter(l => l.id === "venda")))
  })

  it("une transferência comprovada e aplica o filtro de direção à conta selecionada", () => {
    const out = { ...evento, movimentoId: "out", origem: "transferencia", descricao: "Envio interno", transferencia: true,
      despesaCentavos: "0", grupoTransferenciaId: "t", categoriaId: null }
    const linhas = projetarHistoricoMovimentacoes({
      eventos: [out, { ...out, movimentoId: "in", carteiraId: "caixa", tipo: "entrada" }],
      titulos: [], asOf, periodo, contas, documentos: [],
    })
    expect(linhas).toHaveLength(1)
    expect(linhas[0]).toMatchObject({
      classe: "transferencia", valorCentavos: "7000",
      sentidos: [{ id: "banco", sentido: "saida" }, { id: "caixa", sentido: "entrada" }],
    })
    expect(filtrarHistoricoMovimentacoes(linhas, { ...filtrosBase, contaId: "caixa", tipo: "entrada" })).toHaveLength(1)
    expect(filtrarHistoricoMovimentacoes(linhas, { ...filtrosBase, contaId: "caixa", tipo: "saida" })).toHaveLength(0)
    expect(filtrarHistoricoMovimentacoes(linhas, { ...filtrosBase, tipo: "despesa" })).toHaveLength(0)
    expect(filtrarHistoricoMovimentacoes(linhas, { ...filtrosBase, tipo: "receita" })).toHaveLength(0)
  })

  it("vincula estorno e correção ao histórico e não libera ajuste para leitura", () => {
    const original = { ...evento, pagamentoGastoTipo: "GASTO_PAGO", compensadoCentavos: "7000" }
    const estorno = { ...evento, movimentoId: "mov-estorno", origem: "estorno_pagar", compensaMovimentoId: original.movimentoId,
      tipo: "entrada", dia: "2026-11-28", ocorridoEm: "2026-11-28T15:00:00.000Z", despesaCentavos: "-7000" }
    const base = { eventos: [original, estorno], titulos: [], asOf, periodo, contas, documentos: [] }
    const [compensacao, despesa] = projetarHistoricoMovimentacoes({ ...base, podeEditar: true })
    expect(compensacao).toMatchObject({ classe: "estorno", referencias: [{ tipo: "movimento_original", id: original.movimentoId }] })
    expect(despesa).toMatchObject({ classe: "despesa", situacao: "estornado", podeCorrigirDespesa: true, estornavelCentavos: null })
    expect(projetarHistoricoMovimentacoes(base)[1].podeCorrigirDespesa).toBe(false)
    expect(projetarHistoricoMovimentacoes({
      ...base, podeEditar: true, correcoes: new Map([[original.movimentoId, "mov-corrigido"]]),
    })[1]).toMatchObject({ podeCorrigirDespesa: false, referencias: [{ tipo: "correcao", id: "mov-corrigido" }] })
  })

  it("busca por nome com diacríticos e protege texto de planilha na exportação", () => {
    const linhas = projetarHistoricoMovimentacoes({
      eventos: [{ ...evento, descricao: '+ Fatura "móvel"' }, { ...evento, movimentoId: "fora", dia: "2026-12-01" }],
      titulos: [], asOf, periodo, contas, documentos: [],
    })
    const filtradas = filtrarHistoricoMovimentacoes(linhas, { ...filtrosBase, busca: "FATURA \"MOVEL\"" })
    expect(filtradas.map(linha => linha.id)).toEqual([evento.movimentoId])
    expect(exportarHistoricoCsv(filtradas)).toContain('"\'+ Fatura ""móvel""";"Pagamento";"Realizada";"70,00"')
  })
})
