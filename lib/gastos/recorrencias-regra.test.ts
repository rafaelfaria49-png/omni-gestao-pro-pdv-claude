import { describe, expect, it } from "vitest"
import { MAX_GERACOES_POR_VEZ, primeiroVencimentoDesde, recorrenciaDoPayload, trocarDia, vencimentoSeguinte, vencimentosAte } from "./recorrencias-regra"

describe("contas fixas: datas", () => {
  it("mês mais curto usa o último dia sem perder o dia original", () => {
    expect(vencimentoSeguinte("2027-01-31", "MENSAL", 31)).toBe("2027-02-28")
    expect(vencimentoSeguinte("2027-02-28", "MENSAL", 31)).toBe("2027-03-31")
    expect(vencimentoSeguinte("2027-12-10", "MENSAL", 10)).toBe("2028-01-10")
  })
  it("semanal anda sete dias e anual volta ao dia 29 só no ano bissexto", () => {
    expect(vencimentoSeguinte("2027-02-26", "SEMANAL", 26)).toBe("2027-03-05")
    expect(vencimentoSeguinte("2028-02-29", "ANUAL", 29)).toBe("2029-02-28")
    expect(vencimentoSeguinte("2031-02-28", "ANUAL", 29)).toBe("2032-02-29")
  })
  it("gera até a data pedida, inclusive, e guarda o próximo", () => {
    expect(vencimentosAte({ proximoEm: "2027-01-05", frequencia: "MENSAL", dia: 5 }, "2027-02-05"))
      .toEqual({ datas: ["2027-01-05", "2027-02-05"], proximoEm: "2027-03-05", terminou: false })
    expect(vencimentosAte({ proximoEm: "2027-03-05", frequencia: "MENSAL", dia: 5 }, "2027-02-05").datas).toEqual([])
  })
  it("respeita o fim combinado e o máximo por vez", () => {
    expect(vencimentosAte({ proximoEm: "2027-01-05", frequencia: "MENSAL", dia: 5, fimEm: "2027-02-20" }, "2027-12-31"))
      .toEqual({ datas: ["2027-01-05", "2027-02-05"], proximoEm: "2027-03-05", terminou: true })
    const longa = vencimentosAte({ proximoEm: "2020-01-01", frequencia: "SEMANAL", dia: 1 }, "2027-01-01")
    expect([longa.datas.length, longa.terminou]).toEqual([MAX_GERACOES_POR_VEZ, false])
  })
  it("religar começa de hoje em diante e trocar o dia fica no mesmo mês", () => {
    expect(primeiroVencimentoDesde({ proximoEm: "2026-08-31", frequencia: "MENSAL", dia: 31 }, "2027-02-10")).toBe("2027-02-28")
    expect(primeiroVencimentoDesde({ proximoEm: "2027-02-10", frequencia: "MENSAL", dia: 10 }, "2027-02-10")).toBe("2027-02-10")
    expect(trocarDia("2027-02-05", 30)).toBe("2027-02-28")
  })
  it("só reconhece título que nasceu de uma conta fixa", () => {
    expect(recorrenciaDoPayload({ recorrenciaId: "rec_1", valorEstimado: true })).toEqual({ recorrenciaId: "rec_1", valorEstimado: true })
    for (const p of [null, [], "x", {}, { recorrenciaId: "" }, { recorrenciaId: 3 }]) expect(recorrenciaDoPayload(p)).toBeNull()
  })
})
