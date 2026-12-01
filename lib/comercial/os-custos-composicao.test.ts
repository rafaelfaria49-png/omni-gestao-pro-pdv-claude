import { describe, expect, it } from "vitest"
import { comporCustosOS, grupoDoLancamentoOS, receitaDaProjecaoOS, type LancamentoOSParaComposicao, type ReceitaOS } from "./os-custos-composicao"

const faturada = (c: number): ReceitaOS => ({ valorCentavos: c, situacao: "faturada", detalhe: "" })
const lanc = (over: Partial<LancamentoOSParaComposicao>): LancamentoOSParaComposicao => ({
  id: `l-${Math.random()}`, origem: "gerencial", categoria: "mao_obra_interna", descricao: "x", quantidade: 1, valorCentavos: 1000, custoStatus: "conhecido", status: "ativo", ...over,
})

describe("VC-08 — composição de custo e margem da OS (puro)", () => {
  it("agrupa materiais, serviços e gerencial; margem BRUTA só com receita faturada e custo conhecido", () => {
    const c = comporCustosOS({
      receita: faturada(50000),
      materiais: [{ produtoId: "p1", descricao: "Tela", quantidade: 1, valorCentavos: 8000, custoStatus: "conhecido", fonte: "consumo_os" }],
      lancamentos: [
        lanc({ origem: "estoque", categoria: "outro", valorCentavos: 500 }),
        lanc({ origem: "preexistente", categoria: "peca", valorCentavos: 1500 }),
        lanc({ origem: "nova_compra", categoria: "servico_terceirizado", valorCentavos: 12000 }),
        lanc({ origem: "vinculo_financeiro", categoria: "frete", valorCentavos: 1000 }),
        lanc({ origem: "gerencial", categoria: "mao_obra_interna", valorCentavos: 6000 }),
        lanc({ origem: "gerencial", categoria: "mao_obra_interna", valorCentavos: 99999, status: "estornado" }),
      ],
    })
    expect(c.materiais.valorCentavos).toBe(10000)
    expect(c.servicos.valorCentavos).toBe(13000)
    expect(c.gerencial.valorCentavos).toBe(6000)
    expect(c.custoTotalCentavos).toBe(29000)
    expect(c.margemBrutaCentavos).toBe(21000)
    expect(c.margemBrutaPercent).toBe(42)
    expect(c.margemEstimadaCentavos).toBeNull()
    expect(Number.isInteger(c.custoTotalCentavos)).toBe(true)
  })

  it("custo desconhecido não vira zero: grupo e total nulos, sem nenhuma margem", () => {
    const c = comporCustosOS({ receita: faturada(10000), materiais: [], lancamentos: [lanc({ origem: "estoque", categoria: "peca", valorCentavos: null, custoStatus: "desconhecido" }), lanc({})] })
    expect(c.materiais).toMatchObject({ valorCentavos: null, conhecidoCentavos: 0, desconhecidos: 1 })
    expect(c.gerencial.valorCentavos).toBe(1000)
    expect(c.completo).toBe(false)
    expect(c.custoTotalCentavos).toBeNull()
    expect(c.margemBrutaCentavos).toBeNull()
    expect(c.margemEstimadaCentavos).toBeNull()
  })

  it("custo estimado (peça prevista) ou receita só aprovada/orçada ⇒ margem ESTIMADA", () => {
    const prevista = comporCustosOS({ receita: faturada(20000), materiais: [{ produtoId: "p", descricao: "Tela", quantidade: 2, valorCentavos: 8000, custoStatus: "estimado", fonte: "previsto_os" }], lancamentos: [] })
    expect(prevista.custoEstimado).toBe(true)
    expect(prevista.margemBrutaCentavos).toBeNull()
    expect(prevista.margemEstimadaCentavos).toBe(12000)
    const aprovada = comporCustosOS({ receita: { valorCentavos: 20000, situacao: "aprovada", detalhe: "" }, materiais: [], lancamentos: [lanc({ valorCentavos: 5000 })] })
    expect(aprovada.margemEstimadaCentavos).toBe(15000)
    expect(aprovada.margemEstimadaPercent).toBe(75)
    expect(aprovada.avisos.join(" ")).toMatch(/não faturada/)
  })

  it("receita desconhecida ⇒ sem margem; sem cobrança ⇒ margem negativa do custo", () => {
    expect(comporCustosOS({ receita: { valorCentavos: null, situacao: "desconhecida", detalhe: "" }, materiais: [], lancamentos: [lanc({})] }).margemBrutaCentavos).toBeNull()
    const garantia = comporCustosOS({ receita: { valorCentavos: 0, situacao: "sem_cobranca", detalhe: "" }, materiais: [], lancamentos: [lanc({ valorCentavos: 3000 })] })
    expect(garantia.margemBrutaCentavos).toBe(-3000)
    expect(garantia.margemBrutaPercent).toBeNull()
  })

  it("avisa peças do orçamento sem produto do estoque", () => {
    expect(comporCustosOS({ receita: faturada(1), materiais: [], lancamentos: [], pecasSemVinculo: 2 }).avisos.join(" ")).toMatch(/2 peça\(s\) do orçamento sem produto/)
  })

  it("grupo do lançamento", () => {
    expect(grupoDoLancamentoOS("estoque", "outro")).toBe("materiais")
    expect(grupoDoLancamentoOS("nova_compra", "peca")).toBe("materiais")
    expect(grupoDoLancamentoOS("nova_compra", "frete")).toBe("servicos")
    expect(grupoDoLancamentoOS("gerencial", "mao_obra_interna")).toBe("gerencial")
  })

  it("receita a partir da projeção financeira única da V4", () => {
    const base = { authorizedNoCharge: false, approvedBudgetTotal: null, receivedTotal: null, comercial: undefined, fatos: undefined }
    expect(receitaDaProjecaoOS({ ...base, authorizedNoCharge: true })).toMatchObject({ valorCentavos: 0, situacao: "sem_cobranca" })
    expect(receitaDaProjecaoOS({ ...base, approvedBudgetTotal: 400, fatos: { verificavel: true, valorTitulo: 380.5, recebidoLiquido: 100 } as never }))
      .toMatchObject({ valorCentavos: 38050, situacao: "faturada" })
    expect(receitaDaProjecaoOS({ ...base, approvedBudgetTotal: 400, fatos: { verificavel: false, tituloEncontrado: true, motivo: "HISTORICO_INVALIDO" } as never }))
      .toMatchObject({ valorCentavos: 40000, situacao: "aprovada" })
    expect(receitaDaProjecaoOS({ ...base, comercial: { totalOrcamento: 250 } as never })).toMatchObject({ valorCentavos: 25000, situacao: "orcada" })
    expect(receitaDaProjecaoOS({ ...base, fatos: { verificavel: false, motivo: "COBRANCA_CANCELADA" } as never })).toMatchObject({ valorCentavos: null, situacao: "desconhecida" })
    expect(receitaDaProjecaoOS(base)).toMatchObject({ valorCentavos: null, situacao: "desconhecida" })
  })
  it("avisa quando a peça extra do estoque também está no orçamento (caso inverso de PECA_BAIXADA_PELA_OS)", () => {
    const c = comporCustosOS({
      receita: faturada(1),
      materiais: [{ produtoId: "p1", descricao: "Tela", quantidade: 1, valorCentavos: 5000, custoStatus: "conhecido", fonte: "consumo_os" }],
      lancamentos: [{ id: "l1", origem: "estoque", categoria: "peca", descricao: "Tela extra", quantidade: 1, valorCentavos: 5000, custoStatus: "conhecido", status: "ativo", produtoId: "p1" }],
    })
    expect(c.avisos.join(" ")).toMatch(/também estão no orçamento/)
    const sem = comporCustosOS({ receita: faturada(1), materiais: [], lancamentos: [{ id: "l1", origem: "estoque", categoria: "peca", descricao: "x", quantidade: 1, valorCentavos: 1, custoStatus: "conhecido", status: "ativo", produtoId: "p1" }] })
    expect(sem.avisos.join(" ")).not.toMatch(/também estão no orçamento/)
  })
})
