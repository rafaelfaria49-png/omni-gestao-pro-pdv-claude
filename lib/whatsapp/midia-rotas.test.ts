// @vitest-environment node
/** Rotas de foto e áudio: loja certa, token só no servidor, arquivo conferido e envio em privado. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextResponse } from "next/server"

const m = vi.hoisted(() => ({ modulo: vi.fn(), guarda: vi.fn(), mensagem: vi.fn(), conversa: vi.fn(), criar: vi.fn(), creds: vi.fn(), baixar: vi.fn() }))
vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: m.modulo }))
vi.mock("@/lib/whatsapp/whatsapp-api-guard", () => ({ guardWhatsAppApiRead: m.guarda, guardWhatsAppApiWrite: m.guarda }))
vi.mock("@/lib/whatsapp/store-credentials", () => ({ resolveStoreWhatsAppCredentials: m.creds }))
vi.mock("@/lib/gestor-money-assistente/multimodal/midia-seguranca", () => ({ criarDownloaderMidiaMeta: () => ({ baixar: m.baixar }) }))
vi.mock("@/lib/prisma", () => {
  const tx = { whatsAppMessage: { create: m.criar }, whatsAppConversation: { update: vi.fn() } }
  return { prisma: { whatsAppMessage: { findFirst: m.mensagem }, whatsAppConversation: { findFirst: m.conversa }, logsAuditoria: { create: vi.fn(async () => ({})) }, $transaction: (f: (t: typeof tx) => unknown) => f(tx) } }
})
import { GET } from "@/app/api/whatsapp/messages/[id]/media/route"
import { POST } from "@/app/api/whatsapp/conversations/[id]/photo/route"

const ctx = { params: Promise.resolve({ id: "x1" }) }
const ver = () => GET(new Request("http://loja/api"), ctx)
/** JPG mínimo de 300×200, com um bloco de dados escondidos (EXIF). */
function jpg(): Uint8Array {
  const exif = [0xff, 0xe1, 0x00, 0x0a, ...Buffer.from("GPS-CASA")]
  const quadro = [0xff, 0xc0, 0x00, 0x11, 8, 0, 200, 1, 44, 3, 1, 17, 0, 2, 17, 1, 3, 17, 1]
  return new Uint8Array([0xff, 0xd8, ...exif, ...quadro, 0xff, 0xda, 0, 12, ...new Array(200).fill(1), 0xff, 0xd9])
}
const enviar = (foto: Uint8Array, legenda = "") => {
  const form = new FormData()
  form.append("foto", new Blob([foto as BlobPart], { type: "image/jpeg" }), "foto.jpg")
  if (legenda) form.append("legenda", legenda)
  return POST(new Request("http://loja/api", { method: "POST", body: form }), ctx)
}
const midia = (mimeReal: string) => ({ ok: true, midia: { bytes: Buffer.from("conteudo"), mimeReal, tamanhoBytes: 8 } })

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  m.modulo.mockResolvedValue(null)
  m.guarda.mockResolvedValue({ ok: true, storeId: "loja-a", userId: "u" })
  m.creds.mockResolvedValue({ phoneNumberId: "PNID", accessToken: "segredo" })
  m.mensagem.mockResolvedValue({ messageType: "image", payload: { media: { id: "MID" } }, createdAt: new Date() })
  m.conversa.mockResolvedValue({ id: "x1", contact: { phoneDigits: "5514900000000" } })
  m.criar.mockImplementation(async ({ data }: { data: object }) => ({ id: "nova", ...data }))
})

