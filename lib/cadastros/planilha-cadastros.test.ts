import { describe, expect, it, vi } from "vitest"
import * as XLSX from "xlsx"
import type { ProdutoDTO } from "@/app/actions/cadastros"
import { COLUNAS_PRODUTOS, juntarPaginas, montarPlanilha, nomeArquivoPlanilha } from "./planilha-cadastros"

const produto = (over: Partial<ProdutoDTO>): ProdutoDTO => ({
  id: "p1", nome: "Película 3D", sku: "PEL-1", barras: "7891234567895", categoria: "Películas", marca: "—", fornecedor: "—",
  estoque: 4, custo: 10, preco: 39.9, margem: 74.9, garantia: 90, status: "Ativo", metadata: null, ...over,
})

/** Grava e relê o arquivo de verdade: é isto que o Excel abre. */
function reler(linhas: ProdutoDTO[]) {
  const arquivo = XLSX.write(montarPlanilha(XLSX, "Produtos", COLUNAS_PRODUTOS, linhas), { type: "buffer", bookType: "xlsx" })
  const folha = XLSX.read(arquivo, { cellNF: true }).Sheets.Produtos!
  const titulos = XLSX.utils.sheet_to_json<string[]>(folha, { header: 1 })[0]!
  return (titulo: string, linha = 1) => folha[XLSX.utils.encode_cell({ r: linha, c: titulos.indexOf(titulo) })] as XLSX.CellObject | undefined
}

describe("planilha de cadastros", () => {
  it("dinheiro e margem são números formatados; código de barras é texto", () => {
    const celula = reler([produto({})])
    expect(celula("Preço (R$)")).toMatchObject({ t: "n", v: 39.9, z: "#,##0.00" })
    expect(celula("Margem")).toMatchObject({ t: "n", z: "0.0%" })
    expect(celula("Código de barras")).toMatchObject({ t: "s", v: "7891234567895" })
    expect(celula("Unidade")).toMatchObject({ v: "UN" })
  })

  it("sem custo não inventa margem e nome que parece fórmula continua texto", () => {
    const celula = reler([produto({ nome: "=1+1", custo: 0, margem: 100, preco: 0 })])
    expect(celula("Margem")).toBeUndefined()
    expect(celula("Custo (R$)")).toBeUndefined()
    expect(celula("Preço (R$)")).toBeUndefined()
    expect(celula("Produto")).toMatchObject({ t: "s", v: "=1+1" })
    expect(celula("Produto")!.f).toBeUndefined()
  })

  it("nome do arquivo traz a lista e o dia", () => {
    expect(nomeArquivoPlanilha("produtos", new Date(2026, 11, 5))).toBe("produtos-2026-12-05.xlsx")
  })
})

describe("juntarPaginas", () => {
  const base = Array.from({ length: 450 }, (_, i) => ({ id: `p${i}` }))
  it("lê todas as páginas sem repetir", async () => {
    const ler = vi.fn(async (n: number) => ({ linhas: base.slice((n - 1) * 200, n * 200), total: base.length }))
    expect(await juntarPaginas(ler)).toHaveLength(450)
    expect(ler).toHaveBeenCalledTimes(3)
  })
  it("falha em uma página interrompe tudo e lista que encolheu não prende a tela", async () => {
    await expect(juntarPaginas(async (n) => { if (n === 2) throw new Error("caiu"); return { linhas: base.slice(0, 200), total: 450 } })).rejects.toThrow("caiu")
    expect(await juntarPaginas(async (n) => ({ linhas: n === 1 ? base.slice(0, 200) : [], total: 450 }))).toHaveLength(200)
    expect(await juntarPaginas(async () => ({ linhas: base.slice(0, 200), total: 450 }))).toHaveLength(200)
  })
})
