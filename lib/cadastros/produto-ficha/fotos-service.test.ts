import { beforeEach, describe, expect, it, vi } from "vitest"
import sharp from "sharp"

type Foto = { id: string; storeId: string; productId: string; url: string; type: string; isPrimary: boolean; createdAt: Date }
type Onde = { id?: string | { not: string }; storeId: string; productId: string }

const h = vi.hoisted(() => ({
  fotos: [] as Foto[], produtos: [] as Array<{ id: string; storeId: string }>,
  enviados: [] as Array<{ tipo: string; input: Record<string, unknown> }>, falharEnvio: false, falharBanco: false, n: 0,
}))
vi.mock("@aws-sdk/client-s3", () => {
  class Comando { constructor(public input: Record<string, unknown>) {} }
  return {
    PutObjectCommand: class extends Comando { tipo = "put" },
    DeleteObjectCommand: class extends Comando { tipo = "delete" },
    S3Client: class {
      async send(c: { tipo: string; input: Record<string, unknown> }) {
        if (h.falharEnvio && c.tipo === "put") throw new Error("segredo do provedor")
        h.enviados.push({ tipo: c.tipo, input: c.input })
      }
      destroy() {}
    },
  }
})
vi.mock("@/lib/prisma", () => {
  const bate = (f: Foto, w: Onde) => f.storeId === w.storeId && f.productId === w.productId &&
    (w.id === undefined || (typeof w.id === "string" ? f.id === w.id : f.id !== w.id.not))
  const productMedia = {
    findMany: async ({ where }: { where: Onde }) => h.fotos.filter((f) => bate(f, where)),
    findFirst: async ({ where }: { where: Onde }) => h.fotos.find((f) => bate(f, where)) ?? null,
    count: async ({ where }: { where: Onde }) => h.fotos.filter((f) => bate(f, where)).length,
    create: async ({ data }: { data: Omit<Foto, "id" | "createdAt"> }) => {
      if (h.falharBanco) throw new Error("banco")
      h.n += 1
      h.fotos.push({ ...data, id: `f${h.n}`, createdAt: new Date(h.n * 1000) })
    },
    deleteMany: async ({ where }: { where: Onde }) => { h.fotos = h.fotos.filter((f) => !bate(f, where)) },
    updateMany: async ({ where, data }: { where: Onde; data: Partial<Foto> }) => { h.fotos.filter((f) => bate(f, where)).forEach((f) => Object.assign(f, data)) },
  }
  const existe = (id: string, storeId: string) => h.produtos.filter((p) => p.id === id && p.storeId === storeId)
  const prisma = {
    productMedia,
    produto: { findFirst: async ({ where }: { where: { id: string; storeId: string } }) => existe(where.id, where.storeId)[0] ?? null },
    $queryRaw: async (sql: TemplateStringsArray, id: string, storeId: string) => {
      if (!sql.join("").includes("FOR UPDATE")) throw new Error("faltou travar o produto")
      return existe(id, storeId)
    },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  }
  return { prisma }
})

import { adicionarFoto, definirCapa, listarFotos, removerFoto } from "./fotos-service"
import { chaveDaUrl, lerFotosConfig } from "./fotos-storage"

const ENV = {
  R2_ACCOUNT_ID: "conta", R2_BUCKET: "contador-privado", PRODUTO_FOTOS_R2_BUCKET: "fotos", PRODUTO_FOTOS_R2_ACCESS_KEY_ID: "id-de-teste",
  PRODUTO_FOTOS_R2_SECRET_ACCESS_KEY: "valor-de-teste", PRODUTO_FOTOS_PUBLIC_BASE_URL: "https://fotos.exemplo.test/",
}
const jpeg = async () => new Uint8Array(await sharp({ create: { width: 400, height: 400, channels: 3, background: "white" } }).jpeg().toBuffer())

beforeEach(() => {
  vi.unstubAllEnvs()
  for (const [chave, valor] of Object.entries(ENV)) vi.stubEnv(chave, valor)
  Object.assign(h, { fotos: [], produtos: [{ id: "p1", storeId: "loja-a" }], enviados: [], falharEnvio: false, falharBanco: false, n: 0 })
})

