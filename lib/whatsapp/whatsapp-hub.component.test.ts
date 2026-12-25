// @vitest-environment jsdom
/** WhatsApp HUB — cada conversa no seu lugar: grupo certo, rascunho próprio, reclamação sem preço. */
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

vi.mock("@/lib/loja-ativa", () => ({ useLojaAtiva: () => loja }))
vi.mock("@/app/actions/whatsapp", () => ({ enviarFotoProdutoAction: vi.fn() }))
import WhatsAppInbox from "@/components/whatsapp/WhatsAppInbox"

const loja = { lojaAtivaId: "loja-teste", lojas: [{ id: "loja-teste" }], storesRefreshNonce: 1 }
const agora = new Date().toISOString()
const conversa = (id: string, nome: string, extra: object = {}) => ({
  id, contact: { id: `c-${id}`, phoneDigits: "5500000000001", displayName: nome, profilePicUrl: "" }, clienteId: null, status: "open",
  lastMessagePreview: "Oi", lastMessageAt: agora, unreadCount: 0, humanMode: false, etiquetas: [], ultimaDe: "cliente", esperando: true, assunto: null, ...extra,
})
const mensagem = (id: string, direction: string, body: string, externalMessageId = "") =>
  ({ id, conversationId: "", direction, body, messageType: "text", externalMessageId, createdAt: agora })

let conversas: ReturnType<typeof conversa>[]
let mensagens: Record<string, ReturnType<typeof mensagem>[]>
let envio: { ok: boolean; status: number; error?: string }
const chamadas: { url: string; method: string; body: Record<string, unknown> }[] = []

beforeEach(() => {
  chamadas.length = 0
  envio = { ok: true, status: 200 }
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method !== "GET") chamadas.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : {} })
    const json = (dados: object, status = 200) => ({ ok: status < 400, status, json: async () => dados })
    if (url === "/api/whatsapp/conversations") return json({ conversations: conversas, numeroConectado: true })
    if (url.startsWith("/api/whatsapp/messages")) return json({ messages: mensagens[new URL(url, "http://x").searchParams.get("conversationId")!] ?? [] })
    if (url === "/api/whatsapp/send") return json(envio.ok ? { ok: true, wamid: "w1" } : { error: envio.error }, envio.status)
    if (url.includes("assistance-quote")) return json({ ok: true, quote: { telas: null, suggestedReply: "Tela por R$ 500", service: {}, device: {}, faixaPreco: {}, badge: "Real" } })
    return json({ ok: true, quickReplies: [], etiquetas: [] })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const abrirHub = async () => {
  render(React.createElement(WhatsAppInbox, { visivel: true, pedido: null, onEstado: vi.fn(), onVoltarParaConversas: vi.fn(), onGerenciarRespostas: vi.fn() }))
  await screen.findByRole("complementary", { name: "Conversas" })
}
const lista = () => screen.getByRole("complementary", { name: "Conversas" })
const abrir = async (nome: string) => {
  fireEvent.click(await within(lista()).findByRole("button", { name: new RegExp(nome) }))
  await screen.findByRole("region", { name: `Conversa com ${nome}` })
}
const campo = () => screen.getByRole("textbox", { name: "Mensagem" }) as HTMLTextAreaElement

describe("lista de conversas", () => {
  it("separa quem espera de quem já teve resposta, e mostra quando a última fala foi da loja", async () => {
    conversas = [conversa("1", "Ana"), conversa("2", "Beto", { esperando: false, ultimaDe: "loja", lastMessagePreview: "Pode vir *hoje*" })]
    mensagens = {}
    await abrirHub()
    const espera = await screen.findByRole("region", { name: "Esperando resposta" })
    expect(within(espera).getByText("Ana")).toBeTruthy()
    expect(within(espera).queryByText("Beto")).toBeNull()
    expect(within(screen.getByRole("region", { name: "Respondidas" })).getByText("Você: Pode vir hoje")).toBeTruthy()
  })
})

