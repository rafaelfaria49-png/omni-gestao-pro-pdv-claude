/**
 * Assistente respondendo sobre a loja com PostgreSQL real e duas lojas fictícias.
 * Prova: mesmos números dos relatórios, uma loja nunca vê a outra, acesso relido do banco e nenhuma escrita.
 */
import { randomUUID } from "node:crypto"
import type { Session } from "next-auth"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { modulosSinteticos } from "@/test/gastos/sessao-modulos"
import { localFixtureDatasource } from "@/lib/db/datasource-policy.mjs"

const session = vi.hoisted(() => ({ current: null as Session | null }))
const dbUrl = vi.hoisted(() => process.env.GESTOR_MONEY_REAL_PG_URL?.trim())
vi.mock("@/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/prisma", async () => {
  if (!dbUrl) return { prisma: null, prismaEnsureConnected: async () => {} }
  const { PrismaClient } = await import("@/generated/prisma")
  const client = new PrismaClient({ datasources: { db: { url: dbUrl } }, log: [] })
  return { prisma: client, prismaEnsureConnected: () => client.$connect() }
})

import { prisma } from "@/lib/prisma"
import { POST } from "@/app/api/gestor-money/assistente/conversa/route"
import { autorizacaoSessaoWeb } from "@/lib/gestor-money-assistente/adaptador-servidor"
import { lojaServidor } from "@/lib/gestor-money-assistente/loja-servidor"
import { parseReportQuery, saoPauloDay, saoPauloDayStart, type ReportKind } from "@/lib/relatorios/contracts"
import { buildReport } from "@/lib/relatorios/service"
import { devolvidoEmVendasParciais } from "@/lib/vendas/devolvido-parcial"
import { somarDias } from "@/lib/gestor-money-assistente/datas"

const id = randomUUID().slice(0, 8)
const A = `gm-loja-a-${id}`, B = `gm-loja-b-${id}`, ANA = `ana-${id}`
const HOJE = saoPauloDay(), ONTEM = somarDias(HOJE, -1)
/** Primeiro segundo de hoje e último de ontem em São Paulo: o corte do dia não pode ser o de Londres. */
const hoje = new Date(saoPauloDayStart(HOJE).getTime() + 1000), ontem = new Date(saoPauloDayStart(HOJE).getTime() - 1000)
const dia = { dataInicio: HOJE, dataFim: HOJE }, vespera = { dataInicio: ONTEM, dataFim: ONTEM }, doisDias = { dataInicio: ONTEM, dataFim: HOJE }
let perfilA = "", perfilB = ""

const contexto = async (storeId: string, perfilId: string) => {
  const r = await autorizacaoSessaoWeb.contexto({ userId: ANA, origem: "SESSAO_WEB" }, { tipo: "EMPRESA", perfilId, storeId }, "view")
  if (!r.ok) throw new Error("sem contexto")
  return r.contexto
}
async function perguntar(texto: string) {
  const res = await POST(new Request(`http://localhost/api/gestor-money/assistente/conversa?tipo=EMPRESA&perfilId=${perfilA}&storeId=${A}`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-gestor-money-conversa": "1" },
    body: JSON.stringify({ tipo: "texto", id: randomUUID(), texto }),
  }))
  const json = await res.json()
  expect(res.status, JSON.stringify(json)).toBe(200)
  expect(json.conversa.rascunho ?? null).toBeNull()
  return (json.conversa.historico.at(-1).resposta as string[]).join("\n")
}
async function relatorio(kind: ReportKind, p: { dataInicio: string; dataFim: string }, extra = "") {
  const r = await buildReport(prisma as never, kind, A, parseReportQuery(new URLSearchParams(`from=${p.dataInicio}&to=${p.dataFim}&${extra}`)), { compare: false, financial: true, service: true })
  const todas = [...r.metrics, ...(r.sections ?? []).flatMap(s => s.metrics)]
  return { ...r, metrica: (k: string) => todas.find(m => m.key === k)?.value }
}
/** Só as lojas deste arquivo: outros testes gravam no mesmo banco ao mesmo tempo. */
const contarTudo = async () => {
  const where = { storeId: { in: [A, B] } }
  return Promise.all([prisma.venda.count({ where }), prisma.itemVenda.count({ where: { venda: where } }), prisma.ordemServico.count({ where }), prisma.contaReceberTitulo.count({ where }),
    prisma.cliente.count({ where }), prisma.movimentacaoFinanceira.count({ where }), prisma.devolucaoVenda.count({ where })])
}

