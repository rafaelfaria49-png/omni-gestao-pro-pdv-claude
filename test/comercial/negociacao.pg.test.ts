// @vitest-environment node
//
// OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-06 — usado como parte do pagamento, PostgreSQL REAL.
// Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Preparo: scripts/aparelhos/prepare-pg.mjs.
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
import { negociarUsadoComoPagamento } from "@/lib/comercial/negociacao/service"

type Db = Parameters<typeof apa.listarAparelhos>[2]
const D = db as unknown as Db
const sufixo = Date.now().toString(36)
const LOJA = `loja-neg-${sufixo}`
const LOJA_B = `loja-neg-b-${sufixo}`
let imeiSeq = 300000
const imei = () => { const body = `3567893${String(imeiSeq++).padStart(7, "0")}`; return body + String(luhnCheckDigit(body)) }
let opSeq = 0
const op = () => `neg_${sufixo}_${++opSeq}_qa`
const ctx = (storeId: string, role: string, actorId = `${role}-1`): apa.AparelhoCtx => ({ storeId, actorId, actorLabel: `QA ${role}`, perms: aparelhoPermissionsForRole(role) })
const ADMIN = ctx(LOJA, "ADMIN", "dono")
const GERENTE = ctx(LOJA, "GERENTE", "gerente")
let clienteId = ""
let sessaoId = ""

function ok<T extends { ok: boolean }>(r: T | apa.Fail): T {
  if (!r.ok) throw new Error(`esperava ok, veio ${(r as apa.Fail).code}: ${(r as apa.Fail).message}`)
  return r as T
}

async function iphone13Liberado(preco = 2500) {
  const r = ok(await apa.cadastrarAparelho(ADMIN, {
    marca: "Apple", modelo: "iPhone 13", armazenamento: "128 GB", condicao: "seminovo", imei1: imei(),
    custoAquisicao: 1800, despesas: 0, precoVenda: preco, checklist: { liga: "PASS" },
  }, D))
  ok(await apa.registrarConferenciaRestricao(ADMIN, r.aparelho.id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
  ok(await apa.liberarParaVenda(ADMIN, r.aparelho.id, D))
  return db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelho.id } })
}

function corpo(unit: { id: string; produtoId: string }, opts: { valorUsado: number; total?: number; pagamentos: Record<string, number>; usadoImei?: string; diferenca?: "credito_loja" | "conta_pagar"; operationId?: string }) {
  const total = opts.total ?? 2500
  return {
    operationId: opts.operationId ?? op(), clienteId, valorUsadoCentavos: opts.valorUsado * 100, diferencaAFavorDoCliente: opts.diferenca ?? "credito_loja",
    aparelho: { marca: "Apple", modelo: "iPhone 11", armazenamento: "64 GB", condicao: "usado", imei1: opts.usadoImei ?? imei(), checklist: { liga: "PASS", tela: "FAIL" }, observacoes: "Tela riscada" },
    venda: {
      at: new Date().toISOString(), total, sessaoId, paymentBreakdown: opts.pagamentos,
      lines: [{ inventoryId: unit.produtoId, produtoId: unit.produtoId, name: "iPhone 13", quantity: 1, unitPrice: total, lineTotal: total, deviceSale: { version: 1, aparelhoId: unit.id, contratualDias: 90 } }],
    },
  }
}

beforeAll(async () => {
  for (const [i, id] of [LOJA, LOJA_B].entries()) {
    // Numeração V2 (writer canônico) exige o código de numeração da loja.
    await db.store.create({ data: { id, name: `Loja QA ${id}`, cnpj: "00.000.000/0001-00", moduleAccess: Prisma.DbNull, codigoNumeracaoVenda: `N${i}${sufixo.slice(-3).toUpperCase()}` } })
    await db.storeSettings.create({ data: { storeId: id, printerConfig: { capabilities: { version: 1, overrides: { "catalog.serializedDevices": true, "sales.tradeIn": true } } } } })
  }
  clienteId = (await db.cliente.create({ data: { storeId: LOJA, name: "Cliente Negocia", document: "529.982.247-25" } })).id
  sessaoId = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "Caixa QA" } })).id
}, 60_000)

afterAll(async () => { await db.$disconnect() })

