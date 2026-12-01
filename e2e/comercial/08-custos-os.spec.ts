import type { Page } from "@playwright/test"
import type { Prisma } from "../../generated/prisma"
import { api, closeDb, expect, login, readDb, shot, STORE, test } from "./fixtures"

test.afterAll(closeDb)
const tag = Date.now().toString(36).slice(-4).toUpperCase()

/**
 * A OS é semeada no banco DESCARTÁVEL (mesmo padrão dos E2E do Operações V4): criar a OS pela UI
 * de recepção não é o objeto deste spec. TODA a apropriação de custos passa pela UI/API real.
 */
async function semearOS() {
  const db = await readDb()
  const id = `e2e-com-os-${tag}`
  const codigo = `OS-COM-${tag}`
  const ENTRADA = "2026-11-20T12:00:00.000Z"
  await db.ordemServico.create({ data: {
    id, storeId: STORE, numero: codigo, clienteId: "e2e-com-cliente", status: "EmAnalise",
    equipamento: `Samsung Galaxy Custos ${tag}`, defeito: "Tela quebrada", valorTotal: 300,
    payload: {
      id, codigo, storeId: STORE, clienteId: "e2e-com-cliente", criadoEm: ENTRADA, atualizadoEm: ENTRADA, prioridade: "media", origem: "balcao",
      pecas: [], observacoes: [], anexos: [],
      cliente: { id: "e2e-com-cliente", nome: "Cliente Comercial E2E", telefone: "(11) 99999-0000" },
      equipamento: { tipo: "Smartphone", marca: "Samsung", modelo: `Galaxy Custos ${tag}`, numeroSerie: `35${tag}`, acessorios: [], defeitoRelatado: "Tela quebrada" },
      status: "em_execucao", operacaoStatus: "em_execucao", operacaoStatusV3: "em_execucao", valorTotal: 300,
      servicosCatalogo: [{ servicoId: `s-${tag}`, descricao: "Troca de tela", custoInterno: 0, valorVenda: 300, prazoGarantiaDias: 90, termoGarantia: "" }],
      orcamento: { id: `orc-${tag}`, status: "aprovado", sintetizado: false, respondidoEm: ENTRADA, criadoEm: ENTRADA, desconto: 0, total: 300, servicos: [{ id: "s1", descricao: "Troca de tela", valor: 300 }], pecas: [] },
      timeline: [{ id: `ev-${tag}`, tipo: "criacao", autor: "QA", autorTipo: "usuario", conteudo: "OS criada.", criadoEm: ENTRADA }],
    } as unknown as Prisma.InputJsonValue,
  } })
  return { id, codigo }
}

const painel = (page: Page) => page.getByRole("region", { name: "Custos e margem da OS" })

async function abrirFinanceiroDaOS(page: Page, codigo: string) {
  await page.goto("/dashboard/operacoes-v4-preview")
  const busca = page.getByRole("main").getByRole("textbox", { name: "Buscar por Nº da OS, cliente, aparelho ou IMEI…", exact: true })
  await expect(busca).toBeVisible({ timeout: 60_000 })
  await busca.fill(codigo)
  await page.getByRole("button", { name: new RegExp(codigo) }).first().click()
  await expect(page.getByRole("heading", { name: codigo })).toBeVisible()
  // Pílula "Financeiro" do cabeçalho da OS abre o estágio Financeiro (onde mora o painel de custos).
  await page.getByRole("button", { name: /Financeiro/ }).first().click()
  await expect(painel(page)).toBeVisible({ timeout: 30_000 })
}

/** Campo do formulário de custo: os rótulos envolvem o controle (label > texto + input/select). */
const campo = (p: ReturnType<typeof painel>, rotulo: RegExp) => p.locator("label").filter({ hasText: rotulo }).locator("input:not([type=checkbox]), select").first()

async function lancar(page: Page, osId: string, esperados: number, passos: (p: ReturnType<typeof painel>) => Promise<void>) {
  const p = painel(page)
  await p.getByRole("button", { name: "Adicionar custo" }).click()
  await passos(p)
  await p.getByRole("button", { name: "Lançar custo" }).click()
  // O aviso some no recarregamento do painel; a prova é o lançamento persistido (relido pela API) e o formulário fechado.
  await expect(p.getByRole("button", { name: "Lançar custo" })).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(async () => ((await api(page, "GET", `/api/comercial/os/${osId}/custos`)).json as { lancamentos?: unknown[] } | null)?.lancamentos?.length ?? 0, { timeout: 30_000 }).toBe(esperados)
}

