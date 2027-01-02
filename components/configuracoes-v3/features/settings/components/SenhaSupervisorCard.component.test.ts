// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { Session } from "next-auth"
import { BASIC_MODULE_ACCESS, MODULES } from "@/lib/auth/access-policy"
import { getPermissionsFromSession } from "@/lib/auth/enterprise-permissions"

const h = vi.hoisted(() => ({ session: null as unknown, interna: false }))
const LOJA = "cliente-teste"
const sessao = (role: string, interna = false) => ({
  expires: "2099-01-01",
  user: { id: "eu", role, accessScope: interna ? null : "STORE", platformAuthority: interna, mustChangePassword: false, allowedStoreIds: [LOJA], storeModules: { [LOJA]: interna ? [...MODULES] : [...BASIC_MODULE_ACCESS.modules] } },
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: h.session, status: "authenticated" }) }))
vi.mock("@/lib/loja-ativa", () => ({ useLojaAtiva: () => ({ lojaAtivaId: LOJA }) }))
vi.mock("@/lib/auth/use-enterprise-permissions", () => ({ useEnterprisePermissions: () => getPermissionsFromSession(h.session as Session, LOJA) }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children) }))

import { SenhaSupervisorCard } from "./SenhaSupervisorCard"
import { AvisoSenhaSupervisor } from "@/components/painel-inicial/AvisoSenhaSupervisor"

const nunca = { temPin: false, ativa: false, expiraEm: null, bloqueadoAte: null, lojas: [] as string[] }
const valendo = { temPin: true, ativa: true, expiraEm: "2099-06-30T15:00:00.000Z", bloqueadoAte: null, lojas: [LOJA] }
type Estado = { instalado: boolean; supervisores: Array<{ id: string; nome: string }>; aguardando: Array<{ id: string; nome: string }>; podeLiberar: boolean; minhaCredencial: typeof nunca | typeof valendo | null }
let estado: Estado
let respostas: Record<string, { status: number; body: unknown }>
const posts: Array<Record<string, unknown>> = []
const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
  expect(new Headers(init?.headers).get("x-assistec-loja-id")).toBe(LOJA)
  if (init?.method !== "POST") return new Response(JSON.stringify(estado), { status: 200 })
  const corpo = JSON.parse(String(init.body)) as Record<string, unknown>
  posts.push(corpo)
  const r = respostas[String(corpo.op)]
  if (r) return new Response(JSON.stringify(r.body), { status: r.status })
  if (corpo.op === "definir_pin") estado = { ...estado, minhaCredencial: { ...valendo, lojas: [] } }
  if (corpo.op === "conceder_loja") {
    const id = String(corpo.adminUserId)
    estado = { ...estado, supervisores: [...estado.supervisores, { id, nome: id === "eu" ? "Ana" : "Bia" }], aguardando: estado.aguardando.filter((a) => a.id !== id) }
  }
  if (corpo.op === "revogar_loja") estado = { ...estado, supervisores: estado.supervisores.filter((s) => s.id !== corpo.adminUserId) }
  return new Response(JSON.stringify({ ok: true }), { status: 200 })
})

beforeEach(() => {
  h.session = sessao("ADMIN"); posts.length = 0; respostas = {}
  estado = { instalado: true, supervisores: [], aguardando: [], podeLiberar: true, minhaCredencial: nunca }
  fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const preencher = async (conta: string, nova: string, repetida = nova) => {
  fireEvent.change(await screen.findByLabelText("Senha que você usa para entrar no sistema"), { target: { value: conta } })
  fireEvent.change(screen.getByLabelText("Nova senha do supervisor"), { target: { value: nova } })
  fireEvent.change(screen.getByLabelText("Repita a senha do supervisor"), { target: { value: repetida } })
  fireEvent.click(screen.getByRole("button", { name: "Criar senha do supervisor" }))
}
const abrir = () => render(React.createElement(SenhaSupervisorCard))

describe("senha do supervisor na loja do cliente", () => {
  it("administrador cria a própria senha e já fica autorizado na loja", async () => {
    abrir()
    await preencher("minha-senha", "482913")
    await screen.findByText("Senha do supervisor salva. Já pode ser usada no caixa.")
    expect(posts).toEqual([{ op: "definir_pin", senhaAtual: "minha-senha", novoPin: "482913" }, { op: "conceder_loja", adminUserId: "eu" }])
    expect(screen.getByTestId("minha-situacao").textContent).toBe("Sua senha está valendo nesta loja até 30/06/2099.")
    expect(document.body.textContent).not.toContain("482913")
    expect(screen.queryByLabelText("Nova senha do supervisor")).toBeNull()
  })
  it("gerente cria a própria e fica esperando o administrador: não tenta se liberar", async () => {
    h.session = sessao("GERENTE"); estado.podeLiberar = false
    abrir()
    await preencher("minha-senha", "482913")
    await screen.findByText(/peça ao administrador da loja para liberar/)
    expect(posts.map((p) => p.op)).toEqual(["definir_pin"])
    expect(screen.getByTestId("minha-situacao").textContent).toContain("Falta o administrador da loja liberar")
  })
  it("senhas diferentes ou curtas nem saem da tela; recusa do servidor aparece em português", async () => {
    abrir()
    await preencher("minha-senha", "482913", "482914")
    expect((await screen.findByRole("alert")).textContent).toContain("não são iguais")
    await preencher("minha-senha", "4829")
    expect((await screen.findByRole("alert")).textContent).toContain("6 a 12 números")
    expect(posts).toEqual([])
    respostas.definir_pin = { status: 401, body: { error: "senha_incorreta" } }
    await preencher("errada", "482913")
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("A senha da sua conta está incorreta."))
    expect(posts.map((p) => p.op)).toEqual(["definir_pin"])
  })
  it("administrador libera quem espera e retira com confirmação", async () => {
    estado = { ...estado, supervisores: [{ id: "eu", nome: "Ana" }], aguardando: [{ id: "bia", nome: "Bia" }], minhaCredencial: valendo }
    abrir()
    fireEvent.click(await screen.findByRole("button", { name: "Liberar" }))
    await screen.findByText("A senha de Bia já vale nesta loja.")
    fireEvent.click(screen.getByRole("button", { name: "Retirar" }))
    const quadro = await screen.findByRole("alertdialog")
    expect(quadro.textContent).toContain("Retirar Bia?")
    expect(posts.map((p) => p.op)).toEqual(["conceder_loja"])
    fireEvent.click([...quadro.querySelectorAll("button")].find((b) => b.textContent === "Retirar")!)
    await screen.findByText("Bia não autoriza mais nesta loja.")
    expect(posts.at(-1)).toMatchObject({ op: "revogar_loja", adminUserId: "bia" })
  })
  it("loja interna e funcionário sem gestão não veem o cartão nem consultam o servidor", () => {
    h.session = sessao("ADMIN", true); abrir()
    h.session = sessao("CAIXA"); abrir()
    expect(screen.queryByText("Senha do supervisor")).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("aviso no início da loja", () => {
  it("só aparece enquanto ninguém pode autorizar", async () => {
    const { unmount } = render(React.createElement(AvisoSenhaSupervisor))
    expect((await screen.findByRole("link", { name: "Criar agora" })).getAttribute("href")).toBe("/dashboard/configuracoes?sec=seguranca")
    unmount()
    estado = { ...estado, supervisores: [{ id: "eu", nome: "Ana" }], minhaCredencial: valendo }
    fetchMock.mockClear()
    render(React.createElement(AvisoSenhaSupervisor))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(screen.queryByText("Crie a senha do supervisor")).toBeNull()
  })
})
