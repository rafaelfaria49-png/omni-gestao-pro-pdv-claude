// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

const h = vi.hoisted(() => ({
  path: "/dashboard",
  user: {} as Record<string, unknown>,
  ativa: "loja-1",
  servidor: [] as { id: string; nomeFantasia: string }[],
  trocar: vi.fn(),
}))
vi.mock("next/navigation", () => ({ usePathname: () => h.path, useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: h.user } }) }))
vi.mock("@/lib/loja-ativa", () => ({
  opsKeyForLoja: (id: string) => "ops-" + id,
  useLojaAtiva: () => ({
    // `lojas` guarda também uma loja excluída que sobrou no navegador.
    lojas: [...h.servidor, { id: "loja-excluida", nomeFantasia: "Loja Excluída" }],
    lojasDoServidor: h.servidor,
    lojaAtivaId: h.ativa,
    lojaAtivaRaw: h.servidor.find((l) => l.id === h.ativa),
    setLojaAtivaId: h.trocar,
    storesLoaded: true,
  }),
}))
import { StoreSwitcher } from "./StoreSwitcher"

const dono = { id: "dono", role: "ADMIN", accessScope: "PLATFORM", platformAuthority: true, storeAccess: "all", allowedStoreIds: [], storeModules: {} }
const montar = () => render(React.createElement(StoreSwitcher, { fallback: React.createElement("span", null, "sem seletor") }))
const abrir = () => fireEvent.keyDown(screen.getByRole("button", { name: /Loja ativa/ }), { key: "Enter" })

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.clear()
  h.trocar.mockClear()
  h.path = "/dashboard"; h.user = dono; h.ativa = "loja-1"
  h.servidor = [{ id: "loja-1", nomeFantasia: "Loja Um" }, { id: "loja-2", nomeFantasia: "Loja Dois" }, { id: "cliente-x", nomeFantasia: "Padaria" }]
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("seletor de loja para o dono", () => {
  it("mostra a loja em uso, separa as lojas de clientes e não oferece loja excluída", () => {
    montar()
    expect(screen.getByRole("button", { name: /Loja ativa: Loja Um/ })).toBeTruthy()
    abrir()
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Loja Um", "Loja Dois", "Padaria"])
    expect(screen.getByText("Suas lojas")).toBeTruthy()
    expect(screen.getByText("Lojas de clientes")).toBeTruthy()
    fireEvent.click(screen.getByRole("menuitem", { name: "Loja Dois" }))
    expect(h.trocar).toHaveBeenCalledWith("loja-2", expect.anything())
  })
  it("avisa quando a loja aberta é de um cliente", () => {
    h.ativa = "cliente-x"
    montar()
    expect(screen.getByRole("button").textContent).toBe("Cliente · Padaria")
  })
  it("no PDV não troca", () => {
    h.path = "/dashboard/vendas"
    montar()
    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true)
  })
  it("com venda ainda não enviada, pergunta antes de trocar", () => {
    localStorage.setItem("ops-loja-1", JSON.stringify({ sales: [{ syncPending: true }] }))
    montar(); abrir()
    fireEvent.click(screen.getByRole("menuitem", { name: "Loja Dois" }))
    expect(h.trocar).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Trocar mesmo assim" }))
    expect(h.trocar).toHaveBeenCalledTimes(1)
  })
  it("com uma loja só, continua o texto de sempre", () => {
    h.servidor = [{ id: "loja-1", nomeFantasia: "Loja Um" }]
    montar()
    expect(screen.getByText("sem seletor")).toBeTruthy()
  })
})
