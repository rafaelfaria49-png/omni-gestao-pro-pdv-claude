import { readFile } from "node:fs/promises"
import { expect, test, type Page } from "@playwright/test"

/** A folha de filtros fica fora da central: abre, escolhe o intervalo e devolve a folha aberta. */
async function abrirFiltros(page: Page, de: string, ate: string) {
  await page.getByTestId("gestor-money-movimentacoes").getByRole("button", { name: /^Filtros/ }).click()
  const filtros = page.getByTestId("transactions-filters")
  await filtros.getByRole("button", { name: "Escolher datas" }).click()
  await filtros.getByLabel("De", { exact: true }).fill(de)
  await filtros.getByLabel("Até", { exact: true }).fill(ate)
  return filtros
}

test("central filtra, detalha e exporta o lançamento correspondente", async ({ page, isMobile }, testInfo) => {
  const pageErrors: string[] = []
  page.on("pageerror", error => pageErrors.push(error.message))
  await page.goto("/gestor-money/preview")
  await expect(page.getByTestId("gestor-money-dashboard")).toBeVisible({ timeout: 45_000 })
  await expect(page.getByTestId("synthetic-mode-banner")).toContainText("AMBIENTE DE DEMONSTRAÇÃO")
  await page.getByTestId(isMobile ? "mobile-nav-movimentacoes" : "nav-movimentacoes").click()
  const central = page.getByTestId("gestor-money-movimentacoes")
  await central.getByRole("searchbox", { name: "Buscar movimentos" }).fill("condominio")
  const filtros = await abrirFiltros(page, "2026-11-01", "2026-11-30")
  await filtros.getByLabel("Conta", { exact: true }).selectOption({ label: "Banco Inter Pessoal" })
  await filtros.getByLabel("Categoria", { exact: true }).selectOption({ label: "Moradia" })
  await filtros.getByLabel("Tipo", { exact: true }).selectOption({ label: "Saídas de dinheiro" })
  await filtros.getByRole("button", { name: "Realizada" }).click()
  const baixarPlanilha = filtros.getByRole("button", { name: "Baixar planilha" })
  await expect(baixarPlanilha).toBeEnabled()
  const [download] = await Promise.all([page.waitForEvent("download"), baixarPlanilha.click()])
  expect(download.suggestedFilename()).toBe("movimentacoes-pessoal-2026-11-01-2026-11-30.csv")
  const csv = await readFile(await download.path(), "utf8")
  expect(csv).toContain('"Aluguel + Condomínio";"Despesa";"Realizada";"2450,00"')
  expect(csv).not.toContain("Compras Mensais Supermercado")

  await filtros.getByRole("button", { name: "Ver 1 movimento", exact: true }).click()
  await expect(filtros).toBeHidden()
  await expect(central.getByRole("button", { name: "Filtros (3 em uso)" })).toBeVisible()
  await central.getByRole("button", { name: /Aluguel \+ Condomínio/ }).click()
  const cupom = page.getByTestId("transaction-sheet")
  await expect(cupom.getByText("comprovante-aluguel-nov2026.pdf", { exact: true })).toBeVisible()
  await expect(cupom.getByText("Imobiliária Central")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  expect(pageErrors).toEqual([])
  await testInfo.attach("movimentacoes-detalhe", { body: await page.screenshot(), contentType: "image/png" })
})

test("central separa obrigações do caixa e troca perfil em ambos os temas", async ({ page, isMobile }, testInfo) => {
  const pageErrors: string[] = []
  page.on("pageerror", error => pageErrors.push(error.message))
  await page.goto("/gestor-money/preview")
  await expect(page.getByTestId("gestor-money-dashboard")).toBeVisible({ timeout: 45_000 })
  await page.getByTestId(isMobile ? "mobile-nav-movimentacoes" : "nav-movimentacoes").click()
  const central = page.getByTestId("gestor-money-movimentacoes")
  const abrirNovembroEDezembro = () => abrirFiltros(page, "2026-11-01", "2026-12-31")
  const filtros = await abrirNovembroEDezembro()
  await filtros.getByRole("button", { name: /^Ver \d+ movimentos$/ }).click()
  await central.getByRole("button", { name: "A pagar", exact: true }).click()
  await expect(central.getByText("Total em aberto")).toBeVisible()
  await expect(central.getByRole("button", { name: /Conta a pagar ·/ }).first()).toBeVisible()
  await expect(central.getByRole("button", { name: /Pró-labore 1ª Quinzena/ })).toHaveCount(0)

  const fundoInicial = await page.getByTestId("gestor-money-root").evaluate(element => getComputedStyle(element).backgroundColor)
  if (isMobile) await page.getByTestId("mobile-nav-mais").click()
  await page.getByTestId(isMobile ? "theme-toggle-mobile" : "theme-toggle-desktop").click()
  await expect.poll(() => page.getByTestId("gestor-money-root").evaluate(element => getComputedStyle(element).backgroundColor))
    .not.toBe(fundoInicial)
  if (isMobile) await page.goBack()
  await expect(central.getByRole("heading", { name: "Movimentos", exact: true })).toBeVisible()
  await testInfo.attach("movimentacoes-tema-alternado", { body: await page.screenshot(), contentType: "image/png" })

  if (isMobile) {
    await page.getByTestId("profile-pill").click()
    await page.getByTestId("profile-menu-empresa").click()
  } else {
    await page.getByTestId("profile-switch-empresa").filter({ visible: true }).click()
  }
  await expect(page.getByTestId("gestor-money-root")).toHaveAttribute("data-profile-scope", "EMPRESA")
  await expect(central.getByRole("button", { name: "Tudo", exact: true })).toHaveAttribute("aria-pressed", "true")
  await abrirNovembroEDezembro()
  await expect(central.getByRole("button", { name: /Aluguel \+ Condomínio/, includeHidden: true })).toHaveCount(0)
  await expect(filtros.getByLabel("Conta", { exact: true }).locator("option", { hasText: "Banco Inter Pessoal" })).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
