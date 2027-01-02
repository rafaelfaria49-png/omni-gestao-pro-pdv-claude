// @vitest-environment jsdom
// Venda a prazo para cliente sem CPF: janela de pagamento e quadro do CPF reais; só a rede é sintética.
import { createElement, useState } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { defaultFormasPagamento } from "@/lib/pdv-formas-pagamento"
import { PaymentModal } from "@/components/dashboard/vendas/payment-modal"

const r = vi.hoisted(() => ({ toast: vi.fn(), settings: { storeId: "loja-qa", pdvParams: {} as Record<string, unknown> } }))
vi.mock("@/lib/store-settings-provider", () => ({ useStoreSettings: () => r.settings }))
vi.mock("@/lib/config-empresa", () => ({ useConfigEmpresa: () => ({ config: { empresa: {}, pdv: {} } }) }))
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: r.toast }) }))

const CPF = "52998224725"
const responder = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }))

/** PDV mínimo: guarda o cliente como os quatro PDVs fazem. */
function Pdv({ twoColumn }: { twoColumn: boolean }) {
  const [cliente, setCliente] = useState({ id: "cli-1", name: "Maria QA", cpf: "", phone: "" })
  return createElement(PaymentModal, {
    isOpen: true,
    onClose: () => undefined,
    total: 100,
    cartSubtotal: 100,
    selectedCustomer: cliente,
    cashierId: "caixa-qa",
    onConfirm: async () => true,
    onCustomerCpfUpdate: (id: string, cpf: string) => setCliente((c) => (c.id === id ? { ...c, cpf } : c)),
    twoColumn,
  } as never)
}
const quadro = () => screen.queryByLabelText("CPF ou CNPJ") as HTMLInputElement | null

beforeEach(() => {
  r.settings.pdvParams = { formasPagamento: defaultFormasPagamento() }
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); r.toast.mockClear() })

describe.each([[true], [false]])("CPF na venda a prazo (duas colunas: %s)", (twoColumn) => {
  const escolherAPrazo = async () => {
    render(createElement(Pdv, { twoColumn }))
    fireEvent.click((await screen.findAllByRole("button", { name: /prazo/i }))[0]!)
    await waitFor(() => expect(quadro()).not.toBeNull())
  }

  it("escolher A prazo abre o quadro, que só some depois de gravado no cadastro", async () => {
    const rede = responder(200, { ok: true, document: CPF })
    vi.stubGlobal("fetch", rede)
    await escolherAPrazo()

    fireEvent.change(quadro()!, { target: { value: "529.982.247-25" } })
    // O defeito: aqui o quadro sumia, sem gravar, e a venda só falhava no fim.
    expect(quadro()).not.toBeNull()
    expect((screen.getByRole("button", { name: /Confirmar À Prazo/i }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Salvar no cadastro" }))
    await waitFor(() => expect(quadro()).toBeNull())
    const chamada = (rede.mock.calls as unknown as Array<[string, RequestInit]>).find(([url]) => url.includes("/documento"))!
    expect(chamada[0]).toBe("/api/clientes/cli-1/documento")
    expect(JSON.parse(String(chamada[1].body))).toEqual({ document: CPF })
    expect((screen.getByRole("button", { name: /Confirmar À Prazo/i }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("recusa do servidor aparece no quadro e a venda a prazo continua travada", async () => {
    vi.stubGlobal("fetch", responder(409, { error: "x", outcome: "EXACT_DOCUMENT_MATCH", candidateIds: ["cli-9"] }))
    await escolherAPrazo()
    fireEvent.change(quadro()!, { target: { value: CPF } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar no cadastro" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/já está em outro cadastro/)
    expect(quadro()).not.toBeNull()
    expect((screen.getByRole("button", { name: /Confirmar À Prazo/i }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("mesmo telefone de outro cliente: pergunta e só grava com a confirmação", async () => {
    const rede = vi.fn(async (_url: string, init?: RequestInit) => {
      const confirmado = String(init?.body ?? "").includes("candidatosConfirmados")
      return new Response(JSON.stringify(confirmado ? { ok: true } : { error: "x", outcome: "POSSIBLE_CONTACT_MATCH", candidateIds: ["cli-2"] }), { status: confirmado ? 200 : 409 })
    })
    vi.stubGlobal("fetch", rede)
    await escolherAPrazo()
    fireEvent.change(quadro()!, { target: { value: CPF } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar no cadastro" }))
    fireEvent.click(await screen.findByRole("button", { name: "Sim, salvar" }))
    await waitFor(() => expect(quadro()).toBeNull())
    expect(JSON.parse(String(rede.mock.calls.at(-1)![1]!.body))).toEqual({ document: CPF, candidatosConfirmados: ["cli-2"] })
  })
})
