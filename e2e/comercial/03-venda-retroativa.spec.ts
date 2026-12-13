import { createHash } from "node:crypto"
import type { Page } from "@playwright/test"
import { abrirCaixa, abrirVendaCompleta, api, closeDb, expect, fecharComprovante, login, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)

/** Dia civil (America/Sao_Paulo) de `n` dias atrás, YYYY-MM-DD. */
function diaAtras(n: number): string {
  const d = new Date(Date.now() - n * 86_400_000)
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d)
}
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex")

async function adicionarCapa(page: Page) {
  const busca = page.getByPlaceholder("Adicionar: nome, SKU ou código de barras… [F3]")
  await busca.fill("E2E-CAPA")
  await busca.press("Enter")
  await expect(page.getByText("Capa Comercial E2E").first()).toBeVisible()
}

async function abrirPainelRetroativo(page: Page, modo: RegExp, dia: string, justificativa: string) {
  await page.getByRole("button", { name: /Data efetiva \(venda retroativa\)/ }).click()
  await page.getByLabel("Registrar com data efetiva anterior a hoje").click()
  await page.getByRole("radio", { name: modo }).click()
  await page.locator("#venda-retroativa-data").fill(dia)
  await page.locator("#venda-retroativa-justificativa").fill(justificativa)
}

const conhecidas = new Set<string>()
/** Vendas existentes quando o spec começou serão ignoradas; devolve a venda NOVA criada pelo passo atual. */
async function ultimaVenda() {
  const db = await readDb()
  const todas = await db.venda.findMany({ where: { storeId: STORE } })
  const novas = todas.filter((v) => !conhecidas.has(v.id))
  expect(novas.length, "uma venda nova por passo").toBe(1)
  conhecidas.add(novas[0]!.id)
  return novas[0]!
}
async function memorizarVendas() { for (const v of await (await readDb()).venda.findMany({ where: { storeId: STORE }, select: { id: true } })) conhecidas.add(v.id) }

let pedidoA = ""
const TAG = Date.now().toString(36).slice(-4).toUpperCase()
const DESC_C = `Recebimento avulso anotado ${TAG} (C)`

