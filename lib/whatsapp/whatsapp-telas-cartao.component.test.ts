// @vitest-environment jsdom
/** Cartão do WhatsApp HUB — tabela de telas: nada sai sem toque, e a dúvida nunca leva preço sozinha. */
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { WhatsAppIntentSuggestion } from "@/components/whatsapp/WhatsAppIntentSuggestion"
import { dinheiroCurto } from "@/lib/cadastros/telas/regra"

/** O que o servidor manda e o que sai: o preço em *negrito* faz parte do texto. */
const texto = (modelo: string, precoCentavos: number) => `Resposta ${modelo}\n\n*Top: ${dinheiroCurto(precoCentavos)}*`
const tela = (id: string, modelo: string, precoCentavos: number) => ({
  id, marca: "", modelo, brindes: [], resposta: texto(modelo, precoCentavos),
  opcoes: [{ qualidade: "top", nome: "Top", precoCentavos, garantia: "1 ano", texto: "" }],
})
const responder = (telas: unknown, suggestedReply: string) => vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
  ok: true, status: 200,
  json: async () => (String(url).includes("assistance-quote") ? { ok: true, quote: { telas, suggestedReply, origem: "TABELA_TELAS" } } : { ok: true, resolution: null }),
})))
const elemento = (texto: string, onSendReply: (t: string) => Promise<boolean>, conversationId = texto) =>
  React.createElement(WhatsAppIntentSuggestion, { lastInboundText: texto, conversationId, apiHeaders: { h: "1" }, onUseReply: vi.fn(), onSendReply })
const cartao = (texto: string, onSendReply: (t: string) => Promise<boolean>) => render(elemento(texto, onSendReply))

beforeEach(() => vi.unstubAllGlobals())
afterEach(cleanup)

describe("cartão de telas no WhatsApp HUB", () => {
  it("mostra as opções e só envia no toque, uma vez", async () => {
    responder({ tipo: "exato", modelos: [tela("1", "Galaxy A54", 84000)] }, texto("Galaxy A54", 84000))
    const enviar = vi.fn(async () => true)
    cartao("tela do a54", enviar)
    await screen.findByText("Top: R$ 840")
    expect(enviar).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }))
    await screen.findByRole("button", { name: "Enviada" })
    fireEvent.click(screen.getByRole("button", { name: "Enviada" }))
    expect(enviar.mock.calls).toEqual([["Resposta Galaxy A54\n\n*Top: R$ 840*"]])
  })
  it("na dúvida sugere a pergunta; o preço só entra depois que a pessoa escolhe", async () => {
    responder({ tipo: "duvida", modelos: [tela("1", "Galaxy S23", 90000), tela("2", "Galaxy S23 Ultra", 187000)] }, "Qual é o seu aparelho?")
    cartao("tela do s23", vi.fn(async () => true))
    await screen.findByText("Qual é o seu aparelho?")
    expect(screen.queryByText(/R\$/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Galaxy S23 Ultra" }))
    await screen.findByText("Resposta Galaxy S23 Ultra")
    expect(screen.getByText("Top: R$ 1.870")).toBeTruthy()
  })
  it("o texto sugerido acompanha o preço no mesmo instante: nunca sai a mensagem anterior", async () => {
    responder({ tipo: "exato", modelos: [tela("1", "iPhone 11", 64000)] }, texto("iPhone 11", 64000))
    cartao("tela do iphone 11", vi.fn(async () => true))
    const visto: string[] = []
    const observador = new MutationObserver(() => {
      if (screen.queryByText("Top: R$ 640")) visto.push(screen.queryByText("Resposta iPhone 11") ? "certo" : "atrasado")
    })
    observador.observe(document.body, { childList: true, subtree: true, characterData: true })
    await screen.findByText("Resposta iPhone 11")
    observador.disconnect()
    expect(visto.length).toBeGreaterThan(0)
    expect(visto).not.toContain("atrasado")
  })
  it("outra conversa com a mesma pergunta começa do zero, mesmo com o envio anterior em andamento", async () => {
    responder({ tipo: "exato", modelos: [tela("1", "iPhone 13", 152000)] }, texto("iPhone 13", 152000))
    let terminar = (_: boolean) => {}
    const enviar = vi.fn(() => new Promise<boolean>((r) => { terminar = r }))
    const { rerender } = render(elemento("tela do iphone 13", enviar, "cliente-1"))
    fireEvent.click(await screen.findByRole("button", { name: "Enviar" }))
    await screen.findByRole("button", { name: "Enviando…" })
    rerender(elemento("tela do iphone 13", enviar, "cliente-2"))
    await screen.findByRole("button", { name: "Enviar" })
    terminar(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByRole("button", { name: "Enviada" })).toBeNull()
  })
  it("editar muda o que sai", async () => {
    responder({ tipo: "exato", modelos: [tela("1", "Redmi Note 12", 44000)] }, "Resposta Redmi")
    const enviar = vi.fn(async () => true)
    cartao("tela do redmi note 12", enviar)
    await screen.findByText("Resposta Redmi")
    fireEvent.click(screen.getByRole("button", { name: "Editar resposta" }))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Bom dia! Resposta Redmi" } })
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }))
    await screen.findByRole("button", { name: "Enviada" })
    expect(enviar.mock.calls).toEqual([["Bom dia! Resposta Redmi"]])
  })
  it("envio que falhou continua disponível para tentar de novo", async () => {
    responder({ tipo: "exato", modelos: [tela("1", "Moto G22", 31000)] }, texto("Moto G22", 31000))
    const enviar = vi.fn(async () => false)
    cartao("tela do g22", enviar)
    fireEvent.click(await screen.findByRole("button", { name: "Enviar" }))
    await waitFor(() => expect((screen.getByRole("button", { name: "Enviar" }) as HTMLButtonElement).disabled).toBe(false))
    expect(enviar).toHaveBeenCalledOnce()
  })
})
