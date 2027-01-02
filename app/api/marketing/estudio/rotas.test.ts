import sharp from "sharp"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  sessao: null as unknown, depois: [] as Array<() => Promise<void>>, gravados: [] as Array<{ Key?: string; ContentType?: string }>,
  jobs: [] as Array<{ id: string; storeId: string; createdAt: Date; meta: Record<string, unknown> }>, usadas: 0, midia: null as string | null,
}))

// Só sessão, banco e nuvem são simulados: as permissões são as de verdade.
vi.mock("@/auth", () => ({ auth: async () => h.sessao }))
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (fn: () => Promise<void>) => { h.depois.push(fn) } }))
vi.mock("@/lib/prisma", () => {
  const marketingMediaJob = {
    count: async ({ where }: { where: { meta?: { equals: string } } }) => (where.meta?.equals === "PENDING" ? 0 : h.usadas),
    create: async ({ data }: { data: { storeId: string; meta: Record<string, unknown> } }) => { const j = { id: `job-${h.jobs.length + 1}`, createdAt: new Date(), ...data }; h.jobs.push(j); return j },
    findFirst: async ({ where }: { where: { id: string; storeId: string } }) => h.jobs.find((j) => j.id === where.id && j.storeId === where.storeId) ?? null,
    findMany: async () => [],
    updateMany: async ({ where, data }: { where: { id: string }; data: { meta: Record<string, unknown> } }) => { Object.assign(h.jobs.find((j) => j.id === where.id)!, data) },
  }
  const prisma = {
    marketingMediaJob, $queryRaw: async () => [],
    store: { findUnique: async () => ({ name: "Loja A", settings: null }) },
    produto: { findFirst: async ({ where }: { where: { id: string; storeId: string } }) => (where.id === "p1" && where.storeId === "loja-a" ? { id: "p1", name: "Fone \"X\"", price: 50, stock: 2, media: [] } : null) },
    productMedia: { findFirst: async ({ where }: { where: { storeId: string } }) => (h.midia && where.storeId === "loja-a" ? { url: h.midia } : null) },
    marketingPost: { create: async ({ data }: { data: Record<string, unknown> }) => ({ id: "arte-1", createdAt: new Date(), ...data }) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  }
  return { prisma }
})
vi.mock("@aws-sdk/client-s3", () => ({
  PutObjectCommand: class { constructor(public input: { Key?: string; ContentType?: string }) {} },
  DeleteObjectCommand: class {},
  S3Client: class { async send(c: { input: { Key?: string } }) { h.gravados.push(c.input) } destroy() {} },
}))

const ENV = {
  OPENAI_API_KEY: "sk-teste", R2_ACCOUNT_ID: "conta", R2_BUCKET: "contador-privado", PRODUTO_FOTOS_R2_BUCKET: "fotos",
  PRODUTO_FOTOS_R2_ACCESS_KEY_ID: "id-de-teste", PRODUTO_FOTOS_R2_SECRET_ACCESS_KEY: "valor-de-teste", PRODUTO_FOTOS_PUBLIC_BASE_URL: "https://fotos.exemplo.test",
}
const sessao = (role = "ADMIN", modulos = ["marketing"]) =>
  ({ user: { id: "u1", name: "Teste", role, lojaId: "loja-a", allowedStoreIds: ["loja-a"], storeModules: { "loja-a": modulos } } })
const BASE = "https://app.exemplo.test/api/marketing/estudio"
const pedir = (caminho: string, init: RequestInit = {}, loja = "loja-a") =>
  new Request(`${BASE}/${caminho}`, { ...init, headers: { "x-assistec-loja-id": loja, ...(init.headers as Record<string, string>) } })
const jpeg = (w = 600, a = 600) => sharp({ create: { width: w, height: a, channels: 3, background: "orange" } }).jpeg().toBuffer()
const corpoJpeg = async (w?: number, a?: number) => ({ method: "POST", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array(await jpeg(w, a)) })
const rede = vi.fn()

const rota = {
  imagem: () => import("./imagem/route"), foto: () => import("./foto-ia/route"), artes: () => import("./artes/route"), logo: () => import("./logo/route"),
}

beforeEach(() => {
  Object.assign(h, { sessao: sessao(), depois: [], gravados: [], jobs: [], usadas: 0, midia: null })
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v)
  rede.mockReset()
  vi.stubGlobal("fetch", rede)
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("Marketing: quem entra", () => {
  it("sem login, sem o módulo ou em outra loja nenhuma rota responde", async () => {
    const chamar = async (loja = "loja-a") => {
      const form = new FormData()
      return Promise.all([
        (await rota.imagem()).GET(pedir("imagem?origem=logo", {}, loja)), (await rota.foto()).GET(pedir("foto-ia?pedido=1", {}, loja)),
        (await rota.foto()).POST(pedir("foto-ia?modo=recorte&tipo=produto&id=p1", await corpoJpeg(), loja)),
        (await rota.artes()).POST(pedir("artes", { method: "POST", body: form }, loja)), (await rota.logo()).POST(pedir("logo", { method: "POST", body: "x" }, loja)),
      ]).then((r) => r.map((x) => x.status))
    }
    h.sessao = null
    expect(await chamar()).toEqual([401, 401, 401, 401, 401])
    h.sessao = sessao("ADMIN", ["pdv"])
    expect(await chamar()).toEqual([403, 403, 403, 403, 403])
    h.sessao = sessao()
    expect(await chamar("loja-b")).toEqual([403, 403, 403, 403, 403])
    expect([rede.mock.calls.length, h.gravados.length, h.jobs.length]).toEqual([0, 0, 0])
  })
})

describe("Foto com IA", () => {
  const B64 = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(200, 1)]).toString("base64")
  const query = "foto-ia?modo=recorte&tipo=produto&id=p1"

  it("a equipe não gasta a IA da loja", async () => {
    for (const papel of ["GERENTE", "OPERADOR", "CAIXA", "TECNICO", ""]) {
      h.sessao = sessao(papel)
      expect((await (await rota.foto()).POST(pedir(query, await corpoJpeg()))).status).toBe(403)
    }
    expect([h.jobs.length, h.depois.length]).toEqual([0, 0])
  })
  it("responde na hora, chama a IA uma vez e guarda a foto na pasta da loja", async () => {
    rede.mockResolvedValue(Response.json({ data: [{ b64_json: B64 }] }))
    const { POST, GET } = await rota.foto()
    const r = await POST(pedir(query, await corpoJpeg(500, 900)))
    expect([r.status, await r.json(), rede.mock.calls.length]).toEqual([202, { pedido: "job-1" }, 0])
    expect(await (await GET(pedir("foto-ia?pedido=job-1"))).json()).toEqual({ estado: "fazendo" })
    await h.depois[0]()
    const [url, init] = rede.mock.calls[0] as [string, { body: FormData }]
    expect(url).toBe("https://api.openai.com/v1/images/edits")
    expect(Object.fromEntries([...init.body].filter(([k]) => k !== "prompt" && k !== "image[]"))).toEqual({ model: "gpt-image-2.6-flare", size: "1024x1536", quality: "high", output_format: "webp", background: "transparent" })
    expect(String(init.body.get("prompt"))).toContain('"Fone  X "')
    expect(h.gravados).toMatchObject([{ Key: expect.stringMatching(/^marketing\/loja-a\/fotos\/[\w-]+\.webp$/), ContentType: "image/webp" }])
    expect(await (await GET(pedir("foto-ia?pedido=job-1"))).json()).toEqual({ estado: "pronta", foto: { origem: "recorte", id: "job-1" } })
  })
  it("erro da IA vira aviso, não consome o mês e não vaza detalhe", async () => {
    rede.mockResolvedValue(Response.json({ error: { code: "insufficient_quota", message: "SEGREDO" } }, { status: 429 }))
    const { POST, GET } = await rota.foto()
    await POST(pedir(query, await corpoJpeg()))
    await h.depois[0]()
    expect(h.jobs[0].meta).toMatchObject({ status: "ERROR" })
    const s = await (await GET(pedir("foto-ia?pedido=job-1"))).json()
    expect(s).toEqual({ estado: "falhou", message: "A conta da OpenAI da loja está sem saldo. Nada foi cobrado." })
    expect([JSON.stringify(h.jobs), h.gravados.length]).toEqual([expect.not.stringContaining("SEGREDO"), 0])
  })
  it("no limite do mês, item de outra loja ou arquivo estranho não gasta nada", async () => {
    const { POST } = await rota.foto()
    h.usadas = 60
    expect((await POST(pedir(query, await corpoJpeg()))).status).toBe(409)
    h.usadas = 0
    expect((await POST(pedir("foto-ia?modo=recorte&tipo=produto&id=p2", await corpoJpeg()))).status).toBe(404)
    expect((await POST(pedir(query, { method: "POST", body: "nao é foto" }))).status).toBe(415)
    expect((await POST(pedir("foto-ia?modo=video&tipo=produto&id=p1", await corpoJpeg()))).status).toBe(400)
    expect([rede.mock.calls.length, h.depois.length, h.jobs.length]).toEqual([0, 0, 0])
  })
})

