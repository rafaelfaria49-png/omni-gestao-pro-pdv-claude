import { describe, expect, it, vi } from "vitest"

vi.mock("@/auth", () => ({ auth: async () => null }))
vi.mock("@/lib/prisma", () => ({ prisma: {}, prismaEnsureConnected: async () => {} }))

import { alertasComLucro, custoOsForaDoEstoque, ehCompraDeMercadoria, fecharLucro, somarPorMes, type MovimentoDoLucro } from "./lucro-service"
import { reduceNetResultadoMovs } from "./relatorios-financeiros-service"
import { reduceNetResultadoMovs as reduceLegado } from "@/lib/financeiro/legado-main/relatorios-financeiros"

const mov = (origem: string, receita: number, despesa: number, categoria: string | null = null, mes = "2026-12"): MovimentoDoLucro => ({ mes, origem, categoria, receita, despesa })
const peca = (over: Record<string, unknown> = {}) => ({ id: "p1", nome: "Tela", quantidade: 1, valorUnitario: 300, custoUnitario: 120, ...over })
const os = (over: Record<string, unknown> = {}) => ({ entregue: "2026-12-10T12:00:00.000Z", orcamento: null, pecas: [], movimentos: [], ...over })

describe("lucro com o custo do que saiu", () => {
  it("receita menos custo menos despesas; compra de mercadoria, sangria, suprimento e transferência ficam fora", () => {
    const meses = somarPorMes([
      mov("venda", 1000, 0), mov("cancelamento_pdv", -200, 0), mov("pagar", 0, 150, "Aluguel"), mov("pagar", 0, 400, "Peças"),
      mov("pagar", 0, 90, "Fornecedores"), mov("sangria_pdv", 0, 300), mov("suprimento_pdv", 100, 0), mov("transferencia", 50, 50),
      mov("ajuste", 70, 0), mov("taxa_recebimento", 0, 12.35, "Taxas de cartão e Pix"), mov("venda", 5, 0, null, "2026-11"),
    ], [{ mes: "2026-12", custo: 320.5, semCusto: 2 }, { mes: "2026-12", custo: 80, semCusto: 0 }])
    expect(fecharLucro([meses.get("2026-12")!])).toEqual({
      receita: 800, custo: 400.5, despesas: 162.35, comprasMercadoria: 490, lucro: 237.15, margem: 29.64, itensSemCusto: 2 })
    expect(fecharLucro([...meses.values()]).receita).toBe(805)
  })

  it("compra estornada devolve a compra, não vira lucro", () => {
    const l = fecharLucro([somarPorMes([mov("pagar", 0, 500, "Fornecedores"), mov("estorno_pagar", 0, -500, "Fornecedores")], []).get("2026-12")!])
    expect(l).toMatchObject({ comprasMercadoria: 0, despesas: 0, lucro: 0, margem: 0 })
  })

  it("reconhece compra com ou sem acento, inclusive a de aparelhos, e não confunde com despesa", () => {
    for (const c of ["Peças", "pecas", " MERCADORIA ", "Reposição", "Fornecedores", "Compra de aparelhos (estoque)"]) expect(ehCompraDeMercadoria(c), c).toBe(true)
    for (const c of ["Aluguel", "Outros", "", null, undefined, "Material de limpeza"]) expect(ehCompraDeMercadoria(c), String(c)).toBe(false)
  })
})

describe("custo da O.S. que não passou pelo estoque", () => {
  it("soma a mão de obra e a peça de fora; a que saiu do estoque não conta duas vezes", () => {
    const orcamento = { servicos: [{ id: "s1", descricao: "Troca", valor: 200, custoV3: 80 }],
      pecas: [peca({ produtoId: "prod-1" }), peca({ id: "p2", nome: "Cola", custoUnitario: 15, quantidade: 2 })] }
    expect(custoOsForaDoEstoque(os({ orcamento, movimentos: [{ produtoId: "prod-1", nome: "Tela" }] }))).toEqual({ custo: 110, semCusto: 0 })
    expect(custoOsForaDoEstoque(os({ orcamento })).custo).toBe(230)
  })

  it("opção não escolhida não custa nada e peça sem custo é contada, nunca estimada", () => {
    const orcamento = { servicos: [], pecas: [peca({ grupoId: "g", selecionadaV3: true }), peca({ id: "p2", grupoId: "g", custoUnitario: 0 }), peca({ id: "p3", nome: "Parafuso", custoUnitario: undefined, quantidade: 3 })] }
    expect(custoOsForaDoEstoque(os({ orcamento }))).toEqual({ custo: 120, semCusto: 3 })
  })

  it("aparelho devolvido com o orçamento recusado não teve peça nem mão de obra", () => {
    expect(custoOsForaDoEstoque(os({ orcamento: { status: "recusado", servicos: [{ custoV3: 80 }], pecas: [peca()] }, pecas: [peca()] }))).toEqual({ custo: 0, semCusto: 0 })
  })

  it("O.S. antiga, sem orçamento ou com orçamento sintetizado, usa as peças da própria O.S.", () => {
    expect(custoOsForaDoEstoque(os({ pecas: [peca()] })).custo).toBe(120)
    expect(custoOsForaDoEstoque(os({ pecas: [peca()], orcamento: { sintetizado: true, pecas: [peca({ custoUnitario: 999 })], servicos: [{ custoV3: 50 }] } })).custo).toBe(120)
    expect(custoOsForaDoEstoque(os({ pecas: null, orcamento: "x", movimentos: null }))).toEqual({ custo: 0, semCusto: 0 })
  })
})

describe("avisos e resultado de caixa", () => {
  const apuracao = (lucro: number, margem: number) => ({ receita: 100, custo: 0, despesas: 0, comprasMercadoria: 0, itensSemCusto: 0, lucro, margem })
  it("troca o aviso do caixa pelo do lucro e mantém os outros", () => {
    const antigos = [{ tipo: "lucro_negativo" as const, mensagem: "caixa", urgente: true }, { tipo: "queda_receita" as const, mensagem: "queda", urgente: false }]
    expect(alertasComLucro(antigos, apuracao(40, 40), "dez/26").map((a) => a.tipo)).toEqual(["queda_receita"])
    expect(alertasComLucro(antigos, apuracao(-5, -5), "dez/26").map((a) => a.tipo)).toEqual(["lucro_negativo", "queda_receita"])
    expect(alertasComLucro([], apuracao(6, 6), "dez/26")).toMatchObject([{ tipo: "margem_baixa", urgente: false }])
  })

  it("venda cancelada abate a receita nos dois caminhos, sem virar despesa", () => {
    const movs = [{ tipo: "entrada", origem: "venda", valor: 100 }, { tipo: "saida", origem: "cancelamento_pdv", valor: 100 }, { tipo: "saida", origem: "pagar", valor: 30 }]
    for (const reduzir of [reduceNetResultadoMovs, reduceLegado]) expect(reduzir(movs)).toMatchObject({ receita: 0, despesa: 30 })
  })
})
