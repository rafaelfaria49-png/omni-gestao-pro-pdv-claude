// @vitest-environment jsdom
/** WhatsApp HUB — cada conversa no seu lugar: grupo certo, rascunho próprio, reclamação sem preço. */
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

vi.mock("@/lib/loja-ativa", () => ({ useLojaAtiva: () => loja }))
vi.mock("@/app/actions/whatsapp", () => ({ enviarFotoProdutoAction: vi.fn() }))
vi.mock("@/lib/cadastros/produto-ficha/camera", () => ({ prepararArquivo: async (f: File) => ({ blob: new Blob([f.name]), previa: `blob:${f.name}` }) }))
import WhatsAppInbox from "@/components/whatsapp/WhatsAppInbox"

const loja = { lojaAtivaId: "loja-teste", lojas: [{ id: "loja-teste" }], storesRefreshNonce: 1 }
const agora = new Date().toISOString()
const conversa = (id: string, nome: string, extra: object = {}) => ({
  id, contact: { id: `c-${id}`, phoneDigits: "5500000000001", displayName: nome, profilePicUrl: "" }, clienteId: null, status: "open",
  lastMessagePreview: "Oi", lastMessageAt: agora, unreadCount: 0, humanMode: false, etiquetas: [], ultimaDe: "cliente", esperando: true, assunto: null, ...extra,
})
const mensagem = (id: string, direction: string, body: string, externalMessageId = "", extra: object = {}) =>
  ({ id, conversationId: "", direction, body, messageType: "text", externalMessageId, createdAt: agora, ...extra })
/** Foto ou áudio do cliente, com arquivo na Meta. */
const midia = (id: string, messageType: string, body: string) => mensagem(id, "inbound", body, `wamid.${id}`, { messageType, payload: { media: { id: `meta-${id}` } } })

const MODELO = { nome: "aparelho_pronto", idioma: "pt_BR", situacao: "aprovado", tipo: "servico", titulo: "", corpo: "Olá, {{1}}! Seu {{2}} ficou pronto.", rodape: "", campos: ["1", "2"], nomeados: false, enviavel: true }

let conversas: ReturnType<typeof conversa>[]
let mensagens: Record<string, ReturnType<typeof mensagem>[]>
let envio: { ok: boolean; status: number; error?: string }
let arquivos: Record<string, { status: number; error?: string; final?: boolean }>
let garantias: object[]
let cliente: object | null
const chamadas: { url: string; method: string; body: Record<string, unknown> }[] = []
const pedidos: string[] = []

