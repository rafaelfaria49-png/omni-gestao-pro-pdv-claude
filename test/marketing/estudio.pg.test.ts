/**
 * MARKETING-ETAPA-1 em PostgreSQL descartável: as três consultas de ideias, a marca gravada junto
 * com ajustes do PDV, o limite de fotos com IA sob cliques simultâneos e o isolamento por loja.
 * A IA e a nuvem são simuladas: nada é cobrado.
 */
import sharp from "sharp"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { PrismaClient } from "@/generated/prisma"

const URL_BANCO = process.env.MARKETING_TEST_DATABASE_URL ?? ""
const descartavel = /^postgres(ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost)(:\d+)?\/[a-z0-9_]*(_ci|_qa|_teste)(\?|$)/.test(URL_BANCO)

const h = vi.hoisted(() => ({ db: null as unknown, apagadas: [] as string[] }))
vi.mock("@/lib/prisma", () => ({ get prisma() { return h.db } }))
vi.mock("@aws-sdk/client-s3", () => ({
  PutObjectCommand: class { constructor(public input: { Key: string }) {} },
  DeleteObjectCommand: class { apagar = true; constructor(public input: { Key: string }) {} },
  S3Client: class { async send(c: { apagar?: boolean; input: { Key: string } }) { if (c.apagar) h.apagadas.push(c.input.Key) } destroy() {} },
}))

