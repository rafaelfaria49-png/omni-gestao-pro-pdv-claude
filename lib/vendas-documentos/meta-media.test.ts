// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import { sendDocumentByMediaId, uploadMedia, WhatsAppCloudApiError } from "@/lib/whatsapp"

const creds = { phoneNumberId: "PNID", accessToken: "tok" }
afterEach(() => vi.unstubAllGlobals())

describe("Meta Cloud API — documento privado por media id", () => {
  it("sobe o PDF como mídia da loja (multipart, token no header) e devolve o id", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "MEDIA1" }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    const id = await uploadMedia(creds, { bytes: new Uint8Array([37, 80, 68, 70]), mimeType: "application/pdf", filename: "Comprovante-VDA-1.pdf" })
    expect(id).toBe("MEDIA1")
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toMatch(/\/PNID\/media$/)
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok")
    const form = init.body as FormData
    expect(form.get("messaging_product")).toBe("whatsapp")
    expect(form.get("type")).toBe("application/pdf")
    expect((form.get("file") as File).name).toBe("Comprovante-VDA-1.pdf")
  })

  it("falha da Meta no upload vira erro tipado", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "bad", code: 100 } }), { status: 400 })))
    await expect(uploadMedia(creds, { bytes: new Uint8Array([1]), mimeType: "application/pdf", filename: "a.pdf" })).rejects.toBeInstanceOf(WhatsAppCloudApiError)
  })

  it("envia o documento pelo id — nunca por link", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    await sendDocumentByMediaId(creds, { toDigits: "5511987654321", mediaId: "MEDIA1", filename: "Comprovante-VDA-1.pdf", caption: "Comprovante da venda VDA-1" })
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body).toEqual({
      messaging_product: "whatsapp", to: "5511987654321", type: "document",
      document: { id: "MEDIA1", filename: "Comprovante-VDA-1.pdf", caption: "Comprovante da venda VDA-1" },
    })
    expect(JSON.stringify(body)).not.toContain("link")
  })
})

describe("dublê local da Graph API (E2E)", () => {
  afterEach(() => { delete process.env.WHATSAPP_GRAPH_BASE_URL_LOOPBACK })
  it("aceita só loopback http; qualquer outro host é recusado antes de enviar o token", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "M" }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    process.env.WHATSAPP_GRAPH_BASE_URL_LOOPBACK = "http://127.0.0.1:3199"
    await uploadMedia(creds, { bytes: new Uint8Array([1]), mimeType: "application/pdf", filename: "a.pdf" })
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("http://127.0.0.1:3199/v21.0/PNID/media")
    for (const ruim of ["https://evil.example.com", "http://10.0.0.5:3199", "http://127.0.0.1.evil.com"]) {
      process.env.WHATSAPP_GRAPH_BASE_URL_LOOPBACK = ruim
      await expect(uploadMedia(creds, { bytes: new Uint8Array([1]), mimeType: "application/pdf", filename: "a.pdf" })).rejects.toThrow(/somente/)
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
