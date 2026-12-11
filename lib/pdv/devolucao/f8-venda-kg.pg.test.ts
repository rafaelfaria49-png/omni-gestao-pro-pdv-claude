/**
 * Padaria KG × motor de trocas #401 (PADARIA-KG-FULL-STACK-CURRENT-MAIN-RECONCILIATION-001).
 *
 * O F8 da main é o motor único `registrarTroca` (POST /api/ops/trocas). Esta suíte prova o
 * contrato KG NESSE motor — o escritor #331 (`registrar-devolucao`) foi excluído da integração:
 *  - devolução KG com 3 casas, mínimo 0,001 kg, nunca acima do vendido;
 *  - crédito proporcional aos centavos pagos (última parcial absorve o arredondamento);
 *  - venda mista KG+UN; política da loja desligada recusa KG e NÃO bloqueia UN;
 *  - condição da mercadoria decide o retorno ao estoque;
 *  - barreiras do banco (writer GUC, teto, CHECK, índice único) e rota legada fail-closed.
 *
 * Roda o writer real de venda (`upsertVendaInTransaction`) e os handlers de produção contra o
 * banco isolado das suítes KG. Só roda pelo `scripts/pdv/run-manual-kg-tests.mjs`. Dados sintéticos.
 */
import { randomUUID } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const SESSAO = { user: { id: "fixture-op", role: "ADMIN", name: "Operador Sintético", platformAuthority: true } }
vi.mock("@/auth", () => ({ auth: async () => SESSAO }))
vi.mock("@/lib/auth/api-enterprise-guard", async (orig) => {
  const { getEnterprisePermissions } = await import("@/lib/auth/enterprise-permissions")
  return {
    ...(await orig<typeof import("@/lib/auth/api-enterprise-guard")>()),
    apiGuardEnterpriseOrOps: async (_s: string, check: (p: unknown) => boolean, msg: string) =>
      check(getEnterprisePermissions("ADMIN") as never) ? null : new Response(JSON.stringify({ error: msg }), { status: 403 }),
  }
})
vi.mock("@/lib/auth/guard-enterprise", () => ({ requireEnterpriseWith: async () => ({ ok: true, session: SESSAO }) }))
vi.mock("@/lib/vendas/guard-estorno-venda", () => ({
  requireEstornoStepUp: async () => ({ ok: true, supervisorId: "sup-sintetico", supervisorNome: "Supervisor Sintético" }),
}))
vi.mock("@/lib/auth/enterprise-permissions", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/enterprise-permissions")>()),
  canAccessStore: () => true,
}))
vi.mock("@/lib/auth/store-admin-cash-guard", () => ({ storeAdminCashApprovalDenied: async () => null }))
vi.mock("@/lib/automation/automation-engine", () => ({ handleEvent: vi.fn() }))

