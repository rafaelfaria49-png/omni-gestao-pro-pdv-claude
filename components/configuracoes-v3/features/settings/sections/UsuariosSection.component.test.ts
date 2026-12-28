// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

vi.mock("next-auth/react", () => ({ useSession: () => ({ status: "authenticated", data: { user: { id: "dono", platformAuthority: true } } }) }))
vi.mock("@/lib/auth/use-enterprise-permissions", () => ({ useEnterprisePermissions: () => ({ admin: { configuracoes: true } }) }))
vi.mock("@/components/configuracoes-v3/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))
import { UsuariosSection } from "./UsuariosSection"

const conta = (over: Record<string, unknown>) => ({ active: true, createdAt: "", updatedAt: "", lojaId: "loja-1", storeIds: ["loja-1"], accessScope: "STORE", ...over })
const users = [
  conta({ id: "dono", name: "Dono", email: "d@exemplo.test", role: "ADMIN", accessScope: "PLATFORM", storeIds: [] }),
  conta({ id: "ger", name: "Gerente", email: "g@exemplo.test", role: "GERENTE" }),
  conta({ id: "antigo", name: "Antigo", email: "a@exemplo.test", role: "CAIXA", storeIds: [] }),
]
let enviados: { url: string; body: unknown }[]
beforeEach(async () => {
  enviados = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") { enviados.push({ url, body: JSON.parse(String(init.body)) }); return new Response('{"ok":true}') }
    return new Response(JSON.stringify(url === "/api/stores" ? { stores: [{ id: "loja-1", name: "Loja Um" }, { id: "loja-2", name: "Loja Dois" }] } : { users }))
  }))
  render(React.createElement(UsuariosSection))
  await screen.findByText("g@exemplo.test")
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const editar = async (n: number) => { fireEvent.click(screen.getAllByTitle("Editar")[n]!); await screen.findByRole("dialog") }
const guardar = () => fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
const nome = (v: string) => fireEvent.change(screen.getByPlaceholderText("Nome completo"), { target: { value: v } })

describe("editar utilizador", () => {
  it("dono: só o nome aparece e é enviado", async () => {
    await editar(0)
    expect(screen.getByText(/Aqui só o nome pode ser alterado/)).toBeTruthy()
    expect(screen.queryByText("Unidades com acesso")).toBeNull()
    expect(screen.queryByText("Nova senha (opcional)")).toBeNull()
    nome("Dono Novo"); guardar()
    await waitFor(() => expect(enviados).toEqual([{ url: "/api/admin/users/dono", body: { name: "Dono Novo" } }]))
  })
  it.each([[1, "ger"], [2, "antigo"]])("mudar só o nome envia só o nome (conta %i)", async (n, id) => {
    await editar(n)
    nome("Outro")
    expect(screen.queryByText(/encerra a sessão aberta/)).toBeNull()
    guardar()
    await waitFor(() => expect(enviados).toEqual([{ url: `/api/admin/users/${id}`, body: { name: "Outro" } }]))
  })
  it("mudar as unidades avisa que a sessão será encerrada e envia as unidades", async () => {
    await editar(1)
    fireEvent.click(screen.getByLabelText("Loja Dois"))
    expect(screen.getByText(/encerra a sessão aberta/)).toBeTruthy()
    guardar()
    await waitFor(() => expect(enviados).toEqual([{ url: "/api/admin/users/ger", body: { name: "Gerente", allowedStoreIds: ["loja-1", "loja-2"] } }]))
  })
})
