import type { Page } from "@playwright/test"
import { api, capabilitiesOf, closeDb, expect, login, shot, STORE_OFF, test } from "./fixtures"

test.afterAll(closeDb)

async function trocarLoja(page: Page, nome: string, id: string) {
  // Seletor de unidade do cabeçalho (o usuário de escopo STORE não acessa a seção "Lojas" das configurações).
  await page.goto("/dashboard")
  await page.getByText(/Loja Comercial E2E|Loja Sem Recursos E2E/).first().click()
  await page.getByRole("menuitem", { name: nome }).click()
  await expect.poll(() => page.evaluate(() => localStorage.getItem("assistec-pro-loja-ativa-v1"))).toBe(id)
}

async function abrirRecursos(page: Page) {
  await page.goto("/dashboard/configuracoes?sec=geral")
  const card = page.locator("#ramo-recursos")
  await expect(card.getByRole("combobox", { name: "Ramo principal" })).toBeEnabled({ timeout: 60_000 })
  return card
}

async function salvar(page: Page, card: ReturnType<Page["locator"]>) {
  await card.getByRole("button", { name: "Salvar ramo e recursos" }).click()
  await expect(page.getByText("Ramo e recursos salvos").first()).toBeVisible({ timeout: 30_000 })
}

/** Controles comerciais da Venda Completa (visíveis só com recurso OPERACIONAL). */
async function controlesDaVenda(page: Page) {
  await page.goto("/dashboard/vendas/venda-completa")
  await expect(page.getByPlaceholder("Nome, CPF ou telefone… [F2]").locator("visible=true").first()).toBeVisible({ timeout: 60_000 })
  return {
    aparelho: await page.getByRole("button", { name: "Adicionar aparelho" }).count(),
    retroativa: await page.getByRole("button", { name: /Data efetiva \(venda retroativa\)/ }).count(),
    usado: await page.getByRole("button", { name: /Usado como parte do pagamento/ }).count(),
  }
}

const RECUSAS: Array<[string, string, unknown]> = [
  ["POST", "/api/comercial/aparelhos/cadastro-rapido", {}],
  ["POST", "/api/comercial/negociacao", {}],
  ["POST", "/api/comercial/aparelhos/regularizar-venda", {}],
  ["POST", "/api/comercial/implantacao/saldo-inicial", {}],
]