beforeEach(() => {
  chamadas.length = 0
  pedidos.length = 0
  envio = { ok: true, status: 200 }
  arquivos = {}
  garantias = []
  cliente = null
  URL.createObjectURL = vi.fn(() => "blob:da-meta")
  URL.revokeObjectURL = vi.fn()
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    pedidos.push(url)
    if (method !== "GET") chamadas.push({ url, method, body: init?.body instanceof FormData ? Object.fromEntries(init.body) : init?.body ? JSON.parse(String(init.body)) : {} })
    const json = (dados: object, status = 200) => ({ ok: status < 400, status, json: async () => dados })
    if (url === "/api/whatsapp/conversations") return json({ conversations: conversas, numeroConectado: true })
    const arquivo = /messages\/(.+)\/media$/.exec(url)?.[1]
    if (arquivo) {
      const r = arquivos[arquivo] ?? { status: 200 }
      return { ...json({ error: r.error, final: r.final }, r.status), blob: async () => new Blob(["x"]) }
    }
    if (url.endsWith("/photo")) return json(envio.ok ? { ok: true, messageId: "nova", wamid: "w1" } : { error: envio.error }, envio.status)
    if (url.endsWith("/warranties")) return json({ ok: true, garantias })
    if (url.startsWith("/api/clientes/")) return cliente ? json(cliente) : json({}, 404)
    if (url.startsWith("/api/whatsapp/messages")) return json({ messages: mensagens[new URL(url, "http://x").searchParams.get("conversationId")!] ?? [] })
    if (url === "/api/whatsapp/send") return json(envio.ok ? { ok: true, wamid: "w1" } : { error: envio.error }, envio.status)
    if (url === "/api/whatsapp/templates") return json({ modelos: [MODELO, { ...MODELO, nome: "em_analise", enviavel: false }] })
    if (url.includes("assistance-quote")) return json({ ok: true, quote: { telas: null, suggestedReply: "Tela por R$ 500", service: {}, device: {}, faixaPreco: {}, badge: "Real" } })
    return json({ ok: true, quickReplies: [], etiquetas: [] })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const abrirHub = async () => {
  render(React.createElement(WhatsAppInbox, { visivel: true, pedido: null, onEstado: vi.fn(), onVoltarParaConversas: vi.fn(), onGerenciarRespostas: vi.fn(), onVerModelos: vi.fn() }))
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
  it("passadas 24 horas não deixa escrever: oferece só modelo aprovado e manda o que foi preenchido", async () => {
    conversas = [conversa("1", "Ana Souza", { ultimaDoClienteEm: new Date(Date.now() - 25 * 3_600_000).toISOString() })]
    mensagens = { "1": [mensagem("m1", "inbound", "Oi")] }
    await abrirHub()
    await abrir("Ana Souza")
    expect(screen.queryByRole("textbox", { name: "Mensagem" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Escolher modelo" }))
    const janela = await screen.findByRole("dialog")
    fireEvent.click(await within(janela).findByRole("button", { name: /Aparelho pronto/ }))
    expect(within(janela).queryByText(/em_analise|Em analise/)).toBeNull()
    expect(janela.textContent).toContain("Olá, Ana! Seu (aparelho) ficou pronto.")
    fireEvent.click(within(janela).getByRole("button", { name: "Enviar modelo" }))
    expect((await within(janela).findByRole("alert")).textContent).toBe("Preencha todos os campos.")
    expect(chamadas.filter((c) => c.url.endsWith("/template"))).toEqual([])
    fireEvent.change(within(janela).getByRole("textbox", { name: "Aparelho" }), { target: { value: "Galaxy A12" } })
    fireEvent.click(within(janela).getByRole("button", { name: "Enviar modelo" }))
    await waitFor(() => expect(chamadas).toContainEqual({ url: "/api/whatsapp/conversations/1/template", method: "POST", body: { nome: "aparelho_pronto", idioma: "pt_BR", valores: ["Ana", "Galaxy A12"] } }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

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

describe("foto e áudio", () => {
  it("mostra a foto do cliente com a legenda e amplia ao tocar", async () => {
    conversas = [conversa("1", "Ivo")]
    mensagens = { "1": [midia("f1", "image", "é essa tela aqui")] }
    await abrirHub()
    await abrir("Ivo")
    const foto = await screen.findByRole("button", { name: "Ampliar foto de Ivo" })
    expect(screen.getAllByText("é essa tela aqui").length).toBeGreaterThan(0)
    expect(screen.queryByText(/abra o WhatsApp no celular/)).toBeNull()
    fireEvent.click(foto)
    expect(await screen.findByRole("dialog", { name: "Foto de Ivo" })).toBeTruthy()
  })

  it("o áudio só é buscado quando alguém pede para ouvir", async () => {
    conversas = [conversa("1", "Joca")]
    mensagens = { "1": [midia("a1", "audio", "[Áudio]")] }
    await abrirHub()
    await abrir("Joca")
    const ouvir = await screen.findByRole("button", { name: "Ouvir áudio" })
    expect(pedidos.some((u) => u.endsWith("/a1/media"))).toBe(false)
    fireEvent.click(ouvir)
    expect((await screen.findByLabelText("Áudio de Joca")).getAttribute("src")).toBe("blob:da-meta")
  })

  it("arquivo vencido explica e não oferece tentar; queda de conexão oferece", async () => {
    conversas = [conversa("1", "Kiko")]
    mensagens = { "1": [midia("f2", "image", "[Imagem]"), midia("f3", "image", "[Imagem]"), mensagem("f4", "inbound", "[Imagem]", "w", { messageType: "image" })] }
    arquivos = { f2: { status: 410, error: "O WhatsApp já apagou este arquivo daqui. Veja no celular.", final: true }, f3: { status: 503, error: "O WhatsApp demorou para responder.", final: false } }
    await abrirHub()
    await abrir("Kiko")
    await screen.findByText(/já apagou este arquivo/)
    await screen.findByText(/demorou para responder/)
    expect(screen.getByText(/Para ver, abra o WhatsApp no celular/)).toBeTruthy()
    arquivos = {}
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }))
    await screen.findByRole("button", { name: "Ampliar foto de Kiko" })
  })

  const anexar = async (nome: string) => {
    fireEvent.change(screen.getByLabelText("Escolher foto"), { target: { files: [new File(["x"], nome, { type: "image/png" })] } })
    await screen.findByAltText("Foto que vai ser enviada")
  }
  it("manda a foto com a legenda e limpa o campo", async () => {
    conversas = [conversa("1", "Lia")]
    mensagens = {}
    await abrirHub()
    await abrir("Lia")
    await anexar("tela.png")
    fireEvent.change(campo(), { target: { value: "É esta?" } })
    fireEvent.click(screen.getByRole("button", { name: /^Enviar/ }))
    await waitFor(() => expect(screen.queryByAltText("Foto que vai ser enviada")).toBeNull())
    const foto = chamadas.find((c) => c.url === "/api/whatsapp/conversations/1/photo")!
    expect(foto.body.legenda).toBe("É esta?")
    expect(foto.body.foto).toBeInstanceOf(Blob)
    expect(chamadas.some((c) => c.url === "/api/whatsapp/send")).toBe(false)
    expect(campo().value).toBe("")
  })

  it("foto que não saiu continua ali com a legenda; ao trocar de cliente ela não vai junto", async () => {
    conversas = [conversa("1", "Mara"), conversa("2", "Nando")]
    mensagens = {}
    envio = { ok: false, status: 400, error: "WhatsApp não configurado para esta loja" }
    await abrirHub()
    await abrir("Mara")
    await anexar("a.png")
    fireEvent.change(campo(), { target: { value: "Olha" } })
    fireEvent.click(screen.getByRole("button", { name: /^Enviar/ }))
    expect((await screen.findByRole("alert")).textContent).toContain("ainda não está conectado")
    expect(screen.getByAltText("Foto que vai ser enviada")).toBeTruthy()
    expect(campo().value).toBe("Olha")
    await abrir("Nando")
    expect(screen.queryByAltText("Foto que vai ser enviada")).toBeNull()
  })
})

describe("garantia na reclamação", () => {
  const os = (id: string, numero: string, aparelho: string) => ({ id, numero, equipamento: aparelho, status: "Entregue", createdAt: agora, updatedAt: agora })
  const abrirReclamacao = async () => {
    conversas = [conversa("1", "Olga", { clienteId: "cli" })]
    mensagens = { "1": [mensagem("m1", "inbound", "a tela que vocês trocaram parou de novo")] }
    await abrirHub()
    await abrir("Olga")
    return screen.findByRole("region", { name: "Aviso para a equipe" })
  }
  const comOs = (...ordens: object[]) => { cliente = { ok: true, cliente: { id: "cli", name: "Olga", phone: "1", ordensServico: ordens } } }

  it("mostra primeiro a OS que ainda está na garantia, mesmo não sendo a última", async () => {
    comOs(os("o2", "OS-2", "Moto G"), os("o1", "OS-1", "Galaxy A54"))
    garantias = [{ osId: "o2", situacao: "vencida", ate: "2026-01-10", servicos: [] }, { osId: "o1", situacao: "ativa", ate: "2027-03-05", servicos: [] }]
    const aviso = await abrirReclamacao()
    await within(aviso).findByText("Na garantia até 05/03/2027.")
    expect(aviso.textContent).toContain("Galaxy A54")
    expect(aviso.textContent).not.toContain("Moto G")
  })

  it("sem garantia legível, mostra a OS e não afirma nada", async () => {
    comOs(os("o1", "OS-1", "Galaxy A54"))
    const aviso = await abrirReclamacao()
    await within(aviso).findByText(/Galaxy A54/)
    expect(aviso.textContent).not.toMatch(/garantia/i)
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
    const props = { visivel: true, pedido: null, onEstado: vi.fn(), onVoltarParaConversas: vi.fn(), onGerenciarRespostas: vi.fn(), onVerModelos: vi.fn() }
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
