/**
 * Busca de clientes e ordens por técnico contra PostgreSQL REAL. A regra esperada é a que a
 * tela aplicava em memória (`correspondeBuscaCadastro` + telefone/documento só pelos números,
 * quando a busca não tem letras): o banco tem de achar os MESMOS clientes, agora na loja
 * inteira e não só nos 500 alterados por último.
 *
 * Pulado por padrão. Só roda em banco DESCARTÁVEL na própria máquina:
 *   CLIENTES_LISTAGEM_SQL_IT=1 DATABASE_URL=postgresql://…@127.0.0.1:55471/… \
 *     npx vitest run lib/cadastros/clientes-listagem-sql.integration.test.ts
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { prisma } from "@/lib/prisma"
import { consultarClientesSql, consultarEtiquetasClientes } from "./clientes-listagem-sql"
import { correspondeBuscaCadastro, digitosCadastro } from "./nome-cadastro"
import { consultarOrdensPorTecnico } from "./tecnicos-ordens"

const URL_BANCO = process.env.DATABASE_URL ?? ""
const REMOTO = /neon\.tech|supabase\.(co|com)|:6543/.test(URL_BANCO)
const LIGADO = process.env.CLIENTES_LISTAGEM_SQL_IT === "1" && URL_BANCO.includes("127.0.0.1") && !REMOTO

const LOJA = "clientes-it-a"
const OUTRA = "clientes-it-b"
const TOTAL = 1200

type Semente = {
  id: string; storeId: string; name: string; phone: string | null; document: string; city: string
  kind: string; active: boolean; tags?: object; totalSpent: number; updatedAt: Date
}

/** Determinístico; os nomes procurados ficam entre os alterados há mais tempo. */
const clientes: Semente[] = Array.from({ length: TOTAL }, (_, i) => ({
  id: `cli-it-${String(i).padStart(4, "0")}`,
  storeId: LOJA,
  name: ["João da Conceição", "MARIA ÂNGELA", "Zé Carlos", "Ana-Lúcia Muñoz", "Oficina São Jorge"][i % 5] + ` ${i}`,
  phone: i % 7 === 0 ? null : `(14) 9${String(90000000 + i * 37)}`,
  document: i % 3 === 0 ? "" : `111.222.${String(i % 1000).padStart(3, "0")}-0${i % 10}`,
  city: ["Marília", "Bauru", "", "São Paulo"][i % 4],
  kind: i % 5 === 4 ? "PJ" : "PF",
  active: i % 11 !== 0,
  ...(i % 6 === 0 ? { tags: ["VIP"] } : i % 6 === 1 ? { tags: { labels: ["Atacado", "VIP"], uf: "SP" } } : {}),
  totalSpent: i % 100 === 0 ? 50 : 0,
  updatedAt: new Date(Date.UTC(2026, 0, 1) - i * 60_000),
}))

const esperado = (q: string, extra: (c: Semente) => boolean = () => true) => {
  const d = digitosCadastro(q)
  return clientes
    .filter((c) => extra(c) && (correspondeBuscaCadastro([c.name, c.phone, c.document, c.city], q) ||
      (d.length >= 3 && !/\p{L}/u.test(q) && [c.phone, c.document].some((v) => digitosCadastro(v).includes(d)))))
    .map((c) => c.id)
    .sort()
}

async function todos(input: Omit<Parameters<typeof consultarClientesSql>[0], "storeId">) {
  const ids: string[] = []
  let total = 0
  for (let page = 1; page <= 20; page++) {
    const r = await consultarClientesSql({ ...input, storeId: LOJA, page, pageSize: 200 })
    if (!r.ok) throw new Error("consulta falhou")
    if (page === 1) total = r.total
    ids.push(...r.rows.map((c) => c.id))
    if (r.rows.length < 200) break
  }
  expect(ids).toHaveLength(total)
  expect(new Set(ids).size).toBe(total)
  return ids
}

