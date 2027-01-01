import { describe, expect, it } from "vitest"
import type { CartaoCreditoResumo, ProximoVencimentoItem, TituloFinanceiroResumo } from "./contracts"
import { contasDoMes, maioresGastos, periodoEmAberto, rotuloPrazo } from "./inicio"
import { periodoDoMes, rotuloDia, rotuloPeriodo, totaisMovimentacoes, type MovimentacaoHistorico } from "./transactions"

const conta = (vencimento: string, valorCentavos: string, origem: ProximoVencimentoItem["origem"] = "PAGAR") =>
  ({ id: vencimento + origem, origem, titulo: "Conta", contraparte: "", vencimento, valorCentavos, diasRestantes: 0, vencido: false, status: "aberto" })
const base = { asOf: "2026-12-24T15:00:00.000Z", saldoDisponivelCentavos: "421835", dividas: [], cartoes: [], receber: [], contasFixas: [], evolucaoMensal: [] }
const fatura = (vencimento: string, restanteCentavos: string) => [{ nome: "Cartão", ciclos: [{ id: vencimento, vencimento, restanteCentavos }] }] as unknown as CartaoCreditoResumo[]

describe("contas do mês no Início", () => {
  it("soma atrasados e o que vence até o fim do mês, sem o mês seguinte nem o que é a receber", () => {
    const resumo = contasDoMes({ ...base, cartoes: fatura("2026-12-31", "64000"), proximosVencimentos: [
      conta("2026-11-20", "9990"), conta("2026-12-26", "18630"), conta("2026-12-31", "64000", "FATURA"),
      conta("2027-01-05", "500000"), conta("2026-12-28", "77700", "RECEBER"), conta("", "12300"),
    ] })
    expect(resumo).toMatchObject({ ate: "31/12", aPagarCentavos: "92620", sobraCentavos: "329215", comprometidoPercentual: 21.9 })
    expect(resumo.contas).toHaveLength(5)
  })

  it("mostra falta quando o saldo não cobre e zero quando nada vence", () => {
    expect(contasDoMes({ ...base, saldoDisponivelCentavos: "5000", proximosVencimentos: [conta("2026-12-30", "8000")] }))
      .toMatchObject({ sobraCentavos: "-3000", comprometidoPercentual: 100 })
    expect(contasDoMes({ ...base, saldoDisponivelCentavos: "-100", proximosVencimentos: [conta("2026-12-30", "8000")] }).comprometidoPercentual).toBe(100)
    expect(contasDoMes({ ...base, proximosVencimentos: [] })).toMatchObject({ aPagarCentavos: "0", comprometidoPercentual: 0 })
  })

  it("abre do mês da primeira ao da última conta em aberto, ignorando quitadas e sem data", () => {
    const titulo = (vencimento: string, restanteCentavos = "100") => ({ vencimento, restanteCentavos }) as TituloFinanceiroResumo
    const receber = [titulo("2027-02-10"), titulo("2026-10-05"), titulo("2025-01-01", "0"), titulo("")]
    expect(periodoEmAberto({ ...base, pagar: [], receber }, "a_receber")).toEqual({ dataInicio: "2026-10-01", dataFim: "2027-02-28" })
    expect(periodoEmAberto({ ...base, pagar: [], receber }, "a_pagar")).toEqual({ dataInicio: "2026-12-01", dataFim: "2026-12-31" })
  })

  it("diz o prazo em palavras", () => {
    const prazo = (diasRestantes: number, vencimento = "2026-12-26") => rotuloPrazo({ vencimento, diasRestantes })
    expect([-5, -1, 0, 1, 2].map(dias => prazo(dias))).toEqual(["Venceu há 5 dias", "Venceu ontem", "Vence hoje", "Amanhã", "Em 2 dias"])
    expect(prazo(0, "")).toBe("Sem data de vencimento")
  })

  it("junta as categorias menores", () => {
    const gastosPorCategoria = ["400", "300", "200", "60", "40"].map((despesaCentavos, i) => ({
      categoriaId: String(i), categoria: `C${i}`, cor: "", despesaCentavos, receitaCentavos: "0", quantidade: 1, participacaoPercentual: 0 }))
    expect(maioresGastos({ gastosPorCategoria }).map(l => [l.nome, l.centavos, l.percentual]))
      .toEqual([["C0", "400", 100], ["C1", "300", 75], ["C2", "200", 50], ["Outras 2 categorias", "100", 25]])
    expect(maioresGastos({ gastosPorCategoria: gastosPorCategoria.slice(0, 4) }).at(-1)?.nome).toBe("C3")
  })
})

describe("períodos e totais de Movimentos", () => {
  it("anda de mês em mês e nomeia o período", () => {
    expect(periodoDoMes("2026-12", 1)).toEqual({ dataInicio: "2027-01-01", dataFim: "2027-01-31" })
    expect(periodoDoMes("2027-03", -1)).toEqual({ dataInicio: "2027-02-01", dataFim: "2027-02-28" })
    expect(rotuloPeriodo(periodoDoMes("2026-12"), "2026-12-24")).toBe("Dezembro")
    expect(rotuloPeriodo(periodoDoMes("2027-01"), "2026-12-24")).toBe("Janeiro de 2027")
    expect(rotuloPeriodo({ dataInicio: "2026-11-01", dataFim: "2026-12-31" }, "2026-12-24")).toBe("01/11 a 31/12")
    expect(["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-21", "2025-12-21"].map(dia => rotuloDia(dia, "2026-12-24")))
      .toEqual(["Ontem", "Hoje", "Amanhã", "21 de dezembro", "21 de dezembro de 2025"])
  })

  it("estorno abate o gasto, transferência não conta e obrigação fica à parte", () => {
    const linha = (classe: MovimentacaoHistorico["classe"], sentido: "entrada" | "saida" | null, valorCentavos: string, situacao: MovimentacaoHistorico["situacao"] = "realizado") =>
      ({ classe, situacao, valorCentavos, sentidos: [{ id: "c", nome: "Conta", sentido }] }) as MovimentacaoHistorico
    expect(totaisMovimentacoes([
      linha("receita", "entrada", "50000"), linha("despesa", "saida", "12000"), linha("estorno", "entrada", "2000"),
      linha("transferencia", "saida", "99999"), linha("a_pagar", null, "700"), linha("a_pagar", null, "900", "cancelado"),
    ])).toEqual({ entrou: BigInt(50000), saiu: BigInt(10000), resultado: BigInt(40000), emAberto: BigInt(700) })
  })
})
