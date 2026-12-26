import { describe, expect, it } from "vitest"
import { cicloMensal } from "./ciclos-fixture"

describe("cicloMensal (fixture de ciclos de cartão)", () => {
  it("gera competências distintas e futuras em qualquer dia do ano (inclui virada de ano e fevereiro)", () => {
    for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2028, 11, 31); t += 86_400_000) {
      const hoje = new Date(t).toISOString().slice(0, 10)
      const ciclos = [1, 2, 3].map(n => cicloMensal(hoje, n))
      expect(new Set(ciclos.map(d => d.slice(0, 7))).size).toBe(3)
      for (const d of ciclos) expect(d > hoje).toBe(true)
      expect(Date.parse(ciclos[0]) - Date.parse(hoje)).toBeGreaterThanOrEqual(20 * 86_400_000)
    }
  })

  it("casos de borda: 17/12 (falha original), 31/12, 31/01 → fevereiro e ano bissexto", () => {
    expect([1, 2].map(n => cicloMensal("2026-12-17", n))).toEqual(["2027-01-20", "2027-02-20"])
    expect(cicloMensal("2026-12-31", 1)).toBe("2027-01-20")
    expect(cicloMensal("2027-01-31", 1)).toBe("2027-02-20")
    expect(cicloMensal("2028-01-31", 1)).toBe("2028-02-20")
    expect(cicloMensal("2027-11-30", 3)).toBe("2028-02-20")
  })
})
