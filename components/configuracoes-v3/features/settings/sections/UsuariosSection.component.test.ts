// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

const h = vi.hoisted(() => ({ user: { id: "dono", platformAuthority: true }, gestores: [] as unknown[] }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ status: "authenticated", data: { user: h.user } }) }))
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
async function montar() {
  enviados = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH" || init?.method === "POST") { enviados.push({ url, body: JSON.parse(String(init.body)) }); return new Response('{"ok":true}') }
    return new Response(JSON.stringify(url === "/api/stores" ? { stores: [{ id: "loja-1", name: "Loja Um" }, { id: "loja-2", name: "Loja Dois" }] } : { users, gestores: h.gestores }))
  }))
  render(React.createElement(UsuariosSection))
  await screen.findByText("g@exemplo.test")
}
beforeEach(() => { h.user = { id: "dono", platformAuthority: true }; h.gestores = []; return montar() })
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
  it("trocar a loja original por outra leva a loja padrão junto", async () => {
    await editar(1)
    fireEvent.click(screen.getByLabelText("Loja Dois"))
    fireEvent.click(screen.getByLabelText("Loja Um"))
    guardar()
    await waitFor(() => expect(enviados[0]?.body).toEqual({ name: "Gerente", allowedStoreIds: ["loja-2"], lojaId: "loja-2" }))
  })
  it("com duas lojas, dá para escolher a padrão; com uma, a escolha nem aparece", async () => {
    await editar(1)
    expect(screen.queryByRole("radio")).toBeNull()
    fireEvent.click(screen.getByLabelText("Loja Dois"))
    expect((screen.getByLabelText("Loja padrão: Loja Um") as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByLabelText("Loja padrão: Loja Dois"))
    guardar()
    await waitFor(() => expect(enviados[0]?.body).toEqual({ name: "Gerente", allowedStoreIds: ["loja-1", "loja-2"], lojaId: "loja-2" }))
  })
})

describe("lista da equipe", () => {
  it("dono filtra por loja; a conta da plataforma continua e não oferece Desativar", () => {
    expect(screen.getAllByTitle("Desativar")).toHaveLength(2)
    fireEvent.change(screen.getByLabelText("Mostrar a equipe de"), { target: { value: "loja-2" } })
    expect(screen.queryByText("g@exemplo.test")).toBeNull()
    expect(screen.getByText("d@exemplo.test")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Mostrar a equipe de"), { target: { value: "loja-1" } })
    expect(screen.getByText("a@exemplo.test")).toBeTruthy()
  })
  it("com a loja filtrada, a conta nova já vem com ela marcada e como padrão", async () => {
    fireEvent.change(screen.getByLabelText("Mostrar a equipe de"), { target: { value: "loja-1" } })
    fireEvent.click(screen.getAllByRole("button", { name: /Adicionar utilizador/ })[0]!)
    await screen.findByRole("dialog")
    nome("Nova Pessoa")
    fireEvent.change(screen.getByPlaceholderText("email@empresa.com"), { target: { value: "nova@exemplo.test" } })
    fireEvent.click(screen.getByRole("button", { name: "Criar utilizador" }))
    await waitFor(() => expect(enviados[0]?.body).toMatchObject({ email: "nova@exemplo.test", allowedStoreIds: ["loja-1"], lojaId: "loja-1" }))
  })
  it("dono não vê o quadro de leitura", () => {
    expect(screen.queryByText("Administradores e gerentes")).toBeNull()
  })
  it("administrador da loja vê os gestores e quem os altera, sem filtro de loja", async () => {
    cleanup()
    h.user = { id: "adm", platformAuthority: false }
    h.gestores = [{ id: "adm", name: "Ana Admin", role: "ADMIN", active: true, storeIds: ["loja-1"] }, { id: "g2", name: "Gil Gerente", role: "GERENTE", active: false, storeIds: ["loja-1"] }]
    await montar()
    expect(screen.getByText("Administradores e gerentes")).toBeTruthy()
    expect(screen.getByText(/Só o responsável pelo sistema cria ou altera/)).toBeTruthy()
    expect(screen.getByText("Ana Admin").closest("li")!.textContent).toContain("(você)")
    expect(screen.getByText("Gil Gerente").closest("li")!.textContent).toContain("Inativo")
    expect(screen.queryByLabelText("Mostrar a equipe de")).toBeNull()
  })
})
