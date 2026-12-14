// OMNI-SAAS-002 — enforcement, teste, vencimento, caixa aberto, offline/replay, limite de usuários,
// transições do cron, operações da plataforma e provisionamento — em PostgreSQL REAL e descartável.
// Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Prepare com scripts/saas/prepare-pg.mjs.
// Relógio controlado: as datas da assinatura e da sessão de caixa são postas RELATIVAS ao now() do
// banco (a mesma fonte que o servidor usa) — dia 6, instante exato, +23 h, +24 h, cron atrasado.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"
import { calcularEntitlementsSombra, type EntitlementDb } from "@/lib/saas/entitlement-sombra"
import {
  assertEscritaPermitida,
  CODIGO_CAIXA_ABERTO_DEPOIS,
  CODIGO_CAIXA_NOVO_BLOQUEADO,
  CODIGO_JANELA_ENCERRADA,
  ehRecusaPorAssinatura,
  type TxEscrita,
} from "@/lib/saas/escrita-permitida"
import { assertVagaUsuario, CODIGO_LIMITE_USUARIOS, contarUsuariosDaLoja } from "@/lib/saas/vagas"
import { materializarTransicoes } from "@/lib/saas/transicoes"
import { concederCortesia, estenderTeste, OperacaoAssinaturaRecusada, reativarAssinatura, revogarCortesia, suspenderAssinatura } from "@/lib/saas/assinatura-admin"
import { provisionarComercialAssistido } from "@/lib/saas/provisionamento-comercial"
import { condicoesContratadas, PLANO_VENDAS_E_ESTOQUE } from "@/lib/saas/planos"

