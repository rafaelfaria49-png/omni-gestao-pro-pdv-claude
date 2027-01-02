// @vitest-environment jsdom
/** Ficha do cliente dentro da lista: abre pelo endereço, volta com o "voltar" e só oferece o que a pessoa pode fazer. */
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  ficha: vi.fn(), lista: vi.fn(), hubs: { operacoes: true, vendas: true, financeiro: true }, servico: true, editor: vi.fn(), sucesso: vi.fn(), erro: vi.fn(), ouvintes: new Set<() => void>(),
}))
vi.mock("next/navigation", async () => {
  const R = await import("react")
  return { useSearchParams: () => new URLSearchParams(R.useSyncExternalStore((f) => { h.ouvintes.add(f); return () => { h.ouvintes.delete(f) } }, () => window.location.search)) }
})
vi.mock("next/link", async () => { const R = await import("react"); return { default: ({ children, ...p }: Record<string, unknown>) => R.createElement("a", p, children as React.ReactNode) } })
vi.mock("@/lib/use-store-business", () => ({ useStoreBusiness: () => ({ resource: () => ({ operational: h.servico }) }) }))
vi.mock("@/lib/auth/use-enterprise-permissions", () => ({ useEnterprisePermissions: () => ({ hubs: h.hubs }) }))
vi.mock("sonner", () => ({ toast: { success: h.sucesso, error: h.erro } }))
vi.mock("@/app/actions/cadastros", () => ({ lerFichaCliente: h.ficha, listClientesPaginado: h.lista }))
vi.mock("@/components/cadastros/lovable/components/cadastros/ClienteEditor", () => ({ ClienteEditorDialog: (p: { open: boolean; editing: unknown }) => { h.editor(p); return null } }))

import { EXTRAS_VAZIOS } from "./client-extras"
import { ClientesPanel } from "@/components/cadastros/lovable/components/cadastros/ClientesLista"

