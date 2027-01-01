import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ enviados: [] as Array<Record<string, unknown>>, falharEnvio: false }))
vi.mock("@aws-sdk/client-s3", () => {
  class Comando { constructor(public input: Record<string, unknown>) {} }
  return {
    PutObjectCommand: Comando,
    DeleteObjectCommand: Comando,
    S3Client: class {
      async send(c: { input: Record<string, unknown> }) {
        if (h.falharEnvio) throw new Error("storage fora do ar")
        h.enviados.push(c.input)
      }
      destroy() {}
    },
  }
})

import { gerarImagemOpenAI, IMAGEM_SEM_ARMAZENAMENTO, podeGuardarImagem } from "./openai-imagem"

const ENV = {
  R2_ACCOUNT_ID: "conta", R2_BUCKET: "contador-privado", PRODUTO_FOTOS_R2_BUCKET: "fotos", PRODUTO_FOTOS_R2_ACCESS_KEY_ID: "id-de-teste",
  PRODUTO_FOTOS_R2_SECRET_ACCESS_KEY: "valor-de-teste", PRODUTO_FOTOS_PUBLIC_BASE_URL: "https://fotos.exemplo.test",
}
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const comImagem = (bytes: Buffer) => ({ data: [{ b64_json: bytes.toString("base64") }] })

const pedidos: Array<{ url: string; init: RequestInit }> = []
let resposta: { corpo: string; status: number }

beforeEach(() => {
  pedidos.length = 0
  Object.assign(h, { enviados: [], falharEnvio: false })
  for (const [chave, valor] of Object.entries(ENV)) vi.stubEnv(chave, valor)
  resposta = { corpo: JSON.stringify(comImagem(JPEG)), status: 200 }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    pedidos.push({ url, init })
    return new Response(resposta.corpo, { status: resposta.status })
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const gerar = (extra = {}) => gerarImagemOpenAI({ prompt: "capinha azul", size: "1024x1792", storeId: "loja-a", key: "sk-teste", ...extra })

describe("imagem pela OpenAI", () => {
  it("pede no formato do modelo novo, sem os campos do dall-e-3", async () => {
    await gerar()
    expect(pedidos).toHaveLength(1)
    expect(pedidos[0].url).toBe("https://api.openai.com/v1/images/generations")
    expect(pedidos[0].init.headers).toMatchObject({ Authorization: "Bearer sk-teste" })
    // `toEqual`: `response_format` e `style` não são aceitos pela família gpt-image.
    expect(JSON.parse(String(pedidos[0].init.body))).toEqual({
      model: "gpt-image-2.6-flare", quality: "xhigh", n: 1, output_format: "jpeg", prompt: "capinha azul", size: "1024x1792",
    })
  })

  it("guarda o arquivo na pasta da loja e devolve só o endereço", async () => {
    const url = await gerar()
    expect(url).toMatch(/^https:\/\/fotos\.exemplo\.test\/marketing\/loja-a\/[0-9a-f-]{36}\.jpg$/)
    expect(h.enviados).toHaveLength(1)
    expect(h.enviados[0]).toMatchObject({ Bucket: "fotos", Key: url.replace("https://fotos.exemplo.test/", ""), ContentType: "image/jpeg" })
    expect(Buffer.from(h.enviados[0].Body as Uint8Array).equals(JPEG)).toBe(true)
  })

  it("respeita o endereço alternativo da API", async () => {
    await gerar({ baseUrl: "https://proxy.exemplo.test/v1" })
    expect(pedidos[0].url).toBe("https://proxy.exemplo.test/v1/images/generations")
  })

  it("sem lugar para guardar, não chega a fazer a chamada paga", async () => {
    vi.stubEnv("PRODUTO_FOTOS_R2_BUCKET", "")
    expect(podeGuardarImagem()).toBe(false)
    await expect(gerar()).rejects.toThrow(IMAGEM_SEM_ARMAZENAMENTO)
    expect(pedidos).toHaveLength(0)
  })

  it.each([
    ["recusa da OpenAI", JSON.stringify({ error: { message: "modelo desligado" } }), 404, "modelo desligado"],
    ["erro sem corpo legível", "<html>", 502, "OpenAI HTTP 502"],
    ["resposta só com link, como a antiga", JSON.stringify({ data: [{ url: "https://exemplo.test/a.png" }] }), 200, "openai_no_image"],
    ["resposta vazia", JSON.stringify({ data: [] }), 200, "openai_no_image"],
    ["resposta que não é JSON", "ok", 200, "openai_no_image"],
    ["arquivo que não é JPEG", JSON.stringify(comImagem(Buffer.from("<svg/>"))), 200, "openai_no_image"],
  ])("%s vira erro e nada é guardado", async (_caso, corpo, status, mensagem) => {
    resposta = { corpo, status }
    await expect(gerar()).rejects.toThrow(mensagem)
    expect(h.enviados).toHaveLength(0)
  })

  it("falha ao guardar não finge sucesso", async () => {
    h.falharEnvio = true
    await expect(gerar()).rejects.toThrow("storage fora do ar")
  })
})
