import { describe, expect, it } from "vitest"
import { compararNomes, nomePadrao, nomesParecidos, sugerirGrupos, type NomeEmUso } from "./nomes-parecidos"

const uso = (lista: Record<string, number>, cadastrados: string[] = []): NomeEmUso[] =>
  Object.entries(lista).map(([nome, total]) => ({ nome, total, cadastrado: cadastrados.includes(nome) }))

describe("compararNomes", () => {
  it.each([
    ["WORDCELL PRIME", "Word Cell Prime"], ["Fones ouvido", "fones_de_ouvido"], ["Copos e garrafa termicos", "COPOS GARRAFAS TERMICOS"],
    ["Eletrônicos", "eletronicos"], ["case_iphone", "Case iPhone"], ["CABOS", "cabo"], ["adaptadores", "ADAPTADOR"],
  ])("%s e %s são o mesmo nome", (a, b) => expect(compararNomes(a, b)).toBe("igual"))
  it.each([
    ["WORD CELL", "WORDCELL PRIME"], ["MATEUS", "MATHEUS"], ["carregadores", "Carregador de celular"], ["SOFTWARE E DADOS", "SOFWARE E DADOS"], ["Suportes", "suportes_para_celular"],
  ])("%s e %s só parecem", (a, b) => expect(compararNomes(a, b)).toBe("parecido"))
  it.each([
    ["MOUSE COM FIO", "MOUSE SEM FIO"], ["Capinha silicone", "Capinha transparente"], ["Película iPhone 13", "Película iPhone 14"],
    ["Case iPhone", "Case iPhone 13"], ["CELULAR", "Cabos de celular"], ["ML", "MLB"], ["", "Cabos"],
  ])("%s e %s são nomes diferentes", (a, b) => expect(compararNomes(a, b)).toBeNull())
  it("sugere o que já existe, o certo antes do parecido", () => {
    expect(nomesParecidos("wordcell", ["Furlanetto", "WORD CELL PRIME", "Word Cell"])).toEqual(["Word Cell", "WORD CELL PRIME"])
  })
})

describe("nomePadrao", () => {
  it.each([
    ["fones_de_ouvido", "Fones de ouvido"], ["CABO HDMI", "Cabo HDMI"], ["ACESSORIOS PC", "Acessórios PC"], ["brinquedos", "Brinquedos"],
    ["COPA DO MUNDO 2026", "Copa do mundo 2026"], ["case_iphone", "Case iPhone"], ["CAPINHA IPHONE", "Capinha iPhone"], ["IPHONE", "iPhone"],
    ["Caixa de som/ radio", "Caixa de som/ radio"], ["Tv box", "Tv box"], ["  Cabos   USB ", "Cabos USB"], ["3D", "3D"], ["", ""],
  ])("%s fica %s", (de, para) => expect(nomePadrao(de)).toBe(para))
})

describe("sugerirGrupos", () => {
  it("junta grafias, separa o que só parece e ajusta a escrita de quem está sozinho", () => {
    const grupos = sugerirGrupos(uso({ "Cabos de celular": 56, CABOS: 4, cabos: 1, "CABO HDMI": 2, brinquedos: 33, Eletrônicos: 38, eletronicos: 2, Mochilas: 2 }), "rotulo")
    const resumo = grupos.map((g) => [g.tipo, g.linhas.map((l) => l.map((n) => n.nome)), g.para])
    expect(resumo).toEqual(expect.arrayContaining([
      ["igual", [["Eletrônicos", "eletronicos"]], "Eletrônicos"],
      ["igual", [["CABOS", "cabos"]], "Cabos"],
      ["escrita", [["brinquedos"]], "Brinquedos"],
      ["escrita", [["CABO HDMI"]], "Cabo HDMI"],
      ["parecido", [["Cabos de celular"], ["CABOS", "cabos"], ["CABO HDMI"]], "Cabos de celular"],
    ]))
    expect(grupos).toHaveLength(5)
  })
  it("fornecedor: o cadastrado é o destino e a grafia dele não muda", () => {
    const grupos = sugerirGrupos(uso({ "WORDCELL PRIME": 16, WORDCELL: 7, "WORD CELL": 4, "WORD CELL PRIME": 0, MATHEUS: 39, MATEUS: 1, FURLANETTO: 14, "FURLANETTO PARTS": 0, ML: 1 }, ["WORD CELL PRIME", "FURLANETTO PARTS"]), "preservar")
    expect(grupos.map((g) => [g.tipo, g.para])).toEqual([
      ["igual", "WORD CELL PRIME"], ["igual", "WORDCELL"], ["parecido", "MATHEUS"], ["parecido", "WORD CELL PRIME"], ["parecido", "FURLANETTO PARTS"],
    ])
  })
  it("nada repetido, nada a sugerir", () => expect(sugerirGrupos(uso({ Capinhas: 3, Películas: 2 }), "rotulo")).toEqual([]))
})
