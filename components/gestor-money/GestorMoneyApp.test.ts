// @vitest-environment jsdom
import * as React from "react"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { GestorMoneyApp } from "@/components/gestor-money/GestorMoneyApp"
import {
  createRealBoundaryGateway,
  createSyntheticGestorMoneyGateway,
  type GestorMoneyGateway,
} from "@/lib/gestor-money/gateway"

beforeAll(() => {
  const medir = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    // O jsdom não calcula o espaço disponível para os gráficos.
    return this.classList.contains("recharts-responsive-container")
      ? new DOMRect(0, 0, 800, 240)
      : medir.call(this)
  })
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
})

afterAll(() => { vi.restoreAllMocks() })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("GestorMoneyApp — UI Integration & Visual Contract Regression", () => {
  it("exibe banner sintético inequívoco e alterna escopo PESSOAL ↔ EMPRESA com dados isolados", async () => {
    const gw = createSyntheticGestorMoneyGateway()
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))

    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-dashboard")).toBeTruthy()
    })

    expect(screen.getByTestId("synthetic-mode-banner").textContent).toContain("AMBIENTE DE DEMONSTRAÇÃO")
    expect(screen.getByTestId("synthetic-mode-banner").textContent).toContain("valores e operações fictícios")
    expect(screen.getByTestId("gestor-money-root").getAttribute("data-profile-scope")).toBe("PESSOAL")

    const saldoPessoal = screen.getByTestId("kpi-saldo").textContent

    fireEvent.click(screen.getAllByTestId("profile-switch-empresa")[0])
    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-root").getAttribute("data-profile-scope")).toBe("EMPRESA")
      // O escopo troca antes do snapshot da EMPRESA chegar: o painel some durante a recarga.
      expect(screen.getByTestId("kpi-saldo")).toBeTruthy()
    })

    const saldoEmpresa = screen.getByTestId("kpi-saldo").textContent
    expect(saldoEmpresa).not.toBe(saldoPessoal)
  }, 15_000)

  it("navega por todos os módulos (incluindo Comprovantes), preserva barra mobile e mantém WhatsApp honestamente desabilitado (G007)", async () => {
    const gw = createSyntheticGestorMoneyGateway()
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))

    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-dashboard")).toBeTruthy()
    })

    // Layout mobile + tema preservados
    expect(screen.getByTestId("mobile-bottom-nav")).toBeTruthy()
    expect(screen.getByTestId("theme-toggle-desktop")).toBeTruthy()
    fireEvent.click(screen.getByTestId("mobile-nav-mais"))
    expect(screen.getByTestId("theme-toggle-mobile")).toBeTruthy()
    expect(screen.getByTestId("mobile-lancar-manual")).toBeTruthy()
    fireEvent.click(screen.getByTestId("mobile-more-contas"))
    expect(screen.getByTestId("gestor-money-contas")).toBeTruthy()
    expect(screen.queryByTestId("mobile-more-contas")).toBeNull()

    fireEvent.click(screen.getByTestId("nav-dividas"))
    expect(screen.getByTestId("gestor-money-dividas")).toBeTruthy()

    fireEvent.click(screen.getByTestId("nav-cartoes"))
    expect(screen.getByTestId("gestor-money-cartoes")).toBeTruthy()

    fireEvent.click(screen.getByTestId("nav-contas"))
    expect(screen.getByTestId("gestor-money-contas")).toBeTruthy()

    fireEvent.click(screen.getByTestId("nav-categorias"))
    expect(screen.getByTestId("gestor-money-categorias")).toBeTruthy()

    fireEvent.click(screen.getByTestId("nav-comprovantes"))
    expect(screen.getByTestId("gestor-money-comprovantes")).toBeTruthy()
    expect(screen.getByTestId("storage-g003-status-card")).toBeTruthy()

    fireEvent.click(screen.getByTestId("nav-relatorios"))
    expect(screen.getByTestId("gestor-money-relatorios")).toBeTruthy()

    fireEvent.click(screen.getByTestId("nav-assistente"))
    expect(screen.getByTestId("assistant-conversation")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp e preferências" }))
    expect(screen.getByTestId("gestor-money-assistente")).toBeTruthy()
    const connectBtn = screen.getByTestId("btn-conectar-whatsapp-disabled") as HTMLButtonElement
    expect(connectBtn.disabled).toBe(true)
    expect(screen.getByTestId("whatsapp-real-status-badge").textContent).toContain("WhatsApp desativado")
  }, 15_000)

  it("no celular, o Assistente abre pelo botão central e o Voltar do aparelho retorna à tela anterior", async () => {
    const gw = createSyntheticGestorMoneyGateway()
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
    await waitFor(() => expect(screen.getByTestId("gestor-money-dashboard")).toBeTruthy())

    fireEvent.click(screen.getByTestId("mobile-nav-cartoes"))
    fireEvent.click(screen.getByTestId("mobile-nav-assistente"))
    expect(screen.getByTestId("assistant-conversation")).toBeTruthy()
    // A conversa ocupa a tela: o menu inferior sai e o cabeçalho ganha o botão Voltar.
    expect(screen.getByTestId("mobile-bottom-nav").className).toMatch(/(^| )hidden( |$)/)
    fireEvent.click(screen.getByTestId("mobile-assistente-voltar"))
    await waitFor(() => expect(screen.getByTestId("gestor-money-cartoes")).toBeTruthy())

    // Voltar com "Mais" aberto só fecha a folha.
    fireEvent.click(screen.getByTestId("mobile-nav-mais"))
    window.history.back()
    await waitFor(() => expect(screen.queryByTestId("mobile-lancar-manual")).toBeNull())
    expect(screen.getByTestId("gestor-money-cartoes")).toBeTruthy()

    fireEvent.click(screen.getByTestId("mobile-nav-mais"))
    fireEvent.click(screen.getByTestId("mobile-more-assistente"))
    expect(screen.getByTestId("gestor-money-assistente")).toBeTruthy()
  }, 15_000)

  it("no Início, esconde os valores, guarda a escolha e leva a conta a receber para Movimentos já filtrado", async () => {
    const guardado = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => guardado.get(chave) ?? null,
      setItem: (chave: string, valor: string) => void guardado.set(chave, valor),
    })
    const gw = createSyntheticGestorMoneyGateway()
    const abrir = () => render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
    abrir()
    const painel = await screen.findByTestId("gestor-money-dashboard")
    await waitFor(() => expect(painel.textContent).toContain("Últimos movimentos"))
    await waitFor(() => expect(screen.queryByText("Carregando…")).toBeNull())
    expect(painel.textContent).toMatch(/R\$\s?\d/)

    fireEvent.click(screen.getByTestId("ocultar-valores"))
    expect(painel.textContent).not.toMatch(/R\$\s?\d/)
    expect(painel.querySelector('[aria-label*="R$"]')).toBeNull()
    cleanup()
    abrir()
    await screen.findByTestId("gestor-money-dashboard")
    expect(screen.getByTestId("ocultar-valores").getAttribute("aria-label")).toBe("Mostrar valores")

    // O total soma todos os meses, então a lista também precisa abrir em todos eles.
    fireEvent.click(screen.getByTestId("ocultar-valores"))
    const total = screen.getByRole("button", { name: /^A receber/ }).textContent!.match(/R\$\s?[\d.,]+/)![0]
    fireEvent.click(screen.getByRole("button", { name: /^A receber/ }))
    const central = await screen.findByTestId("gestor-money-movimentacoes")
    await waitFor(() => expect(central.querySelector("dl")?.textContent).toBe(`Total em aberto${total}`))
    expect(within(central).getByRole("button", { name: "A receber" }).getAttribute("aria-pressed")).toBe("true")
    // Pelo menu, a lista volta a mostrar tudo.
    fireEvent.click(screen.getByTestId("mobile-nav-dashboard"))
    fireEvent.click(screen.getByTestId("mobile-nav-movimentacoes"))
    expect(within(screen.getByTestId("gestor-money-movimentacoes")).getByRole("button", { name: "Tudo" }).getAttribute("aria-pressed")).toBe("true")
  }, 15_000)

  it("em Movimentos, o toque abre o cupom com os dados e o comprovante do lançamento", async () => {
    // Os lançamentos de demonstração são de novembro de 2026.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-28T15:00:00-03:00") })
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: createSyntheticGestorMoneyGateway() }))
    await screen.findByTestId("gestor-money-dashboard")
    fireEvent.click(screen.getByTestId("mobile-nav-movimentacoes"))
    fireEvent.click(await screen.findByRole("button", { name: /Aluguel \+ Condomínio/ }))
    const cupom = await screen.findByTestId("transaction-sheet")
    for (const texto of ["Gasto", "2.450,00", "Banco Inter Pessoal", "Moradia", "Realizada", "comprovante-aluguel-nov2026.pdf"]) {
      expect(cupom.textContent).toContain(texto)
    }
    // Aberto pelo toque, o X não pode aparecer contornado.
    expect(document.activeElement).toBe(cupom)
    fireEvent.click(within(cupom).getByRole("button", { name: /fechar|close/i }))
    await waitFor(() => expect(screen.queryByTestId("transaction-sheet")).toBeNull())

    for (let mes = 0; mes < 3; mes++) fireEvent.click(screen.getByRole("button", { name: "Mês anterior" }))
    fireEvent.click(screen.getByRole("button", { name: "A pagar" }))
    expect(await screen.findByText("Nenhuma conta a pagar")).toBeTruthy()
  }, 15_000)

  it("estorna pelo cupom uma única vez, com o motivo informado, e mantém o formulário aberto se falhar", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-28T15:00:00-03:00") })
    const base = createSyntheticGestorMoneyGateway()
    const ajustarMovimentacao = vi.fn<NonNullable<GestorMoneyGateway["ajustarMovimentacao"]>>()
      .mockRejectedValueOnce(new Error("Sem conexão. Tente de novo."))
      .mockResolvedValueOnce({ ok: true, operacaoId: "op-teste", contratoG004: "ajuste", mensagem: "Pagamento estornado." })
    const gw: GestorMoneyGateway = {
      ...base,
      ajustarMovimentacao,
      obterMovimentacoes: async (...args) => (await base.obterMovimentacoes!(...args))
        .map(linha => ({ ...linha, estornavelCentavos: linha.classe === "despesa" ? linha.valorCentavos : null })),
    }
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
    await screen.findByTestId("gestor-money-dashboard")
    fireEvent.click(screen.getByTestId("mobile-nav-movimentacoes"))
    fireEvent.click(await screen.findByRole("button", { name: /Aluguel \+ Condomínio/ }))
    const cupom = within(await screen.findByTestId("transaction-sheet"))
    fireEvent.click(cupom.getByRole("button", { name: "Estornar pagamento" }))
    expect(ajustarMovimentacao).not.toHaveBeenCalled()
    fireEvent.change(cupom.getByLabelText("Motivo do estorno"), { target: { value: "Pago em dobro" } })
    fireEvent.click(cupom.getByRole("button", { name: "Confirmar estorno" }))
    expect((await cupom.findByRole("alert")).textContent).toBe("Sem conexão. Tente de novo.")
    fireEvent.click(cupom.getByRole("button", { name: "Confirmar estorno" }))
    await waitFor(() => expect(screen.queryByTestId("transaction-sheet")).toBeNull())

    const [primeira, segunda] = ajustarMovimentacao.mock.calls.map(([, ajuste]) => ajuste)
    expect(ajustarMovimentacao).toHaveBeenCalledTimes(2)
    expect(segunda).toMatchObject({ tipo: "estornar", valorCentavos: "245000", data: "2026-11-28", motivo: "Pago em dobro" })
    // A repetição usa a mesma chave: o servidor não registra dois estornos.
    expect(segunda.chave).toBe(primeira.chave)
  }, 15_000)

  it("pelo atalho Gasto do Início, registra com a conta, a categoria e o meio escolhidos", async () => {
    const gw = createSyntheticGestorMoneyGateway()
    const registrar = vi.spyOn(gw, "registrarDespesa")
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
    fireEvent.click(within(await screen.findByTestId("gestor-money-dashboard")).getByRole("button", { name: "Gasto" }))
    const folha = within(await screen.findByTestId("quick-entry-dialog"))
    expect(folha.getByRole("tab", { name: "Gasto" }).getAttribute("aria-selected")).toBe("true")

    // A opção escolhida nunca é a que já vem marcada: prova que a caixa muda o lançamento.
    const escolher = (rotulo: string) => {
      const caixa = folha.getByLabelText(rotulo) as HTMLSelectElement
      const valor = [...caixa.options].map(opcao => opcao.value).find(opcao => opcao && opcao !== caixa.value)!
      fireEvent.change(caixa, { target: { value: valor } })
      return valor
    }
    const categoriaId = escolher("Categoria")
    const carteiraId = escolher("Conta / carteira")
    // "Dinheiro" levaria a conta junto para a gaveta; um meio de banco mantém a escolhida.
    const formaPagamento = "debito"
    fireEvent.change(folha.getByLabelText("Meio de pagamento"), { target: { value: formaPagamento } })
    fireEvent.change(folha.getByLabelText("Descrição"), { target: { value: "Padaria" } })
    fireEvent.change(folha.getByLabelText("Valor (R$)"), { target: { value: "0" } })
    fireEvent.click(folha.getByRole("button", { name: "Confirmar lançamento" }))
    expect((await folha.findByRole("alert")).textContent).toContain("Informe um valor válido")
    expect(registrar).not.toHaveBeenCalled()

    fireEvent.change(folha.getByLabelText("Valor (R$)"), { target: { value: "12,34" } })
    fireEvent.click(folha.getByText("Já foi pago?"))
    fireEvent.click(folha.getByRole("button", { name: "Confirmar lançamento" }))
    await waitFor(() => expect(registrar).toHaveBeenCalledTimes(1))
    expect(registrar.mock.calls[0][1]).toMatchObject({
      descricao: "Padaria", valorCentavos: "1234", categoriaId, carteiraId, formaPagamento, pagoAgora: false,
    })
    await waitFor(() => expect(screen.queryByTestId("quick-entry-dialog")).toBeNull())
  }, 15_000)

  it("em perfil novo, lança sem categoria; sem conta, leva a criar uma antes de preencher", async () => {
    const gw = createSyntheticGestorMoneyGateway()
    const completo = gw.obterSnapshot
    let contas = 1
    gw.obterSnapshot = async (...args) => {
      const snap = await completo(...args)
      return snap && { ...snap, categorias: [], contas: snap.contas.slice(0, contas) }
    }
    const registrar = vi.spyOn(gw, "registrarDespesa")
    const { unmount } = render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
    fireEvent.click(within(await screen.findByTestId("gestor-money-dashboard")).getByRole("button", { name: "Gasto" }))
    let folha = within(await screen.findByTestId("quick-entry-dialog"))
    expect(folha.getByLabelText<HTMLSelectElement>("Categoria").selectedOptions[0].text).toBe("Sem categoria")
    fireEvent.change(folha.getByLabelText("Descrição"), { target: { value: "Padaria" } })
    fireEvent.change(folha.getByLabelText("Valor (R$)"), { target: { value: "12,34" } })
    fireEvent.click(folha.getByRole("button", { name: "Confirmar lançamento" }))
    await waitFor(() => expect(screen.queryByTestId("quick-entry-dialog")).toBeNull())
    expect(registrar.mock.calls[0][1]).toMatchObject({ descricao: "Padaria", categoriaId: "" })

    // Com uma conta só não há para onde transferir.
    fireEvent.click(within(screen.getByTestId("gestor-money-dashboard")).getByRole("button", { name: "Transferir" }))
    expect((await screen.findByTestId("qe-falta-conta")).textContent).toContain("Crie mais uma conta para transferir")
    unmount()

    contas = 0
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
    fireEvent.click(within(await screen.findByTestId("gestor-money-dashboard")).getByRole("button", { name: "Gasto" }))
    folha = within(await screen.findByTestId("quick-entry-dialog"))
    expect(folha.queryByRole("button", { name: "Confirmar lançamento" })).toBeNull()
    fireEvent.click(folha.getByRole("button", { name: "Ir para Contas" }))
    await waitFor(() => expect(screen.queryByTestId("quick-entry-dialog")).toBeNull())
    expect(await screen.findByRole("button", { name: "Cadastrar conta" })).toBeTruthy()
  }, 15_000)

  it("mostra o plano das parcelas antes de registrar e sugere o valor da próxima ao pagar", async () => {
    const gw = createSyntheticGestorMoneyGateway()
    const registrar = vi.spyOn(gw, "registrarDivida")
    const pagar = vi.spyOn(gw, "pagarDivida")
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
    await waitFor(() => { expect(screen.getByTestId("gestor-money-dashboard")).toBeTruthy() })

    const abrirAba = async (aba: string) => {
      fireEvent.click(within(screen.getByTestId("gestor-money-dashboard")).getByRole("button", { name: "Gasto" }))
      const folha = await screen.findByTestId("quick-entry-dialog")
      fireEvent.mouseDown(within(folha).getByTestId(aba), { button: 0 })
      return folha
    }
    let folha = await abrirAba("qe-tab-divida")
    fireEvent.change(within(folha).getByLabelText("Credor"), { target: { value: "Loja de Móveis" } })
    fireEvent.change(within(folha).getByLabelText("Descrição"), { target: { value: "Sofá" } })
    fireEvent.change(within(folha).getByLabelText("Valor total (R$)"), { target: { value: "1.200,00" } })
    expect(within(folha).queryByTestId("qe-plano-parcelas")).toBeNull()
    fireEvent.change(within(folha).getByLabelText("Número de parcelas"), { target: { value: "10" } })
    fireEvent.change(within(folha).getByLabelText("Primeiro vencimento"), { target: { value: "2027-01-31" } })
    expect(within(folha).getByTestId("qe-plano-parcelas").textContent?.replace(/\u00a0/g, " ")).toBe("10x de R$ 120,00Uma conta por mês, de 31/01/2027 a 31/10/2027.")
    fireEvent.click(within(folha).getByTestId("qe-submit-button"))
    await waitFor(() => { expect(registrar).toHaveBeenCalledTimes(1) })
    expect(registrar.mock.calls[0][1]).toMatchObject({ valorOriginalCentavos: "120000", parcelasTotal: 10, vencimento: "2027-01-31" })
    await waitFor(() => { expect(screen.queryByTestId("quick-entry-dialog")).toBeNull() })

    folha = await abrirAba("qe-tab-pagamento")
    const divida = within(folha).getByLabelText<HTMLSelectElement>("Dívida em aberto")
    await waitFor(() => { expect([...divida.options].some(o => o.text.includes("Sofá"))).toBe(true) })
    fireEvent.change(divida, { target: { value: [...divida.options].find(o => o.text.includes("Sofá"))!.value } })
    expect(within(folha).getByLabelText<HTMLInputElement>("Valor (R$)").value).toBe("120,00")
    expect(folha.textContent).toContain("Parcela 1/10, vence 31/01/2027")
    fireEvent.click(within(folha).getByTestId("qe-submit-button"))
    await waitFor(() => { expect(pagar).toHaveBeenCalledTimes(1) })
    expect(pagar.mock.calls[0][1]).toMatchObject({ valorCentavos: "12000", quitar: false })
  })

  it("nunca exibe R$ 0,00 como limite real quando limiteCentavos é null e usa percentual canônico do backend sem recálculo", async () => {
    const gw = createSyntheticGestorMoneyGateway()
    const origSnap = gw.obterSnapshot.bind(gw)
    vi.spyOn(gw, "obterSnapshot").mockImplementation(async (sel, per) => {
      const snap = await origSnap(sel, per)
      if (!snap) return null
      return {
        ...snap,
        cartoes: snap.cartoes.map((c, idx) =>
          idx === 0
            ? {
                ...c,
                limiteCentavos: null,
                disponivelCentavos: null,
                limiteExcedidoCentavos: null,
                limiteComprometidoPercentual: null,
              }
            : {
                ...c,
                // Valor canônico distinto para provar que o frontend exibe o percentual vindo do backend sem recalcular
                limiteComprometidoPercentual: 42.37,
              }
        ),
      }
    })

    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))
    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-dashboard")).toBeTruthy()
    })
    fireEvent.click(screen.getByTestId("nav-cartoes"))
    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-cartoes")).toBeTruthy()
    })
    const cardNull = screen.getByTestId("credit-card-card-p-nubank")
    expect(cardNull.textContent).toContain("Limite não informado")
    expect(cardNull.textContent).not.toContain("Limite R$ 0,00")

    // Seleciona o 2º cartão e valida uso do percentual exato fornecido pelo backend (42.37%)
    fireEvent.click(screen.getByTestId("credit-card-card-p-inter"))
    await waitFor(() => {
      expect(screen.getByTestId("active-card-limit-pct").textContent).toContain("42,37%")
    })
  }, 15_000)

  it("permite editar limite do cartão, exibe histórico de alterações e trata limite insuficiente com alerta acionável", async () => {
    const gw = createSyntheticGestorMoneyGateway()
    render(React.createElement(GestorMoneyApp, { mode: "synthetic", customGateway: gw }))

    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-dashboard")).toBeTruthy()
    })
    fireEvent.click(screen.getByTestId("nav-cartoes"))
    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-cartoes")).toBeTruthy()
    })

    // Editar limite para R$ 15.000,00 com motivo
    fireEvent.click(screen.getByTestId("btn-editar-limite-cartao"))
    await waitFor(() => {
      expect(screen.getByTestId("dialog-editar-cartao")).toBeTruthy()
    })
    fireEvent.change(screen.getByTestId("input-editar-limite"), { target: { value: "15.000,00" } })
    fireEvent.change(screen.getByTestId("input-editar-limite-motivo"), {
      target: { value: "Revisão de limite 2026" },
    })
    fireEvent.click(screen.getByTestId("btn-submit-editar-cartao"))

    await waitFor(() => {
      expect(screen.getByTestId("active-card-limit-summary").textContent).toContain("15.000,00")
    })

    // Tentar compra acima do limite disponível -> exibe alerta de limite insuficiente
    fireEvent.click(screen.getByTestId("btn-nova-compra-cartao"))
    await waitFor(() => {
      expect(screen.getByTestId("dialog-nova-compra-cartao")).toBeTruthy()
    })
    fireEvent.change(screen.getByTestId("input-compra-descricao"), { target: { value: "Servidor Rack" } })
    fireEvent.change(screen.getByTestId("input-compra-estabelecimento"), { target: { value: "Dell" } })
    fireEvent.change(screen.getByTestId("input-compra-valor"), { target: { value: "25.000,00" } })
    fireEvent.change(screen.getByTestId("input-compra-parcelas"), { target: { value: "6" } })
    expect(screen.getByTestId("card-limit-precheck-warning")).toBeTruthy()

    fireEvent.click(screen.getByTestId("btn-submit-compra-cartao"))
    await waitFor(() => {
      expect(screen.getByTestId("card-insufficient-limit-alert")).toBeTruthy()
    })
  }, 15_000)

  it("em modo real com G003-STORAGE bloqueado exibe estado honesto e bloqueia upload e download de comprovantes", async () => {
    const synth = createSyntheticGestorMoneyGateway()
    const baseSnap = (await synth.obterSnapshot({ tipo: "PESSOAL", perfilId: "perfil-pessoal-sintetico" }))!
    const perfis = await synth.listarPerfis()
    const assist = await synth.obterAssistenteConfig({ tipo: "PESSOAL", perfilId: "perfil-pessoal-sintetico" })

    const realBlockedGw: GestorMoneyGateway = {
      ...synth,
      mode: "real",
      async obterReadiness() {
        return {
          mode: "real",
          state: "READY",
          moduleEnabled: true,
          foundationMerged: true,
          mensagem: "Pronto",
          contratos: [],
        }
      },
      async listarPerfis() {
        return perfis
      },
      async obterSnapshot() {
        return {
          ...baseSnap,
          proveniencia: "REAL",
          storageDiagnostico: {
            gate: "G003-STORAGE",
            runtimeLiberado: false,
            bloqueioCodigo: "privacidade_bucket_nao_comprovada",
            flagHabilitada: true,
            providerDeclaradoValido: true,
            configR2Completa: true,
            variaveisObrigatorias: ["GESTOR_MONEY_STORAGE_G003_ENABLED"],
            variaveisFaltando: [],
            privacidadeComprovadaNoRuntime: false,
            reutilizaAdapter: "lib/contador/documentos/storage-r2.ts",
            liberadoNoMotorG003: false,
            variaveisR2Presentes: true,
            motivo:
              "Privacidade real do bucket R2 ainda não comprovada neste runtime (fail-closed).",
          },
        }
      },
      async obterAssistenteConfig() {
        return assist
      },
    }

    render(React.createElement(GestorMoneyApp, { mode: "real", customGateway: realBlockedGw }))
    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-dashboard")).toBeTruthy()
    })

    fireEvent.click(screen.getByTestId("nav-comprovantes"))
    await waitFor(() => {
      expect(screen.getByTestId("gestor-money-comprovantes")).toBeTruthy()
    })

    expect(screen.getByTestId("storage-g003-status-badge").textContent).toContain(
      "Indisponível"
    )
    expect(screen.getByTestId("receipt-storage-blocked-notice")).toBeTruthy()
    expect((screen.getByTestId("btn-upload-comprovante") as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId("download-receipt-doc-p-01") as HTMLButtonElement).disabled).toBe(true)
  }, 15_000)

  it("no modo real exibe painel honesto de fundação pendente (PR #405) sem dados simulados", async () => {
    const realGw = createRealBoundaryGateway()
    vi.spyOn(realGw, "obterReadiness").mockResolvedValue({
      mode: "real",
      state: "FOUNDATION_PENDING_PR405",
      moduleEnabled: false,
      foundationMerged: false,
      mensagem: "Fundação G001–G006 pendente de reconciliação na PR #405.",
      contratos: [
        {
          id: "G001",
          nome: "Perfis & Autorização",
          disponivelNoRuntime: false,
          origem: "PR #405",
          detalhe: "Pendente",
        },
      ],
    })

    render(React.createElement(GestorMoneyApp, { mode: "real", customGateway: realGw }))

    await waitFor(() => {
      expect(screen.getByTestId("real-boundary-pending-panel")).toBeTruthy()
    })
    expect(screen.queryByTestId("synthetic-mode-banner")).toBeNull()
    expect(screen.queryByTestId("gestor-money-dashboard")).toBeNull()
    expect((screen.getByTestId("desktop-quick-entry-btn") as HTMLButtonElement).disabled).toBe(true)
  })
})