describe("Imagem pelo endereço do sistema", () => {
  const abrir = async () => (await rota.imagem()).GET(pedir("imagem?origem=cadastro&id=m1"))
  it("entrega a foto do nosso bucket", async () => {
    h.midia = "https://fotos.exemplo.test/produtos/loja-a/p1/x.jpg"
    rede.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } }))
    const r = await abrir()
    expect([r.status, r.headers.get("content-type"), r.headers.get("x-content-type-options")]).toEqual([200, "image/jpeg", "nosniff"])
  })
  it("nunca abre endereço de fora, mesmo parecido com o nosso", async () => {
    for (const url of ["http://169.254.169.254/latest", "https://fotos.exemplo.test.invasor.com/a.jpg", "https://outro.site/a.jpg", "file:///etc/passwd"]) {
      h.midia = url
      expect((await abrir()).status).toBe(422)
    }
    expect(rede).not.toHaveBeenCalled()
  })
  it("abre foto antiga embutida e recusa o que não é imagem", async () => {
    h.midia = "data:image/png;base64,AAAA"
    expect((await abrir()).status).toBe(200)
    h.midia = "data:text/html;base64,AAAA"
    expect((await abrir()).status).toBe(422)
    h.midia = "https://fotos.exemplo.test/x"
    rede.mockResolvedValue(new Response("<html>", { headers: { "content-type": "text/html" } }))
    expect((await abrir()).status).toBe(404)
  })
})