describe("abrir foto ou áudio", () => {
  it("devolve o arquivo da mensagem desta loja, sem guardar em cache e sem expor o token", async () => {
    m.baixar.mockResolvedValue(midia("image/jpeg"))
    const r = await ver()
    expect(r.status).toBe(200)
    expect(await r.text()).toBe("conteudo")
    expect(r.headers.get("content-type")).toBe("image/jpeg")
    expect(r.headers.get("cache-control")).toBe("private, no-store")
    expect(r.headers.get("x-content-type-options")).toBe("nosniff")
    expect(m.mensagem.mock.calls[0][0].where).toEqual({ id: "x1", storeId: "loja-a" })
    expect(m.baixar.mock.calls[0][0]).toMatchObject({ mediaId: "MID", tipoEsperado: "DOCUMENTO" })
    expect([...r.headers.values()].join()).not.toContain("segredo")
  })
  it("áudio é pedido como áudio; foto que chega como PDF é recusada", async () => {
    m.mensagem.mockResolvedValueOnce({ messageType: "audio", payload: { media: { id: "MID" } } })
    m.baixar.mockResolvedValueOnce(midia("audio/ogg"))
    expect((await ver()).headers.get("content-type")).toBe("audio/ogg")
    expect(m.baixar.mock.calls[0][0].tipoEsperado).toBe("AUDIO")
    m.baixar.mockResolvedValueOnce(midia("application/pdf"))
    expect((await ver()).status).toBe(502)
  })
  it("não chama a Meta sem acesso, sem mensagem, sem arquivo, vencido ou sem número", async () => {
    m.modulo.mockResolvedValueOnce(NextResponse.json({}, { status: 403 }))
    expect((await ver()).status).toBe(403)
    m.guarda.mockResolvedValueOnce({ ok: false, response: NextResponse.json({}, { status: 403 }) })
    expect((await ver()).status).toBe(403)
    m.mensagem.mockResolvedValueOnce(null)
    expect((await ver()).status).toBe(404)
    m.mensagem.mockResolvedValueOnce({ messageType: "image", payload: {} })
    expect((await ver()).status).toBe(404)
    m.mensagem.mockResolvedValueOnce({ messageType: "image", payload: { media: { id: "MID", ate: new Date(Date.now() - 1000).toISOString() } } })
    expect(await (await ver()).json()).toMatchObject({ final: true, error: expect.stringContaining("já apagou") })
    m.creds.mockResolvedValueOnce(null)
    expect((await ver()).status).toBe(409)
    expect(m.baixar).not.toHaveBeenCalled()
  })
  it("demora da Meta deixa tentar de novo; recusa não", async () => {
    m.baixar.mockResolvedValueOnce({ ok: false, codigo: "DOWNLOAD_TIMEOUT", transitorio: true, mensagemUsuario: "" })
    expect(await (await ver()).json()).toMatchObject({ final: false })
    m.baixar.mockResolvedValueOnce({ ok: false, codigo: "DOWNLOAD_NAO_ENCONTRADO", transitorio: false, mensagemUsuario: "" })
    expect(await (await ver()).json()).toMatchObject({ final: true })
  })
})

describe("mandar foto", () => {
  it("sobe em privado, envia pelo identificador e grava a mensagem com a legenda", async () => {
    const idas: { url: string; init: RequestInit }[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      idas.push({ url, init })
      return Response.json(url.endsWith("/media") ? { id: "SUBIU" } : { messages: [{ id: "wamid.F" }] })
    }))
    const r = await enviar(jpg(), "  É esta tela?  ")
    expect(await r.json()).toEqual({ ok: true, messageId: "nova", wamid: "wamid.F" })
    const arquivo = (idas[0].init.body as FormData).get("file") as File
    expect(Buffer.from(await arquivo.arrayBuffer()).toString("latin1")).not.toContain("GPS-CASA")
    expect(JSON.parse(String(idas[1].init.body))).toEqual({ messaging_product: "whatsapp", to: "5514900000000", type: "image", image: { id: "SUBIU", caption: "É esta tela?" } })
    expect(m.conversa.mock.calls[0][0].where).toEqual({ id: "x1", storeId: "loja-a" })
    expect(m.criar.mock.calls[0][0].data).toMatchObject({ storeId: "loja-a", direction: "outbound", body: "É esta tela?", messageType: "image", externalMessageId: "wamid.F", payload: { media: { id: "SUBIU" } } })
  })
  it("arquivo que não é JPG, legenda enorme ou loja sem número não saem nem ficam gravados", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    expect((await enviar(new Uint8Array(300).fill(7))).status).toBe(415)
    expect((await enviar(jpg(), "a".repeat(1025))).status).toBe(400)
    m.creds.mockResolvedValue(null)
    expect((await (await enviar(jpg())).json()).error).toMatch(/não configurado/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(m.criar).not.toHaveBeenCalled()
  })
  it("cliente quieto há mais de 24 horas: a foto não sai e o motivo aparece", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    m.mensagem.mockResolvedValue({ createdAt: new Date(Date.now() - 25 * 3_600_000) })
    const r = await enviar(jpg())
    expect(r.status).toBe(409)
    expect((await r.json()).error).toContain("não escreve há mais de 24 horas")
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it("se a Meta recusa, a mensagem não aparece como enviada", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { message: "x" } }, { status: 500 })))
    expect((await enviar(jpg())).status).toBe(400)
    expect(m.criar).not.toHaveBeenCalled()
  })
})