test("03A Venda retroativa A — data efetiva anterior, pagamento HOJE no caixa de hoje @full", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await abrirCaixa(page)
  await memorizarVendas()
  const entradasAntes = await db.movimentacaoFinanceira.count({ where: { storeId: STORE, tipo: "entrada" } })
  await abrirVendaCompleta(page)
  await adicionarCapa(page)
  const dia = diaAtras(5)
  await abrirPainelRetroativo(page, /Pagamento hoje/, dia, "Venda anotada no caderno e lançada agora (A)")
  await page.screenshot({ path: shot("30-retroativa-A-painel-desktop.png"), fullPage: true })
  await page.getByRole("button", { name: /Finalizar Venda/i }).click()
  const modal = page.getByRole("dialog", { name: "Finalizar Pagamento" })
  await expect(modal).toBeVisible()
  await modal.getByRole("button", { name: /^PIX$/i }).click()
  await modal.getByRole("button", { name: "Confirmar Pagamento", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Sim, finalizar" }).click()
  await fecharComprovante(page)

  const v = await ultimaVenda()
  pedidoA = v.pedidoId
  const retro = (v.payload as { comercial?: { retroativa?: { modo?: string; dataEfetivaVenda?: string; justificativa?: string } } }).comercial?.retroativa
  expect(retro).toMatchObject({ modo: "pagamento_hoje", dataEfetivaVenda: dia })
  expect(retro?.justificativa).toContain("caderno")
  // Pagamento de HOJE: entrada financeira criada agora, sem ajuste retroativo de caixa.
  expect(await db.movimentacaoFinanceira.count({ where: { storeId: STORE, tipo: "entrada" } })).toBeGreaterThan(entradasAntes)
  expect(await db.caixaRegularizacao.count({ where: { storeId: STORE, vendaId: v.id } })).toBe(0)
  expect((await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-capa" } })).stock).toBeLessThanOrEqual(19)
})

test("03B Regularização — sessão FECHADA original: total original, ajustes, regularizado; fechamento intacto @full", async ({ page }) => {
  const db = await readDb()
  const dia = diaAtras(3)
  // Fixture de teste: o app só cria sessões "agora"; uma sessão FECHADA de 3 dias atrás é inserida
  // no banco DESCARTÁVEL (única escrita fora da aplicação neste spec).
  const abertaEm = new Date(`${dia}T11:00:00.000Z`)
  const fechadaEm = new Date(`${dia}T21:00:00.000Z`)
  const sessao = await db.sessaoCaixa.create({ data: {
    storeId: STORE, operador: "Caixa Histórico E2E", saldoInicial: 100, saldoFinal: 250, saldoContado: 250, status: "FECHADA",
    abertaEm, fechadaEm, terminalId: "PDV1", payload: { fixture: "e2e-historica", dinheiroEncerrado: 250 },
  } })
  const original = await db.sessaoCaixa.findUniqueOrThrow({ where: { id: sessao.id } })
  const hashOriginal = hash({ s: original.saldoFinal, c: original.saldoContado, o: original.operador, a: original.abertaEm, f: original.fechadaEm, p: original.payload, st: original.status })

  await login(page, "dono")
  await abrirCaixa(page)
  await abrirVendaCompleta(page)
  await adicionarCapa(page)
  await abrirPainelRetroativo(page, /Venda e pagamento na data efetiva/, dia, "Regularização do caixa do dia (B)")
  await page.locator("#venda-retroativa-hora").fill("15:00")
  await expect(page.locator("#venda-retroativa-sessao")).toBeEnabled({ timeout: 30_000 })
  await page.locator("#venda-retroativa-sessao").selectOption(sessao.id)
  await page.screenshot({ path: shot("31-retroativa-B-painel-desktop.png"), fullPage: true })
  await page.getByRole("button", { name: /Finalizar Venda/i }).click()
  const modal = page.getByRole("dialog", { name: "Finalizar Pagamento" })
  await modal.getByRole("button", { name: /^Dinheiro$/i }).click()
  await modal.getByRole("button", { name: /Confirmar valor exato/ }).click()
  await modal.getByRole("button", { name: "Confirmar Pagamento", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Sim, finalizar" }).click()
  await fecharComprovante(page)

  const v = await ultimaVenda()
  const reg = await db.caixaRegularizacao.findFirstOrThrow({ where: { storeId: STORE, vendaId: v.id } })
  expect([reg.tipo, reg.sessaoId, reg.formaPagamento, reg.valorCentavos, reg.dataEfetiva]).toEqual(["venda_retroativa_sessao_fechada", sessao.id, "dinheiro", 4000, dia])
  // Fechamento ORIGINAL intacto (mesmo hash de todos os campos de encerramento).
  const depois = await db.sessaoCaixa.findUniqueOrThrow({ where: { id: sessao.id } })
  expect(hash({ s: depois.saldoFinal, c: depois.saldoContado, o: depois.operador, a: depois.abertaEm, f: depois.fechadaEm, p: depois.payload, st: depois.status })).toBe(hashOriginal)

  // Histórico do caixa mostra: total original, ajustes e total regularizado.
  await page.goto("/dashboard/caixa/historico")
  await expect(page.getByText(/Histórico/i).first()).toBeVisible({ timeout: 60_000 })
  const alvo = page.getByText("Caixa Histórico E2E").first()
  await expect(alvo).toBeVisible({ timeout: 30_000 })
  await alvo.click()
  const bloco = page.getByTestId("caixa-ajustes-retroativos")
  await expect(bloco).toBeVisible({ timeout: 30_000 })
  await expect(bloco).toContainText("Dinheiro encerrado (original)")
  await expect(bloco).toContainText("250,00")
  await expect(bloco).toContainText("40,00")
  await expect(page.getByTestId("ajustes-total-regularizado")).toContainText("290,00")
  await expect(bloco).toContainText("Regularização do caixa do dia (B)")
  await bloco.screenshot({ path: shot("32-historico-caixa-ajustes-desktop.png") })
  await page.screenshot({ path: shot("33-historico-caixa-pagina-desktop.png"), fullPage: true })
})

test("03C Vínculo a recebimento manual avulso já registrado — sem duplicar o caixa @full", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await abrirCaixa(page)
  await memorizarVendas()
  // Recebimento manual avulso registrado ANTES pela API real do Financeiro (origem manual, sem referência).
  const mov = await api(page, "POST", "/api/financeiro/movimentacoes", { tipo: "entrada", valor: 40, descricao: DESC_C })
  expect(mov.status, JSON.stringify(mov.json)).toBeLessThan(300)
  const entradasAntes = await db.movimentacaoFinanceira.count({ where: { storeId: STORE, tipo: "entrada" } })
  const dinheiroSessaoAntes = await db.movimentacaoFinanceira.findMany({ where: { storeId: STORE, descricao: DESC_C } })
  expect(dinheiroSessaoAntes).toHaveLength(1)

  await abrirVendaCompleta(page)
  await adicionarCapa(page)
  await abrirPainelRetroativo(page, /Pagamento já registrado/, diaAtras(4), "Cliente já havia pago, venda lançada depois (C)")
  const opcao = page.getByRole("option", { name: new RegExp(TAG) })
  await expect(opcao).toBeVisible({ timeout: 30_000 })
  await opcao.click()
  await page.screenshot({ path: shot("34-retroativa-C-painel-desktop.png"), fullPage: true })
  await page.getByRole("button", { name: /Finalizar Venda/i }).click()
  // Vínculo: não pede pagamento novo; só a confirmação.
  const confirmar = page.getByRole("alertdialog").getByRole("button", { name: "Sim, finalizar" })
  const modal = page.getByRole("dialog", { name: "Finalizar Pagamento" })
  if (await modal.isVisible({ timeout: 5_000 }).catch(() => false)) await modal.getByRole("button", { name: "Confirmar Pagamento", exact: true }).click()
  // No vínculo a venda fecha direto (sem diálogo de confirmação), mas aceita ambos.
  if (await confirmar.isVisible({ timeout: 3_000 }).catch(() => false)) await confirmar.click()
  await fecharComprovante(page)

  const v = await ultimaVenda()
  const reg = await db.caixaRegularizacao.findFirstOrThrow({ where: { storeId: STORE, vendaId: v.id } })
  expect([reg.tipo, reg.origemPagamentoTipo, reg.origemPagamentoId, reg.valorCentavos]).toEqual(["pagamento_existente_vinculado", "movimentacao_financeira", dinheiroSessaoAntes[0]!.id, 4000])
  expect(reg.sessaoId).toBeNull()
  // Caixa NÃO duplicado: nenhuma entrada financeira nova e a manual continua única.
  expect(await db.movimentacaoFinanceira.count({ where: { storeId: STORE, tipo: "entrada" } })).toBe(entradasAntes)
  expect(await db.movimentacaoFinanceira.count({ where: { storeId: STORE, descricao: DESC_C } })).toBe(1)
  // O mesmo recebimento não pode ser vinculado de novo (some da lista de candidatos).
  const lista = await api(page, "GET", "/api/comercial/pagamentos-existentes")
  expect(JSON.stringify(lista.json)).not.toContain(DESC_C)
})

test("03D Aparelho vendido ANTES da implantação — vincula à venda existente sem criar estoque/caixa @full", async ({ page }) => {
  const db = await readDb()
  // Venda de referência = a do cenário A (achada no banco; sobrevive a reinício de worker).
  if (!pedidoA) pedidoA = (await db.venda.findMany({ where: { storeId: STORE } })).find((v) => (v.payload as any)?.comercial?.retroativa?.modo === "pagamento_hoje")?.pedidoId ?? ""
  expect(pedidoA, "03A deve ter criado a venda de referência").toBeTruthy()
  await login(page, "dono")
  const vendaRef = await db.venda.findFirstOrThrow({ where: { storeId: STORE, pedidoId: pedidoA } })
  const vendasAntes = await db.venda.count({ where: { storeId: STORE } })
  const entradasAntes = await db.movimentacaoFinanceira.count({ where: { storeId: STORE, tipo: "entrada" } })
  await page.goto("/dashboard/cadastros-v2?aba=aparelhos")
  await expect(page.getByRole("heading", { name: "Aparelhos", exact: true })).toBeVisible({ timeout: 60_000 })
  await page.getByRole("button", { name: /Regularizar aparelho vendido antes da implantação/ }).click()
  const dlg = page.getByRole("dialog", { name: /Regularizar aparelho vendido antes da implantação/ })
  await dlg.locator("#rv-pedido").fill(pedidoA)
  await dlg.locator("#rv-data-venda").fill(diaAtras(40))
  await dlg.locator("#rv-data-entrega").fill(diaAtras(35))
  await dlg.locator("#rv-preco").fill("40,00")
  await dlg.locator("#rv-just").fill("Aparelho vendido antes de usar o sistema (D)")
  await dlg.locator("#rv-marca").fill("Motorola")
  await dlg.locator("#rv-modelo").fill("Moto G Anterior")
  await dlg.locator("#rv-imei1").fill((await import("./fixtures")).novoImei())
  await dlg.screenshot({ path: shot("35-regularizar-D-form-desktop.png") })
  await dlg.getByRole("button", { name: "Regularizar", exact: true }).click()
  const resultado = dlg.getByText(/Garantia .* registrada|Regularização já registrada/)
  const erro = dlg.getByRole("alert")
  await expect(resultado.or(erro)).toBeVisible({ timeout: 30_000 })
  if (await erro.isVisible().catch(() => false)) {
    throw new Error(`Regularização D recusada: ${await erro.innerText()}`)
  }
  await dlg.screenshot({ path: shot("36-regularizar-D-resultado-desktop.png") })

  const av = await db.aparelhoVenda.findFirstOrThrow({ where: { storeId: STORE, vendaId: vendaRef.id } })
  expect(av.status).toBe("ativa")
  // Sem estoque, sem caixa, sem nova venda.
  expect(await db.venda.count({ where: { storeId: STORE } })).toBe(vendasAntes)
  expect(await db.movimentacaoFinanceira.count({ where: { storeId: STORE, tipo: "entrada" } })).toBe(entradasAntes)
  const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: av.aparelhoId } })
  expect(unit.status).toBe("vendido")
  expect(await db.movimentacaoEstoque.count({ where: { storeId: STORE, produtoId: unit.produtoId } })).toBe(0)
})