describe("Guardar arte e logo", () => {
  it("guarda a arte com a ficha limpa", async () => {
    const form = new FormData()
    form.set("arte", new Blob([new Uint8Array(await jpeg(1080, 1920))], { type: "image/jpeg" }), "a.jpg")
    form.set("ficha", JSON.stringify({ titulo: "Fone", legenda: "Oi", formato: "story", modelo: "inexistente", itemTipo: "produto", itemId: "p1" }))
    const r = await (await rota.artes()).POST(pedir("artes", { method: "POST", body: form }))
    expect(r.status).toBe(201)
    expect((await r.json()).arte).toMatchObject({ titulo: "Fone", formato: "story", item: { tipo: "produto", id: "p1" }, imagemUrl: expect.stringMatching(/^https:\/\/fotos\.exemplo\.test\/marketing\/loja-a\/artes\//) })
  })
  it("recusa arquivo que não é JPG e logo que não é PNG", async () => {
    const form = new FormData()
    form.set("arte", new Blob(["<svg>"]), "a.jpg")
    expect((await (await rota.artes()).POST(pedir("artes", { method: "POST", body: form }))).status).toBe(503)
    expect((await (await rota.logo()).POST(pedir("logo", await corpoJpeg()))).status).toBe(415)
    expect(h.gravados).toHaveLength(0)
    const png = new Uint8Array(await sharp({ create: { width: 80, height: 80, channels: 4, background: "red" } }).png().toBuffer())
    expect((await (await rota.logo()).POST(pedir("logo", { method: "POST", body: png }))).status).toBe(201)
  })
})