function exigirBancoLocal(): string {
  const url = (process.env.SAAS_TEST_DATABASE_URL ?? "").trim()
  if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina SAAS_TEST_DATABASE_URL (PostgreSQL descartável preparado).")
  if (!["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
  for (const k of ["DATABASE_URL", "DIRECT_URL"]) {
    if ((process.env[k] ?? "").trim() !== url) throw new Error(`BLOQUEIO_EXPLICITO_PG: ${k} deve ser igual a SAAS_TEST_DATABASE_URL.`)
  }
  return url
}

const url = exigirBancoLocal()
process.env.SAAS_ENTITLEMENT_ENFORCE = "on"
const db = new PrismaClient({ datasourceUrl: url })
const db2 = new PrismaClient({ datasourceUrl: url }) // segundo pool: concorrência real entre instâncias
const H = 60 * 60 * 1000
const sufixo = Date.now().toString(36)
const LEGADAS = ["loja-1", "loja-2", "cliente-00000000-0000-4000-8000-000000000001"]
const ADMIN_PLATAFORMA = { adminUserId: "plataforma-qa", motivo: "teste de laboratório SAAS-002" }
let seq = 0

const agoraBanco = async (): Promise<Date> => (await db.$queryRaw<{ agora: Date }[]>`SELECT now() AS agora`)[0].agora

async function codigoDe(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    if (ehRecusaPorAssinatura(e)) return e.codigo
    if (e instanceof OperacaoAssinaturaRecusada) return e.codigo
    throw e
  }
}

/** Organização + assinatura + loja + produto com saldo. Datas relativas ao relógio do banco. */
async function criarLojaComercial(nome: string, sub: (agora: Date) => Record<string, unknown>) {
  const agora = await agoraBanco()
  const org = `org-${nome}-${sufixo}`
  await db.organization.create({ data: { id: org, nome: `Org ${nome}`, contatoEmail: `${org}@teste.invalid`, contatoWhatsapp: "5511999990000", origem: "assistido" } })
  await db.subscription.create({ data: { organizationId: org, status: "trialing", trialStartedAt: new Date(agora.getTime() - 6 * 24 * H), ...condicoesContratadas(PLANO_VENDAS_E_ESTOQUE), ...sub(agora) } })
  const storeId = `loja-${nome}-${sufixo}`
  await db.store.create({ data: { id: storeId, name: `Loja ${nome}`, organizationId: org } })
  const produto = await db.produto.create({ data: { storeId, name: `Produto ${nome} ${sufixo}`, sku: `SKU-${nome}-${sufixo}`, stock: 50, price: 10 } })
  return { org, storeId, produtoId: produto.id, agora }
}

const sessao = (storeId: string, abertaEm: Date, status: "ABERTA" | "FECHADA" = "ABERTA") =>
  db.sessaoCaixa.create({ data: { storeId, operador: "Caixa QA", abertaEm, status, ...(status === "FECHADA" ? { fechadaEm: new Date() } : {}) } })

function venda(storeId: string, produtoId: string, sessaoId: string, extra: Partial<SalePayload> = {}): SalePayload {
  return {
    id: `VDA-SAAS002-${sufixo}-${++seq}`, at: new Date().toISOString(), total: 10, sessaoId, paymentBreakdown: { dinheiro: 10 },
    lines: [{ inventoryId: produtoId, produtoId, name: "Produto QA", quantity: 1, unitPrice: 10, lineTotal: 10 }],
    ...extra,
  } as SalePayload
}

const gravarVenda = (storeId: string, sale: SalePayload, opts: Record<string, unknown> = {}) =>
  db.$transaction((tx) => upsertVendaInTransaction(tx, storeId, sale, "Operador QA", { enforceStock: false, requireCaixaSession: true, ...opts }), { timeout: 30_000 })

const contarEfeitos = async (storeId: string) => ({
  vendas: await db.venda.count({ where: { storeId } }),
  movEstoque: await db.movimentacaoEstoque.count({ where: { storeId } }),
})

const asTx = (t: unknown) => t as TxEscrita

afterAll(async () => {
  await db.$disconnect()
  await db2.$disconnect()
})

beforeAll(async () => {
  expect(await db.store.count({ where: { id: { in: LEGADAS } } })).toBe(3)
})

describe("lojas legadas: nada muda com o enforcement ligado", () => {
  it("escritas e vagas: nenhuma recusa; usuários acima de 2 continuam (sem limite novo)", async () => {
    for (const id of LEGADAS) {
      await db.$transaction(async (tx) => {
        await assertEscritaPermitida(asTx(tx), id, { tipo: "abrir_caixa" })
        await assertEscritaPermitida(asTx(tx), id, { tipo: "operacional", acao: "produto" })
        await assertVagaUsuario(tx, [id], { adminUserId: null })
      })
    }
    const claims = await calcularEntitlementsSombra(db as unknown as EntitlementDb, LEGADAS)
    expect(claims).toEqual({})
  })
})

describe("teste de 7 dias e vencimento (relógio do banco)", () => {
  it("dia 6: pleno — abre caixa, vende", async () => {
    const l = await criarLojaComercial("dia6", (a) => ({ trialEndsAt: new Date(a.getTime() + 24 * H) }))
    const s = await sessao(l.storeId, new Date(l.agora.getTime() - H))
    await db.$transaction((tx) => assertEscritaPermitida(asTx(tx), l.storeId, { tipo: "abrir_caixa" }))
    const r = await gravarVenda(l.storeId, venda(l.storeId, l.produtoId, s.id))
    expect(r.replayed).toBe(false)
  })

  it("instante EXATO do vencimento, sem cron: caixa novo e escrita operacional recusados", async () => {
    const l = await criarLojaComercial("exato", (a) => ({ trialEndsAt: new Date(a.getTime() + 24 * H) }))
    const codigos = await db.$transaction(async (tx) => {
      // trialEndsAt = now() da PRÓPRIA transação (truncado ao ms: a coluna é timestamp(3) e ARREDONDA
      // microssegundos para cima). Fronteira semiaberta: no instante exato já é limitado.
      await tx.$executeRaw`UPDATE "subscriptions" SET "trialEndsAt" = date_trunc('milliseconds', now()) WHERE "organizationId" = ${l.org}`
      return [
        await codigoDe(assertEscritaPermitida(asTx(tx), l.storeId, { tipo: "abrir_caixa" })),
        await codigoDe(assertEscritaPermitida(asTx(tx), l.storeId, { tipo: "operacional", acao: "ajuste_estoque" })),
      ]
    })
    expect(codigos).toEqual([CODIGO_CAIXA_NOVO_BLOQUEADO, "ASSINATURA_MODO_LIMITADO"])
  })

  it("JWT/claim: recalculado do banco a cada resolução — assinatura muda, claim muda sem novo login", async () => {
    const l = await criarLojaComercial("claim", (a) => ({ trialEndsAt: new Date(a.getTime() + 24 * H) }))
    const antes = await calcularEntitlementsSombra(db as unknown as EntitlementDb, [l.storeId])
    expect(antes?.[l.storeId]?.modo).toBe("pleno")
    await db.subscription.update({ where: { organizationId: l.org }, data: { trialEndsAt: new Date(l.agora.getTime() - H) } })
    const depois = await calcularEntitlementsSombra(db as unknown as EntitlementDb, [l.storeId])
    expect(depois?.[l.storeId]).toMatchObject({ modo: "limitado", motivo: "teste_vencido" })
  })
})

describe("caixa aberto no vencimento (§6.3) + offline/replay", () => {
  it("sessão aberta antes: vende dentro de 24 h; replay depois do teto devolve a MESMA venda; venda nova depois do teto é recusada sem efeito parcial", async () => {
    // Vencido há 2 h; sessão aberta 1 h antes do vencimento.
    const l = await criarLojaComercial("janela", (a) => ({ trialEndsAt: new Date(a.getTime() - 2 * H) }))
    const limite = new Date(l.agora.getTime() - 2 * H)
    const s = await sessao(l.storeId, new Date(limite.getTime() - H))
    const v1 = venda(l.storeId, l.produtoId, s.id)
    expect((await gravarVenda(l.storeId, v1)).replayed).toBe(false)

    // Caixa novo: recusado (sessão aberta depois do limite não vende).
    expect(await codigoDe(db.$transaction((tx) => assertEscritaPermitida(asTx(tx), l.storeId, { tipo: "abrir_caixa" })))).toBe(CODIGO_CAIXA_NOVO_BLOQUEADO)
    const nova = await sessao(l.storeId, l.agora)
    expect(await codigoDe(gravarVenda(l.storeId, venda(l.storeId, l.produtoId, nova.id)))).toBe(CODIGO_CAIXA_ABERTO_DEPOIS)

    // Passa o teto de 24 h (move o limite para 25 h atrás).
    await db.subscription.update({ where: { organizationId: l.org }, data: { trialEndsAt: new Date(l.agora.getTime() - 25 * H) } })
    await db.sessaoCaixa.update({ where: { id: s.id }, data: { abertaEm: new Date(l.agora.getTime() - 26 * H) } })
    const replay = await gravarVenda(l.storeId, v1)
    expect(replay.replayed).toBe(true)
    const antes = await contarEfeitos(l.storeId)
    expect(await codigoDe(gravarVenda(l.storeId, venda(l.storeId, l.produtoId, s.id)))).toBe(CODIGO_JANELA_ENCERRADA)
    expect(await contarEfeitos(l.storeId)).toEqual(antes) // nada gravado: nem venda, nem estoque

    // Fechamento continua disponível depois do teto.
    await db.$transaction((tx) => assertEscritaPermitida(asTx(tx), l.storeId, { tipo: "fechar_caixa" }))
    await db.sessaoCaixa.update({ where: { id: s.id }, data: { status: "FECHADA", fechadaEm: new Date() } })
  })

  it("data forjada pelo cliente (sale.at antes do vencimento) não abre a porta: a prova é a sessão", async () => {
    const l = await criarLojaComercial("forjada", (a) => ({ trialEndsAt: new Date(a.getTime() - H) }))
    const depois = await sessao(l.storeId, l.agora)
    const forjada = venda(l.storeId, l.produtoId, depois.id, { at: new Date(l.agora.getTime() - 48 * H).toISOString() })
    expect(await codigoDe(gravarVenda(l.storeId, forjada))).toBe(CODIGO_CAIXA_ABERTO_DEPOIS)
  })

  it("venda offline pendente da sessão antiga (já fechada) dentro da janela entra; fora da janela fica pendente e é regularizada por cortesia auditada", async () => {
    const l = await criarLojaComercial("offline", (a) => ({ trialEndsAt: new Date(a.getTime() - 3 * H) }))
    const s = await sessao(l.storeId, new Date(l.agora.getTime() - 5 * H), "FECHADA")
    const dentro = venda(l.storeId, l.produtoId, s.id)
    expect((await gravarVenda(l.storeId, dentro, { allowClosedOriginalSession: true })).replayed).toBe(false)

    await db.subscription.update({ where: { organizationId: l.org }, data: { trialEndsAt: new Date(l.agora.getTime() - 30 * H) } })
    await db.sessaoCaixa.update({ where: { id: s.id }, data: { abertaEm: new Date(l.agora.getTime() - 31 * H) } })
    const pendente = venda(l.storeId, l.produtoId, s.id)
    expect(await codigoDe(gravarVenda(l.storeId, pendente, { allowClosedOriginalSession: true }))).toBe(CODIGO_JANELA_ENCERRADA)
    // Regularização: cortesia auditada da plataforma → a MESMA venda entra (uma vez).
    await db.$transaction((tx) => concederCortesia(tx, l.org, new Date(Date.now() + 24 * H), ADMIN_PLATAFORMA))
    expect((await gravarVenda(l.storeId, pendente, { allowClosedOriginalSession: true })).replayed).toBe(false)
    expect((await gravarVenda(l.storeId, pendente, { allowClosedOriginalSession: true })).replayed).toBe(true)
    expect(await db.platformAuditLog.count({ where: { organizationId: l.org, acao: "cortesia.conceder" } })).toBe(1)
  })

  it("escrita × mudança de assinatura concorrentes: a suspensão espera a venda em curso; depois dela, nova venda é recusada", async () => {
    const l = await criarLojaComercial("corrida", (a) => ({ trialEndsAt: new Date(a.getTime() + 24 * H) }))
    const s = await sessao(l.storeId, new Date(l.agora.getTime() - H))
    const ordem: string[] = []
    const vendaLenta = db.$transaction(async (tx) => {
      const r = await upsertVendaInTransaction(tx, l.storeId, venda(l.storeId, l.produtoId, s.id), "QA", { enforceStock: false, requireCaixaSession: true })
      await new Promise((res) => setTimeout(res, 600))
      ordem.push("venda-commit")
      return r
    }, { timeout: 30_000 })
    await new Promise((res) => setTimeout(res, 150))
    const suspensao = db2.$transaction((tx) => suspenderAssinatura(tx, l.org, "limitado", ADMIN_PLATAFORMA)).then(() => ordem.push("suspensao-commit"))
    await Promise.all([vendaLenta, suspensao])
    expect(ordem).toEqual(["venda-commit", "suspensao-commit"])
    const sessaoNova = await sessao(l.storeId, new Date())
    expect(await codigoDe(gravarVenda(l.storeId, venda(l.storeId, l.produtoId, sessaoNova.id)))).toBe(CODIGO_CAIXA_ABERTO_DEPOIS)
  })
})

describe("cron atrasado e transições", () => {
  it("vencido há 3 dias sem cron já é limitado; o cron grava limitedSince = trialEndsAt (não a hora do cron), uma vez, com histórico", async () => {
    const l = await criarLojaComercial("cron", (a) => ({ trialEndsAt: new Date(a.getTime() - 72 * H) }))
    const fim = (await db.subscription.findUniqueOrThrow({ where: { organizationId: l.org } })).trialEndsAt!
    expect(await codigoDe(db.$transaction((tx) => assertEscritaPermitida(asTx(tx), l.storeId, { tipo: "operacional", acao: "x" })))).toBe("ASSINATURA_MODO_LIMITADO")
    const [a, b] = await Promise.all([materializarTransicoes(db), materializarTransicoes(db2)])
    expect(a.expirados + b.expirados).toBeGreaterThanOrEqual(1)
    const sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: l.org } })
    expect(sub.status).toBe("trial_expired")
    expect(sub.limitedSince?.toISOString()).toBe(fim.toISOString())
    const hist = await db.subscriptionHistory.findMany({ where: { subscriptionId: sub.id, motivo: "teste_vencido_materializado" } })
    expect(hist).toHaveLength(1)
    await materializarTransicoes(db)
    expect(await db.subscriptionHistory.count({ where: { subscriptionId: sub.id, motivo: "teste_vencido_materializado" } })).toBe(1)
  })
})

