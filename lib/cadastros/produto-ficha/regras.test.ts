import { describe, expect, it } from "vitest"
import { candidatosDoCodigo, codigoProntoParaConferir, nomeEhCodigoBipado } from "./conferencia"
import { ANUNCIO_VAZIO, anuncioDoMetadata, montarPatchAnuncio, prontidaoMercadoLivre, resumoFaltantes } from "./anuncio"
import { categoriaNaFala, lerCorrecaoFalada, nomeDaFala, normalizarNumerosFalados, previaDaFala, valorParaCampo } from "./fala"
import { medidaReduzida } from "./foto-regras"

describe("Conferência do código", () => {
  it("não consulta EAN pela metade, mas consulta quando a leitura termina", () => {
    expect(codigoProntoParaConferir("789490001", false)).toBe(false)
    expect(codigoProntoParaConferir("7894900011517", false)).toBe(true)
    expect(codigoProntoParaConferir("789", true)).toBe(true)
    expect(codigoProntoParaConferir("CAP-01", false)).toBe(true)
    expect(codigoProntoParaConferir("   ", true)).toBe(false)
  })
  it("procura UPC-A com e sem o zero à esquerda, e código próprio como foi digitado", () => {
    expect(candidatosDoCodigo("036000291452").sort()).toEqual(["0036000291452", "036000291452"].sort())
    expect(candidatosDoCodigo("0036000291452").sort()).toEqual(["0036000291452", "036000291452"].sort())
    expect(candidatosDoCodigo(" CAP-01 ")).toEqual(["CAP-01"])
    expect(candidatosDoCodigo("")).toEqual([])
  })
  it("reconhece código bipado no campo do nome", () => {
    expect(nomeEhCodigoBipado("7894900011517")).toBe(true)
    expect(nomeEhCodigoBipado("Capinha iPhone 15")).toBe(false)
    expect(nomeEhCodigoBipado("7894900011518")).toBe(false)
  })
})

describe("Números falados", () => {
  it.each([
    ["Capinha iPhone 15 preta, custo doze, venda trinta e nove e noventa, dez unidades", "Capinha iPhone 15 preta, custo 12, venda 39,90, 10 unidades"],
    ["custo doze e cinquenta", "custo 12,50"],
    ["venda cento e vinte e cinco", "venda 125"],
    ["vendo por mil e duzentos", "vendo por 1200"],
    ["vendo por dois mil quinhentos", "vendo por 2500"],
    ["venda trinta e nove reais e noventa centavos", "venda 39,90 reais"],
    ["venda 39 e 90", "venda 39,90"],
    ["muda o preço para trinta e cinco e noventa", "muda o preço para 35,90"],
    ["iPhone quinze", "iPhone 15"],
    ["vinte e uma unidades", "21 unidades"],
  ])("%s", (fala, esperado) => { expect(normalizarNumerosFalados(fala)).toBe(esperado) })
  it.each(["Uma capinha para um celular", "Pão francês e bolo", "kit 39 e 90 peças"])("não mexe em: %s", (fala) => {
    expect(normalizarNumerosFalados(fala)).toBe(fala)
  })
  it("não junta quantidade e outro número fora de preço", () => {
    expect(normalizarNumerosFalados("doze e cinquenta")).toBe("12 e 50")
  })
})

describe("Correção por voz", () => {
  const ler = (fala: string) => lerCorrecaoFalada(normalizarNumerosFalados(fala))
  it("troca um campo", () => {
    expect(ler("muda o preço para trinta e cinco")).toEqual([{ campo: "preco", valor: "35" }])
    expect(ler("troca o nome para capinha azul iPhone 15")).toEqual([{ campo: "nome", valor: "Capinha azul iPhone 15" }])
    expect(ler("coloca o custo em 1.250,90")).toEqual([{ campo: "custo", valor: "1.250,90" }])
    expect(ler("corrige a garantia para três meses")).toEqual([{ campo: "garantia", valor: "90" }])
    expect(ler("muda o preço de custo para 10")).toEqual([{ campo: "custo", valor: "10" }])
  })
  it("troca vários de uma vez", () => {
    expect(ler("muda o preço para 35 e o custo para 12")).toEqual([{ campo: "preco", valor: "35" }, { campo: "custo", valor: "12" }])
    expect(ler("muda o preço para 35, muda o estoque para vinte unidades")).toEqual([{ campo: "preco", valor: "35" }, { campo: "estoque", valor: "20" }])
  })
  it("fala comum de cadastro não é correção; valor que não faz sentido é ignorado", () => {
    expect(ler("Capinha iPhone 15 preta, custo 12, venda 39,90")).toEqual([])
    expect(ler("muda o preço para mais barato")).toEqual([])
    expect(ler("Trocador de fraldas, venda 80")).toEqual([])
  })
})

