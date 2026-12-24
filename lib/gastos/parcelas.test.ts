import { describe, expect, it } from "vitest"
import { parcelasMensais, somarMeses } from "./parcelas"

describe("parcelas mensais", () => {
  it("soma exatamente o total e deixa o resto na primeira", () => {
    const parcelas = parcelasMensais("100000", 3, "2026-12-10")
    expect(parcelas).toEqual([
      { numero: 1, total: 3, valorCentavos: "33334", vencimento: "2026-12-10" },
      { numero: 2, total: 3, valorCentavos: "33333", vencimento: "2027-01-10" },
      { numero: 3, total: 3, valorCentavos: "33333", vencimento: "2027-02-10" },
    ])
  })

  it("mantém o dia do primeiro vencimento e usa o último dia nos meses curtos", () => {
    expect([0, 1, 2, 3].map(n => somarMeses("2027-01-31", n))).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"])
    expect(somarMeses("2027-10-31", 4)).toBe("2028-02-29")
    expect(somarMeses("2026-12-05", 12)).toBe("2027-12-05")
  })
})
