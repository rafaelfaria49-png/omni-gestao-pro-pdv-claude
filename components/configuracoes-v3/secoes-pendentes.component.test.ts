// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

const h = vi.hoisted(() => ({ pdvParams: { garantiaPadraoDias: 90, validadeOrcamentoDias: 7 }, refresh: async () => {}, contas: [] as never[] }))
vi.mock("next/link", () => ({ default: (p: { children: React.ReactNode }) => React.createElement("a", null, p.children) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ status: "authenticated", data: { user: { role: "ADMIN", platformAuthority: true } } }) }))
vi.mock("@/lib/loja-ativa", () => ({ useLojaAtiva: () => ({ lojaAtivaId: "loja-1" }) }))
vi.mock("@/lib/store-settings-provider", () => ({ useStoreSettings: () => ({ hydrated: true, pdvParams: h.pdvParams, refresh: h.refresh }) }))
vi.mock("@/lib/financeiro-store", () => ({ useFinanceiro: () => ({ contasPagar: h.contas, movimentos: h.contas }) }))
vi.mock("@/lib/auth/use-enterprise-permissions", () => ({ useEnterprisePermissions: () => null }))
vi.mock("@/lib/navigation/client-experience", () => ({ usesClientExperience: () => false }))
const toast = vi.hoisted(() => () => {})
vi.mock("@/components/configuracoes-v3/hooks/use-toast", () => ({ useToast: () => ({ toast }) }))
import { ConfiguracoesNavProvider } from "./contexts/ConfiguracoesNavContext"
import { FinanceiroSection } from "./features/settings/sections/FinanceiroSection"
import { FiscalSection } from "./features/settings/sections/FiscalSection"
import { VendasSection } from "./features/settings/sections/VendasSection"

const pendente = new Map<string, boolean>()
const setDirty = (id: string, d: boolean) => { pendente.set(id, d) }
const abrir = (Secao: () => React.JSX.Element) =>
  render(React.createElement(
    ConfiguracoesNavProvider,
    { navigateToSection: () => {}, setSectionDirty: setDirty } as unknown as React.ComponentProps<typeof ConfiguracoesNavProvider>,
    React.createElement(Secao),
  ))
const campo = (valor: string) => screen.findByDisplayValue(valor)

beforeEach(() => {
  pendente.clear()
  localStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") return new Response('{"ok":true}')
    if (url.includes("/api/fiscal/config")) return new Response(JSON.stringify({ config: { razaoSocial: "Empresa Teste" }, certificados: [], series: [] }))
    return new Response(JSON.stringify({ settings: { cardFees: { metaFaturamento: 1234, metaObservacao: "meta teste" } } }))
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("abas de Configurações avisam o shell quando há edição não salva", () => {
  it.each([
    ["vendas", VendasSection, "90", "77"],
    ["financeiro", FinanceiroSection, "meta teste", "outra meta"],
    ["fiscal", FiscalSection, "Empresa Teste", "Outra Empresa"],
  ] as const)("%s: abrir não acusa pendência; editar acusa; voltar ao valor limpa", async (id, Secao, antes, depois) => {
    abrir(Secao)
    const input = await campo(antes)
    await waitFor(() => expect(pendente.get(id)).toBe(false))
    fireEvent.change(input, { target: { value: depois } })
    await waitFor(() => expect(pendente.get(id)).toBe(true))
    fireEvent.change(input, { target: { value: antes } })
    await waitFor(() => expect(pendente.get(id)).toBe(false))
  })
  it("vendas: salvar limpa a pendência", async () => {
    abrir(VendasSection)
    fireEvent.change(await campo("90"), { target: { value: "77" } })
    await waitFor(() => expect(pendente.get("vendas")).toBe(true))
    fireEvent.click(screen.getByRole("button", { name: /Salvar alterações/ }))
    await waitFor(() => expect(pendente.get("vendas")).toBe(false))
  })
  it("sair da aba limpa a marca", async () => {
    const tela = abrir(VendasSection)
    fireEvent.change(await campo("90"), { target: { value: "77" } })
    await waitFor(() => expect(pendente.get("vendas")).toBe(true))
    tela.unmount()
    expect(pendente.get("vendas")).toBe(false)
  })
})
