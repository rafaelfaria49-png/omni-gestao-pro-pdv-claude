// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MODULES } from "@/lib/auth/access-policy"
import { LiberacaoPorLoja } from "./LiberacaoPorLoja"

const CLIENTE = "cliente-00000000-0000-4000-8000-000000000001"
const stores = [
  { id: CLIENTE, name: "Padaria Teste", moduleAccess: { version: 1, modules: ["home", "pdv"] } },
  { id: "loja-1", name: "Loja Um", moduleAccess: null },
]
const onSaved = vi.fn(async () => {})
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}", { status: 200 }))
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("fetch", fetchMock); render(React.createElement(LiberacaoPorLoja, { stores, onSaved })) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const escolher = (id: string) => fireEvent.change(screen.getByLabelText("Unidade"), { target: { value: id } })
const botao = () => screen.getByRole("button", { name: "Salvar liberação" }) as HTMLButtonElement

describe("liberação por loja", () => {
  it("separa lojas de clientes das lojas próprias", () => {
    const grupos = [...document.querySelectorAll("optgroup")].map((g) => [g.label, g.textContent])
    expect(grupos).toEqual([["Lojas de clientes", "Padaria Teste"], ["Suas lojas", "Loja Um"]])
  })
  it("sem mudança não há o que salvar: tudo liberado não vira lista fixa", () => {
    escolher("loja-1")
    expect(screen.getByText(/usa todos os módulos/)).toBeTruthy()
    expect(botao().disabled).toBe(true)
  })
  it("tirar o PDV da loja própria pede confirmação; cancelar não grava", async () => {
    escolher("loja-1")
    fireEvent.click(screen.getByLabelText("PDV Clássico"))
    fireEvent.click(botao())
    const dialogo = await screen.findByRole("alertdialog")
    expect(dialogo.textContent).toContain("Deixa de usar: PDV Clássico.")
    expect(dialogo.textContent).toContain("Esta é uma loja sua.")
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it("confirmar grava a lista e atualiza as lojas", async () => {
    escolher(CLIENTE)
    fireEvent.click(screen.getByLabelText("Vendas"))
    fireEvent.click(botao())
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar mudança" }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(`/api/platform/stores/${CLIENTE}/access`)
    expect(JSON.parse(String(init!.body))).toEqual({ version: 1, modules: ["home", "pdv", "sales"] })
    expect(MODULES).toContain("sales")
  })
})
