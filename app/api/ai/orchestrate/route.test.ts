import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ gravados: [] as Array<Record<string, unknown>>, debitos: 0 }))

vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: async () => null }))
vi.mock("@/lib/ia-mestre/api-guard", () => ({ guardIaMestreApiWrite: async () => ({ ok: true, storeId: "loja-a" }) }))
vi.mock("@/lib/api-auth", () => ({ getVerifiedSubscriptionFromCookies: async () => ({ ok: false }) }))
vi.mock("@/lib/credits/resolve-user-id", () => ({ CreditsUserIdError: class extends Error {}, resolveCreditsUserId: async () => "u1" }))
vi.mock("@/lib/ia-mestre/persist-turn", () => ({
  prepareIaMestreTurn: async () => ({ ok: true, conversationId: "c1", userMessageId: "m1", history: [], cached: null }),
  saveIaMestreAssistantTurn: async (dados: Record<string, unknown>) => { h.gravados.push(dados); return { assistantMessageId: "m2" } },
}))
vi.mock("@/lib/ia-mestre/debit-turn-credits", () => ({
  IaMestreInsufficientCreditsError: class extends Error {},
  validateIaMestreTurnCredits: async () => ({ balance: 50 }),
  readIaMestreTurnCreditsState: async () => ({}),
  debitIaMestreTurnAfterSuccess: async ({ cost }: { cost: number }) => { h.debitos += 1; return { cost, balance: 50 - cost, debited: true, duplicate: false } },
}))
vi.mock("@/lib/prisma", () => ({
  prisma: { store: { findUnique: async () => null }, storeSettings: { findUnique: async () => null }, produto: { findMany: async () => [] } },
}))
vi.mock("@aws-sdk/client-s3", () => ({
  PutObjectCommand: class {},
  DeleteObjectCommand: class {},
  S3Client: class { async send() {} destroy() {} },
}))

const ENV = {
  // A geração direta pela rota da IA Mestre só existe em desenvolvimento.
  NODE_ENV: "development", OPENAI_API_KEY: "sk-teste", OPENAI_BASE_URL: "",
  R2_ACCOUNT_ID: "conta", R2_BUCKET: "contador-privado", PRODUTO_FOTOS_R2_BUCKET: "fotos", PRODUTO_FOTOS_R2_ACCESS_KEY_ID: "id-de-teste",
  PRODUTO_FOTOS_R2_SECRET_ACCESS_KEY: "valor-de-teste", PRODUTO_FOTOS_PUBLIC_BASE_URL: "https://fotos.exemplo.test",
}
const B64 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(600, 7)]).toString("base64")
const pedidos: Array<{ url: string; corpo: Record<string, unknown> }> = []
let responder: () => Response

beforeEach(() => {
  pedidos.length = 0
  Object.assign(h, { gravados: [], debitos: 0 })
  for (const [chave, valor] of Object.entries(ENV)) vi.stubEnv(chave, valor)
  vi.resetModules()
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  responder = () => Response.json({ data: [{ b64_json: B64 }] })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    pedidos.push({ url, corpo: JSON.parse(String(init.body)) })
    return responder()
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function pedirImagem() {
  const { POST } = await import("./route")
  const res = await POST(new Request("http://localhost/api/ai/orchestrate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command: "crie um banner de película", clientMessageId: "cm1" }),
  }))
  return { status: res.status, corpo: (await res.json()) as Record<string, unknown> }
}

describe("IA Mestre: imagem em desenvolvimento", () => {
  it("usa o modelo novo e a conversa guarda só o endereço", async () => {
    const { status, corpo } = await pedirImagem()
    expect(status).toBe(200)
    expect(pedidos).toHaveLength(1)
    expect(pedidos[0]).toMatchObject({ url: "https://api.openai.com/v1/images/generations", corpo: { model: "gpt-image-2.6-flare", size: "1024x1024" } })
    expect(corpo).toMatchObject({ ok: true, type: "image" })
    const endereco = (corpo.data as { imageUrl: string }).imageUrl
    expect(endereco).toMatch(/^https:\/\/fotos\.exemplo\.test\/marketing\/loja-a\//)
    expect(h.gravados).toMatchObject([{ type: "image", imageUrl: endereco }])
    expect(JSON.stringify([corpo, h.gravados])).not.toContain(B64)
    expect(h.debitos).toBe(1)
  })

  it("quando a geração falha, não grava resposta nem cobra crédito", async () => {
    responder = () => Response.json({ error: { message: "recusado" } }, { status: 400 })
    expect(await pedirImagem()).toMatchObject({ status: 502, corpo: { ok: false } })
    expect(h.gravados).toHaveLength(0)
    expect(h.debitos).toBe(0)
  })
})
