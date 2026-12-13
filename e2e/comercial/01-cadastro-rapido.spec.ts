import type { Locator, Page } from "@playwright/test"
import { fecharComprovante, abrirCaixa, abrirVendaCompleta, closeDb, expect, login, novoImei, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)

async function abrirCadastroRapido(page: Page) {
  await page.getByRole("button", { name: "Adicionar aparelho" }).click()
  const dlg = page.getByRole("dialog", { name: "Adicionar aparelho" })
  await expect(dlg).toBeVisible()
  await dlg.getByRole("button", { name: "Cadastrar e vender agora" }).click()
  await expect(dlg.getByRole("button", { name: "Cadastrar para esta venda" })).toBeVisible({ timeout: 30_000 })
  return dlg
}

async function preencher(dlg: Locator, imei: string, modelo: string, preco: string, custo: string) {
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

async function confirmarDestino(page: Page, dlg: Locator, escolha: string) {
  const resposta = page.waitForResponse((r) =>
    r.request().method() === "PATCH" && new URL(r.url()).pathname === "/api/comercial/aparelhos/cadastro-rapido",
  )
  await dlg.getByRole("button", { name: escolha, exact: true }).click()
  expect((await resposta).status()).toBe(200)
  await expect(dlg).toHaveCount(0)
}

const tag = Date.now().toString(36).slice(-4).toUpperCase() // modelo novo por execução: o saldo é agregado por modelo

test("01 Cadastro rápido na Venda Completa: abandono mantém pendente e venda real consome a unidade @full", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await abrirCaixa(page)
  await abrirVendaCompleta(page)

  const imeiAband = novoImei()
  let dlg = await abrirCadastroRapido(page)
  await preencher(dlg, imeiAband, `iPhone 12 Abandono ${tag}`, "2100", "1400")
  await dlg.screenshot({ path: shot("01-cadastro-rapido-form-desktop.png") })
  await dlg.getByRole("button", { name: "Cadastrar para esta venda" }).click()
  await expect(dlg.getByText(/Aparelho cadastrado para este atendimento/)).toBeVisible()
  const criada = await db.aparelhoFisico.findFirstOrThrow({ where: { storeId: STORE, imei1: imeiAband } })
  expect(criada.status).toBe("aguardando_conferencia")
  expect(criada.origem).toBe("cadastro_manual")
  expect(criada.restricaoStatus).toBe("conferido_sem_restricao")
  await dlg.getByRole("button", { name: "Cancelar", exact: true }).click()
  const destino = page.getByRole("dialog", { name: "Destino do aparelho" })
  await expect(destino.getByRole("button", { name: "Salvar aparelho no estoque" })).toBeVisible()
  await expect(destino.getByRole("button", { name: "Cancelar cadastro" })).toBeVisible()
  await confirmarDestino(page, destino, "Salvar como pendente")
  await expect(dlg).toHaveCount(0)
  const aband = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: criada.id } })
  expect(aband.status).toBe("aguardando_conferencia")
  expect([aband.reservaToken, aband.reservadoAte]).toEqual([null, null])
  expect(await db.aparelhoFisico.count({ where: { storeId: STORE, imei1: imeiAband } })).toBe(1)
  expect(await db.aparelhoVenda.count({ where: { aparelhoId: criada.id } })).toBe(0)
  expect(await db.movimentacaoEstoque.count({ where: { storeId: STORE, produtoId: criada.produtoId, origem: "aparelho", tipo: "entrada" } })).toBe(0)
  expect((await db.produto.findUniqueOrThrow({ where: { id: criada.produtoId } })).stock).toBe(0)
  await expect(page.getByText("Nenhum item adicionado")).toBeVisible()

  // Reabrir o cadastro com o MESMO IMEI não cria 2ª unidade (recusa duplicado).
  dlg = await abrirCadastroRapido(page)
  await preencher(dlg, imeiAband, `iPhone 12 Abandono ${tag}`, "2100", "1400")
  await dlg.getByRole("button", { name: "Cadastrar para esta venda" }).click()
  await expect(dlg.getByRole("alert").filter({ hasText: /IMEI|duplic|já/i }).first()).toBeVisible({ timeout: 20_000 })
  expect(await db.aparelhoFisico.count({ where: { storeId: STORE, imei1: imeiAband } })).toBe(1)
  await dlg.getByRole("button", { name: "Cancelar", exact: true }).click()

  // Modelo novo sem saldo: só o servidor valida a reserva e faz a entrada na venda.
  const imeiNovoModelo = novoImei()
  dlg = await abrirCadastroRapido(page)
  await preencher(dlg, imeiNovoModelo, `iPhone 13 Rápido ${tag}`, "2500", "1700")
  await dlg.getByRole("button", { name: "Cadastrar para esta venda" }).click()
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
  await expect(page.getByText(/Sem cadastro no estoque desta loja/)).toHaveCount(0)
  await fecharComprovante(page)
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
  expect((await db.produto.findUniqueOrThrow({ where: { id: vendida.produtoId } })).stock).toBe(0)
  expect(await db.movimentacaoEstoque.count({ where: { storeId: STORE, produtoId: vendida.produtoId } })).toBe(2)
})

