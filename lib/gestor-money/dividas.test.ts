import { describe, expect, it } from "vitest"
import type { DividaResumo } from "./contracts"
import { abaterParcelas, parcelasQueFaltam, vencimentosDaDivida } from "./dividas"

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
})