describe("operações da plataforma", () => {
  it("suspensão prevalece sobre cortesia; reativar; extensão com teto de 30 dias; extensão limpa limitedSince", async () => {
    const l = await criarLojaComercial("admin", (a) => ({ trialEndsAt: new Date(a.getTime() - H), cortesiaAte: new Date(a.getTime() + 48 * H) }))
    // Cortesia vigente → pleno.
    await db.$transaction((tx) => assertEscritaPermitida(asTx(tx), l.storeId, { tipo: "abrir_caixa" }))
    await db.$transaction((tx) => suspenderAssinatura(tx, l.org, "bloqueado", ADMIN_PLATAFORMA))
    expect(await codigoDe(db.$transaction((tx) => assertEscritaPermitida(asTx(tx), l.storeId, { tipo: "abrir_caixa" })))).toBe(CODIGO_CAIXA_NOVO_BLOQUEADO)
    expect(await codigoDe(db.$transaction((tx) => concederCortesia(tx, l.org, new Date(Date.now() + 99 * H), ADMIN_PLATAFORMA)))).toBe("SUSPENSA")
    expect(await codigoDe(db.$transaction((tx) => estenderTeste(tx, l.org, 3, ADMIN_PLATAFORMA)))).toBe("SUSPENSA")
    await db.$transaction((tx) => reativarAssinatura(tx, l.org, ADMIN_PLATAFORMA))
    expect(await codigoDe(db.$transaction((tx) => estenderTeste(tx, l.org, 30, ADMIN_PLATAFORMA)))).toBe("TETO_TESTE")
    await db.$transaction((tx) => estenderTeste(tx, l.org, 7, ADMIN_PLATAFORMA))
    const sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: l.org } })
    expect(sub).toMatchObject({ status: "trialing", limitedSince: null })
    expect(await db.platformAuditLog.count({ where: { organizationId: l.org } })).toBe(3)
    expect(await db.subscriptionHistory.count({ where: { subscriptionId: sub.id } })).toBe(3)
  })

  it("revogar cortesia: o limite conta do fim da cortesia (a janela do caixa recomeça)", async () => {
    const l = await criarLojaComercial("revoga", (a) => ({ status: "trial_expired", trialStartedAt: new Date(a.getTime() - 17 * 24 * H), trialEndsAt: new Date(a.getTime() - 10 * 24 * H), limitedSince: new Date(a.getTime() - 10 * 24 * H), cortesiaAte: new Date(a.getTime() + 24 * H) }))
    const s = await sessao(l.storeId, new Date(Date.now() - H))
    await db.$transaction((tx) => revogarCortesia(tx, l.org, ADMIN_PLATAFORMA))
    // Sessão aberta durante a cortesia (antes do fim dela) ainda vende dentro de 24 h.
    expect((await gravarVenda(l.storeId, venda(l.storeId, l.produtoId, s.id))).replayed).toBe(false)
  })

  it("P2-01: suspender e reativar com a janela já encerrada NÃO reabrem o caixa antigo (limitedSince nunca anda para frente)", async () => {
    const l = await criarLojaComercial("naoreabre", (a) => ({ status: "trial_expired", trialStartedAt: new Date(a.getTime() - 9 * 24 * H), trialEndsAt: new Date(a.getTime() - 30 * H), limitedSince: new Date(a.getTime() - 30 * H) }))
    const s = await sessao(l.storeId, new Date(l.agora.getTime() - 31 * H))
    const limiteAntes = (await db.subscription.findUniqueOrThrow({ where: { organizationId: l.org } })).limitedSince!.toISOString()
    expect(await codigoDe(gravarVenda(l.storeId, venda(l.storeId, l.produtoId, s.id)))).toBe(CODIGO_JANELA_ENCERRADA)
    await db.$transaction((tx) => suspenderAssinatura(tx, l.org, "limitado", ADMIN_PLATAFORMA))
    expect((await db.subscription.findUniqueOrThrow({ where: { organizationId: l.org } })).limitedSince!.toISOString()).toBe(limiteAntes)
    expect(await codigoDe(gravarVenda(l.storeId, venda(l.storeId, l.produtoId, s.id)))).toBe(CODIGO_JANELA_ENCERRADA)
    await db.$transaction((tx) => reativarAssinatura(tx, l.org, ADMIN_PLATAFORMA))
    const depois = await db.subscription.findUniqueOrThrow({ where: { organizationId: l.org } })
    expect(depois.status).toBe("trial_expired")
    expect(depois.limitedSince!.toISOString()).toBe(limiteAntes)
    expect(await codigoDe(gravarVenda(l.storeId, venda(l.storeId, l.produtoId, s.id)))).toBe(CODIGO_JANELA_ENCERRADA)
  })

  it("P2-03: sessaoId de caixa FECHADO sem regularização explícita não abre a janela", async () => {
    const l = await criarLojaComercial("fechada", (a) => ({ trialEndsAt: new Date(a.getTime() - 2 * H) }))
    const s = await sessao(l.storeId, new Date(l.agora.getTime() - 3 * H), "FECHADA")
    expect(await codigoDe(gravarVenda(l.storeId, venda(l.storeId, l.produtoId, s.id), { requireCaixaSession: false }))).toBe("ASSINATURA_SEM_CAIXA_ANTERIOR")
  })

  it("isolamento entre organizações: suspender A não afeta B", async () => {
    const a = await criarLojaComercial("isoA", (x) => ({ trialEndsAt: new Date(x.getTime() + 24 * H) }))
    const b = await criarLojaComercial("isoB", (x) => ({ trialEndsAt: new Date(x.getTime() + 24 * H) }))
    await db.$transaction((tx) => suspenderAssinatura(tx, a.org, "limitado", ADMIN_PLATAFORMA))
    expect(await codigoDe(db.$transaction((tx) => assertEscritaPermitida(asTx(tx), a.storeId, { tipo: "abrir_caixa" })))).toBe(CODIGO_CAIXA_NOVO_BLOQUEADO)
    expect(await codigoDe(db.$transaction((tx) => assertEscritaPermitida(asTx(tx), b.storeId, { tipo: "abrir_caixa" })))).toBeNull()
  })
})

