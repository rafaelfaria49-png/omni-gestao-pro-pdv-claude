import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Meta = Record<string, unknown>
const h = vi.hoisted(() => ({ jobs: [] as Array<{ id: string; meta: Record<string, unknown> }>, creditos: 5, enviados: 0 }))

vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: async () => null }))
vi.mock("@/lib/require-admin", () => ({ requireAdmin: async () => ({ ok: true }) }))
vi.mock("@/lib/marketing-media-server", () => ({ getMarketingMediaCredits: async () => h.creditos }))
vi.mock("@/lib/prisma", () => {
  const prisma = {
    marketingMediaJob: {
      create: async ({ data }: { data: { meta: Meta } }) => {
        const job = { id: `job-${h.jobs.length + 1}`, meta: data.meta }
        h.jobs.push(job)
        return { id: job.id }
      },
      update: async ({ where, data }: { where: { id: string }; data: { meta: Meta } }) => {
        h.jobs.find((j) => j.id === where.id)!.meta = data.meta
      },
    },
    storeSettings: {
      upsert: async () => ({ marketingMediaCredits: h.creditos }),
      update: async ({ data }: { data: { marketingMediaCredits: number } }) => { h.creditos = data.marketingMediaCredits },
    },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  }
  return { prisma }
})
vi.mock("@aws-sdk/client-s3", () => ({
  PutObjectCommand: class {},
  DeleteObjectCommand: class {},
  S3Client: class { async send() { h.enviados += 1 } destroy() {} },
}))

import { POST } from "./route"

const ENV = {
  OPENAI_API_KEY: "sk-teste", REPLICATE_API_TOKEN: "", REPLICATE_API_KEY: "",
  R2_ACCOUNT_ID: "conta", R2_BUCKET: "contador-privado", PRODUTO_FOTOS_R2_BUCKET: "fotos", PRODUTO_FOTOS_R2_ACCESS_KEY_ID: "id-de-teste",
  PRODUTO_FOTOS_R2_SECRET_ACCESS_KEY: "valor-de-teste", PRODUTO_FOTOS_PUBLIC_BASE_URL: "https://fotos.exemplo.test",
}
const B64 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(600, 7)]).toString("base64")
const pedidos: Array<{ url: string; corpo: Meta }> = []
let responder: () => Response

beforeEach(() => {
  pedidos.length = 0
  Object.assign(h, { jobs: [], creditos: 5, enviados: 0 })
  for (const [chave, valor] of Object.entries(ENV)) vi.stubEnv(chave, valor)
  responder = () => Response.json({ data: [{ b64_json: B64 }] })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    pedidos.push({ url, corpo: JSON.parse(String(init.body)) })
    return responder()
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function gerar(format = "square") {
  const res = await POST(new Request("http://localhost/api/marketing/image", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-assistec-loja-id": "loja-a" },
    body: JSON.stringify({ prompt: "promoção de película", format }),
  }))
  return { status: res.status, corpo: (await res.json()) as Meta }
}

describe("POST /api/marketing/image", () => {
  it.each([["square", "1024x1024"], ["vertical", "1024x1792"], ["wide", "1792x1024"]])("formato %s pede %s", async (formato, size) => {
    expect((await gerar(formato)).status).toBe(200)
    expect(pedidos[0].corpo.size).toBe(size)
  })

  it("devolve e grava o endereço, nunca o base64, e não mexe no crédito", async () => {
    const { status, corpo } = await gerar()
    expect(status).toBe(200)
    expect(corpo.imageUrl).toMatch(/^https:\/\/fotos\.exemplo\.test\/marketing\/loja-a\//)
    expect(h.jobs).toHaveLength(1)
    expect(h.jobs[0].meta).toMatchObject({ status: "DONE", provider: "openai", imageUrl: corpo.imageUrl })
    expect(JSON.stringify([corpo, h.jobs])).not.toContain(B64)
    expect(h.creditos).toBe(5)
  })

  it("sem as fotos na nuvem, avisa antes de gastar", async () => {
    vi.stubEnv("PRODUTO_FOTOS_PUBLIC_BASE_URL", "")
    expect(await gerar()).toMatchObject({ status: 503, corpo: { ok: false, error: "missing_image_storage" } })
    expect(pedidos).toHaveLength(0)
    expect(h.jobs).toHaveLength(0)
  })

  it("falha da OpenAI: mensagem simples na tela, motivo só no registro, crédito intacto", async () => {
    responder = () => Response.json({ error: { message: "detalhe interno" } }, { status: 400 })
    const { status, corpo } = await gerar()
    expect(status).toBe(502)
    expect(corpo).toMatchObject({ ok: false, message: "Falha ao gerar imagem.", creditsRemaining: 5 })
    expect(JSON.stringify(corpo)).not.toContain("detalhe interno")
    expect(h.jobs).toHaveLength(1)
    expect(h.jobs[0].meta).toMatchObject({ status: "ERROR", error: "detalhe interno" })
  })

  it("só com Replicate: gasta 1 crédito, devolve se falhar e não depende das fotos na nuvem", async () => {
    vi.stubEnv("OPENAI_API_KEY", "")
    vi.stubEnv("REPLICATE_API_TOKEN", "token-de-teste")
    vi.stubEnv("PRODUTO_FOTOS_PUBLIC_BASE_URL", "")
    responder = () => Response.json({ output: "https://replicate.exemplo.test/a.png" })
    expect(await gerar()).toMatchObject({ status: 200, corpo: { imageUrl: "https://replicate.exemplo.test/a.png", creditsRemaining: 4 } })
    expect(h.creditos).toBe(4)

    responder = () => Response.json({ detail: "fora do ar" }, { status: 500 })
    expect(await gerar()).toMatchObject({ status: 502, corpo: { message: "Falha ao gerar imagem. Seu crédito foi retornado.", creditsRemaining: 4 } })
    expect(h.creditos).toBe(4)
    expect(h.jobs.at(-1)!.meta).toMatchObject({ status: "REFUND" })
  })
})
