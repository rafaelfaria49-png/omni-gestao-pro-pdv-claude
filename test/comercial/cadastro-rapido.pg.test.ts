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
import { cadastrarEVenderAgora, decidirDestinoCadastroRapido } from "@/lib/comercial/cadastro-rapido"
import type { DestinoCadastroRapido } from "@/lib/comercial/cadastro-rapido-contract"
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
const reloadUnit = (id: string) => db.aparelhoFisico.findUniqueOrThrow({ where: { id } })
const stock = async (id: string) => (await db.produto.findUniqueOrThrow({ where: { id } })).stock
const ledger = (produtoId: string, tipo: "entrada" | "saida") => db.movimentacaoEstoque.count({ where: { storeId: LOJA_A, produtoId, tipo } })
const consultar = (ctx: apa.AparelhoCtx, id: string, body: ReturnType<typeof corpo>, destino: DestinoCadastroRapido) =>
  decidirDestinoCadastroRapido(ctx, { aparelhoId: id, operationId: body.operationId, reservaToken: body.reservaToken, destino }, D)

function salePayload(r: { aparelho: { id: string }; produtoId: string; reservaToken: string }, id = op(), token = r.reservaToken): SalePayload {
  return {
    id: `VDA-CR-${id}`, at: new Date().toISOString(), total: 1500, clienteId: clienteA, customerName: "Cliente QA", sessaoId: sessaoA,
    paymentBreakdown: { pix: 1500 },
    lines: [{ inventoryId: r.produtoId, produtoId: r.produtoId, name: "Galaxy", quantity: 1, unitPrice: 1500, lineTotal: 1500,
      deviceSale: { version: 1, aparelhoId: r.aparelho.id, contratualDias: 0, cadastroRapido: true, reservaToken: token } }],
  } as unknown as SalePayload
}

