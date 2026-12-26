import { describe, expect, it } from "vitest"
import type { ConsultaFinanceiraSnapshot } from "./contracts"
import { createSyntheticGestorMoneyGateway } from "./gateway"
import { gerarCsvRelatorio, projetarRelatorioFinanceiro, seriePorMes } from "./reports"

async function snapshotDe(dataInicio: string, dataFim: string): Promise<ConsultaFinanceiraSnapshot> {
  const gateway = createSyntheticGestorMoneyGateway()
  const pessoal = (await gateway.listarPerfis()).find(p => p.tipo === "PESSOAL")!
  const snapshot = await gateway.obterSnapshot({ tipo: "PESSOAL", perfilId: pessoal.perfilId }, { dataInicio, dataFim })
  return snapshot!
}

describe("seriePorMes", () => {
  it("soma cada mês do período e mantém os meses sem lançamento", async () => {
    const snapshot = await snapshotDe("2026-10-01", "2026-12-24")
    const relatorio = projetarRelatorioFinanceiro(snapshot, { granularidade: "semanal", dataInicio: "2026-10-01", dataFim: "2026-12-24" })
    const serie = seriePorMes(relatorio)
    expect(serie.map(p => p.chave)).toEqual(["2026-10", "2026-11", "2026-12"])
    const soma = (campo: "receitaCentavos" | "despesaCentavos") => serie.reduce((t, p) => t + BigInt(p[campo]), BigInt(0)).toString()
    expect(soma("receitaCentavos")).toBe(relatorio.totalReceitasCentavos)
    expect(soma("despesaCentavos")).toBe(relatorio.totalDespesasCentavos)
    expect(serie[0]).toMatchObject({ receitaCentavos: "0", despesaCentavos: "0", quantidade: 0 })
  })
})

describe("projetarRelatorioFinanceiro mensal", () => {
  it("não soma duas vezes o mês que já veio pronto na evolução", async () => {
    const snapshot = await snapshotDe("2026-10-01", "2026-12-24")
    const { serieTemporal } = projetarRelatorioFinanceiro(snapshot, { granularidade: "mensal", dataInicio: "2026-10-01", dataFim: "2026-12-24" })
    for (const ponto of snapshot.evolucaoMensal) {
      expect(serieTemporal.find(p => p.chave === ponto.mes)?.despesaCentavos ?? ponto.despesaCentavos).toBe(ponto.despesaCentavos)
    }
  })
})

describe("gerarCsvRelatorio", () => {
  it("impede que uma descrição vire fórmula na planilha", async () => {
    const snapshot = await snapshotDe("2026-11-01", "2026-11-30")
    const [primeiro] = snapshot.eventos.filter(e => !e.transferencia && e.dia.startsWith("2026-11"))
    primeiro.descricao = '=SOMA(1;1) "x"'
    const relatorio = projetarRelatorioFinanceiro(snapshot, { granularidade: "semanal", dataInicio: "2026-11-01", dataFim: "2026-11-30" })
    expect(gerarCsvRelatorio(snapshot, relatorio)).toContain(`"'=SOMA(1;1) ""x"""`)
  })
})
