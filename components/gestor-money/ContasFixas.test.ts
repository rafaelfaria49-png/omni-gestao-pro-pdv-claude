// @vitest-environment jsdom
import * as React from "react"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { GestorMoneyApp } from "@/components/gestor-money/GestorMoneyApp"
import type { ConsultaFinanceiraSnapshot } from "@/lib/gestor-money/contracts"
import { createSyntheticGestorMoneyGateway, type GestorMoneyGateway } from "@/lib/gestor-money/gateway"

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Object.defineProperty(window, "matchMedia", { writable: true, value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) })
  HTMLElement.prototype.hasPointerCapture ??= () => false
  HTMLElement.prototype.scrollIntoView ??= () => {}
})
afterAll(() => { vi.restoreAllMocks() })
afterEach(cleanup)

const PESSOAL = { tipo: "PESSOAL", perfilId: "perfil-pessoal-sintetico" } as const
const texto = (el: HTMLElement) => (el.textContent ?? "").replace(/\u00a0/g, " ")
let gw: GestorMoneyGateway
let foto: () => Promise<ConsultaFinanceiraSnapshot>

beforeEach(async () => {
  gw = createSyntheticGestorMoneyGateway()
  const pessoal = (await gw.listarPerfis()).find(p => p.tipo === "PESSOAL")!
  foto = async () => (await gw.obterSnapshot({ ...PESSOAL, perfilId: pessoal.perfilId }))!
  render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
  await screen.findByTestId("gestor-money-dashboard")
})
const ir = async (secao: string, tela: string) => { fireEvent.click(screen.getByTestId(`nav-${secao}`)); return screen.findByTestId(tela) }

describe("contas fixas na tela", () => {
  it("cadastra uma vez e a conta entra sozinha em Contas a pagar; na de valor variável, vale o que veio no mês", async () => {
    const informar = vi.spyOn(gw, "informarValorConta"), pagar = vi.spyOn(gw, "pagarDivida")
    await ir("fixas", "gestor-money-contas-fixas")
    fireEvent.click(screen.getByTestId("btn-nova-conta-fixa"))
    const folha = within(await screen.findByTestId("dialog-nova-conta-fixa"))
    fireEvent.change(folha.getByTestId("conta-fixa-nome"), { target: { value: "Condomínio" } })
    fireEvent.change(folha.getByTestId("conta-fixa-valor"), { target: { value: "300,00" } })
    fireEvent.click(folha.getByRole("switch"))
    fireEvent.click(folha.getByTestId("conta-fixa-salvar"))
    await waitFor(() => expect(screen.queryByTestId("dialog-nova-conta-fixa")).toBeNull())
    expect(texto(await screen.findByTestId("gestor-money-contas-fixas"))).toContain("cerca deR$ 300,00")

    const lista = await ir("dividas", "gestor-money-dividas")
    const linha = within(lista).getByText("Condomínio").closest("button")!
    expect(texto(linha)).toContain("cerca de R$ 300,00")
    expect(texto(linha)).toContain("Conta fixa")
    fireEvent.click(linha)
    fireEvent.click(await screen.findByRole("button", { name: "Pagar" }))
    const pagamento = within(await screen.findByTestId("dialog-pagar-divida"))
    fireEvent.change(pagamento.getByTestId("debt-pay-value"), { target: { value: "347,90" } })
    expect(pagamento.queryByTestId("pagar-juros")).toBeNull()
    fireEvent.click(pagamento.getByTestId("debt-pay-submit"))
    await waitFor(() => expect(pagar).toHaveBeenCalledTimes(1))
    expect(informar.mock.calls[0][1]).toMatchObject({ natureza: "PAGAR", valorCentavos: "34790" })
    await waitFor(async () => expect((await foto()).dividas.find(d => d.descricao === "Condomínio")).toMatchObject({ status: "quitada", valorPagoCentavos: "34790" }))
  }, 20_000)

  it("desligar pergunta o que fazer com a conta que já está na lista", async () => {
    await ir("fixas", "gestor-money-contas-fixas")
    fireEvent.click(screen.getByTestId("conta-fixa-fixa-pes-celular"))
    fireEvent.click(await screen.findByTestId("conta-fixa-desligar"))
    fireEvent.click(await screen.findByRole("button", { name: "Tirar da lista também" }))
    await screen.findByText("1 desligada")
    const { contasFixas, dividas } = await foto()
    expect(contasFixas.find(c => c.id === "fixa-pes-celular")?.ativo).toBe(false)
    expect(dividas.some(d => d.contaFixa?.id === "fixa-pes-celular")).toBe(false)
  }, 20_000)

  it("no lançamento, 'Repete todo mês' cria a próxima; se só a repetição falhar, confirmar de novo não lança outro gasto", async () => {
    const despesa = vi.spyOn(gw, "registrarDespesa")
    const repetir = vi.spyOn(gw, "criarContaFixa").mockRejectedValueOnce(new Error("fora do ar"))
    fireEvent.click(within(screen.getByTestId("gestor-money-dashboard")).getByRole("button", { name: "Gasto" }))
    const folha = within(await screen.findByTestId("quick-entry-dialog"))
    fireEvent.change(folha.getByTestId("qe-input-descricao"), { target: { value: "Academia" } })
    fireEvent.change(folha.getByTestId("qe-input-valor"), { target: { value: "99,90" } })
    fireEvent.change(folha.getByLabelText("Data"), { target: { value: "2027-01-31" } })
    fireEvent.click(folha.getByTestId("qe-repete"))
    expect(texto(screen.getByTestId("quick-entry-dialog"))).toContain("A próxima fica para 28/02/2027.")
    fireEvent.click(folha.getByTestId("qe-submit-button"))
    expect((await folha.findByRole("alert")).textContent).toContain("O gasto foi registrado, mas a repetição não")
    fireEvent.click(folha.getByTestId("qe-submit-button"))
    await waitFor(() => expect(screen.queryByTestId("quick-entry-dialog")).toBeNull())
    expect(despesa).toHaveBeenCalledTimes(1)
    expect(repetir).toHaveBeenCalledTimes(2)
    expect(repetir.mock.calls[1][1]).toMatchObject({ natureza: "PAGAR", valorCentavos: "9990", primeiroVencimento: "2027-02-28", dia: 31 })
    expect(repetir.mock.calls[1][2]).toBe(repetir.mock.calls[0][2])
  }, 20_000)
})

