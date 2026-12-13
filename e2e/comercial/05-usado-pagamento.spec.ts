import type { Page } from "@playwright/test"
import { abrirCaixa, abrirVendaCompleta, api, closeDb, expect, fecharComprovante, login, novoImei, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)
const tag = Date.now().toString(36).slice(-4).toUpperCase()

/** Unidade à venda criada pelas APIs reais de aparelhos (cadastro → conferência → liberação). */
async function unidadeLiberada(page: Page, modelo: string, preco: number) {
  const imei = novoImei()
  const c = await api(page, "POST", "/api/aparelhos", { marca: "Apple", modelo, armazenamento: "128 GB", cor: "Azul", condicao: "seminovo", imei1: imei, custoAquisicao: preco * 0.6, precoVenda: preco, garantiaContratualDias: 90 })
  expect(c.status, JSON.stringify(c.json)).toBe(200)
  const id = (c.json!.aparelho as { id: string }).id
  expect((await api(page, "POST", `/api/aparelhos/${id}/acao`, { acao: "conferencia", resultado: "sem_restricao", fonte: "QA manual" })).status).toBe(200)
  expect((await api(page, "POST", `/api/aparelhos/${id}/acao`, { acao: "liberar" })).status).toBe(200)
  return { id, imei }
}

async function incluirAparelho(page: Page, imei: string) {
  await page.getByRole("button", { name: "Adicionar aparelho" }).click()
  const dlg = page.getByRole("dialog", { name: "Adicionar aparelho" })
  await dlg.getByLabel("IMEI, final do IMEI ou modelo").fill(imei)
  await dlg.getByLabel("IMEI, final do IMEI ou modelo").press("Enter")
  await dlg.getByRole("button", { name: "Incluir na venda" }).click()
  await expect(dlg).toHaveCount(0)
}

async function preencherUsado(page: Page, imeiUsado: string, modelo: string, valor: string) {
  await page.getByRole("button", { name: /Usado como parte do pagamento/ }).click()
  const d = page.getByRole("dialog", { name: /Usado como parte do pagamento/ })
  await expect(d).toBeVisible()
  await d.locator("#usado-marca").fill("Samsung")
  await d.locator("#usado-modelo").fill(modelo)
  await d.locator("#usado-armazenamento").fill("64 GB")
  await d.locator("#usado-imei").fill(imeiUsado)
  await d.locator("#usado-valor").fill(valor)
  await d.locator("#usado-checklist").fill("Tela ok, bateria 82%, sem Face ID")
  return d
}

test("05 Usado como parte do pagamento — diferença a RECEBER do cliente (PIX) e diferença a PAGAR ao cliente (Contas a Pagar pendente) @full", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await abrirCaixa(page)

  // ── 5a) Aparelho 3.000 − usado 1.000 = 2.000 a receber do cliente ────────────────────
  const novoA = await unidadeLiberada(page, `iPhone 14 Troca ${tag}`, 3000)
  const imeiUsadoA = novoImei()
  const entradasA0 = await db.movimentacaoFinanceira.aggregate({ where: { storeId: STORE, tipo: "entrada" }, _sum: { valor: true } })
  const vendasAntes = await db.venda.count({ where: { storeId: STORE } })
  await abrirVendaCompleta(page)
  await incluirAparelho(page, novoA.imei)
  const dA = await preencherUsado(page, imeiUsadoA, `Galaxy A52 Usado ${tag}`, "1000")
  await expect(dA.getByLabel("Plano da negociação")).toContainText("2.000,00")
  await dA.locator("#usado-pg-pix").fill("2000,00")
  await dA.screenshot({ path: shot("50-usado-receber-dialog-desktop.png") })
  await dA.getByRole("button", { name: "Registrar negociação e venda" }).click()
  await fecharComprovante(page)
  await expect.poll(() => db.venda.count({ where: { storeId: STORE } }), { timeout: 30_000 }).toBe(vendasAntes + 1)

  const usadoA = await db.aparelhoFisico.findFirstOrThrow({ where: { storeId: STORE, imei1: imeiUsadoA } })
  expect(usadoA.origem).toBe("negociacao")
  // O usado entra em AVALIAÇÃO, nunca no estoque vendável.
  expect(["em_avaliacao", "aguardando_conferencia"]).toContain(usadoA.status)
  expect(usadoA.status).not.toBe("disponivel")
  const aqA = await db.aparelhoAquisicao.findFirstOrThrow({ where: { storeId: STORE, aparelhos: { some: { id: usadoA.id } } } })
  expect([aqA.status, aqA.valorTotal]).toEqual(["confirmada", 1000])
  expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: novoA.id } })).status).toBe("vendido")
  // Caixa: só a diferença (2.000 PIX) entra; o usado NÃO é dinheiro.
  const vendaA = (await db.venda.findMany({ where: { storeId: STORE }, orderBy: { at: "desc" }, take: 1 }))[0]!
  expect(vendaA.total).toBe(3000)
  const entradasA1 = await db.movimentacaoFinanceira.aggregate({ where: { storeId: STORE, tipo: "entrada" }, _sum: { valor: true } })
  expect((entradasA1._sum.valor ?? 0) - (entradasA0._sum.valor ?? 0)).toBe(2000)
  // Sem Contas a Pagar quando o cliente é quem paga a diferença.
  expect(await db.contaPagarTitulo.count({ where: { storeId: STORE, descricao: { contains: aqA.protocolo } } })).toBe(0)

  // ── 5b) Aparelho 1.500 − usado 2.500 = 1.000 a PAGAR ao cliente ──────────────────────
  const novoB = await unidadeLiberada(page, `iPhone SE Troca ${tag}`, 1500)
  const imeiUsadoB = novoImei()
  await abrirVendaCompleta(page)
  await incluirAparelho(page, novoB.imei)
  const dB = await preencherUsado(page, imeiUsadoB, `Galaxy S22 Usado ${tag}`, "2500")
  await expect(dB.getByText("Diferença a favor do cliente", { exact: true })).toBeVisible()
  await dB.getByRole("radio", { name: /Pagar ao cliente/ }).click()
  await expect(dB.getByLabel("Situação após registrar")).toBeVisible()
  await dB.screenshot({ path: shot("51-usado-pagar-dialog-desktop.png") })
  const saidasAntes = await db.movimentacaoFinanceira.count({ where: { storeId: STORE, tipo: "saida" } })
  await dB.getByRole("button", { name: "Registrar negociação e venda" }).click()
  await fecharComprovante(page)
  const usadoB = await expect.poll(() => db.aparelhoFisico.findFirst({ where: { storeId: STORE, imei1: imeiUsadoB } }), { timeout: 30_000 }).not.toBeNull().then(() => db.aparelhoFisico.findFirstOrThrow({ where: { storeId: STORE, imei1: imeiUsadoB } }))
  const aqB = await db.aparelhoAquisicao.findFirstOrThrow({ where: { storeId: STORE, aparelhos: { some: { id: usadoB.id } } } })
  expect([aqB.status, aqB.valorTotal]).toEqual(["confirmada", 2500])
  const titulo = await db.contaPagarTitulo.findFirstOrThrow({ where: { storeId: STORE, descricao: { contains: aqB.protocolo } } })
  // Título PENDENTE de 1.000 (nunca pagamento falso): nenhuma saída de caixa/financeira foi criada.
  expect([titulo.status, titulo.valor]).toEqual(["pendente", 1000])
  expect(await db.movimentacaoFinanceira.count({ where: { storeId: STORE, tipo: "saida" } })).toBe(saidasAntes)
  expect(usadoB.status).not.toBe("disponivel")

})
