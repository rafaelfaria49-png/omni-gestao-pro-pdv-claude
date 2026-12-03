import type { Page } from "@playwright/test"
import { abrirCaixa, abrirVendaCompleta, api, closeDb, expect, fecharComprovante, login, novoImei, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)
const tag = Date.now().toString(36).slice(-4).toUpperCase()
const MODELO = `iPhone 11 Devol ${tag}`

async function unidade(page: Page, preco: number) {
  const imei = novoImei()
  const c = await api(page, "POST", "/api/aparelhos", { marca: "Apple", modelo: MODELO, armazenamento: "64 GB", cor: "Preto", condicao: "seminovo", imei1: imei, custoAquisicao: preco * 0.6, precoVenda: preco, garantiaContratualDias: 90 })
  expect(c.status, JSON.stringify(c.json)).toBe(200)
  const id = (c.json!.aparelho as { id: string }).id
  expect((await api(page, "POST", `/api/aparelhos/${id}/acao`, { acao: "conferencia", resultado: "sem_restricao", fonte: "QA manual" })).status).toBe(200)
  expect((await api(page, "POST", `/api/aparelhos/${id}/acao`, { acao: "liberar" })).status).toBe(200)
  return { id, imei }
}

async function incluir(page: Page, imei: string) {
  await page.getByRole("button", { name: "Adicionar aparelho" }).click()
  const dlg = page.getByRole("dialog", { name: "Adicionar aparelho" })
  await dlg.getByLabel("IMEI, final do IMEI ou modelo").fill(imei)
  await dlg.getByLabel("IMEI, final do IMEI ou modelo").press("Enter")
  await dlg.getByRole("button", { name: "Incluir na venda" }).click()
  await expect(dlg).toHaveCount(0)
}

