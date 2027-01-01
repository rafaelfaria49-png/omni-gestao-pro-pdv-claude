import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ gravados: [] as Array<Record<string, unknown>>, debitos: 0, sessao: null as unknown }))

// Só a sessão é simulada: `requireModuleApi` e `requireAdmin` são os de verdade.
vi.mock("@/auth", () => ({ auth: async () => h.sessao }))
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
vi.mock("@/lib/marketing-media-server", () => ({ getMarketingMediaCredits: async () => 5 }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    store: { findUnique: async () => ({ subscriptionPlan: "OURO" }) }, storeSettings: { findUnique: async () => null }, produto: { findMany: async () => [] },
    marketingMediaJob: { create: async () => ({ id: "job-1" }), update: async () => undefined },
  },
}))
vi.mock("@aws-sdk/client-s3", () => ({
  PutObjectCommand: class {},
  DeleteObjectCommand: class {},
  S3Client: class { async send() {} destroy() {} },
}))

const ENV = {
  NODE_ENV: "production", OPENAI_API_KEY: "sk-teste", OPENAI_BASE_URL: "",
  R2_ACCOUNT_ID: "conta", R2_BUCKET: "contador-privado", PRODUTO_FOTOS_R2_BUCKET: "fotos", PRODUTO_FOTOS_R2_ACCESS_KEY_ID: "id-de-teste",
  PRODUTO_FOTOS_R2_SECRET_ACCESS_KEY: "valor-de-teste", PRODUTO_FOTOS_PUBLIC_BASE_URL: "https://fotos.exemplo.test",
}
const B64 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(600, 7)]).toString("base64")
const sessao = (role: string, modulos = ["ai", "marketing"]) =>
  ({ user: { id: "u1", name: "Teste", role, lojaId: "loja-a", allowedStoreIds: ["loja-a"], storeModules: { "loja-a": modulos } } })
const pedidos: Array<{ url: string; corpo: Record<string, unknown> }> = []
let responder: () => Response

beforeEach(() => {
  pedidos.length = 0
  Object.assign(h, { gravados: [], debitos: 0, sessao: sessao("ADMIN") })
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
    headers: { "Content-Type": "application/json", "x-assistec-loja-id": "loja-a" },
    body: JSON.stringify({ command: "crie um banner de película", clientMessageId: "cm1" }),
  }))
  return { status: res.status, corpo: (await res.json()) as Record<string, unknown> }
}

// Em produção a imagem sai pela rota do Marketing; em desenvolvimento, direto.
describe.each(["production", "development"])("IA Mestre: imagem em %s", (ambiente) => {
  beforeEach(() => { vi.stubEnv("NODE_ENV", ambiente) })

  it("gera com a sessão de quem pediu e a conversa guarda só o endereço", async () => {
    const { status, corpo } = await pedirImagem()
    expect(corpo).toMatchObject({ ok: true, type: "image" })
    expect(status).toBe(200)
    // Uma chamada só, à OpenAI: nada de pedir ao próprio servidor por HTTP, sem sessão.
    expect(pedidos).toMatchObject([{ url: "https://api.openai.com/v1/images/generations", corpo: { model: "gpt-image-2.6-flare", size: "1024x1024" } }])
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

describe("IA Mestre: quem pode gerar imagem na loja", () => {
  it.each([
    ["gerente", sessao("GERENTE"), "Apenas administradores"],
    ["loja sem o módulo Marketing", sessao("ADMIN", ["ai"]), "Sem permissão para este módulo"],
  ])("%s continua sem poder, e nada é gasto", async (_caso, quem, aviso) => {
    h.sessao = quem
    const { status, corpo } = await pedirImagem()
    expect(status).toBe(502)
    expect(String(corpo.error)).toContain(aviso)
    expect(pedidos).toHaveLength(0)
    expect(h.debitos).toBe(0)
  })
})
