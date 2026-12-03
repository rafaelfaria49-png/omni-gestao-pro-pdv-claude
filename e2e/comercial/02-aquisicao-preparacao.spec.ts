import { api, closeDb, expect, login, newPage, novoImei, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)

const tag = Date.now().toString(36).slice(-4).toUpperCase()
const MODELO = `Galaxy S21 Avariado ${tag}`

async function abrirAparelhos(page: import("@playwright/test").Page) {
  await page.goto("/dashboard/cadastros-v2?aba=aparelhos")
  await expect(page.getByRole("heading", { name: "Aparelhos", exact: true })).toBeVisible({ timeout: 60_000 })
}

test("02 Compra de aparelho danificado sem preço final → preparação progressiva (peça do estoque + material preexistente) → liberação só após concluir @full", async ({ browser }) => {
  const db = await readDb()
  const imei = novoImei()

  // ── Compra do cliente (vendedor registra; sem preço final) ────────────────────────────
  const vend = (await newPage(browser)).page
  await login(vend, "vendedor")
  await abrirAparelhos(vend)
  await vend.getByRole("button", { name: "Comprar de cliente" }).first().click()
  const w = vend.getByRole("dialog", { name: "Comprar aparelho de cliente" })
  await w.locator("#cc-nome").fill("Joana Avaria Sintética")
  await w.locator("#cc-doc").fill("111.444.777-35")
  await w.getByRole("button", { name: "Continuar" }).click()
  // Etapa "estado": o bloco de estado/defeitos só existe com `commercial.refurbishment` operacional.
  await expect(w.getByRole("heading", { name: "Estado na compra" })).toBeVisible({ timeout: 30_000 })
  await w.locator("#cc-funcionamento").selectOption("danificado")
  await w.locator("#cc-finalidade").selectOption("preparacao")
  await w.locator("#cc-defeitos").fill("Tela trincada e bateria viciada")
  await w.locator("#cc-marca").fill("Samsung")
  await w.locator("#cc-modelo").fill(MODELO)
  await w.locator("#cc-arm").fill("128 GB")
  await w.locator("#cc-imei1").fill(imei)
  // Preço de venda FICA em branco: o aparelho é precificado depois da preparação.
  await expect(w.locator("#cc-preco")).toHaveValue("")
  await w.screenshot({ path: shot("20-compra-avariado-estado-desktop.png") })
  await w.getByRole("button", { name: "Continuar" }).click()
  await w.locator("#cc-valor").fill("350")
  await w.getByRole("button", { name: "Continuar" }).click()
  await w.getByRole("button", { name: "Registrar compra" }).click()
  await expect(w.getByText(/Protocolo AQ-\d{4}-\d{4} registrado/)).toBeVisible({ timeout: 30_000 })
  await w.getByRole("button", { name: "Concluir" }).click()
  await vend.context().close()

  const aq = await db.aparelhoAquisicao.findFirstOrThrow({ where: { storeId: STORE, aparelhos: { some: { imei1: imei } } }, include: { aparelhos: true } })
  expect([aq.status, aq.valorTotal]).toEqual(["aguardando_aprovacao", 350])
  expect(aq.aparelhos[0]!.precoVenda).toBe(0)
  expect(aq.aparelhos[0]!.propriedade).toBe("aguardando_aquisicao")
  // Sem estoque antes da aprovação.
  expect(await db.movimentacaoEstoque.count({ where: { storeId: STORE, documento: aq.aparelhos[0]!.codigoInterno } })).toBe(0)

  // ── Gerente aprova ────────────────────────────────────────────────────────────────────
  const ger = (await newPage(browser)).page
  await login(ger, "gerente")
  await abrirAparelhos(ger)
  await ger.getByRole("button", { name: /Compras de cliente/ }).click()
  await ger.getByRole("button", { name: "Aprovar" }).click()
  await expect(ger.getByText(/Compra aprovada/)).toBeVisible()
  await expect.poll(async () => (await db.aparelhoAquisicao.findUniqueOrThrow({ where: { id: aq.id } })).status).toBe("confirmada")
  const unit = await db.aparelhoFisico.findFirstOrThrow({ where: { storeId: STORE, imei1: imei } })
  const perfil = await db.comercialPerfilUnidade.findFirstOrThrow({ where: { aparelhoId: unit.id } })
  expect([perfil.funcionamento, perfil.finalidade, perfil.defeitos]).toEqual(["danificado", "preparacao", "Tela trincada e bateria viciada"])
  expect(unit.status).not.toBe("disponivel")

  // ── Prontuário: preparação progressiva com peça do estoque (UI) ───────────────────────
  await abrirAparelhos(ger)
  await ger.getByRole("button", { name: "Aparelhos", exact: true }).last().click()
  await ger.getByLabel("Buscar aparelhos").fill(imei.slice(-6))
  await expect(ger.locator("tbody tr")).toHaveCount(1)
  await ger.locator("tbody tr").first().getByRole("button").last().click()
  const ficha = ger.getByRole("dialog").filter({ hasText: "Linha do tempo" })
  await ficha.getByRole("button", { name: "Prontuário comercial" }).click()
  const pront = ger.getByRole("dialog", { name: /Prontuário comercial/ })
  await expect(pront.getByRole("tab", { name: /Preparação/ })).toBeVisible({ timeout: 30_000 })

  await pront.getByRole("tab", { name: /Preparação/ }).click()
  await pront.getByRole("button", { name: "Iniciar / voltar à preparação" }).click()
  await expect(pront.getByTestId("etapa-atual")).toHaveText("Em preparação", { timeout: 20_000 })
  await expect.poll(async () => (await db.comercialPerfilUnidade.findFirstOrThrow({ where: { aparelhoId: unit.id } })).etapaPreparacao).toBe("em_preparacao")

  await pront.getByRole("tab", { name: /Custos/ }).click()
  const form = pront.getByRole("form", { name: "Adicionar custo" })
  // (a) peça do ESTOQUE: valor vem do custo médio (35,00), baixa 1 unidade pelo ledger.
  await form.locator("#pc-origem").selectOption("estoque")
  await form.locator("#pc-produto").fill("Bateria Pe")
  await form.getByRole("button", { name: /Bateria Peça E2E/ }).click()
  await form.locator("#pc-descricao").fill("Bateria nova")
  await expect(form.getByTestId("efeito-financeiro")).toBeVisible()
  await pront.screenshot({ path: shot("21-prontuario-custo-estoque-desktop.png") })
  await form.getByRole("button", { name: "Aplicar custo" }).click()
  await expect.poll(() => db.comercialCustoLancamento.count({ where: { storeId: STORE, aparelhoId: unit.id, status: "ativo" } }), { timeout: 30_000 }).toBe(1)
  const pecaEstoque = await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-peca" } })
  expect(pecaEstoque.stock).toBeLessThanOrEqual(9)
  const l1 = await db.comercialCustoLancamento.findFirstOrThrow({ where: { storeId: STORE, aparelhoId: unit.id } })
  expect([l1.origem, l1.valorCentavos]).toEqual(["estoque", 3500])

  // (b) material PREEXISTENTE (já pago antes do sistema): sem saída financeira hoje.
  await form.locator("#pc-origem").selectOption("preexistente")
  await form.locator("#pc-descricao").fill("Tela usada comprada em 2025")
  await form.locator("#pc-valor").fill("80,00")
  await form.locator("#pc-justificativa").fill("Material pago antes da implantação do sistema")
  await form.getByRole("button", { name: "Aplicar custo" }).click()
  await expect.poll(() => db.comercialCustoLancamento.count({ where: { storeId: STORE, aparelhoId: unit.id, status: "ativo" } }), { timeout: 30_000 }).toBe(2)
  const l2 = await db.comercialCustoLancamento.findFirstOrThrow({ where: { storeId: STORE, aparelhoId: unit.id, origem: "preexistente" } })
  expect(l2.valorCentavos).toBe(8000)
  await pront.screenshot({ path: shot("22-prontuario-custos-desktop.png") })

  // Composição persistida: custo de aquisição 350 + 35 + 80, relida da API do prontuário.
  const pr = await api(ger, "GET", `/api/comercial/aparelhos/${unit.id}/prontuario`)
  expect(pr.status).toBe(200)
  expect(JSON.stringify(pr.json)).toContain("Tela usada comprada em 2025")

  // ── Liberação BLOQUEADA enquanto a preparação não conclui ─────────────────────────────
  await ger.keyboard.press("Escape")
  const conf = await api(ger, "POST", `/api/aparelhos/${unit.id}/acao`, { acao: "conferencia", resultado: "sem_restricao", fonte: "Consulta manual QA" })
  expect(conf.status, JSON.stringify(conf.json)).toBe(200)
  // Preço definido (a liberação sem preço é recusada por PRECO_OBRIGATORIO); o que trava agora é a preparação.
  const preco = await api(ger, "PATCH", `/api/aparelhos/${unit.id}`, { precoVenda: 1200 })
  expect(preco.status, JSON.stringify(preco.json)).toBeLessThan(300)
  const bloqueada = await api(ger, "POST", `/api/aparelhos/${unit.id}/acao`, { acao: "liberar" })
  expect(bloqueada.status).toBe(409)
  expect(bloqueada.json).toMatchObject({ code: "PREPARACAO_PENDENTE" })
  expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: unit.id } })).status).not.toBe("disponivel")

  // ── Conclui a preparação (UI) e libera ────────────────────────────────────────────────
  await ger.getByRole("dialog", { name: /Prontuário comercial/ }).getByRole("tab", { name: /Preparação/ }).click().catch(() => {})
  const dlg = ger.getByRole("dialog", { name: /Prontuário comercial/ })
  if (!(await dlg.isVisible().catch(() => false))) {
    await ger.getByRole("dialog").filter({ hasText: "Linha do tempo" }).getByRole("button", { name: "Prontuário comercial" }).click()
    await ger.getByRole("dialog", { name: /Prontuário comercial/ }).getByRole("tab", { name: /Preparação/ }).click()
  }
  await ger.getByRole("dialog", { name: /Prontuário comercial/ }).getByRole("button", { name: "Concluir preparação" }).click()
  await expect.poll(async () => (await db.comercialPerfilUnidade.findFirstOrThrow({ where: { aparelhoId: unit.id } })).etapaPreparacao, { timeout: 20_000 }).toBe("concluida")
  const liberada = await api(ger, "POST", `/api/aparelhos/${unit.id}/acao`, { acao: "liberar" })
  expect(liberada.status, JSON.stringify(liberada.json)).toBe(200)
  const final = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: unit.id } })
  expect([final.status, final.precoVenda]).toEqual(["disponivel", 1200])
  expect((await db.produto.findUniqueOrThrow({ where: { id: final.produtoId } })).stock).toBe(1)
  await ger.context().close()
})
