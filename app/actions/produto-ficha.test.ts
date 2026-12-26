import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  acesso: vi.fn(async (_loja: string, _area: string) => ({ storeId: "loja-a", session: null })),
  modulo: vi.fn(async () => null),
  findFirst: vi.fn(async (_args: { where: Record<string, unknown> }): Promise<unknown> => null),
  llm: vi.fn(async (_sistema: string, _dados: string): Promise<Record<string, unknown>> => ({ descricao: "" })),
  adicionar: vi.fn(async (): Promise<unknown> => ({ ok: true, fotos: [] })),
  gate: vi.fn(async (): Promise<unknown> => ({ ok: true, storeId: "loja-a" })),
  negado: null as Response | null,
}))
vi.mock("@/lib/auth/module-access", () => ({ requireModuleAction: h.modulo, requireModuleApi: async () => h.negado }))
vi.mock("@/lib/cadastros/cadastros-action-access", () => ({ requireCadastrosActionAccess: h.acesso }))
vi.mock("@/lib/cadastros/hub-api-gate", () => ({ requireCadastrosHubApi: h.gate }))
vi.mock("@/lib/prisma", () => ({ prisma: { produto: { findFirst: h.findFirst }, productMedia: { findMany: async () => { throw new Error("banco") } } } }))
vi.mock("@/lib/llm-json", () => ({ llmJsonCompletion: h.llm }))
vi.mock("@/lib/cadastros/produto-ficha/fotos-service", async (original) => ({ ...(await original<object>()), adicionarFoto: h.adicionar }))

import { carregarApoioFicha, conferirProdutoExistente, escreverDescricaoProduto } from "./produto-ficha"
import { POST } from "@/app/api/produtos/[id]/fotos/route"

const LINHA = { id: "p1", name: "Capinha", sku: "CAP-1", barcode: "7894900011517", stock: 3, price: 39.9, active: true, media: [{ url: "https://x.test/2.jpg", isPrimary: false }, { url: "https://x.test/1.jpg", isPrimary: true }] }

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  for (const chave of ["OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY", "GOOGLE_AI_API_KEY", "PRODUTO_FOTOS_R2_BUCKET"]) vi.stubEnv(chave, "")
  h.findFirst.mockResolvedValue(null)
  h.negado = null
})

describe("Conferência de código e SKU", () => {
  it("procura só na loja autorizada e traz a foto da capa", async () => {
    h.findFirst.mockResolvedValueOnce(LINHA)
    const r = await conferirProdutoExistente("loja-pedida", { codigo: " 7894900011517 ", sku: "" })
    expect(h.acesso).toHaveBeenCalledWith("loja-pedida", "hub")
    expect(h.findFirst).toHaveBeenCalledTimes(1)
    expect(h.findFirst.mock.calls[0][0].where).toEqual({ storeId: "loja-a", barcode: { in: ["7894900011517"] } })
    expect(r).toEqual({ ok: true, porSku: null, porCodigo: { id: "p1", nome: "Capinha", sku: "CAP-1", barras: "7894900011517", estoque: 3, preco: 39.9, ativo: true, foto: "https://x.test/1.jpg" } })
  })
  it("na edição não acusa o próprio produto; vazio não consulta", async () => {
    await conferirProdutoExistente("loja-a", { sku: "CAP-1", ignorarId: "p1" })
    expect(h.findFirst.mock.calls[0][0].where).toEqual({ storeId: "loja-a", id: { not: "p1" }, sku: "CAP-1" })
    h.findFirst.mockClear()
    expect(await conferirProdutoExistente("loja-a", { codigo: "  " })).toEqual({ ok: true, porCodigo: null, porSku: null })
    expect(h.findFirst).not.toHaveBeenCalled()
  })
  it("sem acesso não consulta; banco fora não vaza detalhe", async () => {
    h.acesso.mockRejectedValueOnce(new Error("Sem permissão"))
    await expect(conferirProdutoExistente("loja-b", { codigo: "7894900011517" })).rejects.toThrow("Sem permissão")
    expect(h.findFirst).not.toHaveBeenCalled()
    h.findFirst.mockRejectedValueOnce(new Error("password=1"))
    const r = await conferirProdutoExistente("loja-a", { codigo: "7894900011517" })
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toContain("password")
  })
})

describe("Apoio da ficha", () => {
  it("diz com clareza o que não está ligado", async () => {
    expect(await carregarApoioFicha("loja-a")).toEqual({ fotosLigadas: false, iaLigada: false, fotos: [] })
    expect(await carregarApoioFicha("loja-a", "p1")).toMatchObject({ fotos: [], fotosErro: true })
    expect(await escreverDescricaoProduto("loja-a", { nome: "Capinha" })).toMatchObject({ ok: false })
    expect(h.llm).not.toHaveBeenCalled()
  })
  it("a descrição só usa os dados da ficha e perde frases proibidas", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-teste-sem-valor")
    h.llm.mockResolvedValueOnce({ descricao: "Capinha para iPhone 15. Custa R$ 10. Tem garantia de 1 ano. Encaixe justo." })
    const extra = { nome: "Capinha", marca: "", preco: "39,90" }
    expect(await escreverDescricaoProduto("loja-a", extra)).toEqual({ ok: true, descricao: "Capinha para iPhone 15. Encaixe justo." })
    expect(JSON.parse(h.llm.mock.calls[0][1])).toEqual({ nome: "Capinha" })
    h.llm.mockRejectedValueOnce(new Error("OpenAI: 401 chave"))
    expect(JSON.stringify(await escreverDescricaoProduto("loja-a", { nome: "Capinha" }))).not.toContain("401")
    expect(await escreverDescricaoProduto("loja-a", { nome: " " })).toMatchObject({ ok: false })
  })
})

describe("POST /api/produtos/[id]/fotos", () => {
  const contexto = { params: Promise.resolve({ id: "p1" }) }
  const pedido = (corpo: BodyInit, tipo = "image/jpeg") => new Request("http://x.test/api/produtos/p1/fotos", { method: "POST", headers: { "content-type": tipo }, body: corpo })
  it("usa a loja autorizada", async () => {
    const r = await POST(pedido(new Uint8Array([1, 2])), contexto)
    expect(r.status).toBe(200)
    expect(h.adicionar).toHaveBeenCalledWith("loja-a", "p1", new Uint8Array([1, 2]))
  })
  it("barra módulo, loja, formato e tamanho antes de guardar", async () => {
    h.negado = new Response(null, { status: 403 })
    expect((await POST(pedido("x"), contexto)).status).toBe(403)
    h.negado = null
    h.gate.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 401 }) })
    expect((await POST(pedido("x"), contexto)).status).toBe(401)
    expect((await POST(pedido("<svg/>", "image/svg+xml"), contexto)).status).toBe(415)
    expect((await POST(pedido(new Uint8Array(4 * 1024 * 1024 + 1)), contexto)).status).toBe(413)
    expect(h.adicionar).not.toHaveBeenCalled()
  })
  it("repassa a recusa com a mensagem do serviço", async () => {
    h.adicionar.mockResolvedValueOnce({ ok: false, status: 409, message: "Cada produto aceita até 8 fotos." })
    const r = await POST(pedido("x"), contexto)
    expect([r.status, await r.json()]).toEqual([409, { error: "Cada produto aceita até 8 fotos." }])
  })
})
