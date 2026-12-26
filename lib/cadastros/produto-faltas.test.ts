import { describe, expect, it } from "vitest"
import { faltasDoProduto, textoFaltas } from "./produto-faltas"

const completo = { preco: 10, categoria: "Capas", fornecedor: "Capas do Centro", foto: "https://example.invalid/f.webp" }

describe("o que falta no cadastro do produto", () => {
  it("completo só quando nada falta", () => {
    expect(textoFaltas(faltasDoProduto(completo))).toBe("Completo")
  })
  it("traço conta como vazio e a ordem é a que mais atrapalha a venda", () => {
    expect(textoFaltas(faltasDoProduto({ preco: 0, categoria: "—", fornecedor: " ", foto: null }))).toBe("Falta preço, categoria, fornecedor e foto")
    expect(textoFaltas(faltasDoProduto({ ...completo, preco: 0, foto: null }))).toBe("Falta preço e foto")
  })
  it("loja sem fotos ligadas (foto ausente) não é cobrada por foto", () => {
    expect(faltasDoProduto({ ...completo, foto: undefined })).toEqual([])
    expect(faltasDoProduto({ ...completo, foto: null })).toEqual(["foto"])
  })
})
