import { describe, expect, it } from "vitest"
import type { CategoriaGestorMoney, ContaFixaResumo, DividaResumo, EvolucaoMensalPonto, ProximoVencimentoItem, TituloFinanceiroResumo } from "./contracts"
import { lembreteDeContas } from "./inicio"
import { limitesDoMes, situacaoDoLimite } from "./limites"
import { previsaoDosMeses } from "./previsao"

const divida = (vencimento: string, saldoRestanteCentavos: string, resto: Partial<DividaResumo> = {}) =>
  ({ id: `d${vencimento}`, descricao: "Conta", vencimento, saldoRestanteCentavos, status: "aberta", parcelasTotal: 1, ...resto }) as DividaResumo
const receber = (vencimento: string, restanteCentavos: string) =>
  ({ id: `r${vencimento}`, descricao: "Cliente", vencimento, restanteCentavos, status: "aberto" }) as TituloFinanceiroResumo
const fixa = (patch: Partial<ContaFixaResumo>) =>
  ({ id: "f", natureza: "PAGAR", descricao: "Aluguel", valorCentavos: "100000", frequencia: "MENSAL", dia: 10, proximoEm: "2027-02-10", fimEm: null, ativo: true, ...patch }) as ContaFixaResumo
const mes = (m: string, receitaCentavos: string, despesaCentavos: string) => ({ mes: m, receitaCentavos, despesaCentavos }) as EvolucaoMensalPonto
const base = { asOf: "2027-01-12T15:00:00.000Z", saldoDisponivelCentavos: "50000", proximosVencimentos: [] as ProximoVencimentoItem[], dividas: [] as DividaResumo[],
  cartoes: [], receber: [] as TituloFinanceiroResumo[], contasFixas: [] as ContaFixaResumo[], evolucaoMensal: [] as EvolucaoMensalPonto[] }

describe("previsão do mês", () => {
  it("junta atrasadas, parcelas, contas fixas e recebimentos no mês certo, um mês continuando o outro", () => {
    const { meses } = previsaoDosMeses({ ...base,
      dividas: [divida("2027-01-05", "10000"), divida("2027-01-20", "30000", { parcelasTotal: 3, parcelasAbertas: [
        { numero: 2, vencimento: "2027-01-20", restanteCentavos: "5000" }, { numero: 3, vencimento: "2027-02-20", restanteCentavos: "5000" }] }),
      divida("2027-01-01", "999", { status: "quitada" })],
      receber: [receber("2027-01-25", "20000")], contasFixas: [fixa({}), fixa({ id: "x", ativo: false })] })
    expect(meses.map(m => [m.mes, m.comecaCentavos, m.entraCentavos, m.saiCentavos, m.sobraCentavos])).toEqual([
      ["2027-01", "50000", "20000", "15000", "55000"],
      ["2027-02", "55000", "0", "105000", "-50000"],
      ["2027-03", "-50000", "0", "100000", "-150000"],
    ])
    expect(meses[0].saidas[0]).toMatchObject({ dia: "2027-01-05", atrasado: true })
    expect(meses[1].saidas[0]).toMatchObject({ titulo: "Aluguel", dia: "2027-02-10", previsto: true })
  })

  it("avisa o primeiro dia em que o dinheiro não dá, e no mesmo dia a entrada vem antes", () => {
    const falta = (entrada: string) => previsaoDosMeses({ ...base, dividas: [divida("2027-01-15", "70000")], receber: [receber(entrada, "40000")] }).meses[0].falta
    expect(falta("2027-01-15")).toBeNull()
    expect(falta("2027-01-16")).toEqual({ dia: "2027-01-15", centavos: "20000" })
    expect(previsaoDosMeses({ ...base, dividas: [divida("2027-01-02", "70000")] }).meses[0].falta).toEqual({ dia: "2027-01-12", centavos: "20000" })
  })

  it("não conta com dinheiro atrasado de cliente, mas diz quanto é", () => {
    const { meses, atrasadoReceberCentavos } = previsaoDosMeses({ ...base, receber: [receber("2026-12-20", "40000"), receber("2027-01-20", "1000")] })
    expect([meses[0].entraCentavos, atrasadoReceberCentavos]).toEqual(["1000", "40000"])
  })

  it("completa o mês pelo costume dos últimos três meses, sem contar duas vezes o que já aconteceu", () => {
    const evolucaoMensal = [mes("2026-09", "900000", "900000"), mes("2026-10", "100000", "60000"), mes("2026-11", "100000", "60000"), mes("2026-12", "100000", "60000"), mes("2027-01", "30000", "50000")]
    const [janeiro, fevereiro] = previsaoDosMeses({ ...base, evolucaoMensal, dividas: [divida("2027-01-20", "15000")] }).meses
    expect(janeiro.costume).toEqual({ entraCentavos: "70000", saiCentavos: "15000", sobraCentavos: "105000" })
    expect(fevereiro.costume).toEqual({ entraCentavos: "100000", saiCentavos: "60000", sobraCentavos: "145000" })
    expect(previsaoDosMeses(base).meses[0].costume).toBeNull()
  })
})

describe("limites e lembretes", () => {
  const categoria = (limiteMensalCentavos: string | null, totalPeriodoCentavos: string, nome = "Combustível") =>
    ({ id: nome, nome, ativo: true, limiteMensalCentavos, totalPeriodoCentavos }) as CategoriaGestorMoney
  it("avisa perto do limite e quando passa, somando o gasto que está sendo lançado", () => {
    expect(situacaoDoLimite(categoria(null, "100"))).toBeNull()
    expect(situacaoDoLimite(undefined)).toBeNull()
    expect(situacaoDoLimite(categoria("40000", "20000"))).toMatchObject({ tom: "normal", restaCentavos: "20000", percentual: 50 })
    expect(situacaoDoLimite(categoria("40000", "20000"), "12000")?.tom).toBe("aviso")
    expect(situacaoDoLimite(categoria("40000", "20000"), "20000")).toMatchObject({ tom: "aviso", restaCentavos: "0" })
    expect(situacaoDoLimite(categoria("40000", "20000"), "20001")).toMatchObject({ tom: "atraso", restaCentavos: "-1" })
    expect(limitesDoMes([categoria("100", "10", "A"), categoria(null, "10", "B"), categoria("100", "90", "C")]).map(l => l.categoria.nome)).toEqual(["C", "A"])
  })
  it("lembra só do que é para já", () => {
    const conta = (diasRestantes: number, origem = "DIVIDA") => ({ origem, titulo: "Luz", vencimento: "2027-01-12", valorCentavos: "1000", diasRestantes }) as ProximoVencimentoItem
    expect(lembreteDeContas({ proximosVencimentos: [conta(2), conta(0, "RECEBER")] })).toBeNull()
    expect(lembreteDeContas({ proximosVencimentos: [conta(1)] })).toEqual({ titulo: "1 conta para pagar", detalhe: "1 vence amanhã" })
    expect(lembreteDeContas({ proximosVencimentos: [conta(-3), conta(-1), conta(0), conta(1), conta(5)] }))
      .toEqual({ titulo: "4 contas para pagar", detalhe: "2 atrasadas, 1 vence hoje e 1 vence amanhã" })
  })
})