describe("Configuração das fotos", () => {
  it("só liga completa, com https e em bucket separado do Contador", () => {
    expect(lerFotosConfig(ENV)?.publicBaseUrl).toBe("https://fotos.exemplo.test")
    for (const chave of Object.keys(ENV).filter((c) => c !== "R2_BUCKET")) expect(lerFotosConfig({ ...ENV, [chave]: "" }), chave).toBeNull()
    expect(lerFotosConfig({ ...ENV, PRODUTO_FOTOS_PUBLIC_BASE_URL: "http://fotos.exemplo.test" })).toBeNull()
    expect(lerFotosConfig({ ...ENV, PRODUTO_FOTOS_R2_BUCKET: "contador-privado" })).toBeNull()
  })
  it("não reconhece link de fora nem de outra loja como arquivo para apagar", () => {
    const config = lerFotosConfig(ENV)!
    expect(chaveDaUrl("https://fotos.exemplo.test/produtos/loja-a/p1/x.jpg", "loja-a", config)).toBe("produtos/loja-a/p1/x.jpg")
    expect(chaveDaUrl("https://fotos.exemplo.test/produtos/loja-b/p1/x.jpg", "loja-a", config)).toBeNull()
    expect(chaveDaUrl("https://fotos.exemplo.test/produtos/loja-a/../loja-b/x.jpg", "loja-a", config)).toBeNull()
    expect(chaveDaUrl("https://outro.test/produtos/loja-a/p1/x.jpg", "loja-a", config)).toBeNull()
  })
})

describe("Fotos do produto", () => {
  it("guarda, usa a primeira como capa e troca a capa", async () => {
    await adicionarFoto("loja-a", "p1", await jpeg())
    const r = await adicionarFoto("loja-a", "p1", await jpeg())
    expect(r).toMatchObject({ ok: true, fotos: [{ id: "f1", capa: true }, { id: "f2", capa: false }] })
    expect(h.enviados[0].input).toMatchObject({ Bucket: "fotos", ContentType: "image/jpeg", CacheControl: "public, max-age=3600" })
    expect(String(h.enviados[0].input.Key)).toMatch(/^produtos\/loja-a\/p1\/[0-9a-f-]{36}\.jpg$/)
    expect(await definirCapa("loja-a", "p1", "f2")).toMatchObject({ ok: true, fotos: [{ id: "f2", capa: true }, { id: "f1", capa: false }] })
    expect(h.fotos.filter((f) => f.isPrimary)).toHaveLength(1)
  })
  it("remover a capa promove a próxima e apaga o arquivo", async () => {
    await adicionarFoto("loja-a", "p1", await jpeg())
    await adicionarFoto("loja-a", "p1", await jpeg())
    expect(await removerFoto("loja-a", "p1", "f1")).toMatchObject({ ok: true, fotos: [{ id: "f2", capa: true }] })
    expect(h.fotos[0].isPrimary).toBe(true)
    expect(h.enviados.at(-1)).toMatchObject({ tipo: "delete", input: { Key: h.enviados[0].input.Key } })
  })
  it("não alcança produto nem foto de outra loja", async () => {
    await adicionarFoto("loja-a", "p1", await jpeg())
    const antes = h.enviados.length
    expect(await adicionarFoto("loja-b", "p1", await jpeg())).toMatchObject({ ok: false, status: 404 })
    expect(await removerFoto("loja-b", "p1", "f1")).toMatchObject({ ok: false, status: 404 })
    expect(await definirCapa("loja-b", "p1", "f1")).toMatchObject({ ok: false, status: 404 })
    expect(await listarFotos("loja-b", "p1")).toEqual([])
    expect(h.enviados).toHaveLength(antes)
    expect(h.fotos).toHaveLength(1)
  })
  it("para na oitava foto", async () => {
    for (let i = 0; i < 8; i += 1) await adicionarFoto("loja-a", "p1", await jpeg())
    expect(await adicionarFoto("loja-a", "p1", await jpeg())).toMatchObject({ ok: false, status: 409 })
    expect(h.enviados).toHaveLength(8)
  })
  it("nunca finge: sem configuração, arquivo ruim, envio ou banco com falha", async () => {
    expect(await adicionarFoto("loja-a", "p1", new Uint8Array(500))).toMatchObject({ ok: false, status: 415 })
    h.falharEnvio = true
    const envio = await adicionarFoto("loja-a", "p1", await jpeg())
    expect(envio).toMatchObject({ ok: false, status: 502 })
    expect(JSON.stringify(envio)).not.toContain("segredo")
    h.falharEnvio = false
    h.falharBanco = true
    expect(await adicionarFoto("loja-a", "p1", await jpeg())).toMatchObject({ ok: false, status: 502 })
    expect(h.enviados.map((e) => e.tipo)).toEqual(["put", "delete"]) // não deixa arquivo solto
    vi.stubEnv("PRODUTO_FOTOS_R2_BUCKET", "")
    expect(await adicionarFoto("loja-a", "p1", await jpeg())).toMatchObject({ ok: false, status: 503 })
    expect(h.fotos).toHaveLength(0)
  })
})