describe("conversa aberta", () => {
  it("reclamação pede uma pessoa e não mostra preço nem resposta pronta", async () => {
    conversas = [conversa("1", "Caio")]
    mensagens = { "1": [mensagem("m1", "inbound", "a tela do a54 que vocês trocaram parou de novo, quanto fica?")] }
    await abrirHub()
    await abrir("Caio")
    const aviso = await screen.findByRole("region", { name: "Aviso para a equipe" })
    expect(aviso.textContent).toContain("Parece reclamação")
    expect(screen.queryByRole("region", { name: "Resposta pronta" })).toBeNull()
    expect(document.body.textContent).not.toMatch(/R\$/)
    fireEvent.click(within(aviso).getByRole("button", { name: "Assumir conversa" }))
    await waitFor(() => expect(chamadas).toContainEqual({ url: "/api/whatsapp/conversations/1", method: "PATCH", body: { humanMode: true } }))
  })

  it("depois que a loja respondeu, a sugestão some; registro interno não conta como resposta", async () => {
    conversas = [conversa("1", "Duda"), conversa("2", "Eva")]
    const pergunta = mensagem("m1", "inbound", "quanto fica a tela do a54?")
    mensagens = { "1": [pergunta, mensagem("m2", "outbound", "Já te passo", "wamid.1")], "2": [pergunta, mensagem("m3", "outbound", "OS pronta")] }
    await abrirHub()
    await abrir("Duda")
    await screen.findByText("Já te passo")
    expect(screen.queryByRole("region", { name: "Resposta pronta" })).toBeNull()
    await abrir("Eva")
    await screen.findByRole("region", { name: "Resposta pronta" })
    expect(screen.getByText(/Registro interno, não foi ao cliente/)).toBeTruthy()
  })

  it("o rascunho de um cliente nunca aparece no outro", async () => {
    conversas = [conversa("1", "Fabi"), conversa("2", "Gil")]
    mensagens = {}
    await abrirHub()
    await abrir("Fabi")
    fireEvent.change(campo(), { target: { value: "Fabi, fica R$ 500" } })
    await abrir("Gil")
    expect(campo().value).toBe("")
    await abrir("Fabi")
    expect(campo().value).toBe("Fabi, fica R$ 500")
  })

  it("mensagem que não saiu volta para o campo, com o motivo", async () => {
    conversas = [conversa("1", "Hugo")]
    mensagens = {}
    envio = { ok: false, status: 400, error: "WhatsApp não configurado para esta loja" }
    await abrirHub()
    await abrir("Hugo")
    fireEvent.change(campo(), { target: { value: "Bom dia" } })
    fireEvent.keyDown(campo(), { key: "Enter" })
    expect((await screen.findByRole("alert")).textContent).toContain("ainda não está conectado")
    expect(campo().value).toBe("Bom dia")
    expect(chamadas.filter((c) => c.url === "/api/whatsapp/send")).toHaveLength(1)
  })
})

describe("troca de loja", () => {
  it("lista que chega atrasada da loja anterior é descartada", async () => {
    const nomes: Record<string, string> = { "loja-a": "Cliente da A", "loja-b": "Cliente da B" }
    let soltarA = () => {}
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const id = Object.values(init?.headers ?? {}).find((v) => String(v).startsWith("loja-")) as string
      if (url === "/api/whatsapp/conversations" && id === "loja-a") await new Promise<void>((r) => { soltarA = r })
      return { ok: true, status: 200, json: async () => ({ conversations: [conversa(id, nomes[id])], numeroConectado: true, quickReplies: [], etiquetas: [] }) }
    }))
    const props = { visivel: true, pedido: null, onEstado: vi.fn(), onVoltarParaConversas: vi.fn(), onGerenciarRespostas: vi.fn() }
    loja.lojaAtivaId = "loja-a"
    const { rerender } = render(React.createElement(WhatsAppInbox, props))
    loja.lojaAtivaId = "loja-b"
    rerender(React.createElement(WhatsAppInbox, { ...props }))
    await screen.findByText("Cliente da B")
    soltarA()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByText("Cliente da A")).toBeNull()
    expect(screen.getByText("Cliente da B")).toBeTruthy()
    loja.lojaAtivaId = "loja-teste"
  })
})