import { prisma } from "@/lib/prisma"
import { applyStockMutation, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"
import { MANUAL_KG_SALE, saleLineTotalCents } from "@/lib/vendas/manual-kg-contract"
import { registrarTroca, TrocaError, type RegistrarTrocaInput } from "@/lib/pdv/trocas/troca-service"
import { detalheVendaParaTroca } from "@/lib/pdv/trocas/troca-consulta"
import { enterManualKgTransaction } from "@/lib/vendas/manual-kg-server"
import { POST as postDevolucaoLegada } from "@/app/api/ops/devolucao/route"
import { POST as postCancelar } from "@/app/api/vendas/[id]/cancelar/route"
import { PUT as putStoreSettings } from "@/app/api/stores/[id]/settings/route"

const url = "postgresql://manual_kg@127.0.0.1:55479/manual_kg_sale_isolated"
const enabled = process.env.MANUAL_KG_TEST_DATABASE_URL === url
if (process.env.MANUAL_KG_TEST_DATABASE_URL && !enabled) throw Error("MANUAL_KG_ISOLATION_REQUIRED")
const suite = enabled ? describe : describe.skip

const A = "kg-f8-a", B = "kg-f8-b"
const CPF = "52998224725" // CPF sintético válido de documentação
const NOME = "Cliente Sintético"
const KG = { comercial: { version: 1, modoVenda: "peso", unidade: "KG", basePreco: "KG" } }
const UN = { comercial: { version: 1, modoVenda: "unidade", unidade: "UN", basePreco: "UN" } }
const LIVE = { enforceStock: true, requireCaixaSession: true }
const deps = { db: prisma as unknown as { $transaction<T>(fn: (tx: StockLedgerTx) => Promise<T>): Promise<T> } }

type Linha = { id: string; name: string; quantity: number; price: number }

async function produto(input: { name: string; price: number; metadata: object; sku: string; storeId?: string; estoque: number }) {
  const storeId = input.storeId ?? A
  const p = await prisma.produto.create({
    data: { id: "kg-f8-" + randomUUID(), storeId, name: input.name, stock: 0, price: input.price, metadata: input.metadata, sku: input.sku + "-" + randomUUID().slice(0, 6) },
  })
  const r = await applyStockMutation({ storeId, principal: null, source: "kg-f8" }, { kind: "entrada", produtoId: p.id, quantidade: input.estoque, origem: "manual" }, deps)
  if (!r.ok) throw Error(r.code)
  return p
}

function venda(lines: Linha[], opts: { storeId?: string; totalPago?: number; discountReais?: number } = {}): SalePayload {
  const storeId = opts.storeId ?? A
  const items = lines.map((l) => ({
    inventoryId: l.id, produtoId: l.id, name: l.name, quantity: l.quantity, unitPrice: l.price,
    lineTotal: saleLineTotalCents(l.quantity, l.price)! / 100,
  }))
  const subtotal = items.reduce((s, l) => s + Math.round(l.lineTotal * 100), 0) / 100
  const total = opts.totalPago ?? subtotal
  return {
    id: "KG-F8-" + randomUUID(), manualKgSale: MANUAL_KG_SALE, sessaoId: storeId + "-cash",
    at: new Date().toISOString(), total, ...(opts.discountReais !== undefined ? { discountReais: opts.discountReais } : {}),
    customerCpf: CPF, customerName: NOME, lines: items, paymentBreakdown: { dinheiro: total },
  }
}
const persist = (sale: SalePayload, lojaId = A) =>
  prisma.$transaction((tx) => upsertVendaInTransaction(tx, lojaId, sale, "Operador sintético", LIVE), { timeout: 20000, maxWait: 20000 })

let opSeq = 0
const opId = () => `trc_kgf8${Date.now().toString(36)}${String(++opSeq).padStart(4, "0")}`

/** F8 de produção (motor #401). Devolve o código da recusa em vez de lançar. */
async function trocar(pedido: string, linhas: RegistrarTrocaInput["linhas"], over: Partial<RegistrarTrocaInput> = {}) {
  const loja = over.storeId ?? A
  try {
    const out = await registrarTroca({
      storeId: loja, operationId: opId(), pedidoIdOrigem: pedido, modo: "vale_credito", linhas,
      clienteDoc: CPF, clienteNome: NOME, motivo: "teste sintético KG", sessaoId: loja + "-cash", operadorLabel: "Operador sintético", ...over,
    })
    return { ok: true as const, out }
  } catch (e) {
    if (e instanceof TrocaError) return { ok: false as const, code: e.code, status: e.status }
    throw e
  }
}
const kg = (lineIndex: number, quantidadeKg: string, naoRevendavel = false) => ({ lineIndex, quantidadeKg, naoRevendavel })
const un = (lineIndex: number, quantidade: number) => ({ lineIndex, quantidade })

const headers = (loja = A) => ({ "Content-Type": "application/json", "x-assistec-loja-id": loja })
async function cancelar(id: string, loja = A) {
  const res = await postCancelar(
    new Request(`http://localhost/api/vendas/${id}/cancelar`, { method: "POST", headers: headers(loja), body: JSON.stringify({ motivo: "teste sintético", forcar: true }) }),
    { params: Promise.resolve({ id }) },
  )
  return { status: res.status, body: await res.json() }
}
async function salvarConfig(storeId: string, printerConfig: Record<string, unknown>) {
  const res = await putStoreSettings(new Request(`http://localhost/api/stores/${storeId}/settings`, {
    method: "PUT", headers: headers(storeId), body: JSON.stringify({ printerConfig }),
  }), { params: Promise.resolve({ id: storeId }) })
  return { status: res.status, body: await res.json() }
}

/** Saldo do produto como texto do PostgreSQL (sem double). */
async function estoque(id: string) {
  const [row] = await prisma.$queryRaw<Array<{ stock: string }>>`SELECT stock::text AS stock FROM estoque_produtos WHERE id = ${id}`
  return Number(row!.stock)
}
const valeDaVenda = async (pedido: string, loja = A) =>
  (await prisma.clienteCredito.aggregate({ where: { storeId: loja, vendaOrigemId: pedido }, _sum: { valorOriginal: true } }))._sum.valorOriginal ?? 0
const itensKg = (pedido: string, loja = A) => prisma.$queryRaw<Array<{ q: number | null; kg: string | null }>>`
  SELECT i.quantidade AS q, i."quantidadeKg"::text AS kg FROM itens_devolucao_venda i JOIN devolucoes_venda d ON d.id = i."devolucaoId"
  WHERE d."storeId" = ${loja} AND d."vendaLocalId" = ${pedido} ORDER BY d.at, i.id`
const devolucoes = (pedido: string, loja = A) => prisma.devolucaoVenda.count({ where: { storeId: loja, vendaLocalId: pedido } })

suite("F8 (#401) × KG — trocas por peso (PostgreSQL real)", { timeout: 30_000 }, () => {
  beforeAll(async () => {
    for (const [id, code] of [[A, "KFA"], [B, "KFB"]] as const) {
      await prisma.store.upsert({ where: { id }, create: { id, name: "Padaria F8 sintética " + code, codigoNumeracaoVenda: code }, update: {} })
      const sessao = await prisma.sessaoCaixa.findFirst({ where: { id: id + "-cash" }, select: { id: true } })
      if (!sessao) await prisma.sessaoCaixa.create({ data: { id: id + "-cash", storeId: id, operador: "Operador", status: "ABERTA" } })
      // Política por loja começa ausente (= padrão APROVADO ativado) em cada rodada.
      await prisma.storeSettings.deleteMany({ where: { storeId: id } })
    }
  })
  afterAll(() => prisma.$disconnect())

  it("exemplo do proprietário: 5,000 kg em estoque, venda 0,350 kg × R$ 20 = R$ 7,00; devolução integral volta 0,350 kg e R$ 7,00", async () => {
    const pao = await produto({ name: "Pão francês", price: 20, metadata: KG, sku: "PFR", estoque: 5 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 0.35, price: 20 }])
    expect(sale.total).toBe(7)
    await persist(sale)
    expect(await estoque(pao.id)).toBeCloseTo(4.65, 9)
    const r = await trocar(sale.id!, [kg(0, "0.350")])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.out.resultado.valorDevolvido).toBe(7)
    expect(r.out.resultado.itensDevolvidos[0]).toMatchObject({ unidade: "KG", quantidade: 0.35, destino: "retorna_estoque" })
    expect(await estoque(pao.id)).toBeCloseTo(5, 9)
    expect(await valeDaVenda(sale.id!)).toBe(7)
    expect(await itensKg(sale.id!)).toEqual([{ q: null, kg: expect.stringMatching(/^0\.350*$/) }])
  })

  it("parciais 0,500 + 0,875 + 1,000 de 2,375 kg: soma dos créditos = R$ 47,50 exatos; nunca acima do vendido", async () => {
    const pao = await produto({ name: "Pão salgado", price: 20, metadata: KG, sku: "PSL", estoque: 5 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 2.375, price: 20 }])
    await persist(sale)
    const valores: number[] = []
    for (const q of ["0.500", "0.875"]) {
      const r = await trocar(sale.id!, [kg(0, q)])
      expect(r.ok).toBe(true)
      if (r.ok) valores.push(r.out.resultado.valorDevolvido)
    }
    const acima = await trocar(sale.id!, [kg(0, "1.001")])
    expect(acima).toMatchObject({ ok: false, code: "DEVOLUCAO_ACIMA_DO_DISPONIVEL" })
    const ult = await trocar(sale.id!, [kg(0, "1.000")])
    expect(ult.ok).toBe(true)
    if (ult.ok) valores.push(ult.out.resultado.valorDevolvido)
    expect(Math.round(valores.reduce((s, v) => s + v, 0) * 100)).toBe(4750)
    expect(await estoque(pao.id)).toBeCloseTo(5, 9)
    expect(await trocar(sale.id!, [kg(0, "0.001")])).toMatchObject({ ok: false, code: "DEVOLUCAO_ACIMA_DO_DISPONIVEL" })
  })

  it("desconto global: crédito proporcional ao pago; última parcial absorve o arredondamento", async () => {
    const pao = await produto({ name: "Pão doce", price: 19.9, metadata: KG, sku: "PDC", estoque: 3 })
    const base = venda([{ id: pao.id, name: pao.name, quantity: 0.333, price: 19.9 }]) // R$ 6,63
    const sale = { ...base, total: 6, discountReais: 0.63, paymentBreakdown: { dinheiro: 6 } }
    await persist(sale)
    const a = await trocar(sale.id!, [kg(0, "0.111")])
    const b = await trocar(sale.id!, [kg(0, "0.111")])
    const c = await trocar(sale.id!, [kg(0, "0.111")])
    const vals = [a, b, c].map((r) => (r.ok ? r.out.resultado.valorDevolvido : NaN))
    expect(Math.round(vals.reduce((s, v) => s + v, 0) * 100)).toBe(600)
  })

  it("venda mista KG+UN: as duas linhas na MESMA operação; UN por quantidade inteira, KG por peso", async () => {
    const pao = await produto({ name: "Pão mista", price: 20, metadata: KG, sku: "PMX", estoque: 4 })
    const suco = await produto({ name: "Suco UN", price: 6, metadata: UN, sku: "SUC", estoque: 10 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 1.5, price: 20 }, { id: suco.id, name: suco.name, quantity: 2, price: 6 }])
    await persist(sale)
    const r = await trocar(sale.id!, [kg(0, "0.750"), un(1, 1)])
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.out.resultado.valorDevolvido).toBe(21)
    expect(await estoque(pao.id)).toBeCloseTo(3.25, 9)
    expect(await estoque(suco.id)).toBe(9)
    expect(await itensKg(sale.id!)).toEqual(expect.arrayContaining([{ q: null, kg: expect.stringMatching(/^0\.750*$/) }, { q: 1, kg: null }]))
    // UN com quantidadeKg e KG com quantidade inteira são recusados.
    expect(await trocar(sale.id!, [{ lineIndex: 1, quantidadeKg: "1" }])).toMatchObject({ ok: false, code: "QUANTIDADE_INVALIDA" })
    expect(await trocar(sale.id!, [{ lineIndex: 0, quantidade: 1, naoRevendavel: false }])).toMatchObject({ ok: false, code: "QUANTIDADE_KG_INVALIDA" })
  })

  it("quantidade KG fora do contrato é recusada sem gravar (zero, 4 casas, < 0,001, texto) e condição é obrigatória", async () => {
    const pao = await produto({ name: "Pão inválido", price: 20, metadata: KG, sku: "PIV", estoque: 2 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 1, price: 20 }])
    await persist(sale)
    for (const q of ["0", "0.0001", "0.1234", "abc", "-1"]) {
      expect(await trocar(sale.id!, [kg(0, q)])).toMatchObject({ ok: false, code: "QUANTIDADE_KG_INVALIDA", status: 422 })
    }
    expect(await trocar(sale.id!, [{ lineIndex: 0, quantidadeKg: "0.100" }])).toMatchObject({ ok: false, code: "CONDICAO_MERCADORIA_OBRIGATORIA_KG" })
    expect(await devolucoes(sale.id!)).toBe(0)
    // Mínimo exato aceito.
    expect((await trocar(sale.id!, [kg(0, "0.001")])).ok).toBe(true)
  })

  it("condição: produto NÃO apto não volta ao estoque e exige motivo de avaria", async () => {
    const pao = await produto({ name: "Pão avariado", price: 20, metadata: KG, sku: "PAV", estoque: 2 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 1, price: 20 }])
    await persist(sale)
    const antes = await estoque(pao.id)
    const r = await trocar(sale.id!, [kg(0, "0.400", true)], { motivo: "embalagem violada, descarte" })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.out.resultado).toMatchObject({ valorDevolvido: 8 })
    expect(await estoque(pao.id)).toBeCloseTo(antes, 9)
  })

  it("política da loja desligada: KG recusado com motivo claro; UN da mesma venda mista segue liberado; loja B não é afetada", async () => {
    const pao = await produto({ name: "Pão política", price: 20, metadata: KG, sku: "PPO", estoque: 3 })
    const suco = await produto({ name: "Suco política", price: 6, metadata: UN, sku: "SPO", estoque: 5 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 1, price: 20 }, { id: suco.id, name: suco.name, quantity: 1, price: 6 }])
    await persist(sale)
    expect((await salvarConfig(A, { pdvTrocasPeso: "disabled" })).status).toBe(200)
    try {
      expect(await trocar(sale.id!, [kg(0, "0.500")])).toMatchObject({ ok: false, code: "TROCA_KG_DESATIVADA_LOJA" })
      expect((await trocar(sale.id!, [un(1, 1)])).ok).toBe(true)
      const view = await detalheVendaParaTroca(A, sale.id!)
      expect(view?.trocasPesoPermitidas).toBe(false)
      // Loja B: política ausente = permitido.
      const paoB = await produto({ name: "Pão loja B", price: 20, metadata: KG, sku: "PLB", estoque: 2, storeId: B })
      const saleB = venda([{ id: paoB.id, name: paoB.name, quantity: 1, price: 20 }], { storeId: B })
      await persist(saleB, B)
      expect((await trocar(saleB.id!, [kg(0, "0.500")], { storeId: B })).ok).toBe(true)
      // Banco recusa mesmo com o writer quando a política está desligada.
      await expect(prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('omni.f8_kg_return_writer', 'f8-kg-v1', true)`
        await tx.$executeRaw`SELECT set_config('omni.manual_kg_writer', 'additive-v2', true)`
        const dev = await tx.devolucaoVenda.create({ data: { storeId: A, localId: "TF-POL-" + randomUUID(), vendaLocalId: sale.id!, tipo: "somente_estoque" }, select: { id: true } })
        await tx.itemDevolucaoVenda.create({ data: { devolucaoId: dev.id, inventoryId: pao.id, nome: pao.name, quantidade: null, quantidadeKg: "0.100" } })
      })).rejects.toThrow(/F8_KG_RETURN_POLICY_DISABLED/)
    } finally {
      expect((await salvarConfig(A, { pdvTrocasPeso: "enabled" })).status).toBe(200)
    }
    expect((await trocar(sale.id!, [kg(0, "0.500")])).ok).toBe(true)
  })

  it("dois caixas simultâneos na mesma venda KG: o teto vale — só uma devolução integral passa; replay não duplica", async () => {
    const pao = await produto({ name: "Pão corrida", price: 20, metadata: KG, sku: "PCR", estoque: 2 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 0.8, price: 20 }])
    await persist(sale)
    const [r1, r2] = await Promise.all([trocar(sale.id!, [kg(0, "0.800")]), trocar(sale.id!, [kg(0, "0.800")])])
    expect([r1, r2].filter((r) => r.ok)).toHaveLength(1)
    expect(await devolucoes(sale.id!)).toBe(1)
    expect(await valeDaVenda(sale.id!)).toBe(16)
    const operationId = opId()
    const sale2 = venda([{ id: pao.id, name: pao.name, quantity: 0.5, price: 20 }])
    await persist(sale2)
    const a = await trocar(sale2.id!, [kg(0, "0.200")], { operationId })
    const b = await trocar(sale2.id!, [kg(0, "0.200")], { operationId })
    expect(a.ok && b.ok && b.out.replayed).toBe(true)
    expect(await devolucoes(sale2.id!)).toBe(1)
    // Mesmo operationId com peso diferente é outra operação: recusada (não reaproveita o resultado).
    expect((await trocar(sale2.id!, [kg(0, "0.201")], { operationId })).ok).toBe(false)
  })

  it("correção de peso concorrente: a devolução espera a trava da venda e valida contra o peso NOVO (sem devolver acima do vendido)", async () => {
    const pao = await produto({ name: "Pão correção corrida", price: 20, metadata: KG, sku: "PCC", estoque: 2 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 0.5, price: 20 }])
    await persist(sale)
    const row = await prisma.venda.findFirstOrThrow({ where: { storeId: A, pedidoId: sale.id! }, include: { itens: true } })
    // Simula a correção (manual-kg-correction-service): trava a venda FOR UPDATE e reduz o peso a
    // 0,300 kg sob o escritor KG, segurando a transação aberta enquanto a devolução de 0,500 começa.
    let liberar!: () => void
    const portao = new Promise<void>((r) => { liberar = r })
    let travou!: () => void
    const travada = new Promise<void>((r) => { travou = r })
    const correcao = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.vendas WHERE "storeId" = ${A} AND "pedidoId" = ${sale.id!} FOR UPDATE`
      await enterManualKgTransaction(tx)
      await tx.itemVenda.update({ where: { id: row.itens[0]!.id }, data: { quantidadeKg: "0.3", lineTotal: 6 } })
      const p = structuredClone(row.payload) as { total: number; lines: Array<{ quantity: number; lineTotal: number }>; paymentBreakdown: { dinheiro: number } }
      p.total = 6; p.lines[0]!.quantity = 0.3; p.lines[0]!.lineTotal = 6; p.paymentBreakdown = { dinheiro: 6 }
      await tx.venda.update({ where: { id: row.id }, data: { total: 6, payload: p as never } })
      travou()
      await portao
    }, { timeout: 30000, maxWait: 30000 })
    await travada
    let terminou = false
    const devolucao = trocar(sale.id!, [kg(0, "0.500")]).then((r) => { terminou = true; return r })
    await new Promise((r) => setTimeout(r, 400))
    expect(terminou).toBe(false)
    liberar()
    await correcao
    const r = await devolucao
    expect(r.ok).toBe(false)
    expect(r.ok ? null : r.code).toBe("DEVOLUCAO_ACIMA_DO_DISPONIVEL")
    expect(await devolucoes(sale.id!)).toBe(0)
    expect((await trocar(sale.id!, [kg(0, "0.300")])).ok).toBe(true)
    expect(await valeDaVenda(sale.id!)).toBe(6)
  })

  it("cancelamento depois de devolução KG é recusado (MANUAL_KG_CANCELLATION_STALE); estoque e vale não dobram", async () => {
    const pao = await produto({ name: "Pão cancelamento", price: 20, metadata: KG, sku: "PCA", estoque: 2 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 1, price: 20 }])
    await persist(sale)
    expect((await trocar(sale.id!, [kg(0, "0.300")])).ok).toBe(true)
    const estoqueAntes = await estoque(pao.id)
    const valeAntes = await valeDaVenda(sale.id!)
    const r = await cancelar(sale.id!)
    expect(r.status).toBe(409)
    expect(await valeDaVenda(sale.id!)).toBeCloseTo(valeAntes, 9)
    expect(await estoque(pao.id)).toBeCloseTo(estoqueAntes, 9)
  })

  it("rota legada /api/ops/devolucao (inteira) recusa venda KG com 409 e nada grava", async () => {
    const pao = await produto({ name: "Pão legado", price: 20, metadata: KG, sku: "PLG", estoque: 2 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 1, price: 20 }])
    await persist(sale)
    const res = await postDevolucaoLegada(new Request("http://localhost/api/ops/devolucao", {
      method: "POST", headers: headers(A),
      body: JSON.stringify({
        localId: "DEV-KG-" + randomUUID().slice(0, 8), vendaLocalId: sale.id, tipo: "vale_credito", valorTotal: 20, creditoEmitido: 20,
        clienteNome: NOME, clienteDoc: CPF, sessaoId: A + "-cash", operador: "Op", motivo: "legado",
        itens: [{ inventoryId: pao.id, nome: pao.name, quantidade: 1, valorUnitario: 20, valorTotal: 20 }],
      }),
    }))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe("DEVOLUCAO_POR_PESO_USE_TROCAS")
    expect(await devolucoes(sale.id!)).toBe(0)
  })

  it("consulta da troca mostra a linha KG em kg (vendido/devolvido/disponível) e a política da loja", async () => {
    const pao = await produto({ name: "Pão consulta", price: 20, metadata: KG, sku: "PCO", estoque: 2 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 1.25, price: 20 }])
    await persist(sale)
    await trocar(sale.id!, [kg(0, "0.250")])
    const view = await detalheVendaParaTroca(A, sale.id!)
    expect(view?.trocasPesoPermitidas).toBe(true)
    expect(view?.linhas[0]).toMatchObject({ kgGramas: 1250, devolvido: 0.25, disponivel: 1, destino: "venda_por_peso" })
  })

  it("defesa em profundidade: escrita DIRETA sem o writer do F8 é recusada pelo trigger do banco", async () => {
    const pao = await produto({ name: "Pão trigger KG", price: 20, metadata: KG, sku: "PTG", estoque: 1 })
    const sale = venda([{ id: pao.id, name: pao.name, quantity: 0.5, price: 20 }])
    await persist(sale)
    // Sem o GUC do escritor F8: nem o documento, nem a linha KG passam.
    await expect(prisma.devolucaoVenda.create({
      data: { storeId: A, localId: "TF-RAW-" + randomUUID(), vendaLocalId: sale.id!, tipo: "vale_credito", valorTotal: 1, creditoEmitido: 1 },
    })).rejects.toThrow(/MANUAL_KG_PARTIAL_RETURN_BLOCKED/)
    // Com o writer DENTRO da transação o documento passa — a linha KG ainda é validada.
    const dev = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('omni.f8_kg_return_writer', 'f8-kg-v1', true)`
      return tx.devolucaoVenda.create({
        data: { storeId: A, localId: "TF-RAW-" + randomUUID(), vendaLocalId: sale.id!, tipo: "vale_credito", valorTotal: 1, creditoEmitido: 1 },
        select: { id: true },
      })
    })
    // Linha KG FORA do writer (gravação legada direta) continua recusada.
    await expect(prisma.itemDevolucaoVenda.create({
      data: { devolucaoId: dev.id, inventoryId: pao.id, nome: pao.name, quantidade: null, quantidadeKg: "0.100", valorUnitario: 2, valorTotal: 2 },
    })).rejects.toThrow(/F8_KG_/)
    // Teto no banco: com o writer, exceder o vendido não passa.
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('omni.f8_kg_return_writer', 'f8-kg-v1', true)`
      await tx.itemDevolucaoVenda.create({
        data: { devolucaoId: dev.id, inventoryId: pao.id, nome: pao.name, quantidade: null, quantidadeKg: "0.600", valorUnitario: 2, valorTotal: 2 },
      })
    })).rejects.toThrow(/F8_KG_RETURN_EXCEEDS_SOLD/)
    // Duplicata da mesma linha KG na mesma devolução é impedida pelo índice único parcial.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('omni.f8_kg_return_writer', 'f8-kg-v1', true)`
      await tx.itemDevolucaoVenda.create({
        data: { devolucaoId: dev.id, inventoryId: pao.id, nome: pao.name, quantidade: null, quantidadeKg: "0.100", valorUnitario: 2, valorTotal: 2 },
      })
    })
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('omni.f8_kg_return_writer', 'f8-kg-v1', true)`
      await tx.itemDevolucaoVenda.create({
        data: { devolucaoId: dev.id, inventoryId: pao.id, nome: pao.name, quantidade: null, quantidadeKg: "0.200", valorUnitario: 2, valorTotal: 2 },
      })
    })).rejects.toThrow()
  })

  it("CHECK de contrato impede quantidade KG inválida e violação XOR no banco", async () => {
    const dev = await prisma.devolucaoVenda.create({
      data: { storeId: A, localId: "TF-CHK-" + randomUUID(), vendaLocalId: "sem-venda", tipo: "somente_estoque" },
      select: { id: true },
    })
    for (const row of [
      { quantidade: null, quantidadeKg: "0" },
      { quantidade: null, quantidadeKg: "-0.5" },
      { quantidade: null, quantidadeKg: "0.1234" },
      { quantidade: 2, quantidadeKg: "0.5" },
    ]) {
      await expect(prisma.itemDevolucaoVenda.create({
        data: { devolucaoId: dev.id, inventoryId: "x", nome: "x", ...row },
      })).rejects.toThrow()
    }
  })


  it("PUT settings normaliza/valida a chave: valor inválido é recusado e não destrói a política", async () => {
    const antes = (await prisma.storeSettings.findUnique({ where: { storeId: A } }))?.printerConfig ?? {}
    const r = await salvarConfig(A, { pdvTrocasPeso: "maybe" })
    expect(r.status).toBe(400)
    expect((await prisma.storeSettings.findUnique({ where: { storeId: A } }))?.printerConfig ?? {}).toEqual(antes)
  })
})