async function venderUnidades(page: Page, imeis: string[]) {
  await abrirVendaCompleta(page)
  for (const i of imeis) await incluir(page, i)
  await page.getByRole("button", { name: /Finalizar Venda/i }).click()
  const modal = page.getByRole("dialog", { name: "Finalizar Pagamento" })
  await modal.getByRole("button", { name: /^PIX$/i }).click()
  await modal.getByRole("button", { name: "Confirmar Pagamento", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Sim, finalizar" }).click()
  await fecharComprovante(page)
  await page.getByRole("dialog", { name: "Documentos do aparelho" }).getByRole("button", { name: "Fechar" }).first().click({ timeout: 60_000 }).catch(() => {})
}

async function abrirTroca(page: Page, pedido: string) {
  await abrirCaixa(page)
  await page.keyboard.press("Control")
  const avancado = page.getByRole("dialog", { name: "Funções avançadas (CTRL)" })
  await expect(avancado).toBeVisible()
  await avancado.getByRole("button", { name: "Trocas", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Troca / Devolução" })
  await expect(dialog).toBeVisible()
  const busca = dialog.getByLabel("Buscar venda por produto, código, cupom ou cliente")
  await busca.fill(pedido)
  await busca.press("Enter")
  // Venda única encontrada abre direto; com várias, escolhe-se na lista.
  const lista = dialog.getByRole("button", { name: new RegExp(pedido) })
  const linhas = dialog.getByTestId("troca-linhas-venda")
  await lista.or(linhas).first().waitFor({ timeout: 30_000 })
  if (!(await linhas.isVisible().catch(() => false))) await lista.click()
  await expect(dialog.getByTestId("troca-linhas-venda")).toBeVisible()
  return dialog
}

/** Botão "Aumentar" da linha da UNIDADE exata (código interno APA-…). */
const maisDaUnidade = (dialog: ReturnType<Page["locator"]>, codigo: string) =>
  dialog.getByTestId("troca-linha-aparelho").filter({ hasText: codigo }).locator('xpath=ancestor::*[.//button[contains(@aria-label,"Aumentar")]][1]').getByRole("button", { name: /^Aumentar/ })

test("07 Devolução e troca por IMEI — a UNIDADE exata volta para avaliação, nunca ao estoque vendável @full", async ({ page }) => {
  const db = await readDb()
  await login(page, "dono")
  await abrirCaixa(page)
  const u1 = await unidade(page, 2000)
  const u2 = await unidade(page, 2000)
  const u3 = await unidade(page, 2000)
  const antes = new Set((await db.venda.findMany({ where: { storeId: STORE }, select: { id: true } })).map((v) => v.id))

  // Venda S1 com DUAS unidades (u1, u2); venda S2 com a u3.
  await venderUnidades(page, [u1.imei, u2.imei])
  await venderUnidades(page, [u3.imei])
  const novas = (await db.venda.findMany({ where: { storeId: STORE } })).filter((v) => !antes.has(v.id))
  expect(novas).toHaveLength(2)
  const avU = async (id: string) => db.aparelhoVenda.findFirstOrThrow({ where: { aparelhoId: id } })
  const vendaS1 = await db.venda.findUniqueOrThrow({ where: { id: (await avU(u1.id)).vendaId! } })
  const vendaS2 = await db.venda.findUniqueOrThrow({ where: { id: (await avU(u3.id)).vendaId! } })
  expect((await avU(u2.id)).vendaId).toBe(vendaS1.id)
  const unit = async (id: string) => db.aparelhoFisico.findUniqueOrThrow({ where: { id } })
  const [a1, a2, a3] = [await unit(u1.id), await unit(u2.id), await unit(u3.id)]
  expect([a1.status, a2.status, a3.status]).toEqual(["vendido", "vendido", "vendido"])
  const estoqueModelo = async () => (await db.produto.findUniqueOrThrow({ where: { id: a1.produtoId } })).stock
  expect(await estoqueModelo()).toBe(0)

  // ── Devolução (reembolso) SÓ da unidade u2 da venda de duas unidades ─────────────────
  let dlg = await abrirTroca(page, vendaS1.pedidoId)
  await expect(dlg.getByTestId("troca-linha-aparelho")).toHaveCount(2)
  await maisDaUnidade(dlg, a2.codigoInterno).click()
  await dlg.getByRole("radio", { name: /Reembolso/ }).click()
  await dlg.getByRole("button", { name: /^PIX$/i }).click()
  await dlg.screenshot({ path: shot("70-devolucao-unidade-exata-desktop.png") })
  await dlg.getByRole("button", { name: "Confirmar devolução" }).click()
  const cupom = page.getByRole("dialog", { name: /Comprovante — DEVOLUÇÃO/ })
  await expect(cupom).toBeVisible({ timeout: 60_000 })
  await cupom.getByRole("button", { name: "Fechar" }).click()
  await expect(page.getByRole("dialog", { name: /Comprovante/ })).toHaveCount(0)

  const [b1, b2] = [await unit(u1.id), await unit(u2.id)]
  expect(b1.status).toBe("vendido") // a outra unidade da MESMA venda não foi tocada
  expect(b2.status).not.toBe("vendido")
  expect(b2.status).not.toBe("disponivel") // volta para AVALIAÇÃO, não ao estoque vendável
  expect(await estoqueModelo()).toBe(0)
  expect((await avU(u1.id)).status).toBe("ativa")
  expect((await avU(u2.id)).status).not.toBe("ativa")
  expect(await db.devolucaoVenda.count({ where: { storeId: STORE, vendaLocalId: vendaS1.pedidoId } })).toBe(1)
  // Reabrir: a unidade devolvida não pode ser devolvida de novo (disponível 0 nessa linha).
  await page.keyboard.press("Escape")

  // ── Troca imediata da unidade u3 por um acessório ────────────────────────────────────
  const capaAntes = (await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-capa" } })).stock
  await page.reload()
  dlg = await abrirTroca(page, vendaS2.pedidoId)
  await maisDaUnidade(dlg, a3.codigoInterno).click()
  const novo = dlg.getByLabel("Buscar novo produto")
  await novo.fill("E2E-CAPA")
  await novo.press("Enter")
  await expect(dlg.getByText("Capa Comercial E2E").first()).toBeVisible()
  await dlg.getByRole("button", { name: "Devolver em dinheiro" }).click()
  await dlg.screenshot({ path: shot("71-troca-unidade-exata-desktop.png") })
  await dlg.getByRole("button", { name: "Finalizar troca" }).click()
  const cupomT = page.getByRole("dialog", { name: /Comprovante — TROCA IMEDIATA/ })
  await expect(cupomT).toBeVisible({ timeout: 60_000 })
  await cupomT.getByRole("button", { name: "Fechar" }).click()

  const c3 = await unit(u3.id)
  expect(c3.status).not.toBe("vendido")
  expect(c3.status).not.toBe("disponivel")
  expect(await estoqueModelo()).toBe(0)
  expect((await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-capa" } })).stock).toBe(capaAntes - 1)
  expect((await avU(u3.id)).status).not.toBe("ativa")
  expect(await db.devolucaoVenda.count({ where: { storeId: STORE, vendaLocalId: vendaS2.pedidoId } })).toBe(1)
})
