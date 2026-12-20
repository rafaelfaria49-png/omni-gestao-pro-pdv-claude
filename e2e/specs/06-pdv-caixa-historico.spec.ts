import { test, expect } from "@playwright/test"
import { dismissFirstAccessWizardIfPresent, ensureCaixaAberto, selecionarTerminalSeSolicitado } from "../helpers"

test.describe("PDV — Fase 2 (caixa + histórico)", () => {
  test("abre caixa, confirma aberto e navega para histórico de vendas", async ({ page }) => {
    await page.goto("/dashboard/vendas")
    await dismissFirstAccessWizardIfPresent(page)
    // O PDV exige escolher o terminal deste computador antes do caixa (mesmo fluxo do spec 02).
    await selecionarTerminalSeSolicitado(page)

    await expect(
      page.getByPlaceholder(/Código \/ Bipe|Buscar produto|Digite produto|código/i),
    ).toBeVisible({ timeout: 45_000 })

    await ensureCaixaAberto(page)
    await expect(page.getByText("Caixa Aberto", { exact: false }).first()).toBeVisible({ timeout: 15_000 })

    // Rota legada: redireciona para o histórico oficial (/dashboard/vendas-arquivo-geral, título "Vendas").
    await page.goto("/dashboard/historico-vendas")
    await dismissFirstAccessWizardIfPresent(page)
    await expect(page).toHaveURL(/\/dashboard\/vendas-arquivo-geral/, { timeout: 30_000 })

    await expect(page.getByRole("heading", { name: /^Vendas$/ })).toBeVisible({ timeout: 30_000 })
    await expect(
      page.getByPlaceholder(/Buscar por cupom, cliente, produto\/SKU ou ID da venda/i),
    ).toBeVisible({ timeout: 15_000 })
  })
})