const finalizar = (sale: SalePayload) =>
  db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, sale, "Operador QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 30_000 })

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
  it("gerente cadastra com reserva privada e a venda grava entrada e saída pelo motor real", async () => {
    const body = corpo({ custoStatus: "conhecido" }, { custoAquisicao: 900 })
    const r = ok(await cadastrar(GERENTE_A, body))
    expect(r).toMatchObject({ replay: false, operationId: body.operationId, reservaToken: body.reservaToken, destinoSeAbandonar: "pendente" })
    const unit = await reloadUnit(r.aparelho.id)
    expect(unit).toMatchObject({ status: "aguardando_conferencia", entradaEstoqueEm: null, propriedade: "loja", origem: "cadastro_manual", restricaoStatus: "conferido_sem_restricao", custoAquisicao: 900, reservaToken: body.reservaToken })
    expect(r.produtoId).toBe(unit.produtoId)
    expect(await stock(unit.produtoId)).toBe(0)
    expect(await ledger(unit.produtoId, "entrada")).toBe(0)
    // P3: o evento ORIGINAL de criação fica intacto (sem chave, sem dados acrescentados depois);
    // a chave da operação está num evento ADICIONAL `cadastro_rapido` (append-only).
    const criacao = await db.aparelhoEvento.findFirstOrThrow({ where: { storeId: LOJA_A, aparelhoId: unit.id, tipo: "cadastro" } })
    expect(criacao.idempotencyKey).toBeNull()
    expect((criacao.dados as Record<string, unknown>).cadastroRapido).toBeUndefined()
    const chaveada = await db.aparelhoEvento.findUniqueOrThrow({ where: { storeId_idempotencyKey: { storeId: LOJA_A, idempotencyKey: `cadastro-rapido:${body.operationId}` } } })
    expect(chaveada.dados).toHaveProperty("cadastroRapido.reservaHash")
    const detalhe = ok(await apa.detalheAparelho(GERENTE_A, unit.id, D))
    const dadosPublicos = detalhe.eventos.find((e) => e.id === chaveada.id)?.dados
    expect(dadosPublicos).toHaveProperty("cadastroRapido.destinoSeAbandonar", "pendente")
    expect(dadosPublicos).not.toHaveProperty("cadastroRapido.reservaHash")
    expect(dadosPublicos).not.toHaveProperty("cadastroRapido.payloadHash")
    expect(chaveada).toMatchObject({ aparelhoId: unit.id, tipo: "cadastro_rapido" })
    expect(chaveada.createdAt.getTime()).toBeGreaterThanOrEqual(criacao.createdAt.getTime())
    const criacaoAntes = JSON.stringify(criacao)
    expect(await db.aparelhoEvento.count({ where: { aparelhoId: unit.id, tipo: "cadastro" } })).toBe(1)
    expect(await db.aparelhoEvento.count({ where: { aparelhoId: unit.id, tipo: { in: ["conferencia_restricao", "liberacao", "reserva"] } } })).toBe(1)

    const sale = salePayload(r)
    const v = await finalizar(sale)
    expect(await reloadUnit(unit.id)).toMatchObject({ status: "vendido", entradaEstoqueEm: expect.any(Date), reservaToken: null, reservadoAte: null })
    expect(await db.aparelhoVenda.count({ where: { vendaId: v.venda.id, status: "ativa" } })).toBe(1)
    expect((await finalizar(sale)).replayed).toBe(true)
    expect(await stock(unit.produtoId)).toBe(0)
    expect(await ledger(unit.produtoId, "entrada")).toBe(1)
    expect(await ledger(unit.produtoId, "saida")).toBe(1)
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
    expect(await stock(ra.produtoId)).toBe(0)
    expect(await cadastrar(GERENTE_A, { ...body, reservaToken: "tok-de-outra-venda" })).toMatchObject({ ok: false, code: "APARELHO_RESERVADO" })
    expect(await cadastrar(GERENTE_A, { ...body, aparelho: { ...body.aparelho, precoVenda: 1400 } })).toMatchObject({ ok: false, code: "OPERACAO_REUTILIZADA" })
  })

  it("vendedor recebe 403 SEGREGACAO_FUNCOES e nada é gravado", async () => {
    const body = corpo()
    expect(await cadastrar(VENDEDOR_A, body)).toMatchObject({ ok: false, status: 403, code: "SEGREGACAO_FUNCOES" })
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, imei1: body.aparelho.imei1 as string } })).toBe(0)
  })

  it("salva como pendente, encerra só a reserva privada e preserva IMEI sem saldo", async () => {
    const body = corpo()
    const r = ok(await cadastrar(ADMIN_A, body))
    expect(await consultar(ADMIN_A, r.aparelho.id, body, "pendente")).toMatchObject({ ok: true, replay: false })
    expect(await consultar(ADMIN_A, r.aparelho.id, body, "pendente")).toMatchObject({ ok: true, replay: true })
    expect(await consultar(ADMIN_A, r.aparelho.id, body, "estoque")).toMatchObject({ ok: false, code: "CADASTRO_RAPIDO_ENCERRADO" })
    expect(await reloadUnit(r.aparelho.id)).toMatchObject({ status: "aguardando_conferencia", imei1: body.aparelho.imei1, reservaToken: null, reservadoAte: null })
    expect(await stock(r.produtoId)).toBe(0)
    expect(await ledger(r.produtoId, "entrada")).toBe(0)
    expect(await cadastrar(ADMIN_A, body)).toMatchObject({ ok: false, code: "CADASTRO_RAPIDO_ENCERRADO" })
    await expect(finalizar(salePayload(r))).rejects.toMatchObject({ deviceCode: "CADASTRO_RAPIDO_RESERVA_INVALIDA" })
  })

  it("fechamento e expiração mantêm pendente até liberação autorizada pela ficha", async () => {
    const body = corpo()
    const r = ok(await cadastrar(GERENTE_A, body))
    await expect(finalizar(salePayload(r, op(), "outro-atendimento-qa"))).rejects.toMatchObject({ deviceCode: "CADASTRO_RAPIDO_RESERVA_INVALIDA" })
    const vendaveis = ok(await apa.listarAparelhos(GERENTE_A, { somenteVendaveis: true, q: String(body.aparelho.imei1) }, D))
    expect(vendaveis.itens).toHaveLength(0)
    await db.aparelhoFisico.update({ where: { id: r.aparelho.id }, data: { reservadoAte: new Date(Date.now() - 60_000) } })
    expect(await apa.reservarAparelho(VENDEDOR_A, r.aparelho.id, { token: "outro-atendimento-qa", minutos: 30 }, D)).toMatchObject({ ok: false, code: "APARELHO_INDISPONIVEL" })
    await expect(finalizar(salePayload(r))).rejects.toMatchObject({ deviceCode: "CADASTRO_RAPIDO_RESERVA_INVALIDA" })
    expect(await cadastrar(GERENTE_A, body)).toMatchObject({ ok: false, code: "CADASTRO_RAPIDO_EXPIRADO" })
    expect(await reloadUnit(r.aparelho.id)).toMatchObject({ status: "aguardando_conferencia", entradaEstoqueEm: null })
    expect(await stock(r.produtoId)).toBe(0)
    expect(await apa.liberarParaVenda(VENDEDOR_A, r.aparelho.id, D)).toMatchObject({ ok: false, status: 403 })
    expect(await apa.liberarParaVenda(ADMIN_A, r.aparelho.id, D)).toMatchObject({ ok: true, aparelho: { status: "disponivel" } })
    expect(await stock(r.produtoId)).toBe(1)
    await expect(finalizar(salePayload(r))).rejects.toMatchObject({ deviceCode: "CADASTRO_RAPIDO_RESERVA_INVALIDA" })
  })

  it("liberação explícita concorrente aplica uma única entrada e nenhum efeito financeiro", async () => {
    const antes = await db.movimentacaoFinanceira.count({ where: { storeId: LOJA_A } })
    const body = corpo()
    const r = ok(await cadastrar(GERENTE_A, body))
    expect(await consultar(VENDEDOR_A, r.aparelho.id, body, "estoque")).toMatchObject({ ok: false, status: 403 })
    expect(await consultar(GERENTE_B, r.aparelho.id, body, "estoque")).toMatchObject({ ok: false, status: 404 })
    const escolhas = await Promise.all([
      consultar(GERENTE_A, r.aparelho.id, body, "estoque"),
      consultar(GERENTE_A, r.aparelho.id, body, "estoque"),
    ])
    expect(escolhas.map((escolha) => ok(escolha).replay).sort()).toEqual([false, true])
    expect(await reloadUnit(r.aparelho.id)).toMatchObject({ status: "disponivel", reservaToken: null, reservadoAte: null })
    expect(await stock(r.produtoId)).toBe(1)
    expect(await ledger(r.produtoId, "entrada")).toBe(1)
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA_A } })).toBe(antes)
  })

  it("cancelamento auditado por série mantém identidade e histórico sem estoque", async () => {
    const serial = `SER-${sufixo.toUpperCase()}-CR`
    const body = corpo({}, { imei1: "", serial })
    const r = ok(await cadastrar(GERENTE_A, body))
    expect(await consultar(GERENTE_A, r.aparelho.id, body, "cancelar")).toMatchObject({ ok: true, replay: false })
    expect(await consultar(GERENTE_A, r.aparelho.id, body, "cancelar")).toMatchObject({ ok: true, replay: true })
    expect(await reloadUnit(r.aparelho.id)).toMatchObject({ status: "baixado", serial, reservaToken: null, entradaEstoqueEm: null })
    expect(await db.aparelhoEvento.findFirst({ where: { storeId: LOJA_A, aparelhoId: r.aparelho.id, tipo: "cadastro_rapido_destino" } })).toMatchObject({
      operador: GERENTE_A.actorLabel, deStatus: "aguardando_conferencia", paraStatus: "baixado", dados: { destino: "cancelar" },
    })
    expect(await ledger(r.produtoId, "entrada")).toBe(0)
    expect(await cadastrar(GERENTE_A, corpo({}, { imei1: "", serial }))).toMatchObject({ ok: false, code: "IMEI_DUPLICADO" })
  })

  it("falha após a saída desfaz vínculo, entrada e saída; outra tentativa conclui", async () => {
    const r = ok(await cadastrar(GERENTE_A, corpo()))
    const sale = salePayload(r)
    await expect(db.$transaction(async (tx) => {
      await upsertVendaInTransaction(tx, LOJA_A, sale, "Operador QA", { enforceStock: true, requireCaixaSession: true })
      expect(await tx.movimentacaoEstoque.count({ where: { storeId: LOJA_A, produtoId: r.produtoId } })).toBe(2)
      throw new Error("falha antes de confirmar")
    }, { timeout: 30_000 })).rejects.toThrow("falha antes de confirmar")
    expect(await reloadUnit(r.aparelho.id)).toMatchObject({ status: "aguardando_conferencia", reservaToken: r.reservaToken })
    expect(await db.aparelhoVenda.count({ where: { storeId: LOJA_A, aparelhoId: r.aparelho.id } })).toBe(0)
    expect(await ledger(r.produtoId, "entrada")).toBe(0)
    expect(await ledger(r.produtoId, "saida")).toBe(0)
    await finalizar(sale)
    expect(await reloadUnit(r.aparelho.id)).toMatchObject({ status: "vendido" })
  })

  it("venda e liberação concorrentes têm um vencedor, uma entrada e identidade única", async () => {
    const body = corpo()
    const r = ok(await cadastrar(GERENTE_A, body))
    const [venda, escolha] = await Promise.allSettled([finalizar(salePayload(r)), consultar(GERENTE_A, r.aparelho.id, body, "estoque")])
    if (escolha.status === "rejected") throw escolha.reason
    const vendida = venda.status === "fulfilled"
    expect(escolha.value.ok).toBe(!vendida)
    expect(await reloadUnit(r.aparelho.id)).toMatchObject({ status: vendida ? "vendido" : "disponivel", imei1: body.aparelho.imei1 })
    expect(await ledger(r.produtoId, "entrada")).toBe(1)
    expect(await ledger(r.produtoId, "saida")).toBe(vendida ? 1 : 0)
    expect(await stock(r.produtoId)).toBe(vendida ? 0 : 1)
  })

  it("reserva comum continua vendável e reassumível depois da expiração", async () => {
    const body = corpo()
    const r = ok(await apa.cadastrarAparelho(ADMIN_A, { ...body.aparelho, condicao: "novo_lacrado", liberarParaVenda: true }, D))
    const unit = await reloadUnit(r.aparelho.id)
    ok(await apa.reservarAparelho(VENDEDOR_A, unit.id, { token: "reserva-original", minutos: 30 }, D))
    await db.aparelhoFisico.update({ where: { id: unit.id }, data: { reservadoAte: new Date(Date.now() - 60_000) } })
    ok(await apa.reservarAparelho(VENDEDOR_A, unit.id, { token: "novo-atendimento", minutos: 30 }, D))
    expect(await reloadUnit(unit.id)).toMatchObject({ status: "reservado", reservaToken: "novo-atendimento" })
    expect(await stock(unit.produtoId)).toBe(1)
    expect(await ledger(unit.produtoId, "entrada")).toBe(1)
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