const cliente = { id: "c1", nome: "Mariana Souza", tipo: "PF", telefone: "(14) 99999-1001", email: "", documento: "—", cidade: "Itaí", uf: "SP", endereco: "Rua das Flores, 120", observacoes: "Prefere WhatsApp", totalGasto: 544.9, ultimaCompra: "26/12/2026", tags: ["VIP"], tagsRaw: null, status: "Ativo" }
const linha = (o: object) => ({ tipo: "compra", id: "v1", codigo: "VDA-1", data: "2026-12-12T18:00:00.000Z", titulo: "Capinha", situacao: "Pix", falta: 0, naEntrega: 0, valor: 75, anulada: false, ...o })
const ficha = (o: object = {}, dinheiro: object = {}) => ({
  ok: true, clienteDesde: "15/05/2026", cliente, extras: { ...EXTRAS_VAZIOS, permiteFiado: true, limiteCredito: 500, rgIe: "12.345" },
  ficha: {
    dinheiro: { deve: 280, vencido: false, proximoVencimento: "29/12/2026", naEntrega: 0, semLigacao: { quantas: 0, total: 0 }, ordens: 1, compras: 1, credito: 0, clube: null, ...dinheiro },
    titulos: [{ id: "t1", chave: "os-faturamento:loja-a:o1", descricao: "OS-2026-00042", parcelas: 1, vencimento: "29/12/2026", vencido: false, saldo: 280, osId: "o1" }],
    historico: [linha({ tipo: "os", id: "o1", codigo: "OS-2026-00042", titulo: "Troca de tela, A54", situacao: "Pronta", falta: 280, valor: 380 }), linha({})],
    historicoCortado: false, aparelhos: [{ nome: "Samsung A54", ordens: 1, ultima: "2026-12-26T13:00:00.000Z" }], ...o,
  },
})
const texto = (el: Element) => (el.textContent ?? "").replace(/\u00a0/g, " ")
const mudarEndereco = () => act(() => { h.ouvintes.forEach((f) => f()) })
const abrir = async () => { const r = render(React.createElement(ClientesPanel, { storeId: "loja-a" })); return r }

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h.hubs, { operacoes: true, vendas: true, financeiro: true }); h.servico = true
  h.lista.mockResolvedValue({ clientes: [cliente], total: 1, etiquetas: [] })
  h.ficha.mockResolvedValue(ficha())
  window.history.replaceState(null, "", "/dashboard/cadastros-v2?aba=clientes")
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("ficha do cliente", () => {
  it("a linha da lista abre a ficha pelo endereço e o voltar traz a lista de volta sem buscar de novo", async () => {
    await abrir()
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Mariana Souza" }))
    expect(new URL(window.location.href).searchParams.get("cliente")).toBe("c1")
    mudarEndereco()
    expect(await screen.findByRole("heading", { name: "Mariana Souza" })).toBeTruthy()
    expect(h.ficha).toHaveBeenCalledWith("loja-a", "c1")
    const voltar = vi.spyOn(window.history, "back").mockImplementation(() => window.history.replaceState(null, "", "/dashboard/cadastros-v2?aba=clientes"))
    fireEvent.click(screen.getByRole("button", { name: "Clientes" }))
    expect(voltar).toHaveBeenCalledOnce()
    mudarEndereco()
    expect(screen.queryByRole("heading", { name: "Mariana Souza" })).toBeNull()
    expect(h.lista).toHaveBeenCalledOnce()
    voltar.mockRestore()
  })
  it("mostra dívida, gasto, histórico filtrável e os atalhos já com o cliente", async () => {
    window.history.replaceState(null, "", "/dashboard/cadastros-v2?aba=clientes&cliente=c1")
    await abrir()
    const resumo = await screen.findByRole("region", { name: "Resumo do cliente" })
    expect(texto(resumo)).toMatch(/Deve agoraR\$ 280,00Vence em 29\/12\/2026/)
    expect(texto(resumo)).toMatch(/Já gastou na lojaR\$ 544,901 O\.S\. e 1 compra/)
    const href = (nome: string | RegExp) => screen.getByRole("link", { name: nome }).getAttribute("href")
    expect(href("Vender")).toBe("/dashboard/vendas?cliente=c1")
    expect(href("Nova O.S.")).toBe("/dashboard/operacoes-v3?novaOs=1&cliente=c1")
    expect(href("Receber")).toBe("/dashboard/financeiro-v2?receber=c1&titulo=os-faturamento%3Aloja-a%3Ao1")
    expect(href(/Abrir OS-2026-00042/)).toBe("/dashboard/operacoes-v3?os=o1")
    const historico = screen.getByRole("region", { name: "Histórico" })
    expect(texto(historico)).toContain("Falta receber R$ 280,00")
    fireEvent.click(within(historico).getByRole("button", { name: "Compras 1" }))
    expect(within(historico).queryByText("Troca de tela, A54")).toBeNull()
    expect(within(historico).getByText("Capinha")).toBeTruthy()
    expect(texto(screen.getByRole("region", { name: "Dados" }))).toMatch(/Sim, até R\$ 500,00.*12\.345/)
  })
  it("sem permissão ou sem assistência técnica, o atalho não aparece", async () => {
    window.history.replaceState(null, "", "/dashboard/cadastros-v2?aba=clientes&cliente=c1")
    Object.assign(h.hubs, { vendas: false, financeiro: false }); h.servico = false
    await abrir()
    await screen.findByRole("heading", { name: "Mariana Souza" })
    for (const nome of ["Vender", "Nova O.S.", "Receber", /Abrir OS-/]) expect(screen.queryByRole("link", { name: nome })).toBeNull()
    expect(screen.getByRole("button", { name: "Editar dados" })).toBeTruthy()
  })
  it("conta sem ligação e valor na entrega são ditos à parte", async () => {
    window.history.replaceState(null, "", "/dashboard/cadastros-v2?aba=clientes&cliente=c1")
    h.ficha.mockResolvedValue(ficha({ titulos: [] }, { deve: 0, naEntrega: 200, semLigacao: { quantas: 1, total: 70 } }))
    await abrir()
    const cartao = await screen.findByRole("region", { name: "Falta pagar" })
    expect(texto(cartao)).toMatch(/Nada em aberto\..*R\$ 200,00 para pagar na entrega.*1 conta antiga de R\$ 70,00/)
  })
  it("inativar pede confirmação, avisa e relê; falha diz que não deu", async () => {
    window.history.replaceState(null, "", "/dashboard/cadastros-v2?aba=clientes&cliente=c1")
    const pedido = vi.fn(async () => ({ ok: true, json: async () => ({ inactivated: 1 }) }) as unknown as Response)
    vi.stubGlobal("fetch", pedido)
    const pergunta = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true)
    await abrir()
    fireEvent.click(await screen.findByRole("button", { name: "Inativar cliente" }))
    expect(pedido).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Inativar cliente" }))
    await waitFor(() => expect(h.sucesso).toHaveBeenCalledWith("Cliente inativado."))
    expect(pedido).toHaveBeenCalledWith("/api/clientes/bulk-action", expect.objectContaining({ body: JSON.stringify({ ids: ["c1"], action: "inactivate" }) }))
    await waitFor(() => expect(h.ficha).toHaveBeenCalledTimes(2))
    pergunta.mockRestore()
  })
  it("cliente que não existe nesta loja mostra o aviso e deixa voltar", async () => {
    window.history.replaceState(null, "", "/dashboard/cadastros-v2?aba=clientes&cliente=outro")
    h.ficha.mockResolvedValue({ ok: false, message: "Cliente não encontrado." })
    await abrir()
    expect(await screen.findByText("Cliente não encontrado.")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Clientes" }))
    expect(new URL(window.location.href).searchParams.get("cliente")).toBeNull()
  })
  it("a busca que vem no endereço já entra na lista", async () => {
    window.history.replaceState(null, "", "/dashboard/cadastros-v2?aba=clientes&q=14999991001")
    await abrir()
    await waitFor(() => expect(h.lista).toHaveBeenCalledWith("loja-a", expect.objectContaining({ q: "14999991001" })))
  })
})