describe.skipIf(!LIGADO)("clientes da loja inteira contra PostgreSQL real", () => {
  beforeAll(async () => {
    await prisma.store.createMany({ data: [{ id: LOJA, name: "Clientes IT A" }, { id: OUTRA, name: "Clientes IT B" }] })
    await prisma.cliente.createMany({ data: clientes })
    await prisma.cliente.create({ data: { id: "cli-it-outra", storeId: OUTRA, name: "João da Conceição Outra Loja" } })
    await prisma.ordemServico.createMany({
      data: [
        { id: "os-it-1", storeId: LOJA, clienteId: "cli-it-1100", valorTotal: 100.5, status: "Entregue", payload: { status: "entregue", tecnico: { id: "tec-it-1", nome: "Nome antigo" } } },
        { id: "os-it-2", storeId: LOJA, clienteId: "cli-it-1100", valorTotal: 999, status: "EmAnalise", payload: { operacaoStatusV3: "em_execucao", status: "em_execucao", tecnico: { id: "tec:jose-antonio", nome: "JOSE ANTONIO" } } },
        { id: "os-it-3", storeId: LOJA, valorTotal: 10, status: "Aberto", payload: { status: "cancelada", tecnico: { id: "tec-it-1", nome: "José Antônio" } } },
        { id: "os-it-4", storeId: LOJA, valorTotal: 10, status: "Aberto", payload: { status: "aberta" } },
        { id: "os-it-5", storeId: OUTRA, valorTotal: 10, status: "Aberto", payload: { status: "aberta", tecnico: { id: "tec-it-1", nome: "José Antônio" } } },
      ],
    })
    await prisma.venda.createMany({
      data: [
        { id: "vd-it-1", storeId: LOJA, pedidoId: "IT-1", clienteId: "cli-it-1100", total: 39.9, status: "concluida", at: new Date("2026-03-10T15:00:00Z") },
        { id: "vd-it-2", storeId: LOJA, pedidoId: "IT-2", clienteId: "cli-it-1100", total: 500, status: "cancelada", at: new Date("2026-04-10T15:00:00Z") },
      ],
    })
    await prisma.tecnico.createMany({
      data: [
        { id: "tec-it-1", storeId: LOJA, name: "José Antônio" },
        { id: "tec-it-2", storeId: LOJA, name: "Sem ordens" },
      ],
    })
  }, 60_000)

  afterAll(async () => {
    const where = { storeId: { in: [LOJA, OUTRA] } }
    await prisma.venda.deleteMany({ where })
    await prisma.ordemServico.deleteMany({ where })
    await prisma.tecnico.deleteMany({ where })
    await prisma.cliente.deleteMany({ where })
    await prisma.store.deleteMany({ where: { id: { in: [LOJA, OUTRA] } } })
    await prisma.$disconnect()
  }, 60_000)

  it("acha quem ficava fora dos 500 mais recentes, sem acento e sem caixa", async () => {
    const r = await consultarClientesSql({ storeId: LOJA, q: "joao conceicao 1195" })
    expect(r.ok && r.rows.map((c) => c.name)).toEqual(["João da Conceição 1195"])
  })

  it.each([
    "", "joao", "maria angela", "MUÑOZ", "munoz ana", "sao", "são paulo", "bauru", "(14) 9", "111.222.004",
    "1490000", "11122", "ze 7", "%", "_", "\\", "não existe", "  zé   carlos ",
  ])("busca %j acha os mesmos clientes da regra da tela", async (q) => {
    expect((await todos({ q })).sort()).toEqual(esperado(q))
  })

  it("filtros de tipo, status e etiqueta valem para a loja inteira e somam com a busca", async () => {
    const tem = (c: Semente, t: string) => (Array.isArray(c.tags) ? c.tags : ((c.tags as { labels?: string[] })?.labels ?? [])).includes(t)
    expect((await todos({ filters: { tipo: "PJ" } })).sort()).toEqual(esperado("", (c) => c.kind === "PJ"))
    expect((await todos({ filters: { status: "Inativo" } })).sort()).toEqual(esperado("", (c) => !c.active))
    expect((await todos({ filters: { etiqueta: "VIP" } })).sort()).toEqual(esperado("", (c) => tem(c, "VIP")))
    expect((await todos({ q: "marilia", filters: { etiqueta: "Atacado", status: "Ativo", tipo: "PF" } })).sort())
      .toEqual(esperado("marilia", (c) => tem(c, "Atacado") && c.active && c.kind === "PF"))
    expect(await consultarEtiquetasClientes(LOJA)).toEqual(["Atacado", "VIP"])
  })

  it("sem ordem escolhida mostra os alterados por último; a ordem escolhida é estável e deixa vazio no fim", async () => {
    expect((await todos({})).slice(0, 3)).toEqual(["cli-it-0000", "cli-it-0001", "cli-it-0002"])
    const porCidade = async (direction: "asc" | "desc") => {
      const ids = await todos({ orderBy: { field: "cidade", direction } })
      return ids.map((id) => clientes.find((c) => c.id === id)!.city)
    }
    for (const direction of ["asc", "desc"] as const) {
      const cidades = await porCidade(direction)
      const primeiraVazia = cidades.indexOf("")
      expect(cidades.slice(primeiraVazia).every((c) => c === "")).toBe(true)
      const ordem = [...new Set(cidades.slice(0, primeiraVazia))]
      expect(ordem).toEqual(direction === "asc" ? ["Bauru", "Marília", "São Paulo"] : ["São Paulo", "Marília", "Bauru"])
    }
    for (const field of ["nome", "tipo", "telefone", "documento", "totalGasto", "ultimaCompra", "status"]) {
      expect((await todos({ orderBy: { field, direction: "asc" } })).length).toBe(TOTAL)
    }
  })

  it("total gasto e última compra vêm de vendas concluídas e OS prontas ou entregues", async () => {
    const r = await consultarClientesSql({ storeId: LOJA, orderBy: { field: "totalGasto", direction: "desc" } })
    if (!r.ok) throw new Error("consulta falhou")
    expect(r.rows[0]).toMatchObject({ id: "cli-it-1100" })
    expect(r.rows[0]!.totalGasto).toBeCloseTo(140.4)
    expect(r.rows[0]!.ultimaCompra?.toISOString()).toBe("2026-03-10T15:00:00.000Z")
    expect(r.rows[1]).toMatchObject({ totalGasto: 50, ultimaCompra: null })
  })

  it("nunca mistura lojas e loja vazia não devolve nada", async () => {
    const outra = await consultarClientesSql({ storeId: OUTRA, q: "joao" })
    expect(outra.ok && outra.rows.map((c) => c.id)).toEqual(["cli-it-outra"])
    expect(await consultarClientesSql({ storeId: " " })).toEqual({ ok: true, rows: [], total: 0 })
  })

  it("perfil que só consulta não acha por cidade", async () => {
    const r = await consultarClientesSql({ storeId: LOJA, q: "bauru", somenteConsulta: true })
    expect(r).toEqual({ ok: true, rows: [], total: 0 })
  })

  it("ordens por técnico: acha pelo id ou pelo nome, sem canceladas nem outra loja", async () => {
    expect(await consultarOrdensPorTecnico(LOJA)).toEqual({
      "tec-it-1": { abertas: 1, entregues: 1 },
      "tec-it-2": { abertas: 0, entregues: 0 },
    })
  })
})