describe("Marketing (PostgreSQL)", () => {
  if (!descartavel) throw new Error("BLOQUEIO_EXPLICITO_PG: defina MARKETING_TEST_DATABASE_URL (PostgreSQL local descartável, banco terminado em _ci, _qa ou _teste).")
  const db = new PrismaClient({ datasources: { db: { url: URL_BANCO } } })
  h.db = db
  const [A, B] = ["mkt-a", "mkt-b"]
  const AGORA = new Date()
  const atras = (d: number) => new Date(AGORA.getTime() - d * 86_400_000)
  const servico = () => import("@/lib/marketing/estudio/servidor")
  const fotoIa = () => import("@/lib/marketing/estudio/foto-ia")

  const produto = (id: string, o: { loja?: string; nome?: string; preco?: number; estoque?: number; criado?: number; ativo?: boolean; foto?: boolean } = {}) =>
    db.produto.create({
      data: {
        id, storeId: o.loja ?? A, name: o.nome ?? id, price: o.preco ?? 100, stock: o.estoque ?? 5, active: o.ativo ?? true, createdAt: atras(o.criado ?? 200),
        ...(o.foto ? { media: { create: { storeId: o.loja ?? A, url: `https://fotos.exemplo.test/${id}.jpg`, isPrimary: true } } } : {}),
      },
    })
  const mover = (produtoId: string, quantidade: number, origem: string, dias: number, loja = A) =>
    db.movimentacaoEstoque.create({
      data: { storeId: loja, produtoId, produtoNome: produtoId, tipo: quantidade < 0 ? "saida" : "entrada", origem, quantidade, estoqueAntes: 0, estoqueDepois: 0, createdAt: atras(dias) },
    })

  beforeAll(async () => { for (const id of [A, B]) await db.store.upsert({ where: { id }, create: { id, name: `Loja ${id}` }, update: {} }) }, 60_000)
  beforeEach(async () => {
    for (const [k, v] of Object.entries({
      OPENAI_API_KEY: "sk-teste", R2_ACCOUNT_ID: "conta", R2_BUCKET: "privado", PRODUTO_FOTOS_R2_BUCKET: "fotos", PRODUTO_FOTOS_R2_ACCESS_KEY_ID: "id-de-teste",
      PRODUTO_FOTOS_R2_SECRET_ACCESS_KEY: "valor-de-teste", PRODUTO_FOTOS_PUBLIC_BASE_URL: "https://fotos.exemplo.test",
    })) vi.stubEnv(k, v)
    h.apagadas = []
    const onde = { where: { storeId: { in: [A, B] } } }
    await db.movimentacaoEstoque.deleteMany(onde)
    await db.marketingPost.deleteMany(onde)
    await db.marketingMediaJob.deleteMany(onde)
    await db.produto.deleteMany(onde)
    await db.servico.deleteMany(onde)
    await db.storeSettings.deleteMany(onde)
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
  afterAll(async () => { await db.$disconnect() })

  it("loja vazia não tem ideia nem erro", async () => {
    expect(await (await servico()).sugerirIdeias(A, AGORA)).toEqual([])
  })

  it("parado, campeão e novo saem do estoque e das vendas de verdade", async () => {
    await produto("parado", { foto: true })
    await produto("campeao", { foto: true })
    await produto("novo", { criado: 3, foto: true })
    await produto("devolvido")
    await produto("zerado", { estoque: 0 })
    await produto("inativo", { ativo: false })
    await produto("sem-preco", { preco: 0 })
    await produto("da-outra", { loja: B })
    await mover("campeao", -3, "pdv", 2)
    await mover("campeao", -2, "os", 5)
    await mover("campeao", 1, "devolucao", 1)
    await mover("campeao", -50, "ajuste", 1)
    await mover("devolvido", -2, "pdv", 4)
    await mover("devolvido", 2, "cancelamento_pdv", 4)
    const ideias = await (await servico()).sugerirIdeias(A, AGORA)
    expect(ideias.map((i) => [i.item.id, i.motivo])).toEqual([["parado", "parado"], ["campeao", "campeao"], ["novo", "novo"]])
    expect(ideias.map((i) => i.explicacao)).toEqual([
      "Tem 5 no estoque e nenhum saiu nos últimos 60 dias.",
      "Saíram 4 nos últimos 30 dias e ainda tem 5 no estoque.",
      "Entrou no cadastro há 3 dias e ainda não virou arte.",
    ])
    expect(ideias[0].item.fotos).toHaveLength(1)
  })

  it("quem tem foto vem antes e quem já virou arte sai da lista por duas semanas", async () => {
    await produto("caro-sem-foto", { preco: 5000 })
    await produto("com-foto", { preco: 50, foto: true })
    const s = await servico()
    expect((await s.sugerirIdeias(A, AGORA)).map((i) => i.item.id)).toEqual(["com-foto", "caro-sem-foto"])
    const jpg = new Uint8Array(await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "red" } }).jpeg().toBuffer())
    const arte = await s.salvarArte(A, jpg, { titulo: "Arte", legenda: "x", formato: "feed", modelo: "cor", item: { tipo: "produto", id: "com-foto" } })
    expect((await s.sugerirIdeias(A, AGORA)).map((i) => i.item.id)).toEqual(["caro-sem-foto"])
    expect((await s.sugerirIdeias(A, new Date(AGORA.getTime() + 15 * 86_400_000))).map((i) => i.item.id)).toContain("com-foto")

    // Outra loja não vê nem apaga; a dona apaga o registro e o arquivo.
    if (!arte.ok) throw new Error(arte.message)
    expect([await s.listarArtes(B), await s.apagarArte(B, arte.value.id)]).toEqual([[], false])
    expect(await s.listarArtes(A)).toEqual([arte.value])
    expect(await s.apagarArte(A, arte.value.id)).toBe(true)
    expect(h.apagadas).toEqual([expect.stringMatching(/^marketing\/mkt-a\/artes\/[\w-]+\.jpg$/)])
  })

  it("posts do Marketing antigo não aparecem nem podem ser apagados por aqui", async () => {
    const antigo = await db.marketingPost.create({ data: { storeId: A, titulo: "Antigo", canal: "instagram", status: "rascunho", legenda: "", imagemUrl: "" } })
    const s = await servico()
    expect([await s.listarArtes(A), await s.apagarArte(A, antigo.id)]).toEqual([[], false])
    expect(await db.marketingPost.count({ where: { id: antigo.id } })).toBe(1)
  })

  it("busca por pedaços do nome, com ou sem acento, só na própria loja", async () => {
    await produto("p1", { nome: "Carregador Portátil 10000mAh" })
    await produto("p2", { nome: "Carregador Portátil", loja: B })
    await db.servico.create({ data: { id: "s1", storeId: A, name: "Troca de bateria portátil", price: 90 } })
    const { buscarItens, abrirItem } = await servico()
    expect((await buscarItens(A, "portátil")).map((i) => i.id)).toEqual(["s1", "p1"])
    expect((await buscarItens(A, "carreg 10000")).map((i) => i.id)).toEqual(["p1"])
    expect((await buscarItens(A, "PORTATIL")).map((i) => i.id)).toEqual(["s1", "p1"])
    expect((await buscarItens(A, "troca bateria")).map((i) => i.id)).toEqual(["s1"])
    for (const sinal of ["%", "_", "\\", "portatel"]) expect(await buscarItens(A, sinal)).toEqual([])
    expect([await abrirItem(A, "produto", "p2"), await abrirItem(B, "servico", "s1")]).toEqual([null, null])
  })

  it("salvar a marca não apaga ajuste do PDV gravado ao mesmo tempo", async () => {
    const { salvarMarca, carregarMarca } = await servico()
    const { lerMarca } = await import("@/lib/marketing/estudio/marca")
    expect(await carregarMarca(A)).toMatchObject({ salva: false, marca: { nome: "Loja mkt-a" } })
    await db.storeSettings.create({ data: { storeId: A, printerConfig: { pdvParams: { x: 1 }, host: "192.168.0.9" } } })
    await Promise.all(["#112233", "#445566", "#778899"].map((corPrincipal) => salvarMarca(A, lerMarca({ nome: "RafaCell", corPrincipal }))))
    const gravado = await db.storeSettings.findUniqueOrThrow({ where: { storeId: A } })
    expect(gravado.printerConfig).toMatchObject({ pdvParams: { x: 1 }, host: "192.168.0.9", marketing: { nome: "RafaCell" } })
    expect((await carregarMarca(A)).salva).toBe(true)
    expect((await carregarMarca(B)).salva).toBe(false)
  })

  it("dez cliques ao mesmo tempo na última vaga: uma foto só; erro devolve a vaga", async () => {
    const { reservarFotoIa, usoDoMes, LIMITE_FOTOS_IA, fazerFotoIa, situacaoFotoIa } = await fotoIa()
    await db.marketingMediaJob.createMany({
      data: Array.from({ length: LIMITE_FOTOS_IA - 1 }, () => ({ storeId: A, kind: "IMAGE", kindV2: "IMAGE" as const, meta: { status: "DONE" } })),
    })
    const foto = { bytes: new Uint8Array(200), largura: 600, altura: 600 }
    const pedido = { storeId: A, itemId: "p1", nome: "Fone", modo: "recorte" as const, cenario: "", foto }
    const r = await Promise.all(Array.from({ length: 10 }, () => reservarFotoIa(pedido)))
    const aceitos = r.filter((x) => x.ok)
    expect(aceitos).toHaveLength(1)
    expect(await usoDoMes(A)).toEqual({ usadas: LIMITE_FOTOS_IA, limite: LIMITE_FOTOS_IA })
    expect((await usoDoMes(B)).usadas).toBe(0)

    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "server_error" } }, { status: 500 })))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const id = aceitos[0].ok ? aceitos[0].value : ""
    await fazerFotoIa(id, pedido)
    expect(await situacaoFotoIa(A, id)).toMatchObject({ estado: "falhou" })
    expect(await situacaoFotoIa(B, id)).toEqual({ estado: "falhou", message: "Pedido não encontrado." })
    expect((await usoDoMes(A)).usadas).toBe(LIMITE_FOTOS_IA - 1)
  }, 30_000)

  it("tempo esgotado pode ter sido cobrado: conta no limite do mês", async () => {
    const { reservarFotoIa, usoDoMes, fazerFotoIa, situacaoFotoIa } = await fotoIa()
    const pedido = { storeId: A, itemId: "p1", nome: "Fone", modo: "recorte" as const, cenario: "", foto: { bytes: new Uint8Array(200), largura: 600, altura: 600 } }
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("tempo", "TimeoutError") }))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await reservarFotoIa(pedido)
    if (!r.ok) throw new Error(r.message)
    await fazerFotoIa(r.value, pedido)
    expect(await situacaoFotoIa(A, r.value)).toMatchObject({ estado: "falhou" })
    expect((await usoDoMes(A)).usadas).toBe(1)
  })

  it("foto paga fica guardada no item e aparece antes das do cadastro", async () => {
    await produto("p1", { foto: true })
    const { reservarFotoIa, fazerFotoIa } = await fotoIa()
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 7)]).toString("base64")
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [{ b64_json: jpg }] })))
    const pedido = { storeId: A, itemId: "p1", nome: "Fone", modo: "cenario" as const, cenario: "sala", foto: { bytes: new Uint8Array(200), largura: 600, altura: 600 } }
    const r = await reservarFotoIa(pedido)
    if (!r.ok) throw new Error(r.message)
    await fazerFotoIa(r.value, pedido)
    const item = await (await servico()).abrirItem(A, "produto", "p1")
    expect(item?.fotos.map((f) => f.origem)).toEqual(["cenario", "cadastro"])
    expect(item?.fotos[0].id).toBe(r.value)
  })
})
