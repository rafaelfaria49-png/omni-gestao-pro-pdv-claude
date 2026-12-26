/**
 * Juntar e desfazer nomes contra PostgreSQL REAL: produto, lista e auditoria mudam juntos,
 * a outra loja não é tocada e o "Desfazer" devolve cada registro ao nome que tinha.
 *
 * Pulado por padrão. Só roda em banco DESCARTÁVEL na própria máquina:
 *   NOMES_JUNTAR_IT=1 DATABASE_URL=postgresql://…@127.0.0.1:55486/… \
 *     npx vitest run lib/cadastros/nomes-juntar.integration.test.ts
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { prisma } from "@/lib/prisma"
import { desfazerJuncao, juntarNomes, listarJuncoes, listarNomesEmUso } from "./nomes-juntar"

const URL_BANCO = process.env.DATABASE_URL ?? ""
const REMOTO = /neon\.tech|supabase\.(co|com)|:6543/.test(URL_BANCO)
const LIGADO = process.env.NOMES_JUNTAR_IT === "1" && URL_BANCO.includes("127.0.0.1") && !REMOTO

const LOJA = "nomes-it-a"
const OUTRA = "nomes-it-b"
const ctx = { storeId: LOJA, principal: { userId: "u-1", displayLabel: "Pessoa Sintética", role: "ADMIN" } }

type Semente = { id: string; category?: string | null; brand?: string; supplierName?: string }
const PRODUTOS: Semente[] = [
  { id: "nj-1", category: "Cabos de celular", supplierName: "WORD CELL" },
  { id: "nj-2", category: "CABOS", supplierName: "WORDCELL" },
  { id: "nj-3", category: "cabos", supplierName: "WORDCELL PRIME", brand: "KAIDI" },
  { id: "nj-4", category: "cabos", brand: "kaidi" },
  { id: "nj-5", category: null },
]

async function limpar() {
  for (const storeId of [LOJA, OUTRA]) {
    await prisma.logsAuditoria.deleteMany({ where: { metadata: { contains: storeId } } })
    await prisma.produto.deleteMany({ where: { storeId } })
    await prisma.servico.deleteMany({ where: { storeId } })
    await prisma.categoriaCadastro.deleteMany({ where: { storeId } })
    await prisma.marcaCadastro.deleteMany({ where: { storeId } })
    await prisma.fornecedor.deleteMany({ where: { storeId } })
  }
}

const produtos = async (campo: "category" | "brand" | "supplierName", storeId = LOJA) =>
  Object.fromEntries((await prisma.produto.findMany({ where: { storeId }, orderBy: { id: "asc" } })).map((p) => [p.id, p[campo]]))
const categorias = async () =>
  Object.fromEntries((await prisma.categoriaCadastro.findMany({ where: { storeId: LOJA, type: "produto" } })).map((c) => [c.name, c.active]))

describe.skipIf(!LIGADO)("juntar nomes no PostgreSQL", () => {
  beforeAll(async () => {
    for (const id of [LOJA, OUTRA]) await prisma.store.upsert({ where: { id }, create: { id, name: `Loja sintética ${id}` }, update: {} })
  })
  beforeEach(async () => {
    await limpar()
    await prisma.produto.createMany({ data: PRODUTOS.map((p) => ({ ...p, storeId: LOJA, name: `Produto ${p.id}`, metadata: { atributos: { cor: p.id } } })) })
    await prisma.produto.create({ data: { id: "nj-outra", storeId: OUTRA, name: "Da outra loja", category: "cabos", supplierName: "WORDCELL" } })
    await prisma.categoriaCadastro.createMany({ data: [{ storeId: LOJA, name: "CABOS", type: "produto" }, { storeId: LOJA, name: "cabos", type: "servico" }] })
  })
  afterAll(async () => { await limpar(); await prisma.store.deleteMany({ where: { id: { in: [LOJA, OUTRA] } } }); await prisma.$disconnect() })

  it("lista o uso real por grafia exata, com o que está na lista", async () => {
    const nomes = await listarNomesEmUso(LOJA)
    expect(nomes.categoria).toEqual(expect.arrayContaining([
      { nome: "cabos", total: 2, cadastrado: false }, { nome: "CABOS", total: 1, cadastrado: true }, { nome: "Cabos de celular", total: 1, cadastrado: false },
    ]))
    expect(nomes.categoria).toHaveLength(3)
    expect(nomes.servico).toEqual([{ nome: "cabos", total: 0, cadastrado: true }])
  })

  it("categoria: muda produtos e lista, registra uma vez e desfaz tudo", async () => {
    expect(await juntarNomes(ctx, "categoria", [{ de: ["CABOS", "cabos"], para: "Cabos" }])).toEqual({ ok: true, registros: 3 })
    expect(await produtos("category")).toEqual({ "nj-1": "Cabos de celular", "nj-2": "Cabos", "nj-3": "Cabos", "nj-4": "Cabos", "nj-5": null })
    expect(await categorias()).toEqual({ Cabos: true })
    expect(await produtos("category", OUTRA)).toEqual({ "nj-outra": "cabos" })
    // O resto do produto fica como estava, e a categoria de serviço de mesmo nome não entra na conta.
    expect((await prisma.produto.findUniqueOrThrow({ where: { id: "nj-3" } })).metadata).toEqual({ atributos: { cor: "nj-3" } })
    expect(await prisma.categoriaCadastro.count({ where: { storeId: LOJA, type: "servico", name: "cabos", active: true } })).toBe(1)

    const [feita, ...resto] = await listarJuncoes(LOJA)
    expect(resto).toHaveLength(0)
    expect(feita).toMatchObject({ tipo: "categoria", registros: 3, desfeita: false, quem: "Pessoa Sintética", trocas: [{ de: ["CABOS", "cabos"], para: "Cabos" }] })
    expect(await listarJuncoes(OUTRA)).toEqual([])

    // Quem mudou depois da junção não volta: a escolha mais nova vale.
    await prisma.produto.update({ where: { id: "nj-4" }, data: { category: "Fontes" } })
    expect(await desfazerJuncao({ ...ctx, storeId: OUTRA }, feita.id)).toMatchObject({ ok: false })
    expect(await desfazerJuncao(ctx, feita.id)).toEqual({ ok: true, registros: 2 })
    expect(await produtos("category")).toEqual({ "nj-1": "Cabos de celular", "nj-2": "CABOS", "nj-3": "cabos", "nj-4": "Fontes", "nj-5": null })
    expect(await categorias()).toEqual({ CABOS: true })
    expect((await listarJuncoes(LOJA))[0].desfeita).toBe(true)
    expect(await desfazerJuncao(ctx, feita.id)).toEqual({ ok: false, message: "Essa mudança já foi desfeita." })
  })

  it("fornecedor: usa o cadastrado, cria quando falta e nunca inativa outro cadastro", async () => {
    await prisma.fornecedor.createMany({ data: [{ storeId: LOJA, name: "WORD CELL PRIME", document: "11222333000181" }, { storeId: LOJA, name: "WORD CELL" }] })
    expect(await juntarNomes(ctx, "fornecedor", [{ de: ["WORD CELL", "WORDCELL", "WORDCELL PRIME"], para: "WORD CELL PRIME" }])).toEqual({ ok: true, registros: 3 })
    expect(await produtos("supplierName")).toMatchObject({ "nj-1": "WORD CELL PRIME", "nj-2": "WORD CELL PRIME", "nj-3": "WORD CELL PRIME", "nj-4": "" })
    expect(await prisma.fornecedor.findMany({ where: { storeId: LOJA }, orderBy: { name: "asc" }, select: { name: true, active: true, document: true } })).toEqual([
      { name: "WORD CELL", active: true, document: "" }, { name: "WORD CELL PRIME", active: true, document: "11222333000181" },
    ])
    expect(await juntarNomes(ctx, "fornecedor", [{ de: ["WORD CELL PRIME"], para: "Atacado Novo" }])).toEqual({ ok: true, registros: 3 })
    // Renomear leva o cadastro junto, com o CNPJ; desfazer devolve o nome.
    expect(await prisma.fornecedor.findMany({ where: { storeId: LOJA, document: "11222333000181" }, select: { name: true, active: true } })).toEqual([{ name: "Atacado Novo", active: true }])
    await desfazerJuncao(ctx, (await listarJuncoes(LOJA))[0].id)
    expect(await prisma.fornecedor.count({ where: { storeId: LOJA, name: "WORD CELL PRIME", active: true, document: "11222333000181" } })).toBe(1)
    expect(await prisma.fornecedor.count({ where: { storeId: LOJA } })).toBe(2)
    expect(await produtos("supplierName")).toMatchObject({ "nj-1": "WORD CELL PRIME" })
  })

  it("fornecedor que só existia nos produtos ganha cadastro; desfazer deixa inativo", async () => {
    expect(await juntarNomes(ctx, "fornecedor", [{ de: ["WORD CELL", "WORDCELL"], para: "WORD CELL PRIME" }])).toEqual({ ok: true, registros: 2 })
    expect(await prisma.fornecedor.findMany({ where: { storeId: LOJA }, select: { name: true, active: true } })).toEqual([{ name: "WORD CELL PRIME", active: true }])
    await desfazerJuncao(ctx, (await listarJuncoes(LOJA))[0].id)
    expect(await prisma.fornecedor.findMany({ where: { storeId: LOJA }, select: { name: true, active: true } })).toEqual([{ name: "WORD CELL PRIME", active: false }])
  })

  it("marca e serviço seguem a mesma regra, várias trocas numa gravação só", async () => {
    await prisma.servico.createMany({ data: [{ storeId: LOJA, name: "Formatação", category: "SOFWARE E DADOS" }, { storeId: LOJA, name: "Backup", category: "SOFTWARE E DADOS" }] })
    await prisma.marcaCadastro.create({ data: { storeId: LOJA, name: "KAIDI" } })
    expect(await juntarNomes(ctx, "marca", [{ de: ["kaidi", "KAIDI"], para: "KAIDI" }])).toEqual({ ok: true, registros: 1 })
    expect(await produtos("brand")).toMatchObject({ "nj-3": "KAIDI", "nj-4": "KAIDI" })
    expect(await juntarNomes(ctx, "servico", [{ de: ["SOFWARE E DADOS", "SOFTWARE E DADOS"], para: "Software e dados" }])).toEqual({ ok: true, registros: 2 })
    expect(await prisma.servico.count({ where: { storeId: LOJA, category: "Software e dados" } })).toBe(2)
    expect(await juntarNomes(ctx, "categoria", [{ de: ["CABOS"], para: "Fios" }, { de: ["Cabos de celular"], para: "Cabos e fontes" }])).toEqual({ ok: true, registros: 2 })
    expect(await prisma.logsAuditoria.count({ where: { action: "cadastro.nomes_juntados", metadata: { contains: LOJA } } })).toBe(3)
  })

  it("o passo de antes (Clube) recebe as trocas conferidas; se ele recusar, nada muda", async () => {
    const antes = async (trocas: unknown) => { expect(trocas).toEqual([{ de: ["CABOS", "cabos"], para: "Fios", grupo: null }]); return "Escolha o grupo." }
    expect(await juntarNomes(ctx, "categoria", [{ de: ["CABOS", "cabos"], para: "fios", grupo: null }], antes)).toEqual({ ok: false, message: "Escolha o grupo." })
    expect(await produtos("category")).toMatchObject({ "nj-2": "CABOS", "nj-3": "cabos" })
    expect(await listarJuncoes(LOJA)).toEqual([])
    // Entrada ruim nem chega ao Clube.
    expect(await juntarNomes(ctx, "categoria", [], async () => { throw new Error("não devia chamar") })).toMatchObject({ ok: false, message: "Escolha pelo menos um nome para mudar." })
  })

  it("recusa entrada ruim sem gravar nada", async () => {
    for (const trocas of [[], [{ de: [], para: "Cabos" }], [{ de: ["cabos"], para: "  " }], [{ de: ["cabos"], para: "A" }, { de: ["cabos"], para: "B" }], "x"])
      expect(await juntarNomes(ctx, "categoria", trocas)).toMatchObject({ ok: false })
    // Um nome que fica numa mudança e sai em outra: a ordem mudaria o resultado, então nenhuma vale.
    const encadeadas = [{ de: ["CABOS"], para: "Fios" }, { de: ["Cabos de celular"], para: "Cabos" }]
    for (const trocas of [encadeadas, [...encadeadas].reverse()])
      expect(await juntarNomes(ctx, "categoria", trocas)).toEqual({ ok: false, message: "“Cabos” fica em uma mudança e sai em outra. Faça uma de cada vez." })
    expect(await juntarNomes(ctx, "categoria", [{ de: ["Não existe"], para: "CABOS" }])).toEqual({ ok: false, message: "Esses nomes já estão assim. Nada foi alterado." })
    expect(await produtos("category")).toMatchObject({ "nj-3": "cabos" })
    expect(await listarJuncoes(LOJA)).toEqual([])
  })
})
