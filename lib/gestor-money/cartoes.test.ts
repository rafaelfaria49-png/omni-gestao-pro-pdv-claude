import { describe, expect, it } from "vitest"
import type { CartaoCicloResumo, CompraParceladaCartao } from "./contracts"
import { comprasEmAndamento, faturaAtual, prazoPagamento, proximasFaturas, rotuloFatura, rotuloParcela } from "./cartoes"

const fatura = (competencia: string, status: CartaoCicloResumo["status"], restanteCentavos = "0"): CartaoCicloResumo => ({
  id: competencia, cartaoId: "c", identificador: competencia, competencia, fechamentoEm: `${competencia}-02`, vencimento: `${competencia}-09`,
  totalCentavos: "10000", pagoCentavos: "0", restanteCentavos, status,
})

describe("faturas do cartão", () => {
  it("destaca a mais antiga por pagar e deixa as seguintes como próximas", () => {
    const cartao = { ciclos: [fatura("2027-02", "futura", "500"), fatura("2026-12", "aberta", "900"), fatura("2026-11", "fechada", "300"), fatura("2026-10", "paga"), fatura("2027-03", "futura")] }
    expect(faturaAtual(cartao)?.id).toBe("2026-11")
    expect(proximasFaturas(cartao).map(f => f.id)).toEqual(["2026-12", "2027-02"])
  })

  it("com tudo pago, mostra a do mês; depois dela, a próxima com compras", () => {
    expect(faturaAtual({ ciclos: [fatura("2026-11", "paga"), fatura("2026-12", "aberta")] })?.id).toBe("2026-12")
    expect(faturaAtual({ ciclos: [fatura("2026-12", "paga"), fatura("2027-01", "futura", "100")] })?.id).toBe("2027-01")
    expect(faturaAtual({ ciclos: [fatura("2026-11", "paga"), fatura("2026-12", "paga")] })?.id).toBe("2026-12")
    expect(faturaAtual({ ciclos: [] })).toBeUndefined()
    expect(proximasFaturas({ ciclos: [] })).toEqual([])
  })

  it("escreve o prazo do jeito que se fala", () => {
    const prazo = (vencimento: string) => prazoPagamento(vencimento, "2026-12-24")
    expect(prazo("2026-12-30")).toEqual({ texto: "Vence dia 30, em 6 dias", tom: "aviso" })
    expect(prazo("2026-12-24")).toEqual({ texto: "Vence hoje", tom: "aviso" })
    expect(prazo("2026-12-25")).toEqual({ texto: "Vence amanhã", tom: "aviso" })
    expect(prazo("2027-01-05")).toEqual({ texto: "Vence dia 5, em 12 dias", tom: "normal" })
    expect(prazo("2027-02-09")).toEqual({ texto: "Vence dia 9 de fevereiro, em 47 dias", tom: "normal" })
    expect(prazo("2026-12-09")).toEqual({ texto: "Venceu dia 9, há 15 dias", tom: "atraso" })
    expect(prazo("2026-12-23")).toEqual({ texto: "Venceu ontem", tom: "atraso" })
    expect(prazo("")).toEqual({ texto: "Sem data de vencimento", tom: "normal" })
    expect(rotuloFatura({ competencia: "2026-12" }, "2026-12-24")).toBe("Fatura de dezembro")
    expect(rotuloFatura({ competencia: "2027-01" }, "2026-12-24")).toBe("Fatura de janeiro de 2027")
  })

  it("junta as parcelas da mesma compra e soma só o que falta", () => {
    const parcela = (parcelaAtual: number, ativa: boolean): CompraParceladaCartao => ({
      id: `t${parcelaAtual}`, cartaoId: "c", cicloId: "f", descricao: "Sofá", estabelecimento: "Loja", categoriaId: null, categoriaNome: "Casa",
      dataCompra: "2026-10-10", valorTotalCentavos: "30001", valorParcelaCentavos: parcelaAtual === 1 ? "10001" : "10000", parcelaAtual, parcelasTotal: 3, ativa,
    })
    expect(comprasEmAndamento({ comprasParceladas: [parcela(3, true), parcela(1, false), parcela(2, true)] }))
      .toMatchObject([{ descricao: "Sofá", parcelaAtual: 2, parcelasTotal: 3, parcelaCentavos: "10000", faltaCentavos: "20000" }])
    expect(comprasEmAndamento({ comprasParceladas: [parcela(2, true)] })).toMatchObject([{ faltaCentavos: "20000" }])
    expect(comprasEmAndamento({ comprasParceladas: [parcela(1, false)] })).toEqual([])
    expect(rotuloParcela({ parcelaTexto: "3/10" })).toBe("parcela 3 de 10")
    expect(rotuloParcela({ parcelaTexto: "À vista" })).toBeNull()
  })
})