describe("limite de 2 usuários por loja", () => {
  const criarUsuario = (tx: Prisma.TransactionClient, nome: string, lojas: string[], p: Record<string, unknown> = {}) =>
    tx.adminUser.create({ data: { name: nome, email: `${nome}-${sufixo}@teste.invalid`, password: "x", role: "OPERADOR", accessScope: "STORE", lojaId: lojas[0], adminUserStores: { create: lojas.map((storeId) => ({ storeId })) }, ...p }, select: { id: true } })

  it("ADMIN + funcionário = 2; o 3º é recusado; desativado e plataforma não contam; reativação acima do limite é recusada", async () => {
    const l = await criarLojaComercial("vagas", (a) => ({ trialEndsAt: new Date(a.getTime() + 24 * H) }))
    await db.$transaction(async (tx) => { await assertVagaUsuario(tx, [l.storeId]); await criarUsuario(tx, "dono", [l.storeId], { role: "ADMIN" }) })
    const func = await db.$transaction(async (tx) => { await assertVagaUsuario(tx, [l.storeId]); return criarUsuario(tx, "func", [l.storeId]) })
    expect(await contarUsuariosDaLoja(db, l.storeId)).toBe(2)
    expect(await codigoDe(db.$transaction((tx) => assertVagaUsuario(tx, [l.storeId])))).toBe(CODIGO_LIMITE_USUARIOS)
    // plataforma e desativado não contam
    await db.adminUser.create({ data: { name: "plat", email: `plat-${sufixo}@teste.invalid`, password: "x", role: "SUPER_ADMIN", accessScope: "PLATFORM", adminUserStores: { create: [{ storeId: l.storeId }] } } })
    await db.adminUser.update({ where: { id: func.id }, data: { active: false } })
    expect(await contarUsuariosDaLoja(db, l.storeId)).toBe(1)
    const terceiro = await db.$transaction(async (tx) => { await assertVagaUsuario(tx, [l.storeId]); return criarUsuario(tx, "terceiro", [l.storeId]) })
    expect(terceiro.id).toBeTruthy()
    // Reativar o funcionário agora estouraria (2 ativos): recusado.
    expect(await codigoDe(db.$transaction((tx) => assertVagaUsuario(tx, [l.storeId], { adminUserId: func.id })))).toBe(CODIGO_LIMITE_USUARIOS)
    // Alterar um usuário que JÁ ocupa vaga (ele mesmo não conta duas vezes): permitido.
    await db.$transaction((tx) => assertVagaUsuario(tx, [l.storeId], { adminUserId: terceiro.id }).then(() => undefined).catch((e) => { if (ehRecusaPorAssinatura(e)) throw e }))
  })

  it("concorrência na última vaga: duas criações simultâneas → exatamente uma", async () => {
    const l = await criarLojaComercial("ultima", (a) => ({ trialEndsAt: new Date(a.getTime() + 24 * H) }))
    await db.$transaction(async (tx) => { await assertVagaUsuario(tx, [l.storeId]); await criarUsuario(tx, "u1", [l.storeId], { role: "ADMIN" }) })
    const tentar = (c: PrismaClient, nome: string) =>
      c.$transaction(async (tx) => {
        await assertVagaUsuario(tx, [l.storeId])
        await new Promise((r) => setTimeout(r, 200))
        return criarUsuario(tx, nome, [l.storeId])
      })
    const r = await Promise.allSettled([tentar(db, "c1"), tentar(db2, "c2")])
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1)
    const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult
    expect(ehRecusaPorAssinatura(recusa.reason) && recusa.reason.codigo).toBe(CODIGO_LIMITE_USUARIOS)
    expect(await contarUsuariosDaLoja(db, l.storeId)).toBe(2)
  })

  it("multiloja: ocupa vaga em CADA loja; travas em ordem determinística (sem deadlock em ordens cruzadas)", async () => {
    const a = await criarLojaComercial("mlA", (x) => ({ trialEndsAt: new Date(x.getTime() + 24 * H) }))
    const b = await criarLojaComercial("mlB", (x) => ({ trialEndsAt: new Date(x.getTime() + 24 * H) }))
    const r = await Promise.allSettled([
      db.$transaction(async (tx) => { await assertVagaUsuario(tx, [a.storeId, b.storeId]); await new Promise((x) => setTimeout(x, 150)); return criarUsuario(tx, "mAB", [a.storeId, b.storeId]) }),
      db2.$transaction(async (tx) => { await assertVagaUsuario(tx, [b.storeId, a.storeId]); await new Promise((x) => setTimeout(x, 150)); return criarUsuario(tx, "mBA", [b.storeId, a.storeId]) }),
    ])
    expect(r.every((x) => x.status === "fulfilled")).toBe(true)
    expect(await contarUsuariosDaLoja(db, a.storeId)).toBe(2)
    expect(await contarUsuariosDaLoja(db, b.storeId)).toBe(2)
  })

  it("acima do limite preexistente: nada é desativado; só a próxima criação é recusada", async () => {
    const l = await criarLojaComercial("acima", (a) => ({ trialEndsAt: new Date(a.getTime() + 24 * H) }))
    for (const n of ["x1", "x2", "x3"]) await db.$transaction((tx) => criarUsuario(tx, n, [l.storeId]))
    expect(await codigoDe(db.$transaction((tx) => assertVagaUsuario(tx, [l.storeId])))).toBe(CODIGO_LIMITE_USUARIOS)
    expect(await db.adminUser.count({ where: { lojaId: l.storeId, active: true } })).toBe(3)
  })

  it("modo limitado: criar usuário é recusado com o motivo da assinatura", async () => {
    const l = await criarLojaComercial("vagalim", (a) => ({ trialEndsAt: new Date(a.getTime() - H) }))
    expect(await codigoDe(db.$transaction((tx) => assertVagaUsuario(tx, [l.storeId])))).toBe("ASSINATURA_MODO_LIMITADO")
  })
})

