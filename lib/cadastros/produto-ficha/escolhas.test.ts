import { describe, expect, it } from "vitest"
import { alternarTag, lerTags, montarFornecedores, unirTags } from "./escolhas"

const f = (name: string, active = true, document = "") => ({ name, document, active })

describe("fornecedores da ficha", () => {
  it("soma no cadastrado o que já está nos produtos com outra escrita", () => {
    const r = montarFornecedores([f("WORD CELL PRIME", true, "11222333000181")], [{ nome: "WORDCELL PRIME", total: 16 }, { nome: "word cell  prime", total: 2 }])
    expect(r).toEqual([{ nome: "WORD CELL PRIME", cnpj: "11222333000181", total: 18, cadastrado: true, ativo: true }])
  })
  it("cadastrados primeiro, os mais usados no topo, e o nome só usado continua à vista", () => {
    const r = montarFornecedores([f("Beta"), f("Alfa"), f("Gama")], [{ nome: "Gama", total: 3 }, { nome: "MATHEUS", total: 39 }, { nome: "  ", total: 354 }])
    expect(r.map((x) => [x.nome, x.total, x.cadastrado])).toEqual([["Gama", 3, true], ["Alfa", 0, true], ["Beta", 0, true], ["MATHEUS", 39, false]])
  })
  it("nome apenas parecido não é somado sozinho", () => {
    const r = montarFornecedores([f("FURLANETTO PARTS")], [{ nome: "FURLANETTO", total: 14 }])
    expect(r.map((x) => [x.nome, x.total])).toEqual([["FURLANETTO PARTS", 0], ["FURLANETTO", 14]])
  })
  it("cadastro inativo só recebe o próprio nome", () => {
    const r = montarFornecedores([f("WORD CELL", false)], [{ nome: "WORDCELL", total: 7 }, { nome: "Word Cell", total: 1 }])
    expect(r).toEqual([expect.objectContaining({ nome: "WORD CELL", total: 1, ativo: false }), expect.objectContaining({ nome: "WORDCELL", total: 7, ativo: true, cadastrado: false })])
  })
})

describe("tags", () => {
  it("lê, liga e desliga sem mexer nas outras", () => {
    expect(lerTags(" Natal ;Copa  do mundo,, ")).toEqual(["Natal", "Copa do mundo"])
    expect(alternarTag("", "Natal")).toBe("Natal")
    expect(alternarTag("Natal, Copa", "Promoção")).toBe("Natal, Copa, Promoção")
    expect(alternarTag("Natal, promocao, Copa", "Promoção")).toBe("Natal, Copa")
  })
  it("junta listas sem repetir por acento ou maiúscula", () => {
    expect(unirTags(["Promoção", "Natal"], ["promocao", "Copa"])).toHaveLength(3)
  })
})
