import { describe, expect, it } from "vitest"
import { grupoDoNome, montarClube } from "./category-groups"
import { PILOT_DEFAULT_RULES, type LoyaltyRulesV1 } from "./contracts/rules"
import { resolveAuthoritativePdvLines } from "./server/pdv-adapter"

const [primeira, segunda, terceira] = PILOT_DEFAULT_RULES.categories
const rules: LoyaltyRulesV1 = {
  ...PILOT_DEFAULT_RULES,
  // "CABOS" repetido com outra caixa: vale o primeiro, como no caixa. O nome de um grupo pode apontar para outro.
  categoryMapping: { "Películas": primeira.code, CABOS: segunda.code, cabos: primeira.code, [terceira.label]: primeira.code },
}

describe("grupo do Clube pelo nome da categoria", () => {
  it("responde o mesmo que o caixa usa para dar o cashback", async () => {
    const nomes = ["Películas", " películas ", "peliculas", "Cabos", "cabos", terceira.label, primeira.label.toUpperCase(), primeira.code, "constructor", "Outra coisa"]
    const db = { produto: { findMany: async () => nomes.map((category, i) => ({ id: `p${i}`, price: 10, precoCusto: 5, category, active: true })) } }
    const { lines } = await resolveAuthoritativePdvLines(db as never, "loja-a", rules, nomes.map((_, i) => ({ lineIndex: i, produtoId: `p${i}`, quantity: 1 })))
    const clube = montarClube(rules, true)
    expect(nomes.map((n) => grupoDoNome(clube, n)?.code ?? null)).toEqual(lines.map((l) => l.categoryCode))
    expect(lines.map((l) => l.categoryCode)).toEqual([
      primeira.code, primeira.code, null, segunda.code, segunda.code, primeira.code, primeira.code, primeira.code, null, null,
    ])
  })

  it("mostra a faixa de cashback de cada grupo", () => {
    const taxas = (ratesBp: Record<string, number>) => montarClube({ ...rules, categories: [{ ...primeira, ratesBp }] }, false).grupos[0].cashback
    expect(taxas({ T0: 500, T1: 1500 })).toBe("5% a 15%")
    expect(taxas({ T0: 150, T1: 150 })).toBe("1,5%")
    expect(taxas({ T0: 0, T1: 0 })).toBe("sem cashback")
  })
})