describe("Prévia enquanto fala", () => {
  it("separa o nome dos dados e deixa vazio o que não foi dito", () => {
    expect(previaDaFala("capinha iPhone 15 preta, custo doze, venda trinta e nove e noventa", ["Capinhas", "Películas"])).toEqual([
      { campo: "nome", rotulo: "Nome", valor: "Capinha iPhone 15 preta" },
      { campo: "categoria", rotulo: "Categoria", valor: "Capinhas" },
      { campo: "custo", rotulo: "Custo", valor: "R$ 12,00" },
      { campo: "preco", rotulo: "Venda", valor: "R$ 39,90" },
      { campo: "estoque", rotulo: "Estoque", valor: "" },
    ])
  })
  it("nome não leva preço, quantidade nem o comando", () => {
    expect(nomeDaFala("cadastra película 3D Galaxy A05 10 unidades")).toBe("Película 3D Galaxy A05")
    expect(nomeDaFala("Pão de queijo por 5 reais")).toBe("Pão de queijo")
    expect(nomeDaFala("Bolo de cenoura")).toBe("Bolo de cenoura")
  })
  it("acha a categoria da loja, com preferência para a mais específica", () => {
    const lista = ["Pães", "Películas", "Capinhas", "Capinhas infantis", "TV"]
    expect(categoriaNaFala("pelicula 3D Galaxy", lista)).toBe("Películas")
    expect(categoriaNaFala("capinha infantil", lista)).toBe("Capinhas")
    expect(categoriaNaFala("capinhas infantis rosa", lista)).toBe("Capinhas infantis")
    expect(categoriaNaFala("encapinhado", lista)).toBe("")
  })
  it("mostra dinheiro como a ficha espera", () => {
    expect(valorParaCampo("preco", "39.9")).toBe("39,90")
    expect(valorParaCampo("custo", "1250")).toBe("1.250,00")
    expect(valorParaCampo("estoque", "10")).toBe("10")
  })
})

describe("Dados do anúncio", () => {
  const base = { ...ANUNCIO_VAZIO, modelo: "iPhone 15", condicao: "novo" as const, pesoG: "80", alturaCm: "2", larguraCm: "10,5", comprimentoCm: "18" }
  it("lê o que foi salvo e ignora lixo", () => {
    expect(anuncioDoMetadata({ anuncio: { modelo: "iPhone 15", condicao: "novo", pesoG: 80, alturaCm: 2, larguraCm: 10.5, comprimentoCm: 18 } })).toEqual(base)
    expect(anuncioDoMetadata({ anuncio: { condicao: "qualquer", pesoG: "x", alturaCm: -1 } })).toEqual(ANUNCIO_VAZIO)
    expect(anuncioDoMetadata(null)).toEqual(ANUNCIO_VAZIO)
  })
  it("grava só o que mudou e limpa com null", () => {
    expect(montarPatchAnuncio(base, base)).toEqual({ ok: true, patch: {} })
    expect(montarPatchAnuncio(base, ANUNCIO_VAZIO)).toEqual({ ok: true, patch: { modelo: "iPhone 15", condicao: "novo", pesoG: 80, alturaCm: 2, larguraCm: 10.5, comprimentoCm: 18 } })
    expect(montarPatchAnuncio({ ...base, modelo: "", pesoG: "" }, base)).toEqual({ ok: true, patch: { modelo: null, pesoG: null } })
  })
  it.each([["pesoG", "0"], ["pesoG", "1,5"], ["alturaCm", "abc"], ["larguraCm", "999"]] as const)("recusa %s = %s", (campo, valor) => {
    expect(montarPatchAnuncio({ ...ANUNCIO_VAZIO, [campo]: valor }, ANUNCIO_VAZIO)).toMatchObject({ ok: false, campo })
  })
  it("conta o que falta para o Mercado Livre", () => {
    const itens = prontidaoMercadoLivre({ nome: "Capinha iPhone 15", fotos: 2, preco: 39.9, codigo: "7894900011517", marca: "", anuncio: { ...base, pesoG: "" } })
    expect(itens.filter((i) => i.pronto)).toHaveLength(6)
    expect(resumoFaltantes(itens)).toBe("Faltam marca e embalagem")
    const vazio = prontidaoMercadoLivre({ nome: "", fotos: 0, preco: null, codigo: "2012345678903", marca: "", anuncio: ANUNCIO_VAZIO })
    expect(vazio.some((i) => i.pronto)).toBe(false)
  })
})

it("foto reduz mantendo a proporção e nunca amplia", () => {
  expect(medidaReduzida(4000, 3000)).toEqual({ width: 1200, height: 900 })
  expect(medidaReduzida(600, 800)).toEqual({ width: 600, height: 800 })
})
