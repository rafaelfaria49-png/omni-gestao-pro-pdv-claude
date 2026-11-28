import { describe, expect, it } from "vitest"
import { filtrarPagamentosExistentes, movimentacaoVinculavel, PAGAMENTOS_EXISTENTES_MAX } from "./pagamentos-existentes"

const mov = (over: Partial<Parameters<typeof filtrarPagamentosExistentes>[0][number]> = {}) => ({
  id: "m1", tipo: "entrada", origem: "manual", referenciaId: null, descricao: "Pix recebido", valor: 100,
  createdAt: new Date("2026-11-20T15:00:00.000Z"), carteira: null, ...over,
})

describe("movimentacaoVinculavel — mesma regra do motor (vincularPagamentoExistenteTx)", () => {
  it("aceita só recebimento manual avulso, sem referência (allowlist — revisão final P2-2)", () => {
    expect(movimentacaoVinculavel(mov())).toBe(true)
    // Manual já vinculado a algo, ou entrada de outra origem (OS, transferência, suprimento, importação): nunca.
    expect(movimentacaoVinculavel(mov({ referenciaId: "x" }))).toBe(false)
    for (const origem of ["os", "transferencia", "suprimento_pdv", "importacao", "receber"]) {
      expect(movimentacaoVinculavel(mov({ origem, referenciaId: null }))).toBe(false)
    }
  })
  it("recusa saída, entrada de venda, referência de título/OS e valor não positivo", () => {
    expect(movimentacaoVinculavel(mov({ tipo: "saida" }))).toBe(false)
    expect(movimentacaoVinculavel(mov({ origem: "venda" }))).toBe(false)
    expect(movimentacaoVinculavel(mov({ origem: "venda", referenciaId: null }))).toBe(false)
    expect(movimentacaoVinculavel(mov({ origem: "os", referenciaId: "os-1" }))).toBe(false)
    expect(movimentacaoVinculavel(mov({ valor: 0 }))).toBe(false)
    expect(movimentacaoVinculavel(mov({ valor: Number.NaN }))).toBe(false)
  })
})

describe("filtrarPagamentosExistentes", () => {
  it("remove as já vinculadas, ordena do mais recente e expõe só os campos da lista", () => {
    const r = filtrarPagamentosExistentes(
      [
        mov({ id: "antiga", createdAt: new Date("2026-11-01T10:00:00.000Z") }),
        mov({ id: "vinculada", createdAt: new Date("2026-11-25T10:00:00.000Z") }),
        mov({ id: "nova", createdAt: new Date("2026-11-26T10:00:00.000Z"), carteira: { nome: "Banco" } }),
        mov({ id: "venda", origem: "venda", createdAt: new Date("2026-11-27T10:00:00.000Z") }),
      ],
      new Set(["vinculada"]),
    )
    expect(r.map((x) => x.id)).toEqual(["nova", "antiga"])
    expect(r[0]).toEqual({ id: "nova", descricao: "Pix recebido", valor: 100, createdAt: "2026-11-26T10:00:00.000Z", carteira: "Banco" })
  })
  it("limita ao máximo", () => {
    const muitos = Array.from({ length: PAGAMENTOS_EXISTENTES_MAX + 10 }, (_, i) => mov({ id: `m${i}`, createdAt: new Date(Date.UTC(2026, 10, 1, 0, i)) }))
    const r = filtrarPagamentosExistentes(muitos, new Set())
    expect(r).toHaveLength(PAGAMENTOS_EXISTENTES_MAX)
    expect(r[0]!.id).toBe(`m${PAGAMENTOS_EXISTENTES_MAX + 9}`)
  })
})
