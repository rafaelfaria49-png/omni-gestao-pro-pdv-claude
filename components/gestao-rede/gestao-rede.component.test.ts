// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const h = vi.hoisted(() => ({ toast: vi.fn(), redirect: vi.fn() }))
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }))
vi.mock("next/navigation", () => ({ redirect: h.redirect }))

import MasterConsolePage from "@/app/dashboard/master-console/page"
import { administrationNavItems } from "@/lib/navigation/dashboard-nav-items"
import { EquipeDaUnidade } from "./EquipeDaUnidade"

const conta = (id: string, name: string, role: string, extra: Record<string, unknown> = {}) => ({
  id, name, email: `${id}@exemplo.test`, role, active: true, accessScope: "STORE", ...extra,
})
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
let consultas: Record<string, () => Promise<Response>>
let gravacoes: { url: string; body: Record<string, unknown> }[]
let responderGravacao: () => Promise<Response>

beforeEach(() => {
  vi.clearAllMocks()
  gravacoes = []
  responderGravacao = async () => json({ ok: true })
  consultas = {
    "loja-1": async () => json({ users: [
      conta("dono", "Dona da Rede", "SUPER_ADMIN", { accessScope: "PLATFORM" }),
      conta("cx", "Caixa Um", "CAIXA"),
      conta("tec", "Técnico Saiu", "TECNICO", { active: false }),
    ] }),
    "loja-2": async () => json({ users: [conta("ger", "Gerente Dois", "GERENTE")] }),
  }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      gravacoes.push({ url, body: JSON.parse(String(init.body)) })
      return responderGravacao()
    }
    return consultas[new URL(url, "http://localhost").searchParams.get("storeId")!]!()
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const equipe = (unidadeId = "loja-1", unidadeNome = "Loja Um") => React.createElement(EquipeDaUnidade, { unidadeId, unidadeNome })
const linha = (nome: string) => within(screen.getByText(nome).closest("li")!)

describe("equipe da unidade", () => {
  it("mostra papel e situação; não oferece trocar a senha do responsável pelo sistema", async () => {
    render(equipe())
    await screen.findByText("Dona da Rede")
    expect(linha("Dona da Rede").getByText("Responsável pelo sistema")).toBeTruthy()
    expect(linha("Dona da Rede").getByText("Todas as unidades")).toBeTruthy()
    expect(linha("Dona da Rede").queryByRole("button")).toBeNull()
    expect(linha("Caixa Um").getByRole("button", { name: "Redefinir senha de Caixa Um" })).toBeTruthy()
    expect(linha("Caixa Um").queryByText("Inativo")).toBeNull()
    expect(linha("Técnico Saiu").getByText("Inativo")).toBeTruthy()
  })

  it("só grava depois de confirmar e mostra a mesma senha que enviou", async () => {
    render(equipe())
    fireEvent.click(await screen.findByRole("button", { name: "Redefinir senha de Caixa Um" }))
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    expect(gravacoes).toHaveLength(0)
    fireEvent.click(screen.getByRole("button", { name: "Redefinir senha de Caixa Um" }))
    fireEvent.click(screen.getByRole("button", { name: "Gerar senha temporária" }))
    await screen.findByText("Senha temporária gerada")
    expect(gravacoes).toHaveLength(1)
    expect(gravacoes[0]!.url).toBe("/api/admin/users/cx")
    expect(Object.keys(gravacoes[0]!.body)).toEqual(["password"])
    const senha = String(gravacoes[0]!.body.password)
    expect(senha).toMatch(/^[A-Za-z0-9]{12}$/)
    expect(screen.getByText(senha)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }))
    await waitFor(() => expect(screen.queryByText(senha)).toBeNull())
  })

  it("recusa do servidor vira aviso e nenhuma senha aparece", async () => {
    responderGravacao = async () => json({ error: "Usuário indisponível para este ator." }, 403)
    render(equipe())
    fireEvent.click(await screen.findByRole("button", { name: "Redefinir senha de Caixa Um" }))
    fireEvent.click(screen.getByRole("button", { name: "Gerar senha temporária" }))
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" })))
    expect(screen.queryByText("Senha temporária gerada")).toBeNull()
  })

  it("resposta atrasada de uma unidade não aparece na outra", async () => {
    let soltar!: (r: Response) => void
    consultas["loja-1"] = () => new Promise((r) => { soltar = r })
    const { rerender } = render(equipe())
    rerender(equipe("loja-2", "Loja Dois"))
    await screen.findByText("Gerente Dois")
    soltar(json({ users: [conta("cx", "Caixa Um", "CAIXA")] }))
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText("Caixa Um")).toBeNull()
    expect(screen.getByText("Gerente Dois")).toBeTruthy()
  })

  it("falha ao carregar avisa e deixa tentar de novo", async () => {
    const boa = consultas["loja-1"]!
    consultas["loja-1"] = async () => json({ error: "Falha ao consultar usuários." }, 500)
    render(equipe())
    await screen.findByText("Não foi possível carregar a equipe")
    consultas["loja-1"] = boa
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
    await screen.findByText("Caixa Um")
  })
})

describe("Master Console virou Gestão da Rede", () => {
  it("sai do menu e o endereço antigo leva à tela nova", () => {
    expect(administrationNavItems.map((i) => i.label)).toEqual(["Clientes piloto", "Gestão da Rede", "Configurações"])
    MasterConsolePage()
    expect(h.redirect).toHaveBeenCalledWith("/dashboard/unidades")
  })
})