describe("VC-06 — usado como parte do pagamento (cenários 24, 25, 33, 35, 38)", () => {
  it("iPhone 13 R$ 2.500 com iPhone 11 R$ 1.000: venda integral, aquisição formal e só R$ 1.500 no caixa", async () => {
    const u13 = await iphone13Liberado()
    const body = corpo(u13, { valorUsado: 1000, pagamentos: { pix: 1500 } })
    const r = ok(await negociarUsadoComoPagamento(ADMIN, body, db))
    const venda = await db.venda.findUniqueOrThrow({ where: { id: r.venda!.id } })
    expect(venda.total).toBe(2500)
    expect((venda.payload as { paymentBreakdown?: Record<string, number> }).paymentBreakdown).toMatchObject({ pix: 1500, creditoVale: 1000 })
    expect(await db.movimentacaoFinanceira.aggregate({ where: { storeId: LOJA, referenciaId: venda.pedidoId }, _sum: { valor: true } })).toMatchObject({ _sum: { valor: 1500 } })
    const usado = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelhoId } })
    expect(usado).toMatchObject({ status: "em_avaliacao", propriedade: "loja", origem: "negociacao", custoAquisicao: 1000 })
    const aq = await db.aparelhoAquisicao.findUniqueOrThrow({ where: { id: usado.aquisicaoId! } })
    expect(aq).toMatchObject({ tipo: "negociacao", status: "confirmada", valorTotal: 1000, vendedorDocMascarado: expect.stringContaining("***") })
    const credito = await db.clienteCredito.findFirstOrThrow({ where: { storeId: LOJA, vendaOrigemId: `negociacao:${aq.protocolo}` } })
    expect(credito.saldoAtual).toBe(0)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: u13.id } })).status).toBe("vendido")
    expect(await db.aparelhoVenda.count({ where: { vendaId: venda.id, status: "ativa" } })).toBe(1)
    // Usado não entra no estoque vendável (Produto.stock do modelo do iPhone 11 = 0).
    expect((await db.produto.findUniqueOrThrow({ where: { id: usado.produtoId } })).stock).toBe(0)
    // Reenvio após o COMMIT: mesma negociação, nada duplicado.
    const again = ok(await negociarUsadoComoPagamento(ADMIN, body, db))
    expect(again.replay).toBe(true)
    expect(await db.aparelhoAquisicao.count({ where: { storeId: LOJA, tipo: "negociacao", clienteId } })).toBe(1)
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA, referenciaId: venda.pedidoId } })).toBe(1)
  })

  it("mesmo aparelho usado em duas negociações é recusado; falha no meio não deixa aquisição nem crédito", async () => {
    const usadoImei = imei()
    const a = await iphone13Liberado()
    ok(await negociarUsadoComoPagamento(ADMIN, corpo(a, { valorUsado: 900, pagamentos: { pix: 1600 }, usadoImei }), db))
    const b = await iphone13Liberado()
    const antes = await db.clienteCredito.count({ where: { storeId: LOJA } })
    expect(await negociarUsadoComoPagamento(ADMIN, corpo(b, { valorUsado: 900, pagamentos: { pix: 1600 }, usadoImei }), db)).toMatchObject({ ok: false, code: "IMEI_DUPLICADO" })
    expect(await db.clienteCredito.count({ where: { storeId: LOJA } })).toBe(antes)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("disponivel")
    // Falha entre etapas (unidade à venda já vendida): a transação inteira reverte.
    const c = await iphone13Liberado()
    await db.aparelhoFisico.update({ where: { id: c.id }, data: { status: "vendido" } })
    const aqAntes = await db.aparelhoAquisicao.count({ where: { storeId: LOJA } })
    await expect(negociarUsadoComoPagamento(ADMIN, corpo(c, { valorUsado: 500, pagamentos: { pix: 2000 } }), db)).rejects.toThrow()
    expect(await db.aparelhoAquisicao.count({ where: { storeId: LOJA } })).toBe(aqAntes)
  })

  it("diferença a favor do cliente: Contas a Pagar pendente (sem saída de caixa) ou crédito na loja", async () => {
    const u1 = await iphone13Liberado()
    const r1 = ok(await negociarUsadoComoPagamento(ADMIN, corpo(u1, { valorUsado: 3000, pagamentos: {}, diferenca: "conta_pagar" }), db))
    const t = await db.contaPagarTitulo.findUniqueOrThrow({ where: { id: (r1.dados as { tituloId: string }).tituloId } })
    expect(t).toMatchObject({ valor: 500, status: "pendente" })
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA, referenciaId: r1.venda!.pedidoId } })).toBe(0)
    const u2 = await iphone13Liberado()
    const r2 = ok(await negociarUsadoComoPagamento(ADMIN, corpo(u2, { valorUsado: 3000, pagamentos: {}, diferenca: "credito_loja" }), db))
    const aq = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: r2.aparelhoId }, select: { aquisicao: { select: { protocolo: true } } } })
    expect((await db.clienteCredito.findFirstOrThrow({ where: { vendaOrigemId: `negociacao:${aq.aquisicao!.protocolo}` } })).saldoAtual).toBe(500)
  })

  it("P3: venda quitada pelo cliente E diferença a pagar ao cliente pendente (Contas a Pagar), sem pagamento inventado", async () => {
    const u = await iphone13Liberado()
    const body = corpo(u, { valorUsado: 3000, pagamentos: {}, diferenca: "conta_pagar" })
    const r = ok(await negociarUsadoComoPagamento(ADMIN, body, db))
    const dados = r.dados as { tituloId: string; liquidacao: unknown }
    expect(dados.liquidacao).toEqual({
      cliente: { status: "quitada", recebidoAgoraCentavos: 0, aPrazoCentavos: 0 },
      loja: { status: "pendente_contas_a_pagar", valorCentavos: 50_000, tituloId: dados.tituloId },
    })
    const venda = await db.venda.findUniqueOrThrow({ where: { id: r.venda!.id } })
    expect((venda.payload as { comercial?: { negociacaoUsado?: { liquidacao?: unknown } } }).comercial?.negociacaoUsado?.liquidacao).toEqual({
      cliente: { status: "quitada", recebidoAgoraCentavos: 0, aPrazoCentavos: 0 },
      loja: { status: "pendente_contas_a_pagar", valorCentavos: 50_000 },
    })
    // A compra do usado NÃO está "paga": parte em crédito, parte pendente no Financeiro.
    const usado = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelhoId } })
    expect((await db.aparelhoAquisicao.findUniqueOrThrow({ where: { id: usado.aquisicaoId! } })).pagamentoStatus).toBe("parcial")
    expect(await db.contaPagarTitulo.findUniqueOrThrow({ where: { id: dados.tituloId } })).toMatchObject({ status: "pendente", valor: 500 })
    // Nenhuma saída de caixa e nenhuma baixa do título.
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA, OR: [{ referenciaId: venda.pedidoId }, { referenciaId: dados.tituloId }] } })).toBe(0)
    // Replay devolve a mesma situação.
    const again = ok(await negociarUsadoComoPagamento(ADMIN, body, db))
    expect(again.replay).toBe(true)
    expect((again.dados as { liquidacao: unknown }).liquidacao).toEqual(dados.liquidacao)
  })

  it("P3: cliente ainda deve — saldo a prazo pelo caminho canônico do motor (Contas a Receber), venda não aparece quitada", async () => {
    const u = await iphone13Liberado()
    const body = corpo(u, { valorUsado: 1000, pagamentos: { pix: 500, aPrazo: 1000 } }) as ReturnType<typeof corpo> & { venda: Record<string, unknown> }
    body.venda = { ...body.venda, aPrazoConfig: { parcelas: 1 } }
    const r = ok(await negociarUsadoComoPagamento(ADMIN, body, db))
    expect((r.dados as { liquidacao: unknown }).liquidacao).toEqual({
      cliente: { status: "saldo_a_prazo", recebidoAgoraCentavos: 50_000, aPrazoCentavos: 100_000 },
      loja: { status: "sem_diferenca", valorCentavos: 0, tituloId: null },
    })
    const pedidoId = r.venda!.pedidoId
    expect(await db.contaReceberTitulo.findUniqueOrThrow({ where: { storeId_localKey: { storeId: LOJA, localKey: `pdv-aprazo-${pedidoId}` } } })).toMatchObject({ valor: 1000, status: "pendente" })
    expect(await db.movimentacaoFinanceira.aggregate({ where: { storeId: LOJA, referenciaId: pedidoId }, _sum: { valor: true } })).toMatchObject({ _sum: { valor: 500 } })
  })

  it("usado sem IMEI/série não entra em negociação, mesmo pedindo identificação pendente (revisão final P2-3)", async () => {
    const u = await iphone13Liberado()
    const body = corpo(u, { valorUsado: 1000, pagamentos: { pix: 1500 } }) as Record<string, unknown> & { aparelho: Record<string, unknown> }
    body.aparelho = { ...body.aparelho, imei1: "", identificacaoPendente: true }
    expect(await negociarUsadoComoPagamento(ADMIN, body, db)).toMatchObject({ ok: false, code: "IDENTIFICADOR_OBRIGATORIO" })
  })

  it("diferença divergente, gerente sem aprovação segregada e outra loja são recusados", async () => {
    const u = await iphone13Liberado()
    expect(await negociarUsadoComoPagamento(ADMIN, corpo(u, { valorUsado: 1000, pagamentos: { pix: 1400 } }), db)).toMatchObject({ ok: false, code: "DIFERENCA_DIVERGENTE" })
    expect(await negociarUsadoComoPagamento(GERENTE, corpo(u, { valorUsado: 1000, pagamentos: { pix: 1500 } }), db)).toMatchObject({ ok: false, code: "SEGREGACAO_FUNCOES" })
    expect(await negociarUsadoComoPagamento(ctx(LOJA_B, "ADMIN"), corpo(u, { valorUsado: 1000, pagamentos: { pix: 1500 } }), db)).toMatchObject({ ok: false, code: "CLIENTE_NAO_ENCONTRADO" })
  })
})
