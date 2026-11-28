import { fecharComprovante, abrirCaixa, abrirVendaCompleta, CLIENTE, closeDb, expect, finalizarVenda, login, novoImei, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)

async function abrirCadastroRapido(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Adicionar aparelho" }).click()
  const dlg = page.getByRole("dialog", { name: "Adicionar aparelho" })
  await expect(dlg).toBeVisible()
  await dlg.getByRole("button", { name: "Cadastrar e vender agora" }).click()
  await expect(dlg.getByRole("button", { name: "Cadastrar, liberar e reservar" })).toBeVisible({ timeout: 30_000 })
  return dlg
}

async function preencher(dlg: import("@playwright/test").Locator, imei: string, modelo: string, preco: string, custo: string) {
  await dlg.locator("#vcr-marca").fill("Apple")
  await dlg.locator("#vcr-modelo").fill(modelo)
  await dlg.locator("#vcr-arm").fill("128 GB")
  await dlg.locator("#vcr-cor").fill("Preto")
  await dlg.locator("#vcr-imei1").fill(imei)
  await dlg.locator("#vcr-conf").selectOption("sem_restricao")
  await dlg.locator("#vcr-preco").fill(preco)
  await dlg.locator("#vcr-custo-status").selectOption("conhecido")
  await dlg.locator("#vcr-custo").fill(custo)
  await dlg.getByRole("button", { name: "+ 6 meses" }).click()
}

const tag = Date.now().toString(36).slice(-4).toUpperCase() // modelo novo por execução: o saldo é agregado por modelo

