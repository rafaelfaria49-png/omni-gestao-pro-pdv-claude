import { describe, expect, it } from "vitest"
import type { DividaResumo } from "./contracts"
import { abaterParcelas, cobrancaMaisProxima, folhasDoCarne, parcelasJaPagas, parcelasQueFaltam, vencimentosDaDivida } from "./dividas"

const divida = (extra: Partial<DividaResumo> = {}): DividaResumo => ({
  id: "d1", perfilId: "p", credor: "Loja", descricao: "Sofá", categoriaId: null, categoriaNome: "Casa",
  valorOriginalCentavos: "40000", valorPagoCentavos: "0", saldoRestanteCentavos: "40000", vencimento: "2026-11-20",
  parcelasPagas: 0, parcelasTotal: 4, status: "aberta", createdAt: "2026-11-01T00:00:00.000Z", historico: [], ...extra,
})

describe("dívidas em parcelas", () => {
  it("cobra as atrasadas e a do mês; sem nenhuma, só a próxima", () => {
    const d = divida({ parcelasAbertas: parcelasQueFaltam(divida()) })
    expect(vencimentosDaDivida(d, "2026-12-24").map(v => [v.id, v.titulo, v.valorCentavos, v.vencido])).toEqual([
      ["d1:1", "Sofá (1/4)", "10000", true], ["d1:2", "Sofá (2/4)", "10000", true]])
    expect(vencimentosDaDivida(d, "2026-10-05").map(v => [v.titulo, v.dividaId, v.diasRestantes])).toEqual([["Sofá (1/4)", "d1", 46]])
  })

  it("sem parcelas, cobra o saldo inteiro; quitada não cobra nada", () => {
    expect(vencimentosDaDivida(divida({ parcelasTotal: 1 }), "2026-11-01")).toMatchObject([{ id: "d1", titulo: "Sofá", valorCentavos: "40000" }])
    expect(vencimentosDaDivida(divida({ status: "quitada" }), "2026-11-01")).toEqual([])
  })

  it("abate da parcela mais antiga para a mais nova", () => {
    const abertas = parcelasQueFaltam(divida())
    expect(abaterParcelas(abertas, BigInt(15000)).map(p => [p.numero, p.restanteCentavos])).toEqual([[2, "5000"], [3, "10000"], [4, "10000"]])
    expect(abaterParcelas(abertas, BigInt(40000))).toEqual([])
  })

  it("monta o carnê com as pagas, a próxima e as que vêm", () => {
    const d = divida({ valorOriginalCentavos: "40001", valorPagoCentavos: "20001", saldoRestanteCentavos: "20000", parcelasPagas: 2, vencimento: "2027-01-20",
      historico: [{ id: "h", tipo: "PAGAMENTO_PARCIAL", valorCentavos: "10000", dataPagamento: "2026-12-19", observacao: "Parcela 2 de 4" }] })
    const carne = folhasDoCarne({ ...d, parcelasAbertas: parcelasQueFaltam(d), parcelasQuitadas: parcelasJaPagas(d) })
    expect(carne).toEqual([
      { numero: 1, valorCentavos: "10001", estado: "paga", dia: undefined },
      { numero: 2, valorCentavos: "10000", estado: "paga", dia: "2026-12-19" },
      { numero: 3, valorCentavos: "10000", estado: "proxima", dia: "2027-01-20" },
      { numero: 4, valorCentavos: "10000", estado: "aberta", dia: "2027-02-20" },
    ])
    expect(folhasDoCarne(divida({ parcelasTotal: 1 }))).toEqual([])
  })

  it("resume o que cobra primeiro: atrasado ou o mês mais próximo", () => {
    const parcelada = divida({ parcelasAbertas: parcelasQueFaltam(divida({ vencimento: "2027-01-05" })) })
    const avulsa = divida({ id: "d2", parcelasTotal: 1, saldoRestanteCentavos: "50000", vencimento: "2027-01-30" })
    expect(cobrancaMaisProxima([parcelada, avulsa, divida({ status: "quitada" })], "2026-12-24")).toEqual({ mes: "2027-01", centavos: "60000" })
    expect(cobrancaMaisProxima([parcelada, avulsa], "2027-01-10")).toEqual({ mes: null, centavos: "10000" })
    expect(cobrancaMaisProxima([], "2026-12-24")).toBeNull()
  })
})
