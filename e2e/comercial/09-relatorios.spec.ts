import { closeDb, expect, login, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)

/** Valor impresso logo abaixo do rótulo do indicador (a Central imprime "rótulo \n valor"). */
function valorDe(texto: string, rotulo: string): string {
  const linhas = texto.split("\n").map((l) => l.trim()).filter(Boolean)
  const i = linhas.findIndex((l) => l === rotulo)
  expect(i, `indicador "${rotulo}" presente`).toBeGreaterThanOrEqual(0)
  return linhas[i + 1] ?? ""
}

test("09 Central de Relatórios (comercial) reflete os dados criados pelos fluxos anteriores @full @visual", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await page.goto("/dashboard/relatorios/comercial")
  await expect(page.getByRole("heading", { name: /Aparelhos e custos comerciais/ }).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText("Indicadores comerciais")).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText("Brindes no período", { exact: true })).toBeVisible({ timeout: 60_000 })
  const texto = await page.locator("main").innerText()
  await page.screenshot({ path: shot(`90-relatorio-comercial-${test.info().project.name}.png`), fullPage: true })

  // Esperados lidos do BANCO (o relatório precisa concordar com o que a aplicação gravou).
  const vendas = await db.venda.findMany({ where: { storeId: STORE } })
  const retro = vendas.filter((v) => (v.payload as { comercial?: { retroativa?: unknown } })?.comercial?.retroativa).length
  const brindes = vendas.reduce((s, v) => s + (((v.payload as { comercial?: { brindes?: unknown[] } })?.comercial?.brindes ?? []).length), 0)
  const usados = await db.aparelhoAquisicao.count({ where: { storeId: STORE, aparelhos: { some: { origem: "negociacao" } } } })
  const aqUsados = await db.aparelhoAquisicao.aggregate({ where: { storeId: STORE, aparelhos: { some: { origem: "negociacao" } } }, _sum: { valorTotal: true } })
  const devolvidos = await db.devolucaoVenda.count({ where: { storeId: STORE, vendaLocalId: { in: vendas.map((v) => v.pedidoId) } } })
  const brl = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n).replace(/ /g, " ")

  if (test.info().project.name === "desktop-light") {
    expect(retro).toBeGreaterThanOrEqual(3)
    expect(valorDe(texto, "Vendas retroativas no período (data efetiva)")).toBe(String(retro))
    expect(brindes).toBeGreaterThanOrEqual(1)
    expect(valorDe(texto, "Brindes no período")).toBe(String(brindes))
    expect(usados).toBeGreaterThanOrEqual(2)
    expect(valorDe(texto, "Vendas com usado na negociação")).toBe(String(usados))
    expect(valorDe(texto, "Valor total dos usados recebidos").replace(/\s/g, " ")).toBe(brl(aqUsados._sum.valorTotal ?? 0))
    expect(valorDe(texto, "Diferença a favor do cliente — conta a pagar").replace(/\s/g, " ")).toBe(brl(1000))
    expect(valorDe(texto, "Devoluções de aparelhos no período")).toBe(String(devolvidos > 0 ? await db.aparelhoVenda.count({ where: { storeId: STORE, status: { not: "ativa" } } }) : 0))
    expect(valorDe(texto, "Custos aplicados no período").replace(/\s/g, " ")).toBe(brl(115))
    expect(valorDe(texto, "Custos apropriados a OS no período")).not.toMatch(/^R\$\s0,00$/)
    expect(texto).toContain("Ajustes retroativos de caixa")
  } else {
    // Passada leve (outros temas/larguras): renderiza, com cabeçalho e indicadores reais (não zerados).
    expect(valorDe(texto, "Brindes no período")).toBe(String(brindes))
  }
})
