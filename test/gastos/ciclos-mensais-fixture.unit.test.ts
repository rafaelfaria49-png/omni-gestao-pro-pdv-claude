import { describe, expect, it } from "vitest"
import { diaCivil, somarDias } from "@/lib/gestor-money-assistente/datas"
import { ciclosMensaisConsecutivos } from "./ciclos-mensais-fixture"

const comps = (h: string) => ciclosMensaisConsecutivos(h, 3).map(c => c.competencia)
const vencs = (h: string) => ciclosMensaisConsecutivos(h, 3).map(c => c.vencimento)

describe("ciclosMensaisConsecutivos (calendário civil)", () => {
  it("reproduz o bug antigo: +15/+45 em 17/12/2026 colidem em 2027-01", () => {
    const antigo = [15, 45, 75].map(d => somarDias("2026-12-17", d).slice(0, 7))
    expect(antigo).toEqual(["2027-01", "2027-01", "2027-03"])
    expect(comps("2026-12-17")).toEqual(["2027-01", "2027-02", "2027-03"])
    expect(vencs("2026-12-17")).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"])
  })
  it("fim de mês e fevereiro não bissexto", () => {
    expect(vencs("2027-01-16")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"])
  })
  it("ano bissexto", () => {
    expect(vencs("2028-01-16")).toEqual(["2028-01-31", "2028-02-29", "2028-03-31"])
    expect(vencs("2028-02-14")).toEqual(["2028-02-29", "2028-03-29", "2028-04-29"])
  })
  it("virada de ano", () => {
    expect(comps("2026-11-20")).toEqual(["2026-12", "2027-01", "2027-02"])
    expect(comps("2026-12-31")).toEqual(["2027-01", "2027-02", "2027-03"])
  })
  it("competências únicas e vencimentos futuros em todos os dias de 2026–2028", () => {
    for (let d = "2026-01-01"; d <= "2028-12-31"; d = somarDias(d, 1)) {
      const c = ciclosMensaisConsecutivos(d, 3)
      expect(new Set(c.map(x => x.competencia)).size).toBe(3)
      for (const x of c) expect(x.vencimento > d).toBe(true)
      expect(c[0]!.vencimento).toBe(somarDias(d, 15))
    }
  })
  it("hoje vem do fuso America/Sao_Paulo (02:00Z de 01/01 ainda é 31/12)", () => {
    expect(diaCivil(new Date("2027-01-01T02:00:00Z"))).toBe("2026-12-31")
  })
})