test("01 Cadastro rápido na Venda Completa: abandono não vende nem duplica; venda real consome a unidade @full", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await abrirCaixa(page)
  await abrirVendaCompleta(page)

  // ── Abandono: cadastra+reserva e fecha o diálogo sem incluir na venda ─────────────────
  const imeiAband = novoImei()
  let dlg = await abrirCadastroRapido(page)
  await preencher(dlg, imeiAband, `iPhone 12 Abandono ${tag}`, "2100", "1400")
  await dlg.screenshot({ path: shot("01-cadastro-rapido-form-desktop.png") })
  await dlg.getByRole("button", { name: "Cadastrar, liberar e reservar" }).click()
  await expect(page.getByText(/cadastrado, liberado e reservado para esta venda/)).toBeVisible()
  const criada = await db.aparelhoFisico.findFirstOrThrow({ where: { storeId: STORE, imei1: imeiAband } })
  expect(criada.status).toBe("reservado")
  expect(criada.origem).toBe("cadastro_manual")
  expect(criada.restricaoStatus).toBe("conferido_sem_restricao")
  await dlg.getByRole("button", { name: "Cancelar" }).click()
  await expect(dlg).toHaveCount(0)

  // Persistido: reserva liberada, UMA unidade, UMA entrada de estoque, nenhuma venda nem reserva pendente.
  await expect.poll(async () => (await db.aparelhoFisico.findUniqueOrThrow({ where: { id: criada.id } })).status, { timeout: 30_000 }).toBe("disponivel")
  const aband = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: criada.id } })
  expect([aband.reservaToken, aband.reservadoAte]).toEqual([null, null])
  expect(await db.aparelhoFisico.count({ where: { storeId: STORE, imei1: imeiAband } })).toBe(1)
  expect(await db.aparelhoVenda.count({ where: { aparelhoId: criada.id } })).toBe(0)
  expect(await db.movimentacaoEstoque.count({ where: { storeId: STORE, produtoId: criada.produtoId, origem: "aparelho", tipo: "entrada" } })).toBe(1)
  expect((await db.produto.findUniqueOrThrow({ where: { id: criada.produtoId } })).stock).toBe(1)
  // Carrinho continua vazio: nada entrou na venda por abandono.
  await expect(page.getByText("Nenhum item adicionado")).toBeVisible()

  // Reabrir o cadastro com o MESMO IMEI não cria 2ª unidade (recusa duplicado).
  dlg = await abrirCadastroRapido(page)
  await preencher(dlg, imeiAband, `iPhone 12 Abandono ${tag}`, "2100", "1400")
  await dlg.getByRole("button", { name: "Cadastrar, liberar e reservar" }).click()
  await expect(dlg.getByRole("alert").filter({ hasText: /IMEI|duplic|já/i }).first()).toBeVisible({ timeout: 20_000 })
  expect(await db.aparelhoFisico.count({ where: { storeId: STORE, imei1: imeiAband } })).toBe(1)
  await dlg.getByRole("button", { name: "Cancelar" }).click()

  // ── Modelo NOVO cadastrado na hora: o snapshot do PDV ainda não conhece o Produto criado pelo servidor ──
  // BUG DE PRODUTO (registrado, não corrigido): a venda é barrada pelo guard "Sem cadastro no estoque desta
  // loja" até recarregar a tela. O spec prova isso, anota e segue pelo caminho suportado (recarregar).
  const imeiNovoModelo = novoImei()
  dlg = await abrirCadastroRapido(page)
  await preencher(dlg, imeiNovoModelo, `iPhone 13 Rápido ${tag}`, "2500", "1700")
  await dlg.getByRole("button", { name: "Cadastrar, liberar e reservar" }).click()
  await expect(dlg.getByRole("button", { name: "Incluir na venda" })).toBeEnabled({ timeout: 30_000 })
  await dlg.getByRole("button", { name: "Incluir na venda" }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.getByText("Garantia dos aparelhos")).toBeVisible()
  await page.screenshot({ path: shot("02-cadastro-rapido-carrinho-desktop.png"), fullPage: true })
  await page.getByRole("button", { name: /Finalizar Venda/i }).click()
  const modal = page.getByRole("dialog", { name: "Finalizar Pagamento" })
  await modal.getByRole("button", { name: /^PIX$/i }).click()
  await modal.getByRole("button", { name: "Confirmar Pagamento", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Sim, finalizar" }).click()
  const bloqueio = page.getByText(/Sem cadastro no estoque desta loja/)
  if (await bloqueio.waitFor({ state: "visible", timeout: 8_000 }).then(() => true, () => false)) {
    test.info().annotations.push({ type: "BUG-PRODUTO", description: "Cadastro rápido de MODELO NOVO: venda barrada por \"Sem cadastro no estoque desta loja\" até recarregar (snapshot do PDV sem o Produto criado)." })
    await page.screenshot({ path: shot("03-bug-cadastro-rapido-modelo-novo-desktop.png") })
    expect(await db.aparelhoVenda.count({ where: { aparelhoId: (await db.aparelhoFisico.findFirstOrThrow({ where: { storeId: STORE, imei1: imeiNovoModelo } })).id } })).toBe(0)
    await modal.getByRole("button", { name: "Cancelar" }).click()
    // Caminho suportado: recarregar. O rascunho (cliente + unidade reservada) volta e agora o Produto existe no snapshot.
    await page.reload()
    await expect(page.getByText("Garantia dos aparelhos")).toBeVisible({ timeout: 60_000 })
    await finalizarVenda(page)
  } else {
    await fecharComprovante(page)
  }
  const docs = page.getByRole("dialog", { name: "Documentos do aparelho" })
  await expect(docs).toBeVisible({ timeout: 60_000 })
  await docs.getByRole("button", { name: "Fechar" }).first().click()

  const imei = imeiNovoModelo
  const vendida = await db.aparelhoFisico.findFirstOrThrow({ where: { storeId: STORE, imei1: imei } })
  expect(vendida.status).toBe("vendido")
  expect(vendida.origem).toBe("cadastro_manual")
  const av = await db.aparelhoVenda.findFirstOrThrow({ where: { aparelhoId: vendida.id } })
  expect([av.status, av.contratualDias, av.legalDias]).toEqual(["ativa", 180, 90])
  // Custo histórico congelado na venda (commercial.historicalCost): 1700 de custo, 2500 de preço.
  const cc = await db.comercialVendaCusto.findFirstOrThrow({ where: { aparelhoVendaId: av.id } })
  expect([cc.precoVendaCentavos, cc.custoTotalCentavos, cc.completo]).toEqual([250000, 170000, true])
  // Saldo agregado do modelo: a unidade abandonada (disponível) segue 1; a vendida saiu.
  const aband2 = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: criada.id } })
  expect(aband2.status).toBe("disponivel")
  expect(await db.aparelhoFisico.count({ where: { storeId: STORE, produtoId: criada.produtoId, status: "disponivel" } })).toBe(1)
  expect((await db.produto.findUniqueOrThrow({ where: { id: criada.produtoId } })).stock).toBe(1)
})