test("01-B Cadastro rápido: liberar estoque, cancelar cadastro e fechar sem resolução @full", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await abrirCaixa(page)
  await abrirVendaCompleta(page)
  const destino = page.getByRole("dialog", { name: "Destino do aparelho" })

  async function cadastrar(modelo: string) {
    const imei = novoImei()
    const dlg = await abrirCadastroRapido(page)
    await preencher(dlg, imei, modelo, "2150", "1500")
    await dlg.getByRole("button", { name: "Cadastrar para esta venda" }).click()
    await expect(dlg.getByText(/Aparelho cadastrado para este atendimento/)).toBeVisible()
    const unit = await db.aparelhoFisico.findFirstOrThrow({ where: { storeId: STORE, imei1: imei } })
    return { dlg, unit }
  }

  const estoque = await cadastrar(`iPhone Liberado ${tag}`)
  await estoque.dlg.getByRole("button", { name: "Incluir na venda" }).click()
  await page.getByRole("button", { name: "Limpar tudo" }).click()
  await confirmarDestino(page, destino, "Salvar aparelho no estoque")
  expect(await db.aparelhoFisico.findUnique({ where: { id: estoque.unit.id } })).toMatchObject({ status: "disponivel", reservaToken: null })
  expect((await db.produto.findUniqueOrThrow({ where: { id: estoque.unit.produtoId } })).stock).toBe(1)
  expect(await db.movimentacaoEstoque.count({ where: { storeId: STORE, produtoId: estoque.unit.produtoId, tipo: "entrada" } })).toBe(1)

  const cancelada = await cadastrar(`iPhone Cancelado ${tag}`)
  await cancelada.dlg.getByRole("button", { name: "Cancelar", exact: true }).click()
  await confirmarDestino(page, destino, "Cancelar cadastro")
  await expect(cancelada.dlg).toHaveCount(0)
  expect(await db.aparelhoFisico.findUnique({ where: { id: cancelada.unit.id } })).toMatchObject({ status: "baixado", imei1: cancelada.unit.imei1 })
  expect(await db.aparelhoEvento.findFirst({ where: { storeId: STORE, aparelhoId: cancelada.unit.id, tipo: "cadastro_rapido_destino" } })).toMatchObject({
    dados: { destino: "cancelar" },
  })

  await abrirVendaCompleta(page)
  const saida = await cadastrar(`iPhone Voltar ${tag}`)
  await saida.dlg.getByRole("button", { name: "Incluir na venda" }).click()
  await page.getByRole("button", { name: "Voltar", exact: true }).click()
  await destino.getByRole("button", { name: "Voltar à venda" }).click()
  await expect(page.getByText("Garantia dos aparelhos")).toBeVisible()
  await page.getByRole("button", { name: "Voltar", exact: true }).click()
  await confirmarDestino(page, destino, "Salvar como pendente")
  await expect(page).toHaveURL(/\/dashboard\/vendas-hub(?:\?.*)?$/)
  expect(await db.aparelhoFisico.findUnique({ where: { id: saida.unit.id } })).toMatchObject({ status: "aguardando_conferencia", reservaToken: null })
  await abrirVendaCompleta(page)
  await expect(page.getByText("Garantia dos aparelhos")).toHaveCount(0)

  const perdida = await cadastrar(`iPhone Aba Fechada ${tag}`)
  await page.reload()
  await expect(perdida.dlg).toHaveCount(0)
  expect(await db.aparelhoFisico.findUnique({ where: { id: perdida.unit.id } })).toMatchObject({ status: "aguardando_conferencia", entradaEstoqueEm: null })
  expect(await db.movimentacaoEstoque.count({ where: { storeId: STORE, produtoId: { in: [cancelada.unit.produtoId, perdida.unit.produtoId] } } })).toBe(0)
})
