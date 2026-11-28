// @vitest-environment node
//
// OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 — cadastro rápido durante a venda (`sales.quickDeviceRegistration`)
// em PostgreSQL REAL e descartável: serviço real + motor canônico de venda real.
// Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Prepare com scripts/aparelhos/prepare-pg.mjs.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"

function exigirBancoLocal(): string {
  const url = (process.env.APARELHOS_TEST_DATABASE_URL ?? "").trim()
  if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina APARELHOS_TEST_DATABASE_URL (PostgreSQL descartável preparado).")
  if (!["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
  for (const k of ["DATABASE_URL", "DIRECT_URL"]) {
    if ((process.env[k] ?? "").trim() !== url) throw new Error(`BLOQUEIO_EXPLICITO_PG: ${k} deve ser igual a APARELHOS_TEST_DATABASE_URL.`)
  }
  return url
}

const db = new PrismaClient({ datasourceUrl: exigirBancoLocal() })

import * as apa from "@/lib/aparelhos/service"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"
import { cadastrarEVenderAgora } from "@/lib/comercial/cadastro-rapido"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"

type Db = Parameters<typeof apa.listarAparelhos>[2]
const D = db as unknown as Db
const sufixo = Date.now().toString(36)
const LOJA_A = `loja-cr-a-${sufixo}`
const LOJA_B = `loja-cr-b-${sufixo}`
let imeiSeq = 400000
const imei = () => { const body = `3567893${String(imeiSeq++).padStart(7, "0")}`; return body + String(luhnCheckDigit(body)) }
let opSeq = 0
const op = () => `cad_${sufixo}_${++opSeq}_qa`
let modeloSeq = 0
/** Modelo único por cenário: o produto do modelo (e o saldo) não é compartilhado entre testes. */
const modelo = () => `Galaxy QA ${sufixo} ${++modeloSeq}`

const ctx = (storeId: string, role: string, actorId = `${role}-1`): apa.AparelhoCtx => ({ storeId, actorId, actorLabel: `QA ${role}`, perms: aparelhoPermissionsForRole(role) })
const ADMIN_A = ctx(LOJA_A, "ADMIN", "dono-a")
const GERENTE_A = ctx(LOJA_A, "GERENTE", "gerente-a")
const VENDEDOR_A = ctx(LOJA_A, "VENDEDOR", "vendedor-a")
const GERENTE_B = ctx(LOJA_B, "GERENTE", "gerente-b")
const SEM_IMPLANTACAO = { implantacaoAtiva: false }

let clienteA = ""
let sessaoA = ""

function ok<T extends { ok: boolean }>(r: T | apa.Fail): T {
  if (!r.ok) throw new Error(`esperava ok, veio ${(r as apa.Fail).code}: ${(r as apa.Fail).message}`)
  return r as T
}

const corpo = (extra: Record<string, unknown> = {}, aparelho: Record<string, unknown> = {}) => ({
  operationId: op(),
  reservaToken: `tok-${sufixo}-${opSeq}-venda`,
  aparelho: { marca: "Samsung", modelo: modelo(), armazenamento: "128 GB", cor: "Preto", condicao: "seminovo", imei1: imei(), precoVenda: 1500, garantiaContratualDias: 0, ...aparelho },
  conferencia: { resultado: "sem_restricao", fonte: "Consulta manual QA (portal oficial)" },
  ...extra,
})

const cadastrar = (c: apa.AparelhoCtx, body: unknown) => cadastrarEVenderAgora(c, body, SEM_IMPLANTACAO, D)

beforeAll(async () => {
  for (const id of [LOJA_A, LOJA_B]) {
    await db.store.create({ data: { id, name: `Loja QA ${id}`, cnpj: "00.000.000/0001-00", moduleAccess: Prisma.DbNull } })
    await db.storeSettings.create({ data: { storeId: id, printerConfig: { capabilities: { version: 1, overrides: { "catalog.serializedDevices": true, "sales.quickDeviceRegistration": true } } } } })
  }
  clienteA = (await db.cliente.create({ data: { storeId: LOJA_A, name: "Cliente QA", document: "12345678909" } })).id
  sessaoA = (await db.sessaoCaixa.create({ data: { storeId: LOJA_A, operador: "Caixa QA" } })).id
}, 60_000)

afterAll(async () => { await db.$disconnect() })

describe("cadastro rápido durante a venda", () => {
  it("gerente cadastra, libera, reserva e vende na mesma venda pelo motor real", async () => {
    const body = corpo({ custoStatus: "conhecido" }, { custoAquisicao: 900 })
    const r = ok(await cadastrar(GERENTE_A, body))
    expect(r).toMatchObject({ replay: false, reservaToken: body.reservaToken, destinoSeAbandonar: "estoque_disponivel" })
    const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelho.id } })
    expect(unit).toMatchObject({ status: "reservado", propriedade: "loja", origem: "cadastro_manual", restricaoStatus: "conferido_sem_restricao", custoAquisicao: 900, reservaToken: body.reservaToken })
    expect(r.produtoId).toBe(unit.produtoId)
    expect((await db.produto.findUniqueOrThrow({ where: { id: unit.produtoId } })).stock).toBe(1)
    // P3: o evento ORIGINAL de criação fica intacto (sem chave, sem dados acrescentados depois);
    // a chave da operação está num evento ADICIONAL `cadastro_rapido` (append-only).
    const criacao = await db.aparelhoEvento.findFirstOrThrow({ where: { storeId: LOJA_A, aparelhoId: unit.id, tipo: "cadastro" } })
    expect(criacao.idempotencyKey).toBeNull()
    expect((criacao.dados as Record<string, unknown>).cadastroRapido).toBeUndefined()
    const chaveada = await db.aparelhoEvento.findUniqueOrThrow({ where: { storeId_idempotencyKey: { storeId: LOJA_A, idempotencyKey: `cadastro-rapido:${body.operationId}` } } })
    expect(chaveada).toMatchObject({ aparelhoId: unit.id, tipo: "cadastro_rapido" })
    expect(chaveada.createdAt.getTime()).toBeGreaterThanOrEqual(criacao.createdAt.getTime())
    const criacaoAntes = JSON.stringify(criacao)
    expect(await db.aparelhoEvento.count({ where: { aparelhoId: unit.id, tipo: "cadastro" } })).toBe(1)
    expect(await db.aparelhoEvento.count({ where: { aparelhoId: unit.id, tipo: { in: ["conferencia_restricao", "liberacao", "reserva"] } } })).toBe(3)

    const sale = {
      id: `VDA-CR-${sufixo}-1`, at: new Date().toISOString(), total: 1500, clienteId: clienteA, customerName: "Cliente QA", sessaoId: sessaoA,
      paymentBreakdown: { pix: 1500 },
      lines: [{ inventoryId: r.produtoId, produtoId: r.produtoId, name: "Galaxy", quantity: 1, unitPrice: 1500, lineTotal: 1500,
        deviceSale: { version: 1, aparelhoId: r.aparelho.id, contratualDias: 0, reservaToken: r.reservaToken } }],
    } as unknown as SalePayload
    const v = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, sale, "Operador QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 30_000 })
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe("vendido")
    expect(await db.aparelhoVenda.count({ where: { vendaId: v.venda.id, status: "ativa" } })).toBe(1)
    expect((await db.produto.findUniqueOrThrow({ where: { id: unit.produtoId } })).stock).toBe(0)
    // Repetir a operação depois da venda não cria nada nem "desvende": recusa honesta.
    expect(await cadastrar(GERENTE_A, body)).toMatchObject({ ok: false, code: "APARELHO_JA_VENDIDO" })
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, imei1: body.aparelho.imei1 as string } })).toBe(1)
    // Venda e nova tentativa não reescreveram o evento de criação.
    expect(JSON.stringify(await db.aparelhoEvento.findUniqueOrThrow({ where: { id: criacao.id } }))).toBe(criacaoAntes)
  })

  it("nova tentativa / clique duplo com o mesmo operationId devolve a MESMA unidade; outro conteúdo = 409", async () => {
    const body = corpo()
    const [a, b] = await Promise.all([cadastrar(GERENTE_A, body), cadastrar(GERENTE_A, body)])
    const ra = ok(a), rb = ok(b)
    expect(rb.aparelho.id).toBe(ra.aparelho.id)
    expect([ra.replay, rb.replay].sort()).toEqual([false, true])
    const rc = ok(await cadastrar(GERENTE_A, body))
    expect(rc).toMatchObject({ replay: true, reservaToken: body.reservaToken })
    expect(rc.aparelho.id).toBe(ra.aparelho.id)
    // Sem token do cliente na nova tentativa: reaproveita a reserva vigente da própria operação.
    const { reservaToken: _t, ...semToken } = body
    expect(ok(await cadastrar(GERENTE_A, semToken)).reservaToken).toBe(body.reservaToken)
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, imei1: body.aparelho.imei1 as string } })).toBe(1)
    expect((await db.produto.findUniqueOrThrow({ where: { id: ra.produtoId } })).stock).toBe(1)
    expect(await cadastrar(GERENTE_A, { ...body, aparelho: { ...body.aparelho, precoVenda: 1400 } })).toMatchObject({ ok: false, code: "OPERACAO_REUTILIZADA" })
  })

  it("vendedor recebe 403 SEGREGACAO_FUNCOES e nada é gravado", async () => {
    const body = corpo()
    expect(await cadastrar(VENDEDOR_A, body)).toMatchObject({ ok: false, status: 403, code: "SEGREGACAO_FUNCOES" })
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, imei1: body.aparelho.imei1 as string } })).toBe(0)
  })

  it("venda abandonada: a unidade fica UMA vez no estoque disponível (cancelada ou vencida)", async () => {
    const body = corpo()
    const r = ok(await cadastrar(ADMIN_A, body))
    ok(await apa.cancelarReserva(GERENTE_A, r.aparelho.id, { token: body.reservaToken }, D))
    const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelho.id } })
    expect(unit.status).toBe("disponivel")
    expect((await db.produto.findUniqueOrThrow({ where: { id: unit.produtoId } })).stock).toBe(1)
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, produtoId: unit.produtoId } })).toBe(1)

    // Reserva vencida sem cancelamento: outro atendimento assume a mesma unidade, sem nova entrada.
    const body2 = corpo()
    const r2 = ok(await cadastrar(GERENTE_A, body2))
    await db.aparelhoFisico.update({ where: { id: r2.aparelho.id }, data: { reservadoAte: new Date(Date.now() - 60_000) } })
    ok(await apa.reservarAparelho(VENDEDOR_A, r2.aparelho.id, { token: "outro-atendimento-qa", minutos: 30 }, D))
    const u2 = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: r2.aparelho.id } })
    expect(u2).toMatchObject({ status: "reservado", reservaToken: "outro-atendimento-qa" })
    expect((await db.produto.findUniqueOrThrow({ where: { id: u2.produtoId } })).stock).toBe(1)
  })

  it("IMEI já cadastrado na loja é recusado sem criar segunda unidade", async () => {
    const primeiro = corpo()
    ok(await cadastrar(GERENTE_A, primeiro))
    const repetido = corpo({}, { imei1: primeiro.aparelho.imei1 })
    expect(await cadastrar(GERENTE_A, repetido)).toMatchObject({ ok: false, status: 409, code: "IMEI_DUPLICADO" })
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, imei1: primeiro.aparelho.imei1 as string } })).toBe(1)
  })

  it("política exige conferência: sem ela, CONFERENCIA_PENDENTE e nada é criado", async () => {
    const body = corpo({ conferencia: null })
    expect(await cadastrar(GERENTE_A, body)).toMatchObject({ ok: false, code: "CONFERENCIA_PENDENTE" })
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, imei1: body.aparelho.imei1 as string } })).toBe(0)
    expect(await db.aparelhoEvento.count({ where: { storeId: LOJA_A, idempotencyKey: `cadastro-rapido:${body.operationId}` } })).toBe(0)
  })

  it("custo desconhecido fica registrado no perfil comercial (nunca custo zero conhecido)", async () => {
    const r = ok(await cadastrar(GERENTE_A, corpo({ custoStatus: "desconhecido", custoJustificativa: "Aparelho anterior ao sistema, sem nota" })))
    const perfil = await db.comercialPerfilUnidade.findUniqueOrThrow({ where: { aparelhoId_storeId: { aparelhoId: r.aparelho.id, storeId: LOJA_A } } })
    expect(perfil).toMatchObject({ custoAquisicaoStatus: "desconhecido", finalidade: "revenda", etapaPreparacao: "nenhuma" })
  })

  it("isolamento entre lojas: mesmo IMEI e mesmo operationId em outra loja são outra unidade; replay não atravessa loja", async () => {
    const body = corpo()
    const ra = ok(await cadastrar(GERENTE_A, body))
    const rb = ok(await cadastrar(GERENTE_B, body))
    expect(rb.replay).toBe(false)
    expect(rb.aparelho.id).not.toBe(ra.aparelho.id)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: rb.aparelho.id } })).storeId).toBe(LOJA_B)
    expect(rb.produtoId).not.toBe(ra.produtoId)
    // A loja B não enxerga nem reserva a unidade da loja A.
    expect(await apa.cancelarReserva(GERENTE_B, ra.aparelho.id, { token: body.reservaToken }, D)).toMatchObject({ ok: false, code: "NAO_ENCONTRADO" })
  })
})