describe.skipIf(!dbUrl)("Assistente sobre a loja com PostgreSQL descartável", () => {
  beforeAll(async () => {
    localFixtureDatasource(dbUrl!)
    vi.stubEnv("GESTOR_MONEY_ENABLED", "true")
    vi.stubEnv("GESTOR_MONEY_WHATSAPP_GESTAO", "desligado")
    // Loja nova nasce sem Financeiro e Serviços: aqui os módulos são ligados de propósito.
    const moduleAccess = { version: 1, modules: ["home", "pdv", "sales", "cash", "catalog", "stock", "reports", "settings", "service", "finance"] }
    await prisma.store.createMany({ data: [{ id: A, name: "Loja A teste", moduleAccess }, { id: B, name: "Loja B teste", moduleAccess }] })
    await prisma.adminUser.create({ data: { id: ANA, email: `${ANA}@example.invalid`, password: "sintetico", role: "ADMIN", lojaId: A } })
    await prisma.adminUserStore.createMany({ data: [A, B].map(storeId => ({ adminUserId: ANA, storeId })) })
    ;[perfilA, perfilB] = await Promise.all([A, B].map(async storeId => {
      const p = await prisma.financeiroPerfil.create({ data: { tipo: "EMPRESA", storeId } })
      await prisma.perfilMembro.create({ data: { perfilId: p.id, storeId, adminUserId: ANA } })
      return p.id
    }))
    const c = (n: string) => `${n}-${id}`
    await prisma.cliente.createMany({ data: [
      { id: c("maria"), storeId: A, name: "MARIA da Conceição", createdAt: ontem }, { id: c("mariana"), storeId: A, name: "Mariana Souza", createdAt: ontem },
      { id: c("jose"), storeId: A, name: "José Ávila", createdAt: ontem }, { id: c("maria-b"), storeId: B, name: "Maria Outra Loja", createdAt: ontem }] })
    await prisma.produto.createMany({ data: [
      { id: c("pel"), storeId: A, name: "Película 3D iPhone 11" }, { id: c("fos"), storeId: A, name: "Película Fosca" },
      { id: c("capa"), storeId: A, name: "Capa Silicone iPhone 11" }, { id: c("pel-b"), storeId: B, name: "Película da outra loja" }] })
    const venda = (n: string, storeId: string, total: number, at: Date, extra: object, itens: Array<[string, string, number, number]>) => prisma.venda.create({ data: {
      id: c(n), pedidoId: `VDA-${id}-${n}`, storeId, total, at, ...extra,
      itens: { create: itens.map(([inventoryId, nome, quantidade, lineTotal]) => ({ inventoryId, nome, quantidade, lineTotal, precoUnitario: lineTotal / quantidade })) } } })
    await venda("v1", A, 100.1, hoje, { clienteId: c("maria"), payload: { paymentBreakdown: { pix: 60.1, cartaoDebito: 40 } } }, [[c("pel"), "Película 3D iPhone 11", 3, 60.1], [c("capa"), "Capa Silicone iPhone 11", 1, 40]])
    await venda("v2", A, 200.2, hoje, { clienteId: c("jose"), payload: { paymentBreakdown: { aPrazo: 200.2 } } }, [[c("fos"), "Película Fosca", 4, 200.2]])
    await venda("v3", A, 500, hoje, { status: "cancelada", clienteId: c("maria") }, [[c("pel"), "Película 3D iPhone 11", 9, 500]])
    await venda("v4", A, 150, hoje, { payload: { paymentBreakdown: { dinheiro: 150 } } }, [[`__os_servico__${c("os1")}`, "Troca de tela", 1, 150]])
    await venda("v5", A, 70, ontem, { status: "parcialmente_devolvida", clienteId: c("maria"), payload: { paymentBreakdown: { cartaoCredito: 70 } } }, [[c("pel"), "Película 3D iPhone 11", 7, 70]])
    await venda("vb", B, 9999, hoje, { clienteId: c("maria-b") }, [[c("pel-b"), "Película da outra loja", 99, 9999]])
    await prisma.devolucaoVenda.create({ data: { storeId: A, localId: c("dev"), vendaLocalId: `VDA-${id}-v5`, tipo: "vale_credito", valorTotal: 20, at: hoje,
      itens: { create: { inventoryId: c("pel"), nome: "Película 3D iPhone 11", quantidade: 2, valorTotal: 20 } } } })
    const titulo = (localKey: string, storeId: string, valor: number, cliente: string, vencimento: string, extra: object = {}) =>
      prisma.contaReceberTitulo.create({ data: { storeId, localKey, valor, cliente, vencimento, descricao: `Título ${cliente}`, createdAt: hoje, ...extra } })
    const br = (d: string) => d.split("-").reverse().join("/")
    await titulo(`pdv-aprazo-VDA-${id}-v2`, A, 200.2, "José Ávila", br(ONTEM))
    await titulo(`os-faturamento:${A}:${c("os1")}`, A, 150, "MARIA da Conceição", HOJE, { status: "pago", payload: { ordemServicoId: c("os1") } })
    await titulo(`os-faturamento:${A}:${c("os2")}`, A, 300.3, "MARIA da Conceição", somarDias(HOJE, 5), { payload: { ordemServicoId: c("os2") } })
    await titulo(`os-faturamento:${A}:${c("os5")}`, A, 90, "MARIA da Conceição", HOJE, { status: "cancelado" })
    await titulo(`os-faturamento:${B}:${c("osb")}`, B, 8888, "Maria Outra Loja", HOJE)
    const os = (n: string, storeId: string, numero: string, status: string, createdAt: Date, extra: object = {}) => prisma.ordemServico.create({ data: {
      id: c(n), storeId, numero, createdAt, payload: { storeId, status, operacaoStatusV3: status, cliente: { nome: "MARIA da Conceição" }, equipamento: { marca: "Samsung", modelo: "A12" }, ...extra } } })
    await os("os1", A, "OS-0101", "aberta", ontem)
    await os("os2", A, "OS-0102", "entregue", ontem, { entregaV3: { entregueEm: hoje.toISOString() } })
    await os("os3", A, "OS-0103", "aguardando_peca", ontem, { cliente: { nome: "José Ávila" }, aberturaV3: { recepcao: { previsaoEntrega: ontem.toISOString() } } })
    await os("os4", A, "ORC-0104", "aberta", hoje, { comercialV4: { tipo: "orcamento_pre_os" } })
    await os("os5", A, "OS-0105", "cancelada", hoje)
    await os("osb", B, "OS-0101", "aberta", hoje, { cliente: { nome: "Maria Outra Loja" } })
    session.current = { expires: "2099-01-01T00:00:00.000Z", user: { id: ANA, role: "ADMIN", name: "Usuário de teste", lojaId: A,
      allowedStoreIds: [A, B], storeAccess: "restricted", storeModules: modulosSinteticos([A, B]) } } as Session
  }, 60_000)

  afterAll(async () => { vi.unstubAllEnvs(); await prisma.$disconnect() })

  it("vendas iguais às do Relatório Geral, com OS cobrada sem contar duas vezes", { timeout: 30_000 }, async () => {
    const ctx = await contexto(A, perfilA)
    expect(await lojaServidor.vendas(ctx, dia)).toEqual({ quantidade: 3, totalCentavos: "45030", aPrazoCentavos: "20020",
      formasCentavos: { pix: "6010", dinheiro: "15000", debito: "4000", credito: "0" }, ordensQuantidade: 1, ordensCentavos: "30030", devolvidoCentavos: "2000" })
    expect(await lojaServidor.vendas(ctx, vespera)).toMatchObject({ quantidade: 1, totalCentavos: "7000", ordensQuantidade: 0, devolvidoCentavos: "0" })
    for (const p of [dia, vespera, doisDias]) {
      const v = (await lojaServidor.vendas(ctx, p))!, g = await relatorio("geral", p)
      expect([v.quantidade, Number(v.totalCentavos) / 100, Number(v.devolvidoCentavos) / 100])
        .toEqual([g.metrica("salesCount"), g.metrica("salesGross"), g.metrica("salesReturns")])
    }
  })

  it("faturamento do Histórico e do Painel: da venda parcialmente devolvida sai só o que voltou", { timeout: 30_000 }, async () => {
    const voltou = (storeId: string) => devolvidoEmVendasParciais(storeId, {}).then((v) => v.map((d) => d.devolvido))
    expect([await voltou(A), await voltou(B)]).toEqual([[20], []])
  })

  it("produtos iguais aos do relatório, com busca por mais de uma palavra", { timeout: 30_000 }, async () => {
    const ctx = await contexto(A, perfilA), r = await relatorio("produtos", doisDias, "sort=quantity&q=pelicula")
    const p = (await lojaServidor.produtos(ctx, doisDias, "pelicula"))!
    expect(p.itens).toEqual([{ nome: "Película 3D iPhone 11", quantidade: 8, valorCentavos: "11010" }, { nome: "Película Fosca", quantidade: 4, valorCentavos: "20020" }])
    expect([p.quantidade, Number(p.valorCentavos) / 100]).toEqual([r.metrica("quantity"), r.metrica("net")])
    expect(await lojaServidor.produtos(ctx, doisDias, "capa iphone")).toMatchObject({ quantidade: 1, valorCentavos: "4000", itens: [{ nome: "Capa Silicone iPhone 11" }] })
    expect(await lojaServidor.produtos(ctx, dia, "tablet")).toEqual({ itens: [], quantidade: 0, valorCentavos: "0" })
  })

  it("ordens de serviço: situação atual, atraso, orçamento à parte e busca", { timeout: 30_000 }, async () => {
    const ctx = await contexto(A, perfilA), ver = async (f: Parameters<typeof lojaServidor.ordens>[2], p = dia) => (await lojaServidor.ordens(ctx, p, f))!
    expect(await ver({ recorte: "ABERTAS" })).toEqual({ total: 2, atrasadas: 1, orcamentos: 1, porSituacao: { aberta: 1, aguardando_peca: 1 }, lista: [
      { numero: "OS-0103", cliente: "José Ávila", aparelho: "Samsung A12", situacao: "aguardando_peca", atrasada: true },
      { numero: "OS-0101", cliente: "MARIA da Conceição", aparelho: "Samsung A12", situacao: "aberta", atrasada: false }] })
    expect(await ver({ recorte: "ENTREGUES" })).toMatchObject({ total: 1, lista: [{ numero: "OS-0102" }] })
    expect(await ver({ recorte: "ENTREGUES" }, vespera)).toMatchObject({ total: 0 })
    expect(await ver({ recorte: "ENTRARAM" }, doisDias)).toMatchObject({ total: 4, orcamentos: 1 })
    expect((await relatorio("os", doisDias)).metrica("orders")).toBe(5)
    expect(await ver({ recorte: "ATRASADAS" })).toMatchObject({ total: 1, lista: [{ numero: "OS-0103" }] })
    expect(await ver({ recorte: "TODAS", numero: "101" })).toMatchObject({ total: 1, lista: [{ cliente: "MARIA da Conceição" }] })
    expect(await ver({ recorte: "TODAS", cliente: "jose avila" })).toMatchObject({ total: 1, lista: [{ numero: "OS-0103" }] })
  })

  it("compras do cliente iguais às do relatório Clientes, por palavra inteira do nome", { timeout: 30_000 }, async () => {
    const ctx = await contexto(A, perfilA)
    const [maria, ...outras] = (await lojaServidor.compras(ctx, "Maria", null))!
    expect(outras).toEqual([])
    expect(maria).toEqual({ nome: "MARIA da Conceição", cadastros: 1, compras: 2, totalCentavos: "15010", ultimaEm: HOJE,
      ultimosItens: expect.arrayContaining([{ nome: "Película 3D iPhone 11", quantidade: 3 }, { nome: "Capa Silicone iPhone 11", quantidade: 1 }]) })
    const linha = (await relatorio("clientes", doisDias)).rows.find(l => l.name === "MARIA da Conceição")!
    expect([linha.frequency, linha.spent]).toEqual([maria.compras, Number(maria.totalCentavos) / 100])
    expect(await lojaServidor.compras(ctx, "mariana", null)).toMatchObject([{ nome: "Mariana Souza", compras: 0, ultimaEm: "" }])
    expect(await lojaServidor.compras(ctx, "%", null)).toEqual([])
  })

  it("conversa de ponta a ponta: responde só a loja aberta, sem escrever nada", { timeout: 60_000 }, async () => {
    const antes = await contarTudo()
    expect(await perguntar("Quanto vendi hoje?")).toContain("A loja vendeu R$ 450,30 hoje, em 3 vendas.")
    expect(await perguntar("Quanto a Maria está devendo?")).toContain("MARIA da Conceição deve R$ 300,30.")
    expect(await perguntar("quem está me devendo?")).toMatch(/2 pessoas estão com R\$ 500,50 em aberto:[\s\S]*José Ávila: R\$ 200,20 \(vencido\)/)
    expect(await perguntar("Quantas OS estão abertas?")).toContain("2 ordens de serviço em aberto agora, 1 atrasada.")
    expect(await perguntar("Quantas películas vendi hoje?")).toContain("“películas”: 7 unidades vendidas hoje, somando R$ 260,30.")
    expect(await perguntar("o que a Maria comprou?")).toContain("MARIA da Conceição fez 2 compras, somando R$ 150,10.")
    expect(await perguntar("qual foi a última venda?")).toContain("Ainda não sei responder essa pergunta.")
    expect(await contarTudo()).toEqual(antes)
  })

  it("acesso é relido do banco: módulo retirado e vínculo revogado fecham a consulta", { timeout: 30_000 }, async () => {
    const [ctx, ctxB] = [await contexto(A, perfilA), await contexto(B, perfilB)]
    expect(await lojaServidor.vendas(ctxB, dia)).toMatchObject({ quantidade: 1, totalCentavos: "999900" })
    const modulos = (modules: string[]) => prisma.store.update({ where: { id: A }, data: { moduleAccess: { version: 1, modules } } })
    await modulos(["home", "finance", "reports", "sales", "pdv"])
    expect(await lojaServidor.vendas(ctx, dia)).not.toBeNull()
    expect(await lojaServidor.ordens(ctx, dia, { recorte: "ABERTAS" })).toBeNull()
    expect(await lojaServidor.compras(ctx, "Maria", null)).toBeNull()
    expect(await perguntar("Quantas OS estão abertas?")).toBe("Seu usuário não tem acesso a ordens de serviço dessa loja.")
    await modulos(["home", "finance", "reports", "pdv", "catalog"])
    expect(await lojaServidor.vendas(ctx, dia)).toBeNull()
    expect(await lojaServidor.compras(ctx, "Maria", null)).toBeNull()
    await modulos(["home", "finance", "service"])
    expect(await lojaServidor.vendas(ctx, dia)).toBeNull()
    await prisma.perfilMembro.updateMany({ where: { perfilId: perfilB, adminUserId: ANA }, data: { revogadoEm: new Date() } })
    await expect(lojaServidor.vendas(ctxB, dia)).rejects.toThrow()
    await expect(lojaServidor.vendas({ tipo: "EMPRESA", userId: ANA, perfilId: perfilA, storeId: A }, dia)).rejects.toThrow()
  })
})