describe("pagar, receber e limites na tela", () => {
  it("o que passa do valor da conta entra como juros, em um gasto à parte", async () => {
    const despesa = vi.spyOn(gw, "registrarDespesa")
    const alvo = (await foto()).dividas.find(d => d.status !== "quitada" && d.parcelasTotal === 1 && !d.contaFixa?.valorEstimado)!
    await ir("dividas", "gestor-money-dividas")
    fireEvent.click(screen.getByTestId(`debt-card-${alvo.id}`))
    fireEvent.click(await screen.findByRole("button", { name: "Pagar" }))
    const folha = within(await screen.findByTestId("dialog-pagar-divida"))
    fireEvent.click(folha.getByTestId("pagar-mudar-valor"))
    const comJuros = (BigInt(alvo.saldoRestanteCentavos) + BigInt(1250)).toString()
    fireEvent.change(folha.getByTestId("debt-pay-value"), { target: { value: `${comJuros.slice(0, -2)},${comJuros.slice(-2)}` } })
    expect(texto(folha.getByTestId("pagar-juros"))).toBe("R$ 12,50 a mais entram como juros e multa.")
    fireEvent.click(folha.getByTestId("debt-pay-submit"))
    await waitFor(() => expect(despesa).toHaveBeenCalledTimes(1))
    expect(despesa.mock.calls[0][1]).toMatchObject({ descricao: `Juros e multa: ${alvo.descricao}`, valorCentavos: "1250" })
    expect((await foto()).dividas.find(d => d.id === alvo.id)?.status).toBe("quitada")
  }, 20_000)

  it("marca como recebido e tira da lista pelo cupom", async () => {
    const receber = vi.spyOn(gw, "receberConta")
    const titulo = (await foto()).receber.find(t => t.status !== "pago")!
    fireEvent.click(within(screen.getByTestId("gestor-money-dashboard")).getByRole("button", { name: /^A receber/ }))
    await screen.findByTestId("gestor-money-movimentacoes")
    fireEvent.click((await screen.findByText(titulo.descricao)).closest("button")!)
    fireEvent.click(await screen.findByTestId("conta-receber"))
    fireEvent.click(within(await screen.findByTestId("dialog-receber-conta")).getByRole("button", { name: "Registrar recebimento" }))
    await waitFor(() => expect(receber).toHaveBeenCalledTimes(1))
    await waitFor(async () => expect((await foto()).receber.find(t => t.id === titulo.id)?.status).toBe("pago"))
  }, 20_000)

  it("define um limite e ele aparece no Início e avisa no lançamento", async () => {
    await ir("categorias", "gestor-money-categorias")
    const categoria = (await foto()).categorias.find(c => c.natureza === "DESPESA" && c.ativo)!
    fireEvent.click(screen.getByTestId(`category-card-${categoria.id}`))
    fireEvent.click(await screen.findByTestId("categoria-limite-abrir"))
    fireEvent.change(screen.getByTestId("categoria-limite-valor"), { target: { value: "100,00" } })
    fireEvent.click(screen.getByTestId("categoria-limite-salvar"))
    await waitFor(async () => expect((await foto()).categorias.find(c => c.id === categoria.id)?.limiteMensalCentavos).toBe("10000"))
    const inicio = await ir("dashboard", "gestor-money-dashboard")
    expect(texto(within(inicio).getByTestId("limites-do-mes"))).toContain(`${categoria.nome}`)
    fireEvent.click(within(inicio).getByRole("button", { name: "Gasto" }))
    const folha = within(await screen.findByTestId("quick-entry-dialog"))
    fireEvent.change(folha.getByLabelText("Categoria"), { target: { value: categoria.id } })
    fireEvent.change(folha.getByTestId("qe-input-valor"), { target: { value: "50.000,00" } })
    expect(texto(folha.getByTestId("qe-limite"))).toContain("do limite do mês")
  }, 20_000)

  it("a previsão abre pelo saldo e leva às contas fixas", async () => {
    fireEvent.click(screen.getByTestId("abrir-previsao"))
    const tela = await screen.findByTestId("gestor-money-previsao")
    expect(within(tela).getByTestId("previsao-sobra")).toBeTruthy()
    expect(texto(tela)).toContain("Saldo de hoje")
    fireEvent.click(within(tela).getAllByRole("button", { name: /ontas fixas/ })[0])
    await screen.findByTestId("gestor-money-contas-fixas")
  }, 20_000)
})
