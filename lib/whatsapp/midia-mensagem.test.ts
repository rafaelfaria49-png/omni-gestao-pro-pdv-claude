import { describe, expect, it } from "vitest"
import { guardarMidia, lerMidia, mediaDaMeta } from "./midia-mensagem"

describe("foto e áudio da mensagem", () => {
  it("guarda só o identificador e a validade, e só de foto, figurinha e áudio", () => {
    expect(mediaDaMeta({ type: "image", image: { id: " 123 ", caption: "tela", url: "https://x" } } as never)).toEqual({ media: { id: "123", ate: expect.any(String) } })
    expect(mediaDaMeta({ type: "sticker", sticker: { id: "9" } } as never).media?.id).toBe("9")
    expect(mediaDaMeta({ type: "audio", audio: { id: "8", voice: true } } as never).media?.id).toBe("8")
    for (const m of [{ type: "image" }, { type: "text", text: { body: "oi" } }, { type: "document", document: { id: "7" } }, {}]) {
      expect(mediaDaMeta(m as never)).toEqual({})
    }
  })
  it("lê a mensagem gravada; link só vale se for https", () => {
    expect(lerMidia({ messageType: "image", payload: { media: { id: "1" } } })).toEqual({ tipo: "imagem", id: "1", link: null, vencida: false })
    expect(lerMidia({ messageType: "image", payload: { cloud: { link: "https://fotos/x.jpg" } } })).toMatchObject({ id: null, link: "https://fotos/x.jpg" })
    expect(lerMidia({ messageType: "image", payload: { cloud: { link: "javascript:alert(1)" } } })?.link).toBeNull()
    expect(lerMidia({ messageType: "audio", payload: null })).toEqual({ tipo: "audio", id: null, link: null, vencida: false })
    expect(lerMidia({ messageType: "text", payload: { media: { id: "1" } } })).toBeNull()
  })
  it("arquivo recebido vale 7 dias na Meta; o que a loja mandou, 30", () => {
    const agora = Date.parse("2026-12-25T12:00:00Z")
    const vencida = (origem: "recebida" | "enviada", dias: number) =>
      lerMidia({ messageType: "image", payload: { media: guardarMidia("1", origem, agora) } }, agora + dias * 86_400_000)?.vencida
    expect([vencida("recebida", 6.9), vencida("recebida", 7.1), vencida("enviada", 29.9), vencida("enviada", 30.1)]).toEqual([false, true, false, true])
  })
})