describe("juntar repetidos", () => {
  const membro = (id: string, name: string) => ({ id, name, kind: "PF", document: "", phone: "14999991001", email: null, city: "Itaí", active: true })
  const passam = { ordensServico: 2, vendas: 1, whatsappConversations: 0, clienteCreditos: 0, omniAgentMemories: 0, financialTransactions: 0 }
  it("só junta depois de escolher quem fica, conferir e confirmar; mudar um dado pede nova conferência", async () => {
    const corpos: [string, Record<string, unknown>][] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.body) corpos.push([url, JSON.parse(String(init.body))])
      const d = url.includes("duplicates") ? { groups: [{ key: "g", kind: "CONTACT", outcome: "POSSIBLE_CONTACT_MATCH", truncated: false, members: [membro("a", "Mariana Souza"), membro("b", "Mariana S")], pairs: [{ aId: "a", bId: "b", reviewable: true }] }] }
        : url.endsWith("plan") ? { plan: { fingerprint: "fp1", reassigned: passam } } : { merge: { reassigned: passam } }
      return { ok: true, status: 200, json: async () => d } as unknown as Response
    }))
    await abrir()
    fireEvent.click(await screen.findByRole("button", { name: "Juntar cadastros repetidos" }))
    fireEvent.click(await screen.findByRole("button", { name: "Comparar Mariana Souza e Mariana S" }))
    expect(screen.queryByRole("button", { name: "Conferir antes de juntar" })).toBeNull()
    fireEvent.click(screen.getByRole("radio", { name: /Mariana Souza/ }))
    fireEvent.click(screen.getByRole("button", { name: "Conferir antes de juntar" }))
    expect(await screen.findByText("2 O.S., 1 venda")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Cidade"), { target: { value: "Avaré" } })
    expect(screen.queryByRole("button", { name: "Juntar cadastros" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Conferir antes de juntar" }))
    const juntar = await screen.findByRole("button", { name: "Juntar cadastros" })
    expect(juntar.hasAttribute("disabled")).toBe(true)
    fireEvent.click(screen.getByRole("checkbox", { name: /removido permanentemente/ }))
    fireEvent.click(juntar)
    expect(await screen.findByText(/Cadastros juntados em Mariana Souza/)).toBeTruthy()
    expect(corpos.at(-1)).toEqual(["/api/clientes/merge/execute", expect.objectContaining({ survivorId: "a", loserId: "b", fingerprint: "fp1", confirmation: { survivorId: "a", loserId: "b" }, resolution: expect.objectContaining({ cidade: "Avaré" }) })])
  })
})