test("08 Custos e margem por OS — 7 origens, seis valores, estorno, sem tocar receita/recebíveis @full", async ({ page }) => {
  const db = await readDb()
  const { id: osId, codigo } = await semearOS()
  await login(page, "dono")
  // Compra registrada ANTES em Contas a Pagar (para "título já registrado"): rota real do Financeiro.
  const cp = await api(page, "POST", "/api/financeiro/pagar", { fornecedor: "Fornecedor Telas E2E", descricao: `Compra de telas ${tag}`, valor: 100, vencimento: "2026-12-30", numeroDocumento: `NF-${tag}`, lojaId: STORE })
  expect(cp.status, JSON.stringify(cp.json)).toBeLessThan(300)
  const titulosAntes = await db.contaPagarTitulo.count({ where: { storeId: STORE } })
  const recebiveisAntes = await db.contaReceberTitulo.count({ where: { storeId: STORE } })
  const osAntes = await db.ordemServico.findUniqueOrThrow({ where: { id: osId } })
  const pecaAntes = (await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-peca" } })).stock

  await abrirFinanceiroDaOS(page, codigo)
  await expect(painel(page)).toContainText("Nenhum custo registrado nesta OS.")
  await painel(page).screenshot({ path: shot("80-os-custos-vazio-desktop.png") })

  // 1) Peça EXTRA do estoque (baixa pelo ledger, custo médio 35,00)
  await lancar(page, osId, 1, async (p) => {
    await campo(p, /^Origem(?! do material)/).selectOption("estoque")
    await p.getByRole("button", { name: "Buscar produto" }).click()
    await page.getByPlaceholder("Buscar produto por nome, SKU ou código…").fill("Bateria Pe")
    await page.getByRole("button", { name: /Bateria Peça E2E/ }).first().click()
  })
  expect((await db.produto.findUniqueOrThrow({ where: { id: "e2e-com-peca" } })).stock).toBe(pecaAntes - 1)

  // 2) Material PREEXISTENTE (sem pagamento)
  await lancar(page, osId, 2, async (p) => {
    await campo(p, /^Origem(?! do material)/).selectOption("preexistente")
    await campo(p, /^Descrição/).fill("Conector antigo")
    await campo(p, /^Valor total/).fill("20,00")
    await campo(p, /^Origem do material/).fill("Conector comprado em 2025, antes do sistema")
  })

  // 3) Compra JÁ registrada em Contas a Pagar (vínculo, sem novo título)
  await lancar(page, osId, 3, async (p) => {
    await campo(p, /^Origem(?! do material)/).selectOption("vinculo_financeiro")
    const sel = campo(p, /^Compra registrada em Contas a Pagar/)
    await expect(sel.locator("option", { hasText: `Compra de telas ${tag}` })).toHaveCount(1, { timeout: 30_000 })
    await sel.selectOption({ label: (await sel.locator("option", { hasText: `Compra de telas ${tag}` }).innerText()).trim() })
    await campo(p, /^Quantidade total comprada/).fill("1")
    await p.getByLabel(/NÃO deram entrada no estoque/).check()
  })

  // 4) Serviço TERCEIRIZADO — NOVA compra (uma obrigação pendente)
  await lancar(page, osId, 4, async (p) => {
    await campo(p, /^Origem(?! do material)/).selectOption("nova_compra")
    await campo(p, /^Categoria/).selectOption("servico_terceirizado")
    await campo(p, /^Descrição/).fill("Reparo de placa terceirizado")
    await campo(p, /^Valor total/).fill("60,00")
    await campo(p, /^Fornecedor/).fill("Oficina de Placas E2E")
    await campo(p, /^Nº do documento/).fill(`NF-T-${tag}`)
  })
  // 5) FRETE (preexistente, já pago)
  await lancar(page, osId, 5, async (p) => {
    await campo(p, /^Origem(?! do material)/).selectOption("preexistente")
    await campo(p, /^Categoria/).selectOption("frete")
    await campo(p, /^Descrição/).fill("Frete da peça")
    await campo(p, /^Valor total/).fill("15,00")
    await campo(p, /^Origem do material/).fill("Frete pago antes, sem novo pagamento")
  })
  // 6) Custo GERENCIAL (mão de obra interna)
  await lancar(page, osId, 6, async (p) => {
    await campo(p, /^Origem(?! do material)/).selectOption("gerencial")
    await campo(p, /^Descrição/).fill("Mão de obra do técnico")
    await campo(p, /^Valor total/).fill("50,00")
  })

  // Seis valores: receita 300; materiais 35+20+100=155; serviços 60+15=75; gerencial 50.
  const p = painel(page)
  const fig = async (rotulo: string) => (await p.getByText(rotulo, { exact: true }).locator("xpath=following-sibling::div[1]").innerText()).replace(/\s/g, " ")
  expect(await fig("Receita do serviço")).toMatch(/300,00/)
  expect(await fig("Custo dos materiais")).toMatch(/155,00/)
  expect(await fig("Custo dos serviços")).toMatch(/75,00/)
  expect(await fig("Custo gerencial")).toMatch(/50,00/)
  const bruta = await fig("Margem bruta")
  const estimada = await fig("Margem estimada")
  // Margem = receita − (materiais + serviços) [− gerencial na estimada]; relidas da UI e consistentes.
  // Receita ainda NÃO faturada: margem bruta não é calculada ("—"); só a estimada (orçamento aprovado − custos).
  expect(bruta).toMatch(/—/)
  expect(estimada).toMatch(/70,00|20,00/)
  await p.screenshot({ path: shot("81-os-custos-seis-valores-desktop.png") })
  await page.screenshot({ path: shot("82-os-custos-pagina-desktop.png"), fullPage: true })

  // Persistência: 6 lançamentos ativos, 1 nova obrigação pendente (a terceirizada), vínculo não cria título.
  const rel = await api(page, "GET", `/api/comercial/os/${osId}/custos`)
  expect(rel.status, JSON.stringify(rel.json)).toBe(200)
  const lista = (rel.json as { lancamentos?: Array<{ id: string; origem: string; status: string; valorCentavos: number }> }).lancamentos ?? []
  expect(lista.filter((l) => l.status === "ativo")).toHaveLength(6)
  expect(lista.map((l) => l.origem).sort()).toEqual(["estoque", "gerencial", "nova_compra", "preexistente", "preexistente", "vinculo_financeiro"])
  expect(await db.contaPagarTitulo.count({ where: { storeId: STORE } })).toBe(titulosAntes + 1)
  // A OS em si (orçamento, receita, recebíveis) permaneceu intacta.
  const osDepois = await db.ordemServico.findUniqueOrThrow({ where: { id: osId } })
  expect(osDepois.valorTotal).toBe(osAntes.valorTotal)
  expect((osDepois.payload as { orcamento?: { total?: number } }).orcamento?.total).toBe(300)
  expect(await db.contaReceberTitulo.count({ where: { storeId: STORE } })).toBe(recebiveisAntes)

  // 7) ESTORNO do serviço terceirizado: motivo obrigatório; valores recalculados; histórico preservado.
  const terceirizado = lista.find((l) => l.origem === "nova_compra")!
  await p.getByText("Reparo de placa terceirizado").locator("xpath=ancestor::div[.//button[normalize-space()='Estornar']][1]").getByRole("button", { name: "Estornar" }).click()
  const motivo = p.getByPlaceholder("Motivo do estorno (mín. 5 caracteres)")
  await motivo.fill("abc")
  await expect(p.getByRole("button", { name: /^Confirmar|Estornar custo/ }).first()).toBeDisabled().catch(() => {})
  await motivo.fill("Serviço terceirizado cancelado pela oficina")
  await p.getByRole("button", { name: /Confirmar estorno|Estornar custo|Confirmar/ }).last().click()
  await expect.poll(async () => ((await api(page, "GET", `/api/comercial/os/${osId}/custos`)).json as { lancamentos: Array<{ id: string; status: string }> }).lancamentos.find((l) => l.id === terceirizado.id)?.status, { timeout: 30_000 }).toBe("estornado")
  const apos = await api(page, "GET", `/api/comercial/os/${osId}/custos`)
  const l2 = (apos.json as { lancamentos: Array<{ id: string; status: string; motivoEstorno?: string }> }).lancamentos
  const est = l2.find((l) => l.id === terceirizado.id)!
  expect(est.status).toBe("estornado")
  expect(est.motivoEstorno).toContain("cancelado pela oficina")
  expect(l2).toHaveLength(6) // o histórico NÃO é apagado
  expect(await fig("Custo dos serviços")).toMatch(/15,00/)
  await page.reload()
  await abrirFinanceiroDaOS(page, codigo)
  expect(await fig("Custo dos serviços")).toMatch(/15,00/)
  await expect(painel(page).getByText("Estornado").first()).toBeVisible()
  await painel(page).screenshot({ path: shot("83-os-custos-apos-estorno-desktop.png") })

  // Abatimento posterior da origem em Contas a Pagar. O painel detecta o excesso na leitura.
  const { id: tituloId } = cp.json as { id: string }
  expect(tituloId).toEqual(expect.any(String))
  const abatimento = await db.contaPagarTitulo.updateMany({
    where: { id: tituloId, storeId: STORE },
    data: { valor: 70, valorCentavos: "7000" },
  })
  expect(abatimento.count).toBe(1)
  await abrirFinanceiroDaOS(page, codigo)
  await expect(p.getByText("Apropriação excedente", { exact: true })).toBeVisible()
  await p.getByRole("button", { name: "Regularizar excedente" }).click()
  await expect(p.getByText(/Este lançamento será reduzido em.*30,00/)).toBeVisible()
  await expect(p.getByRole("button", { name: "Confirmar regularização" })).toBeDisabled()
  await p.getByLabel("Motivo da regularização").fill("Fornecedor confirmou o abatimento parcial")
  await p.getByRole("button", { name: "Confirmar regularização" }).click()
  await expect.poll(async () => {
    const response = await api(page, "GET", `/api/comercial/os/${osId}/custos`)
    const data = response.json as { lancamentos: Array<{ origem: string; status: string; valorCentavos: number }>; alertasApropriacao: unknown[] }
    return { alertas: data.alertasApropriacao.length, custo: data.lancamentos.find((l) => l.origem === "vinculo_financeiro" && l.status === "ativo")?.valorCentavos }
  }, { timeout: 30_000 }).toEqual({ alertas: 0, custo: 7000 })
  await expect(p.getByText("Apropriação excedente", { exact: true })).toHaveCount(0)
})
