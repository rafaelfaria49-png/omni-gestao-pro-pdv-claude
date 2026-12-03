import type { Page } from "@playwright/test"
import { abrirCaixa, abrirVendaCompleta, api, closeDb, expect, fecharComprovante, login, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)

async function adicionar(page: Page, sku: string, nome: string) {
  const busca = page.getByPlaceholder("Adicionar: nome, SKU ou código de barras… [F3]")
  await busca.fill(sku)
  await busca.press("Enter")
  await expect(page.getByText(nome).first()).toBeVisible()
}

async function pagarPix(page: Page) {
  await page.getByRole("button", { name: /Finalizar Venda/i }).click()
  const modal = page.getByRole("dialog", { name: "Finalizar Pagamento" })
  await expect(modal).toBeVisible()
  await modal.getByRole("button", { name: /^PIX$/i }).click()
  await modal.getByRole("button", { name: "Confirmar Pagamento", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Sim, finalizar" }).click()
  await fecharComprovante(page)
}

async function novaVenda(db: Awaited<ReturnType<typeof readDb>>, antes: Set<string>) {
  const todas = await db.venda.findMany({ where: { storeId: STORE } })
  const novas = todas.filter((v) => !antes.has(v.id))
  expect(novas.length).toBe(1)
  return novas[0]!
}

test("04 Brindes (linha preço zero) + 06 Garantia por item — persistidos e relidos @full", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await abrirCaixa(page)
  const antes = new Set((await db.venda.findMany({ where: { storeId: STORE }, select: { id: true } })).map((v) => v.id))
  const capaAntes = (await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-capa" } })).stock
  const brindeAntes = (await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-brinde" } })).stock
  const entradasAntes = await db.movimentacaoFinanceira.aggregate({ where: { storeId: STORE, tipo: "entrada" }, _sum: { valor: true } })

  await abrirVendaCompleta(page)
  await adicionar(page, "E2E-CAPA", "Capa Comercial E2E")
  await adicionar(page, "E2E-BRINDE", "Película Brinde E2E")

  // ── Brinde: marca a película; exige motivo ───────────────────────────────────────────
  await page.getByRole("button", { name: "Marcar Película Brinde E2E como brinde" }).click()
  await expect(page.getByRole("button", { name: /Cobrar Película Brinde E2E/ })).toBeVisible()
  await expect(page.getByText("Brinde", { exact: true }).first()).toBeVisible()
  // Sem motivo a venda não fecha (o servidor também recusa).
  await page.getByRole("button", { name: /Finalizar Venda/i }).click()
  await expect(page.getByRole("dialog", { name: "Finalizar Pagamento" })).toHaveCount(0)
  await expect(page.getByText(/motivo/i).first()).toBeVisible()
  await page.getByLabel(/Motivo do brinde/).fill("Brinde de fidelização da campanha E2E")

  // ── Garantia por item (Capa): 30 dias não durável + 60 contratuais ───────────────────
  const bloco = page.getByTestId("venda-garantias-itens")
  await bloco.getByRole("checkbox", { name: "Garantia detalhada para Capa Comercial E2E" }).check()
  await bloco.getByLabel("Natureza de Capa Comercial E2E").selectOption("nao_duravel")
  await bloco.getByLabel("Contratual de Capa Comercial E2E").fill("60")
  await page.screenshot({ path: shot("40-brinde-garantia-carrinho-desktop.png"), fullPage: true })
  await pagarPix(page)

  const v = await novaVenda(db, antes)
  const payload = v.payload as { comercial?: { brindes?: Array<{ lineIndex: number; motivo: string }>; garantias?: Array<Record<string, unknown>> } }
  expect(payload.comercial?.brindes).toHaveLength(1)
  expect(payload.comercial!.brindes![0]!.motivo).toContain("fidelização")
  const itens = await db.itemVenda.findMany({ where: { vendaId: v.id }, orderBy: { nome: "asc" } })
  const brinde = itens.find((i) => i.inventoryId === "e2e-com-brinde")!
  const capa = itens.find((i) => i.inventoryId === "e2e-com-capa")!
  expect([brinde.precoUnitario, brinde.lineTotal]).toEqual([0, 0])
  expect([capa.precoUnitario, capa.lineTotal]).toEqual([40, 40])
  // Total = só a capa; sem receita fictícia do brinde.
  expect(v.total).toBe(40)
  const entradas = await db.movimentacaoFinanceira.aggregate({ where: { storeId: STORE, tipo: "entrada" }, _sum: { valor: true } })
  expect((entradas._sum.valor ?? 0) - (entradasAntes._sum.valor ?? 0)).toBe(40)
  // Baixa de estoque dos DOIS itens pelo motor canônico.
  expect((await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-capa" } })).stock).toBe(capaAntes - 1)
  expect((await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-brinde" } })).stock).toBe(brindeAntes - 1)

  // Garantia por item gravada pelo servidor e RELIDA pela API pública de pós-venda.
  const rel = await api(page, "GET", `/api/comercial/garantias?pedidoId=${encodeURIComponent(v.pedidoId)}`)
  expect(rel.status, JSON.stringify(rel.json)).toBe(200)
  const itensGar = (rel.json as { itens?: Array<Record<string, any>> }).itens ?? []
  expect(itensGar.length).toBeGreaterThanOrEqual(1)
  const g = itensGar[0]!
  expect(JSON.stringify(g)).toMatch(/60/)
  expect(JSON.stringify(g)).toMatch(/30/)
  expect(payload.comercial?.garantias).toHaveLength(1)

})