describe("provisionamento assistido comercial", () => {
  it("cria Organization + loja + ADMIN + assinatura em teste + TrialGrant + histórico + auditoria; alias do mesmo email não ganha 2º teste", async () => {
    const r = await db.$transaction((tx) => provisionarComercialAssistido(tx, {
      storeName: "Loja Assistida", name: "Dona", email: `dona.${sufixo}+a@gmail.com`, whatsapp: `119${String(Date.now()).slice(-8)}`, branch: "comercio", passwordHash: "hash-qa",
    }, { por: "plataforma-qa" }))
    expect(r.status).toBe("trialing")
    const loja = await db.store.findUniqueOrThrow({ where: { id: r.storeId }, select: { organizationId: true, moduleAccess: true } })
    expect(loja.organizationId).toBe(r.organizationId)
    expect((loja.moduleAccess as { modules: string[] }).modules).toEqual([...PLANO_VENDAS_E_ESTOQUE.modulos])
    expect(await db.trialGrant.count({ where: { organizationId: r.organizationId } })).toBe(1)
    expect(await db.organizationMember.count({ where: { organizationId: r.organizationId, papel: "OWNER" } })).toBe(1)
    expect(await db.platformAuditLog.count({ where: { organizationId: r.organizationId, acao: "organizacao.criar" } })).toBe(1)
    const sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: r.organizationId } })
    expect(sub.trialEndsAt!.getTime() - sub.trialStartedAt!.getTime()).toBe(7 * 24 * H)
    expect(sub.precoContratadoCentavos).toBe(6990)
    expect(sub.limiteUsuariosPorLoja).toBe(2)

    const alias = await db.$transaction((tx) => provisionarComercialAssistido(tx, {
      storeName: "Loja Alias", name: "Dona", email: `do.na.${sufixo}+outra@gmail.com`.replace(`do.na.${sufixo}`, `dona.${sufixo}`), whatsapp: `118${String(Date.now()).slice(-8)}`, branch: "comercio", passwordHash: "hash-qa",
    }, { por: "plataforma-qa" }))
    expect(alias.status).toBe("trial_expired")
    // Titular criado mesmo sem teste (para consultar e contratar); mais ninguém entra em modo limitado.
    expect(await contarUsuariosDaLoja(db, alias.storeId)).toBe(1)
    expect(await codigoDe(db.$transaction((tx) => assertVagaUsuario(tx, [alias.storeId])))).toBe("ASSINATURA_MODO_LIMITADO")
    expect(await db.trialGrant.count({ where: { organizationId: alias.organizationId } })).toBe(0)
  })
})