test("10 Recursos multissegmento — ligar/desligar, dependência (missing) e controles/API recusando com recurso OFF @full", async ({ page }) => {
  await login(page, "dono")
  await trocarLoja(page, "Loja Sem Recursos E2E", STORE_OFF)
  const card = await abrirRecursos(page)
  await card.screenshot({ path: shot("100-recursos-card-desktop.png") })

  // Todos os recursos comerciais começam DESLIGADOS (ativação só manual), com selo "Ativação manual".
  const prep = card.getByRole("checkbox", { name: /Preparação para revenda e custos aplicados/ })
  const imei = card.getByRole("checkbox", { name: /Aparelhos por IMEI/ })
  const retro = card.getByRole("checkbox", { name: /Venda retroativa/ })
  const tradeIn = card.getByRole("checkbox", { name: /Usado como parte do pagamento/ })
  for (const c of [prep, imei, retro, tradeIn]) await expect(c).not.toBeChecked()
  expect(await capabilitiesOf(STORE_OFF).then((c) => c?.overrides ?? {})).toEqual({})

  // Com tudo OFF: nenhum controle comercial na venda e todas as APIs recusam.
  expect(await controlesDaVenda(page)).toEqual({ aparelho: 0, retroativa: 0, usado: 0 })
  for (const [m, u, b] of RECUSAS) {
    const r = await api(page, m, u, b, STORE_OFF)
    expect([403, 503], `${u} → ${r.status} ${JSON.stringify(r.json)}`).toContain(r.status)
    expect(r.status).not.toBe(200)
  }

  // Dependência real: ligar "Preparação" SEM "Aparelhos por IMEI" mostra "Requer: …" e continua NÃO operacional.
  const card2 = await abrirRecursos(page)
  await card2.getByRole("checkbox", { name: /Preparação para revenda e custos aplicados/ }).check()
  await expect(card2.getByText(/Requer: Aparelhos por IMEI/)).toBeVisible()
  await card2.screenshot({ path: shot("101-recursos-dependencia-missing-desktop.png") })
  await salvar(page, card2)
  expect((await capabilitiesOf(STORE_OFF))?.overrides?.["commercial.refurbishment"]).toBeTruthy()
  const semDep = await api(page, "GET", "/api/comercial/aparelhos/inexistente/prontuario", undefined, STORE_OFF)
  expect(semDep.status).toBe(403)

  // Liga a dependência + retroativa + usado como pagamento (UI) → controles da venda aparecem.
  const card3 = await abrirRecursos(page)
  await card3.getByRole("checkbox", { name: /Aparelhos por IMEI/ }).check()
  await card3.getByRole("checkbox", { name: /Venda retroativa/ }).check()
  await card3.getByRole("checkbox", { name: /Usado como parte do pagamento/ }).check()
  await salvar(page, card3)
  const caps = (await capabilitiesOf(STORE_OFF))?.overrides ?? {}
  expect(Object.keys(caps).sort()).toEqual(expect.arrayContaining(["catalog.serializedDevices", "commercial.refurbishment", "sales.retroactive", "sales.tradeIn"]))
  await page.goto("/dashboard/vendas/venda-completa")
  // As configurações da loja chegam depois da montagem: espera os controles aparecerem (não conta na hora).
  await expect(page.getByRole("button", { name: "Adicionar aparelho" })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole("button", { name: /Data efetiva [(]venda retroativa[)]/ })).toBeVisible()
  await expect(page.getByRole("button", { name: /Usado como parte do pagamento/ })).toBeVisible()
  await page.screenshot({ path: shot("102-venda-controles-ligados-desktop.png"), fullPage: true })
  // Agora a dependência está satisfeita: a API deixa de recusar por recurso (passa ao validador → 4xx de conteúdo ≠ RECURSO_DESATIVADO).
  const liberada = await api(page, "POST", "/api/comercial/negociacao", {}, STORE_OFF)
  expect(JSON.stringify(liberada.json)).not.toContain("RECURSO_DESATIVADO")
  // Granularidade: um recurso NÃO ligado continua recusando, mesmo com os vizinhos ligados.
  const quick = await api(page, "POST", "/api/comercial/aparelhos/cadastro-rapido", {}, STORE_OFF)
  expect(quick.status).toBe(403)
  expect(quick.json).toMatchObject({ code: "RECURSO_DESATIVADO", recurso: "sales.quickDeviceRegistration" })

  // Desliga tudo de novo pela UI → controles somem e as APIs voltam a recusar.
  const card4 = await abrirRecursos(page)
  for (const name of [/Usado como parte do pagamento/, /Venda retroativa/, /Preparação para revenda e custos aplicados/, /Aparelhos por IMEI/]) {
    await card4.getByRole("checkbox", { name }).uncheck()
  }
  await salvar(page, card4)
  await controlesDaVenda(page)
  await expect(page.getByRole("button", { name: "Adicionar aparelho" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: /Data efetiva [(]venda retroativa[)]/ })).toHaveCount(0)
  await expect(page.getByRole("button", { name: /Usado como parte do pagamento/ })).toHaveCount(0)
  for (const [m, u, b] of RECUSAS) expect([403, 503]).toContain((await api(page, m, u, b, STORE_OFF)).status)
  // Releitura após recarregar a tela de recursos.
  const card5 = await abrirRecursos(page)
  for (const c of [card5.getByRole("checkbox", { name: /Aparelhos por IMEI/ }), card5.getByRole("checkbox", { name: /Venda retroativa/ })]) await expect(c).not.toBeChecked()
})
