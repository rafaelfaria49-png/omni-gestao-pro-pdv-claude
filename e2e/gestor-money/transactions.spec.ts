import { readFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"

test("central filtra, detalha e exporta o lançamento correspondente", async ({ page, isMobile }, testInfo) => {
  const pageErrors: string[] = []
  page.on("pageerror", error => pageErrors.push(error.message))
  await page.goto("/gestor-money/preview")
  await expect(page.getByTestId("gestor-money-dashboard")).toBeVisible({ timeout: 45_000 })
  await expect(page.getByTestId("synthetic-mode-banner")).toContainText("AMBIENTE DE DEMONSTRAÇÃO")
  await page.getByTestId(isMobile ? "mobile-nav-movimentacoes" : "nav-movimentacoes").click()
  const central = page.getByTestId("gestor-money-movimentacoes")
  await central.getByLabel("De", { exact: true }).fill("2026-11-01")
  await central.getByLabel("Até", { exact: true }).fill("2026-11-30")
  await central.getByRole("button", { name: "Aplicar período" }).click()
  await central.getByRole("searchbox", { name: "Buscar no histórico" }).fill("condominio")
  await central.getByLabel("Conta", { exact: true }).selectOption({ label: "Banco Inter Pessoal" })
  await central.getByLabel("Categoria", { exact: true }).selectOption({ label: "Moradia" })
  await central.getByLabel("Tipo", { exact: true }).selectOption({ label: "Saídas de dinheiro" })
  await central.getByLabel("Situação", { exact: true }).selectOption({ label: "Realizada" })
  const botao = central.getByRole("button", { name: /Aluguel \+ Condomínio/ })
  await expect(botao).toBeVisible()
  await expect(central.getByText(/^1 lançamento de /)).toBeVisible()
  await botao.click()
  await expect(botao).toHaveAttribute("aria-expanded", "true")
  await expect(central.getByText("comprovante-aluguel-nov2026.pdf", { exact: true })).toBeVisible()
  const baixarCsv = central.getByRole("button", { name: "Exportar CSV" })
  const [download] = await Promise.all([page.waitForEvent("download"), baixarCsv.click()])
  expect(download.suggestedFilename()).toBe("movimentacoes-pessoal-2026-11-01-2026-11-30.csv")
  const csv = await readFile(await download.path(), "utf8")
  expect(csv).toContain('"Aluguel + Condomínio";"Despesa";"Realizada";"2450,00"')
  expect(csv).not.toContain("Compras Mensais Supermercado")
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
  const aplicarPeriodo = async () => {
    await central.getByLabel("De", { exact: true }).fill("2026-11-01")
    await central.getByLabel("Até", { exact: true }).fill("2026-12-31")
    await central.getByRole("button", { name: "Aplicar período" }).click()
  }
  await aplicarPeriodo()
  await central.getByLabel("Tipo", { exact: true }).selectOption({ label: "Conta a pagar" })
  await expect(central.getByRole("button", { name: /Conta a pagar ·/ }).first()).toBeVisible()
  await expect(central.getByRole("button", { name: /Pró-labore 1ª Quinzena/ })).toHaveCount(0)

  const fundoInicial = await page.getByTestId("gestor-money-root").evaluate(element => getComputedStyle(element).backgroundColor)
  if (isMobile) await page.getByTestId("mobile-nav-mais").click()
  await page.getByTestId(isMobile ? "theme-toggle-mobile" : "theme-toggle-desktop").click()
  await expect.poll(() => page.getByTestId("gestor-money-root").evaluate(element => getComputedStyle(element).backgroundColor))
    .not.toBe(fundoInicial)
  if (isMobile) await page.goBack()
  await expect(central.getByRole("heading", { name: "Movimentações" })).toBeVisible()
  await testInfo.attach("movimentacoes-tema-alternado", { body: await page.screenshot(), contentType: "image/png" })

  if (isMobile) {
    await page.getByTestId("profile-pill").click()
    await page.getByTestId("profile-menu-empresa").click()
  } else {
    await page.getByTestId("profile-switch-empresa").filter({ visible: true }).click()
  }
  await expect(page.getByTestId("gestor-money-root")).toHaveAttribute("data-profile-scope", "EMPRESA")
  await aplicarPeriodo()
  await expect(central.getByRole("button", { name: /Aluguel \+ Condomínio/ })).toHaveCount(0)
  await expect(central.getByLabel("Conta", { exact: true }).locator("option", { hasText: "Banco Inter Pessoal" })).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
