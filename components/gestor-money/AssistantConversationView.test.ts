// @vitest-environment jsdom
import * as React from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { AssistantConversationView } from "@/components/gestor-money/AssistantConversationView"
import type { PerfilResumo } from "@/lib/gestor-money/contracts"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function abrir(ponteiroFino: boolean) {
  const envios: string[] = []
  vi.stubGlobal("matchMedia", (consulta: string) => ({ matches: ponteiroFino && consulta === "(pointer: fine)" }))
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") envios.push(JSON.parse(String(init.body)).texto)
    return new Response(JSON.stringify({ ok: true, conversa: { historico: [], rascunho: null } }), { status: 200 })
  }))
  const perfil = { perfilId: "p-1", tipo: "PESSOAL", nome: "Teste" } as unknown as PerfilResumo
  render(React.createElement(AssistantConversationView, { perfil, demonstracao: false, leituraSimulada: false, onFinanceUpdated: () => {} }))
  const campo = await screen.findByLabelText<HTMLTextAreaElement>("Mensagem ao assistente")
  await waitFor(() => expect(campo.disabled).toBe(false))
  fireEvent.change(campo, { target: { value: "quanto vendi hoje?" } })
  return { campo, envios }
}

it("no computador, Enter envia e Shift+Enter pula linha", async () => {
  const { campo, envios } = await abrir(true)
  expect(fireEvent.keyDown(campo, { key: "Enter", shiftKey: true })).toBe(true)
  expect(envios).toEqual([])
  expect(fireEvent.keyDown(campo, { key: "Enter" })).toBe(false)
  await waitFor(() => expect(envios).toEqual(["quanto vendi hoje?"]))
})

it("no celular, Enter só pula linha", async () => {
  const { campo, envios } = await abrir(false)
  expect(fireEvent.keyDown(campo, { key: "Enter" })).toBe(true)
  expect(envios).toEqual([])
})
