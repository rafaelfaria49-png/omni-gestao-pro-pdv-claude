import { describe, expect, it } from "vitest"
import { liquidacaoNegociacao, planoNegociacao } from "./service"

describe("liquidação da negociação de usado — cliente × loja", () => {
  it("usado vale mais e a diferença vai para Contas a Pagar: venda quitada E diferença pendente", () => {
    const plano = planoNegociacao(250_000, 300_000)
    expect(liquidacaoNegociacao(plano, {}, "conta_pagar", "tit-1")).toEqual({
      cliente: { status: "quitada", recebidoAgoraCentavos: 0, aPrazoCentavos: 0 },
      loja: { status: "pendente_contas_a_pagar", valorCentavos: 50_000, tituloId: "tit-1" },
    })
    expect(liquidacaoNegociacao(plano, {}, "credito_loja").loja).toEqual({ status: "credito_loja", valorCentavos: 50_000, tituloId: null })
  })

  it("cliente ainda deve: a prazo pelo motor (saldo pendente), à vista recebido agora", () => {
    const plano = planoNegociacao(250_000, 100_000)
    expect(liquidacaoNegociacao(plano, { pix: 500, aPrazo: 1000 }, "credito_loja")).toEqual({
      cliente: { status: "saldo_a_prazo", recebidoAgoraCentavos: 50_000, aPrazoCentavos: 100_000 },
      loja: { status: "sem_diferenca", valorCentavos: 0, tituloId: null },
    })
    expect(liquidacaoNegociacao(plano, { pix: 1500 }, "conta_pagar").cliente).toEqual({ status: "quitada", recebidoAgoraCentavos: 150_000, aPrazoCentavos: 0 })
  })
})
