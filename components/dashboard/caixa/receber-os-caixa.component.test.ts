// @vitest-environment jsdom
// Receber O.S. no login do caixa: busca, recebe no caixa certo, não cobra duas vezes e entrega.
import { createElement as h } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ buscar: vi.fn(), resumo: vi.fn(), comprovante: vi.fn(), sessoes: vi.fn(), receber: vi.fn(), entregar: vi.fn(), toast: vi.fn() }))
vi.mock("@/lib/operacoes-v3/caixa-os-actions", () => ({ buscarOSNoCaixaV3: m.buscar, resumoOSNoCaixaV3: m.resumo, comprovanteOSNoCaixaV3: m.comprovante, sessoesCaixaParaReceberOSV3: m.sessoes }))
// O login do caixa não tem o módulo de Operações: esta ação recusa e a tela não pode depender dela.
vi.mock("@/lib/operacoes-v3/pdv-servico-actions", () => ({ getCaixaSessaoAbertaV3: vi.fn().mockRejectedValue(new Error("Sem permissão para este módulo ou unidade.")) }))
vi.mock("@/lib/operacoes-v3/acoes-resultado-actions", () => ({ receberOSNoCaixaV3ComResultado: m.receber, entregarOSNoCaixaV3ComResultado: m.entregar }))
vi.mock("@/lib/loja-ativa", () => ({ useLojaAtiva: () => ({ lojaAtivaId: "loja-qa" }) }))
vi.mock("@/components/operacoes-v3/components/print/ReciboPreviewV3", () => ({ ReciboPreviewV3: ({ recibo }: { recibo: unknown }) => (recibo ? h("p", null, "Comprovante aberto") : null) }))
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }))

import { ReceberOSCaixa } from "./receber-os-caixa"

const os = { osId: "os-1", numero: "OS-1", cliente: "Cliente QA", equipamento: "Celular", status: "pronta", total: 400, recebido: 100, saldo: 300, entregavel: false, motivoBloqueioEntrega: "x" }
const quitada = { ...os, recebido: 400, saldo: 0, entregavel: true, motivoBloqueioEntrega: undefined }

async function abrir() {
  render(h(ReceberOSCaixa))
  fireEvent.change(screen.getByLabelText("Cliente ou número da O.S."), { target: { value: "Cliente" } })
  fireEvent.click(screen.getByRole("button", { name: "Buscar" }))
  fireEvent.click(await screen.findByRole("button", { name: /OS-1/ }))
}
const receber = () => screen.getByRole("button", { name: /^Receber R\$/ }) as HTMLButtonElement

beforeEach(() => {
  m.sessoes.mockResolvedValue([{ sessaoId: "sess-1", terminalId: "t", operador: "Caixa QA", abertaEm: "2027-01-01T12:00:00.000Z", propria: true }])
  m.buscar.mockResolvedValue([os])
  m.resumo.mockResolvedValue(quitada)
  m.receber.mockResolvedValue({ ok: true, valor: { recibo: { osNumero: "OS-1" }, valorRecebido: 300, jaRegistrado: false } })
  m.entregar.mockResolvedValue({ ok: true, valor: {} })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe("receber O.S. no caixa", () => {
  it("recebe o que falta no caixa aberto, abre o comprovante e libera a entrega", async () => {
    await abrir()
    await screen.findByText("O seu caixa está aberto.")
    expect(receber().disabled).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "PIX" }))
    fireEvent.click(receber())
    await screen.findByText("Comprovante aberto")
    expect(m.receber).toHaveBeenCalledWith("loja-qa", "os-1", expect.objectContaining({ valor: 300, forma: "pix", sessaoId: "sess-1", saldoEsperado: 300, operacaoId: expect.any(String) }))
    fireEvent.change(await screen.findByLabelText("Quem veio buscar"), { target: { value: "Filha" } })
    await waitFor(() => expect((screen.getByRole("button", { name: "Registrar entrega" }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "Registrar entrega" }))
    await waitFor(() => expect(m.entregar).toHaveBeenCalledWith("loja-qa", "os-1", { recebidoPor: "Filha" }))
  })

  it("sem resposta do servidor, tentar de novo repete a mesma operação", async () => {
    m.receber.mockRejectedValueOnce(new Error("Failed to fetch"))
    await abrir()
    fireEvent.click(screen.getByRole("button", { name: "Dinheiro" }))
    await waitFor(() => expect(receber().disabled).toBe(false))
    fireEvent.click(receber())
    await screen.findByRole("alert")
    fireEvent.click(receber())
    await screen.findByText("Comprovante aberto")
    const ids = m.receber.mock.calls.map((c) => (c[2] as { operacaoId: string }).operacaoId)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  })

  it("caixa fechado não recebe; caixa de outra pessoa é oferecido com a senha do supervisor", async () => {
    m.sessoes.mockResolvedValue([{ sessaoId: "sess-9", terminalId: "t", operador: "Outra Pessoa", abertaEm: "2027-01-01T12:00:00.000Z", propria: false }])
    await abrir()
    fireEvent.click(screen.getByRole("button", { name: "PIX" }))
    expect(receber().disabled).toBe(true)
    expect(await screen.findByText("Outra Pessoa")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Usar este caixa" }))
    expect(await screen.findByLabelText("Senha do supervisor")).toBeTruthy()
  })

  it("recusa do servidor aparece em português e nada é dado como recebido", async () => {
    m.receber.mockResolvedValue({ ok: false, mensagem: "O saldo desta OS mudou (agora R$ 100,00). Atualize e confirme de novo." })
    await abrir()
    fireEvent.click(screen.getByRole("button", { name: "PIX" }))
    await waitFor(() => expect(receber().disabled).toBe(false))
    fireEvent.click(receber())
    expect((await screen.findByRole("alert")).textContent).toContain("O saldo desta OS mudou")
    expect(screen.queryByText("Comprovante aberto")).toBeNull()
  })
})
