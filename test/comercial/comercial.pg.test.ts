// @vitest-environment node
//
// OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 — integração em PostgreSQL REAL e descartável.
// Serviços reais (aparelhos + custos comerciais + implantação) e motor canônico de venda real.
// Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Prepare com scripts/aparelhos/prepare-pg.mjs
// (aplica a migration de aparelhos e TODAS as posteriores da branch, inclusive a comercial).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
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
import { nextSequenceTx } from "@/lib/aparelhos/policy"
import { localDateKey } from "@/lib/aparelhos/warranty"
import * as custos from "@/lib/comercial/custos/service"
import { registrarSaldoInicial } from "@/lib/comercial/implantacao"
import { negociarUsadoComoPagamento } from "@/lib/comercial/negociacao/service"
import { validarComercialVenda } from "@/lib/comercial/venda/contrato"
import { bloqueioReversaoCenarioDTx, regularizarAparelhoVendidoAntes, vendaTemAparelhoForaDoPayloadTx } from "@/lib/comercial/venda/regularizacao-aparelho"
import { regularizarCustoAquisicaoUnidade, regularizarCustoEstoqueProduto } from "@/lib/comercial/custos/regularizacao-custo"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"

type Db = Parameters<typeof apa.listarAparelhos>[2]
const D = db as unknown as Db
const sufixo = Date.now().toString(36)
const LOJA_A = `loja-com-a-${sufixo}`
const LOJA_B = `loja-com-b-${sufixo}`
let imeiSeq = 200000
const imei = () => { const body = `3567892${String(imeiSeq++).padStart(7, "0")}`; return body + String(luhnCheckDigit(body)) }
let opSeq = 0
const op = () => `op_${sufixo}_${++opSeq}_qa`

const ctx = (storeId: string, role: string, actorId = `${role}-1`): apa.AparelhoCtx => ({ storeId, actorId, actorLabel: `QA ${role}`, perms: aparelhoPermissionsForRole(role) })
const ADMIN_A = ctx(LOJA_A, "ADMIN", "dono-a")
const GERENTE_A = ctx(LOJA_A, "GERENTE", "gerente-a")
const VENDEDOR_A = ctx(LOJA_A, "VENDEDOR", "vendedor-a")
const TECNICO_A = ctx(LOJA_A, "TECNICO", "tecnico-a")
const ADMIN_B = ctx(LOJA_B, "ADMIN", "dono-b")

// Permissão financeira do papel enterprise (gerente/proprietário têm Financeiro; técnico/vendedor não).
const finDe = (c: apa.AparelhoCtx): custos.FinanceiroAcesso => (c.perms.definirCusto ? { view: true, edit: true } : { view: false, edit: false })
const lancar = (c: apa.AparelhoCtx, id: string, body: unknown, _db?: unknown, fin: custos.FinanceiroAcesso = finDe(c)) => custos.lancarCusto(c, id, body, fin, D)
const ratear = (c: apa.AparelhoCtx, body: unknown, _db?: unknown) => custos.lancarCustoRateado(c, body, finDe(c), D)

let clienteA = ""
let sessaoA = ""

function ok<T extends { ok: boolean }>(r: T | apa.Fail): T {
  if (!r.ok) throw new Error(`esperava ok, veio ${(r as apa.Fail).code}: ${(r as apa.Fail).message}`)
  return r as T
}

async function cadastrar(c: apa.AparelhoCtx, input: Partial<Record<string, unknown>> = {}) {
  const r = ok(await apa.cadastrarAparelho(c, {
    marca: "Apple", modelo: "iPhone 11", armazenamento: "64 GB", condicao: "usado", imei1: imei(),
    custoAquisicao: 30, despesas: 0, precoVenda: 0, checklist: { liga: "FAIL", tela: "FAIL" }, observacoes: "Tela quebrada, não liga.",
    ...input,
  }, D))
  return r.aparelho.id as string
}

async function produtoComSaldo(storeId: string, nome: string, qtd: number, custoReais: number) {
  const p = await db.produto.create({ data: { storeId, name: `${nome} ${sufixo}`, sku: `SKU-${nome}-${sufixo}-${opSeq++}`, stock: 0, price: custoReais * 2 } })
  if (qtd > 0) {
    await db.$transaction(async (tx) => {
      const r = await applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId, principal: null, source: "estoque-actions", operatorLabel: "QA" },
        { kind: "entrada", produtoId: p.id, quantidade: qtd, custoUnitario: custoReais, origem: "manual", idempotencyKey: `qa-entrada:${p.id}` })
      if (!r.ok) throw new Error(r.code)
    })
  }
  return p.id
}

const contagens = async (storeId: string) => ({
  titulos: await db.contaPagarTitulo.count({ where: { storeId } }),
  movFin: await db.movimentacaoFinanceira.count({ where: { storeId } }),
})

async function sqlErro(p: Promise<unknown>): Promise<string> {
  try { await p; return "SEM_ERRO" } catch (e) { return String((e as Error).message) }
}

async function aguardarSessaoBloqueada(tx: Prisma.TransactionClient) {
  await vi.waitFor(async () => {
    const [trava] = await tx.$queryRaw<Array<{ esperando: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY (pg_blocking_pids(pid))
      ) AS esperando`
    expect(trava.esperando).toBe(true)
  }, { timeout: 10_000, interval: 30 })
}

beforeAll(async () => {
  const caps = {
    version: 1,
    overrides: {
      "catalog.serializedDevices": true, "commercial.refurbishment": true, "commercial.historicalCost": true,
      "commercial.implantationMode": true, "sales.gifts": true, "sales.retroactive": { enabled: true, limiteDias: 30 },
    },
  }
  for (const id of [LOJA_A, LOJA_B]) {
    await db.store.create({ data: { id, name: `Loja QA ${id}`, cnpj: "00.000.000/0001-00", moduleAccess: Prisma.DbNull } })
    await db.storeSettings.create({ data: { storeId: id, printerConfig: { capabilities: caps } } })
  }
  clienteA = (await db.cliente.create({ data: { storeId: LOJA_A, name: "Cliente QA", document: "12345678909" } })).id
  sessaoA = (await db.sessaoCaixa.create({ data: { storeId: LOJA_A, operador: "Caixa QA" } })).id
}, 60_000)

afterAll(async () => { await db.$disconnect() })

describe("VC-04 — aquisição de danificado e preparação (cenários 5, 6, 15, 16, 18)", () => {
  it("celular quebrado comprado por R$ 30 + tela antiga R$ 100 + conector do estoque R$ 30 = R$ 160, sem nova saída", async () => {
    const id = await cadastrar(ADMIN_A)
    const antes = await contagens(LOJA_A)
    ok(await custos.moverPreparacao(TECNICO_A, id, { etapa: "em_preparacao" }, D))
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })).status).toBe("em_revisao")
    // Unidade em preparação não pode ser liberada (fora do estoque vendável), mesmo com conferência,
    // preço e observações completos — só a trava de preparação segura.
    await db.aparelhoFisico.update({ where: { id }, data: { precoVenda: 500 } })
    ok(await apa.registrarConferenciaRestricao(GERENTE_A, id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
    expect(await apa.liberarParaVenda(GERENTE_A, id, D)).toMatchObject({ ok: false, code: "PREPARACAO_PENDENTE" })

    ok(await lancar(GERENTE_A, id, {
      operationId: op(), origem: "preexistente", categoria: "peca", descricao: "Tela original antiga", valorCentavos: 10000,
      justificativa: "Comprada em 2025 antes da implantação, já paga",
    }, D))
    const conector = await produtoComSaldo(LOJA_A, "Conector", 3, 30)
    const lc = ok(await lancar(TECNICO_A, id, { operationId: op(), origem: "estoque", categoria: "peca", produtoId: conector }, D))
    expect(lc.lancamento.valorCentavos).toBeNull() // técnico não vê custo
    expect((await db.produto.findUniqueOrThrow({ where: { id: conector } })).stock).toBe(2)
    const p = ok(await custos.obterProntuario(GERENTE_A, id, {}, D))
    expect(p.composicao).toMatchObject({ totalCentavos: 16000, completo: true })
    expect(await contagens(LOJA_A)).toEqual(antes) // nenhuma obrigação nem movimento financeiro novo

    // Reversão de peça aplicada: material volta ao estoque; custo sai da unidade.
    const conectorLanc = await db.comercialCustoLancamento.findFirstOrThrow({ where: { aparelhoId: id, origem: "estoque" } })
    ok(await custos.estornarCusto(GERENTE_A, conectorLanc.id, { motivo: "Peça com defeito" }, D))
    expect((await db.produto.findUniqueOrThrow({ where: { id: conector } })).stock).toBe(3)
    expect(ok(await custos.estornarCusto(GERENTE_A, conectorLanc.id, { motivo: "Peça com defeito" }, D)).replay).toBe(true)
    expect(ok(await custos.obterProntuario(GERENTE_A, id, {}, D)).composicao?.totalCentavos).toBe(13000)

    // Testes → concluída → avaliação → precificação e liberação pelo gerente.
    ok(await custos.moverPreparacao(TECNICO_A, id, { etapa: "em_testes" }, D))
    expect(await apa.liberarParaVenda(GERENTE_A, id, D)).toMatchObject({ ok: false, code: "PREPARACAO_PENDENTE" })
    ok(await custos.moverPreparacao(TECNICO_A, id, { etapa: "concluida" }, D))
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })).status).toBe("em_avaliacao")
    ok(await apa.liberarParaVenda(GERENTE_A, id, D))
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })).status).toBe("disponivel")
  })

  it("aparelho ainda de terceiro (aquisição pendente) não recebe custo de preparação", async () => {
    const aq = ok(await apa.criarAquisicao(VENDEDOR_A, {
      tipo: "compra_cliente", vendedorNome: "Fulano", vendedorDocumento: "529.982.247-25", documentoOrigemTipo: "declaracao_procedencia",
      formaPagamento: "pix", valorTotal: 300,
      aparelhos: [{ marca: "Apple", modelo: "iPhone 8", condicao: "usado", imei1: imei(), custoAquisicao: 0, despesas: 0, precoVenda: 0 }],
    }, D))
    const unitId = aq.aparelhos[0]!.id
    expect(await lancar(GERENTE_A, unitId, { operationId: op(), origem: "gerencial", descricao: "Avaliação", valorCentavos: 1000 }, D))
      .toMatchObject({ ok: false, code: "PROPRIEDADE_PENDENTE" })
    expect(await custos.moverPreparacao(TECNICO_A, unitId, { etapa: "em_preparacao" }, D)).toMatchObject({ ok: false, code: "PROPRIEDADE_PENDENTE" })
  })
})

describe("VC-01 — origens de custo sem dupla contagem (cenários 9–14, 17, 33)", () => {
  it("material preexistente que está no estoque com saldo é recusado (dupla apropriação)", async () => {
    const id = await cadastrar(ADMIN_A)
    const tela = await produtoComSaldo(LOJA_A, "TelaEstoque", 2, 80)
    expect(await lancar(GERENTE_A, id, {
      operationId: op(), origem: "preexistente", categoria: "peca", produtoId: tela, descricao: "Tela", valorCentavos: 8000, justificativa: "Tela antiga já paga",
    }, D)).toMatchObject({ ok: false, code: "PREEXISTENTE_EM_ESTOQUE" })
  })

  it("compra já registrada (5 telas por R$ 500) é rateada entre aparelhos sem segundo título; acima da capacidade é recusado", async () => {
    const titulo = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-telas`, descricao: "5 telas", valor: 500, vencimento: "2026-11-20", status: "pago" } })
    const ids = await Promise.all([1, 2, 3, 4, 5, 6].map(() => cadastrar(ADMIN_A)))
    const antes = await contagens(LOJA_A)
    const link = (id: string, extra: Record<string, unknown> = {}) => lancar(GERENTE_A, id, {
      operationId: op(), origem: "vinculo_financeiro", categoria: "peca", descricao: "Tela",
      origemFinanceira: { tipo: "conta_pagar", referenciaId: titulo.id, quantidadeTotal: 5, semEntradaEstoque: true }, ...extra,
    }, D)
    for (const id of ids.slice(0, 4)) expect(ok(await link(id)).lancamento.valorCentavos).toBe(10000)
    // Concorrência entre terminais pela ÚLTIMA unidade da compra: só uma apropria.
    const [r5, r6] = await Promise.all([link(ids[4]), link(ids[5])])
    expect([r5.ok, r6.ok].filter(Boolean)).toHaveLength(1)
    expect([r5, r6].find((r) => !r.ok)).toMatchObject({ code: "APROPRIACAO_EXCEDE_ORIGEM" })
    const soma = await db.comercialCustoLancamento.aggregate({ where: { storeId: LOJA_A, origemFinanceira: { referenciaId: titulo.id }, status: "ativo" }, _sum: { valorCentavos: true } })
    expect(soma._sum.valorCentavos).toBe(50000)
    expect(await contagens(LOJA_A)).toEqual(antes)
  })

  it("título da compra do próprio aparelho não pode ser rateado como peça", async () => {
    const id = await cadastrar(ADMIN_A)
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-aq`, descricao: "Compra aparelho", valor: 900, status: "pendente", payload: { metadata: { aparelhoAquisicaoId: "x" } } } })
    expect(await lancar(GERENTE_A, id, {
      operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 1, semEntradaEstoque: true },
    }, D)).toMatchObject({ ok: false, code: "TITULO_E_AQUISICAO" })
  })

  it("nova compra à vista e a prazo: uma obrigação pendente cada, nenhuma saída de dinheiro; replay não duplica", async () => {
    const id = await cadastrar(ADMIN_A)
    const antes = await contagens(LOJA_A)
    const opVista = op()
    const vista = { operationId: opVista, origem: "nova_compra", categoria: "peca", descricao: "Bateria nova", valorCentavos: 9000 }
    const r1 = ok(await lancar(GERENTE_A, id, vista, D))
    const r2 = ok(await lancar(GERENTE_A, id, vista, D)) // duplo clique / reenvio
    expect(r2.replay).toBe(true)
    expect(r2.lancamento.id).toBe(r1.lancamento.id)
    expect(await lancar(GERENTE_A, id, { ...vista, valorCentavos: 9100 }, D)).toMatchObject({ ok: false, code: "OPERACAO_REUTILIZADA" })
    ok(await lancar(GERENTE_A, id, {
      operationId: op(), origem: "nova_compra", categoria: "servico_terceirizado", descricao: "Troca de placa (terceiro)", valorCentavos: 15000,
      novaCompra: { condicao: "a_prazo", vencimento: "2099-01-10", fornecedorNome: "Lab QA" },
    }, D))
    const depois = await contagens(LOJA_A)
    expect(depois.titulos - antes.titulos).toBe(2)
    expect(depois.movFin).toBe(antes.movFin)
    const titulo = await db.contaPagarTitulo.findUniqueOrThrow({ where: { id: r1.lancamento.contaPagarTituloId! } })
    expect(titulo).toMatchObject({ status: "pendente", valor: 90 })
    // Título criado aqui não pode ser rateado de novo como "compra já registrada".
    expect(await lancar(GERENTE_A, id, {
      operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: titulo.id, quantidadeTotal: 1, semEntradaEstoque: true },
    }, D)).toMatchObject({ ok: false, code: "TITULO_JA_APROPRIADO" })
  })

  it("mão de obra interna é gerencial: sem título; vendedor não lança custo com valor", async () => {
    const id = await cadastrar(ADMIN_A)
    const antes = await contagens(LOJA_A)
    ok(await lancar(GERENTE_A, id, { operationId: op(), origem: "gerencial", descricao: "Troca de tela (bancada)", valorCentavos: 4000, custoStatus: "estimado" }, D))
    expect(await contagens(LOJA_A)).toEqual(antes)
    expect(await lancar(VENDEDOR_A, id, { operationId: op(), origem: "gerencial", descricao: "x", valorCentavos: 1 }, D)).toMatchObject({ ok: false, status: 403 })
  })

  it("rateio de frete de R$ 50 entre 3 unidades: 16,67 + 16,67 + 16,66 e um único título", async () => {
    const ids = await Promise.all([1, 2, 3].map(() => cadastrar(ADMIN_A)))
    const antes = await contagens(LOJA_A)
    const r = ok(await ratear(GERENTE_A, {
      aparelhoIds: ids, operationId: op(), origem: "nova_compra", categoria: "frete", descricao: "Frete do lote", valorCentavos: 5000,
    }, D))
    expect(r.lancamentos.map((l) => l.valorCentavos).sort()).toEqual([1666, 1667, 1667])
    expect((await contagens(LOJA_A)).titulos - antes.titulos).toBe(1)
  })

  it("custo desconhecido não vira zero: margem não é calculada", async () => {
    const id = await cadastrar(ADMIN_A, { custoAquisicao: 0 })
    ok(await custos.atualizarPerfil(GERENTE_A, id, { custoAquisicaoStatus: "desconhecido", custoAquisicaoJustificativa: "Aparelho herdado sem nota de compra" }, { implantacaoAtiva: true }, D))
    const p = ok(await custos.obterProntuario(GERENTE_A, id, {}, D))
    expect(p.composicao).toMatchObject({ aquisicaoCentavos: null, totalCentavos: null, completo: false })
    expect(p.indicadores?.margemBrutaCentavos).toBeNull()
  })

  it("lançamento é imutável no banco: UPDATE de valor e DELETE são recusados pelo trigger", async () => {
    const l = await db.comercialCustoLancamento.findFirstOrThrow({ where: { storeId: LOJA_A, status: "ativo" } })
    expect(await sqlErro(db.$executeRaw`UPDATE "comercial_custos_lancamentos" SET "valorCentavos" = 1 WHERE "id" = ${l.id}`)).toMatch(/COMERCIAL_CUSTO_IMUTAVEL/)
    expect(await sqlErro(db.$executeRaw`DELETE FROM "comercial_custos_lancamentos" WHERE "id" = ${l.id}`)).toMatch(/COMERCIAL_CUSTO_IMUTAVEL/)
    expect(await sqlErro(db.$executeRaw`UPDATE "comercial_custos_lancamentos" SET "origem" = 'nova_compra' WHERE "id" = ${l.id}`)).not.toBe("SEM_ERRO")
    expect(await sqlErro(db.$executeRaw`UPDATE "comercial_custos_lancamentos" SET "justificativa" = 'reescrita' WHERE "id" = ${l.id}`)).toMatch(/COMERCIAL_CUSTO_IMUTAVEL/)
    expect(await sqlErro(db.$executeRaw`UPDATE "comercial_custos_lancamentos" SET "operador" = 'outro' WHERE "id" = ${l.id}`)).toMatch(/COMERCIAL_CUSTO_IMUTAVEL/)
  })
})

describe("Custo histórico congelado na venda (cenários 26, 32, 40)", () => {
  it("venda congela o custo; alterar custo depois não muda o histórico; estorno pós-venda é recusado", async () => {
    const id = await cadastrar(ADMIN_A, { custoAquisicao: 1000, precoVenda: 2500, checklist: { liga: "PASS" }, observacoes: "" })
    ok(await lancar(GERENTE_A, id, { operationId: op(), origem: "gerencial", descricao: "Higienização", valorCentavos: 5000 }, D))
    ok(await apa.registrarConferenciaRestricao(GERENTE_A, id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
    ok(await apa.liberarParaVenda(GERENTE_A, id, D))
    const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })
    const sale = {
      id: `VDA-COM-${sufixo}-1`, at: new Date().toISOString(), total: 2500, clienteId: clienteA, customerName: "Cliente QA", sessaoId: sessaoA,
      paymentBreakdown: { dinheiro: 1000, aPrazo: 1500 }, aPrazoConfig: { parcelas: 3, intervalDias: 30 },
      lines: [{ inventoryId: unit.produtoId, produtoId: unit.produtoId, name: "iPhone 11", quantity: 1, unitPrice: 2500, lineTotal: 2500,
        deviceSale: { version: 1, aparelhoId: id, contratualDias: 90 } }],
      // Cliente tentando injetar dados comerciais: descartados pelo motor.
      comercial: { retroativa: { modo: "pagamento_hoje", dataEfetivaVenda: "2000-01-01" } },
    } as unknown as SalePayload
    const r = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, sale, "Operador QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 30_000 })
    const venda = await db.venda.findUniqueOrThrow({ where: { id: r.venda.id } })
    expect((venda.payload as Record<string, unknown>).comercial).toBeUndefined()
    const congelado = await db.comercialVendaCusto.findFirstOrThrow({ where: { vendaId: venda.id } })
    expect(congelado).toMatchObject({ precoVendaCentavos: 250000, custoAquisicaoCentavos: 100000, custoAplicadoCentavos: 5000, custoTotalCentavos: 105000, completo: true })
    // Venda a prazo E com garantia ao mesmo tempo (características não exclusivas).
    expect(await db.contaReceberTitulo.count({ where: { storeId: LOJA_A, localKey: { startsWith: `pdv-aprazo-${venda.pedidoId}` } } })).toBeGreaterThan(0)
    expect(await db.aparelhoVenda.count({ where: { vendaId: venda.id, status: "ativa" } })).toBe(1)
    // Custo atual muda; histórico não.
    await db.aparelhoFisico.update({ where: { id }, data: { custoAquisicao: 9999, custoTotal: 9999 } })
    expect((await db.comercialVendaCusto.findFirstOrThrow({ where: { vendaId: venda.id } })).custoTotalCentavos).toBe(105000)
    expect(await sqlErro(db.$executeRaw`UPDATE "comercial_vendas_custos" SET "custoTotalCentavos" = 1 WHERE "vendaId" = ${venda.id}`)).toMatch(/COMERCIAL_APPEND_ONLY/)
    const l = await db.comercialCustoLancamento.findFirstOrThrow({ where: { aparelhoId: id } })
    expect(await custos.estornarCusto(GERENTE_A, l.id, { motivo: "teste pós-venda" }, D)).toMatchObject({ ok: false, code: "CUSTO_JA_CONGELADO" })
    expect(await lancar(GERENTE_A, id, { operationId: op(), origem: "gerencial", descricao: "x", valorCentavos: 1 }, D)).toMatchObject({ ok: false, code: "UNIDADE_SEM_NOVO_CUSTO" })
  })

  it("venda com aparelho e peça conclui quando um estorno dessa peça espera pela unidade", async () => {
    const id = await cadastrar(ADMIN_A, { precoVenda: 100, checklist: { liga: "PASS" }, observacoes: "" })
    const peca = await produtoComSaldo(LOJA_A, "Peça concorrente", 2, 10)
    const custo = ok(await lancar(GERENTE_A, id, { operationId: op(), origem: "estoque", categoria: "peca", produtoId: peca })).lancamento
    ok(await apa.registrarConferenciaRestricao(GERENTE_A, id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
    ok(await apa.liberarParaVenda(GERENTE_A, id, D))
    const { produtoId } = await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })

    const unidadeTravada = Promise.withResolvers<void>()
    const venda = db.$transaction(async (tx) => {
      await apa.lockUnitTx(tx, LOJA_A, id)
      unidadeTravada.resolve()
      // Com a unidade travada, espere o estorno tentar adquiri-la antes de baixar a peça.
      await aguardarSessaoBloqueada(tx)
      const sale = {
        id: `VDA-COM-${sufixo}-CONCORRENTE`, at: new Date().toISOString(), total: 120, clienteId: clienteA, sessaoId: sessaoA,
        paymentBreakdown: { dinheiro: 120 },
        lines: [
          { inventoryId: produtoId, produtoId, name: "iPhone 11", quantity: 1, unitPrice: 100, lineTotal: 100,
            deviceSale: { version: 1, aparelhoId: id, contratualDias: 0 } },
          { inventoryId: peca, produtoId: peca, name: "Peça concorrente", quantity: 1, unitPrice: 20, lineTotal: 20 },
        ],
      } as unknown as SalePayload
      return upsertVendaInTransaction(tx, LOJA_A, sale, "Operador QA", { enforceStock: true, requireCaixaSession: true })
    }, { timeout: 25_000 })
    const estorno = unidadeTravada.promise.then(() => custos.estornarCusto(GERENTE_A, custo.id, { motivo: "Estorno concorrente" }, D))
    const [registrada, estornoRecusado] = await Promise.all([venda, estorno])

    expect(estornoRecusado).toMatchObject({ ok: false, code: "CUSTO_JA_CONGELADO" })
    expect(await db.comercialVendaCusto.findFirstOrThrow({ where: { vendaId: registrada.venda.id } }))
      .toMatchObject({ custoAplicadoCentavos: 1000 })
    expect(await db.comercialCustoLancamento.findUnique({ where: { id: custo.id } })).toMatchObject({ status: "ativo" })
    expect(await db.produto.findUnique({ where: { id: peca } })).toMatchObject({ stock: 0 })
  }, 35_000)

  it("referência ao mesmo modelo pode numerar sua garantia enquanto uma venda espera pelo produto", async () => {
    const id = await cadastrar(ADMIN_A, { modelo: "Disputa de garantia", precoVenda: 100, checklist: { liga: "PASS" } })
    ok(await apa.registrarConferenciaRestricao(GERENTE_A, id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
    ok(await apa.liberarParaVenda(GERENTE_A, id, D))
    const { produtoId } = await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })
    const produtoReferenciado = Promise.withResolvers<void>()
    const agora = new Date()
    const ano = Number(localDateKey(agora).slice(0, 4))

    const garantiaHistorica = db.$transaction(async (tx) => {
      // O insert da unidade na regularização histórica adquire este lock de FK.
      await tx.$queryRaw`SELECT "id" FROM "estoque_produtos" WHERE "id" = ${produtoId} AND "storeId" = ${LOJA_A} FOR KEY SHARE`
      produtoReferenciado.resolve()
      await aguardarSessaoBloqueada(tx)
      return nextSequenceTx(tx, LOJA_A, "GAR", ano)
    }, { timeout: 25_000 })

    const venda = produtoReferenciado.promise.then(() => db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, {
      id: `VDA-COM-${sufixo}-GARANTIA`, at: agora.toISOString(), total: 100, clienteId: clienteA, sessaoId: sessaoA,
      paymentBreakdown: { dinheiro: 100 },
      lines: [{ inventoryId: produtoId, produtoId, name: "Disputa de garantia", quantity: 1, unitPrice: 100, lineTotal: 100,
        deviceSale: { version: 1, aparelhoId: id, contratualDias: 0 } }],
    }, "Operador QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 25_000 }))
    const [numeroHistorico, registrada] = await Promise.all([garantiaHistorica, venda])
    const garantia = await db.aparelhoVenda.findFirstOrThrow({ where: { vendaId: registrada.venda.id } })
    expect(garantia.numeroGarantia).toBe(`GAR-${ano}-${String(numeroHistorico + 1).padStart(5, "0")}`)
    expect(await db.produto.findUnique({ where: { id: produtoId } })).toMatchObject({ stock: 0 })
  }, 35_000)

  it("negociação do mesmo modelo aguarda a unidade antes de registrar a aquisição do usado", async () => {
    await db.store.update({ where: { id: LOJA_A }, data: { codigoNumeracaoVenda: `Q${sufixo.slice(-5).toUpperCase()}` } })
    const id = await cadastrar(ADMIN_A, { modelo: "Disputa de negociação", precoVenda: 100, checklist: { liga: "PASS" } })
    ok(await apa.registrarConferenciaRestricao(GERENTE_A, id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
    ok(await apa.liberarParaVenda(GERENTE_A, id, D))
    const { produtoId } = await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })
    const linha = { inventoryId: produtoId, produtoId, name: "Disputa de negociação", quantity: 1, unitPrice: 100, lineTotal: 100,
      deviceSale: { version: 1 as const, aparelhoId: id, contratualDias: 0 } }
    const vendaBase = { at: new Date().toISOString(), total: 100, clienteId: clienteA, sessaoId: sessaoA, lines: [linha] }
    const imeiUsado = imei()
    const unidadeTravada = Promise.withResolvers<void>()

    const venda = db.$transaction(async (tx) => {
      await apa.lockUnitTx(tx, LOJA_A, id)
      unidadeTravada.resolve()
      await aguardarSessaoBloqueada(tx)
      return upsertVendaInTransaction(tx, LOJA_A, {
        ...vendaBase, id: `VDA-COM-${sufixo}-NEGOCIACAO-CONCORRENTE`, paymentBreakdown: { dinheiro: 100 },
      }, "Operador QA", { enforceStock: true, requireCaixaSession: true })
    }, { timeout: 25_000 })
    const negociacao = unidadeTravada.promise.then(() => negociarUsadoComoPagamento(ADMIN_A, {
      operationId: op(), clienteId: clienteA, valorUsadoCentavos: 5000,
      aparelho: { marca: "Apple", modelo: "Disputa de negociação", condicao: "usado", imei1: imeiUsado, produtoId },
      venda: { ...vendaBase, paymentBreakdown: { dinheiro: 50 } },
    }, db))
    const [vendaResultado, negociacaoResultado] = await Promise.allSettled([venda, negociacao])
    expect(vendaResultado).toMatchObject({ status: "fulfilled", value: { replayed: false } })
    expect(negociacaoResultado).toMatchObject({ status: "rejected", reason: { deviceCode: "APARELHO_JA_VENDIDO" } })
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, imei1: imeiUsado } })).toBe(0)
    expect(await db.aparelhoVenda.count({ where: { storeId: LOJA_A, aparelhoId: id } })).toBe(1)
  }, 35_000)
})

describe("Brindes e venda retroativa no motor real (cenários 19, 20, 22)", () => {
  it("brinde: linha de preço zero baixa o estoque pelo custo médio, sem receita; comercial validado é gravado", async () => {
    const pelicula = await produtoComSaldo(LOJA_A, "Pelicula", 5, 4)
    const capa = await produtoComSaldo(LOJA_A, "Capa", 5, 10)
    const raw = {
      id: `VDA-COM-${sufixo}-2`, at: new Date().toISOString(), total: 50, sessaoId: sessaoA, paymentBreakdown: { pix: 50 },
      lines: [
        { inventoryId: capa, produtoId: capa, name: "Capa", quantity: 1, unitPrice: 50, lineTotal: 50 },
        { inventoryId: pelicula, produtoId: pelicula, name: "Película", quantity: 1, unitPrice: 0, lineTotal: 0 },
      ],
      comercial: { brindes: [{ lineIndex: 1, motivo: "Cortesia na compra da capa" }] },
    }
    const v = validarComercialVenda(raw, { agora: new Date(), operador: "QA", recursos: { retroativa: true, brindes: true }, limiteDias: 30, podeRetroativa: true, sessao: null })
    if (!v.ok) throw new Error(v.code)
    const r = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, raw as unknown as SalePayload, "QA", { enforceStock: true, requireCaixaSession: true, comercial: v.comercial }), { timeout: 30_000 })
    const venda = await db.venda.findUniqueOrThrow({ where: { id: r.venda.id } })
    expect((venda.payload as { comercial?: { brindes?: unknown[] } }).comercial?.brindes).toHaveLength(1)
    expect(venda.total).toBe(50)
    const mov = await db.movimentacaoEstoque.findFirstOrThrow({ where: { storeId: LOJA_A, produtoId: pelicula, tipo: "saida", origem: "pdv" } })
    expect(mov.custoUnitario).toBe(4)
    expect((await db.produto.findUniqueOrThrow({ where: { id: pelicula } })).stock).toBe(4)
  })

  it("regularização: venda e pagamento de ontem lançados na sessão ORIGINAL fechada, sem tocar o caixa de hoje", async () => {
    const abertaEm = new Date(Date.now() - 2 * 86_400_000)
    const fechadaEm = new Date(abertaEm.getTime() + 10 * 3_600_000)
    const sessaoAntiga = await db.sessaoCaixa.create({ data: { storeId: LOJA_A, operador: "Caixa QA", status: "FECHADA", abertaEm, fechadaEm } })
    const at = new Date(abertaEm.getTime() + 3 * 3_600_000)
    const capa = await produtoComSaldo(LOJA_A, "CapaRetro", 3, 10)
    const { diaNaLojaV3 } = await import("@/lib/operacoes-v3/datas-operacionais-model")
    const raw = {
      id: `VDA-COM-${sufixo}-3`, at: at.toISOString(), total: 40, sessaoId: sessaoAntiga.id, paymentBreakdown: { dinheiro: 40 },
      lines: [{ inventoryId: capa, produtoId: capa, name: "Capa", quantity: 1, unitPrice: 40, lineTotal: 40 }],
      comercial: { retroativa: { modo: "regularizacao", dataEfetivaVenda: diaNaLojaV3(at.toISOString(), "America/Sao_Paulo"), justificativa: "Venda de anteontem esquecida no caderno" } },
    }
    const v = validarComercialVenda(raw, {
      agora: new Date(), operador: "Gerente QA", recursos: { retroativa: true, brindes: true }, limiteDias: 30, podeRetroativa: true,
      sessao: { id: sessaoAntiga.id, status: "FECHADA", abertaEm, fechadaEm },
    })
    if (!v.ok) throw new Error(`${v.code}: ${v.error}`)
    expect(v.allowClosedOriginalSession).toBe(true)
    const r = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, raw as unknown as SalePayload, "QA", {
      enforceStock: true, requireCaixaSession: true, allowClosedOriginalSession: v.allowClosedOriginalSession, comercial: v.comercial,
    }), { timeout: 30_000 })
    const venda = await db.venda.findUniqueOrThrow({ where: { id: r.venda.id } })
    expect(venda.at.toISOString()).toBe(at.toISOString())
    expect((venda.payload as { retroactiveSync?: boolean }).retroactiveSync).toBe(true)
    expect((venda.payload as { reason?: string }).reason).toBe("regularizacao_retroativa")
    const mov = await db.movimentacaoFinanceira.findFirstOrThrow({ where: { storeId: LOJA_A, referenciaId: venda.pedidoId } })
    expect(mov.createdAt.getTime()).toBe(at.getTime())
    // Sem o contrato validado, a mesma sessão fechada continua bloqueada.
    const outra = { ...raw, id: `VDA-COM-${sufixo}-4` }
    await expect(db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, outra as unknown as SalePayload, "QA", { enforceStock: true, requireCaixaSession: true })))
      .rejects.toThrow()
  })
})

describe("Implantação — saldo inicial sem financeiro (cenários 8, 9)", () => {
  it("produto zerado recebe saldo inicial uma única vez, sem movimento financeiro", async () => {
    const p = await produtoComSaldo(LOJA_A, "Cabo", 0, 0)
    const antes = await contagens(LOJA_A)
    const body = { produtoId: p, quantidade: 12, custoStatus: "estimado", custoUnitarioCentavos: 850, justificativa: "Contagem física na implantação" }
    const r1 = await registrarSaldoInicial({ storeId: LOJA_A, actorLabel: "QA" }, body, db)
    expect(r1).toMatchObject({ ok: true, replay: false })
    expect((await db.produto.findUniqueOrThrow({ where: { id: p } })).stock).toBe(12)
    expect(await registrarSaldoInicial({ storeId: LOJA_A, actorLabel: "QA" }, body, db)).toMatchObject({ ok: true, replay: true })
    expect(await registrarSaldoInicial({ storeId: LOJA_A, actorLabel: "QA" }, { ...body, quantidade: 13 }, db)).toMatchObject({ ok: false, code: "SALDO_INICIAL_JA_REGISTRADO" })
    expect((await db.produto.findUniqueOrThrow({ where: { id: p } })).stock).toBe(12)
    expect(await contagens(LOJA_A)).toEqual(antes)
    const comSaldo = await produtoComSaldo(LOJA_A, "Fone", 2, 20)
    expect(await registrarSaldoInicial({ storeId: LOJA_A, actorLabel: "QA" }, { ...body, produtoId: comSaldo }, db)).toMatchObject({ ok: false, code: "SALDO_EXISTENTE" })
  })
  it("mercadoria preexistente só é marcada com o modo de implantação ligado", async () => {
    const id = await cadastrar(ADMIN_A)
    expect(await custos.atualizarPerfil(GERENTE_A, id, { preexistente: true }, { implantacaoAtiva: false }, D)).toMatchObject({ ok: false, code: "IMPLANTACAO_DESLIGADA" })
    ok(await custos.atualizarPerfil(GERENTE_A, id, { preexistente: true, categoria: "televisor" }, { implantacaoAtiva: true }, D))
  })
})

describe("Correções da revisão independente (P1-1, P1-3, P2-1, P2-6, P2-7)", () => {
  it("P1-1: cadastro por técnico (custo forçado a 0) congela custo INCOMPLETO, nunca margem de 100%", async () => {
    const id = await cadastrar(TECNICO_A, { custoAquisicao: 900, precoVenda: 0, checklist: { liga: "PASS" }, observacoes: "" })
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })).custoAquisicao).toBe(0)
    await db.aparelhoFisico.update({ where: { id }, data: { precoVenda: 1200 } })
    ok(await apa.registrarConferenciaRestricao(GERENTE_A, id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
    ok(await apa.liberarParaVenda(GERENTE_A, id, D))
    const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })
    const sale = {
      id: `VDA-COM-${sufixo}-p11`, at: new Date().toISOString(), total: 1200, clienteId: clienteA, customerName: "Cliente QA", sessaoId: sessaoA,
      paymentBreakdown: { pix: 1200 },
      lines: [{ inventoryId: unit.produtoId, produtoId: unit.produtoId, name: "iPhone 11", quantity: 1, unitPrice: 1200, lineTotal: 1200, deviceSale: { version: 1, aparelhoId: id, contratualDias: 0 } }],
    } as unknown as SalePayload
    const r = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, sale, "QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 30_000 })
    expect(await db.comercialVendaCusto.findFirstOrThrow({ where: { vendaId: r.venda.id } })).toMatchObject({ custoAquisicaoCentavos: null, custoTotalCentavos: null, completo: false })
  })

  it("P1-3: o mesmo operationId em OUTRA unidade cria outra obrigação (nunca reaproveita o título da primeira)", async () => {
    const [a, b] = await Promise.all([cadastrar(ADMIN_A), cadastrar(ADMIN_A)])
    const body = { operationId: op(), origem: "nova_compra", categoria: "peca", descricao: "Tela", valorCentavos: 10000 }
    const ra = ok(await lancar(GERENTE_A, a, body))
    const rb = ok(await lancar(GERENTE_A, b, body))
    expect(rb.lancamento.contaPagarTituloId).not.toBe(ra.lancamento.contaPagarTituloId)
    expect(await db.contaPagarTitulo.count({ where: { id: { in: [ra.lancamento.contaPagarTituloId!, rb.lancamento.contaPagarTituloId!] } } })).toBe(2)
  })

  it("P2-1: título cancelado ou com valor alterado depois do primeiro rateio não continua sendo apropriado", async () => {
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-p21`, descricao: "3 baterias", valor: 300, status: "pendente" } })
    const [u1, u2, u3] = await Promise.all([cadastrar(ADMIN_A), cadastrar(ADMIN_A), cadastrar(ADMIN_A)])
    const link = (id: string) => lancar(GERENTE_A, id, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", descricao: "Bateria", origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 3, semEntradaEstoque: true } })
    ok(await link(u1))
    await db.contaPagarTitulo.update({ where: { id: t.id }, data: { valor: 450 } })
    expect(await link(u2)).toMatchObject({ ok: false, code: "TITULO_ALTERADO" })
    await db.contaPagarTitulo.update({ where: { id: t.id }, data: { valor: 300, status: "cancelado" } })
    expect(await link(u3)).toMatchObject({ ok: false, code: "TITULO_CANCELADO" })
  })

  it("P2-7: sem permissão no Financeiro não cria obrigação nem rateia título", async () => {
    const id = await cadastrar(ADMIN_A)
    const semFin = { view: false, edit: false }
    expect(await lancar(GERENTE_A, id, { operationId: op(), origem: "nova_compra", categoria: "peca", descricao: "Tela", valorCentavos: 100 }, D, semFin))
      .toMatchObject({ ok: false, status: 403, code: "SEM_PERMISSAO_FINANCEIRO" })
    expect(await lancar(GERENTE_A, id, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: "x", quantidadeTotal: 1, semEntradaEstoque: true } }, D, { view: false, edit: true }))
      .toMatchObject({ ok: false, code: "SEM_PERMISSAO_FINANCEIRO" })
  })

  it("P2-6: saldo inicial com custo desconhecido é recusado quando o cadastro já tem custo", async () => {
    const p = await db.produto.create({ data: { storeId: LOJA_A, name: `Carregador ${sufixo}`, sku: `SKU-car-${sufixo}`, stock: 0, price: 50, precoCusto: 18 } })
    expect(await registrarSaldoInicial({ storeId: LOJA_A, actorLabel: "QA" }, { produtoId: p.id, quantidade: 3, custoStatus: "desconhecido", justificativa: "Achados na implantação" }, db))
      .toMatchObject({ ok: false, code: "CUSTO_CADASTRO_EXISTENTE" })
  })
})

describe("P2-2 — nenhuma dupla apropriação entre estoque e financeiro", () => {
  const entrada = (produtoId: string, qtd: number, custo: number, documento: string | null, chave: string) =>
    db.$transaction(async (tx) => {
      const r = await applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId: LOJA_A, principal: null, source: "estoque-actions", operatorLabel: "QA" },
        { kind: "entrada", produtoId, quantidade: qtd, custoUnitario: custo, origem: "manual", ...(documento ? { documento } : {}), idempotencyKey: chave })
      if (!r.ok) throw new Error(r.code)
    })

  it("vínculo exige declaração explícita de que a compra não entrou no estoque", async () => {
    const id = await cadastrar(ADMIN_A)
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-decl`, descricao: "2 conectores", valor: 60, status: "pago" } })
    expect(await lancar(GERENTE_A, id, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 2 } }))
      .toMatchObject({ ok: false, code: "DECLARACAO_ESTOQUE_OBRIGATORIA" })
  })

  it("compra que originou estoque (mesmo documento) é recusada no vínculo e precisa ser consumida pelo estoque", async () => {
    const id = await cadastrar(ADMIN_A)
    const doc = `NF-9911-${sufixo}`
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-nf`, descricao: "NF baterias", valor: 200, status: "pago", numeroDocumento: doc } })
    const bat = await db.produto.create({ data: { storeId: LOJA_A, name: `Bateria ${sufixo}`, sku: `SKU-bat-${sufixo}`, stock: 0, price: 150 } })
    await entrada(bat.id, 2, 100, doc, `qa-nf:${bat.id}`)
    expect(await lancar(GERENTE_A, id, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 2, semEntradaEstoque: true } }))
      .toMatchObject({ ok: false, code: "ORIGEM_COM_ENTRADA_ESTOQUE" })
    // O caminho correto continua aberto: consumo pelo estoque, ao custo histórico da entrada.
    expect(ok(await lancar(GERENTE_A, id, { operationId: op(), origem: "estoque", categoria: "peca", produtoId: bat.id })).lancamento.valorCentavos).toBe(10000)
  })

  it("simétrico: material cuja entrada veio de um título já apropriado direto não pode ser consumido do estoque", async () => {
    const [u1, u2] = await Promise.all([cadastrar(ADMIN_A), cadastrar(ADMIN_A)])
    const doc = `NF-7070-${sufixo}`
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-sim`, descricao: "2 telas", valor: 300, status: "pago", numeroDocumento: doc } })
    ok(await lancar(GERENTE_A, u1, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 2, semEntradaEstoque: true } }))
    const tela = await db.produto.create({ data: { storeId: LOJA_A, name: `Tela sim ${sufixo}`, sku: `SKU-sim-${sufixo}`, stock: 0, price: 300 } })
    await entrada(tela.id, 2, 150, doc, `qa-sim:${tela.id}`)
    expect(await lancar(GERENTE_A, u2, { operationId: op(), origem: "estoque", categoria: "peca", produtoId: tela.id }))
      .toMatchObject({ ok: false, code: "CONSUMO_ORIGEM_JA_APROPRIADA" })
    // E o título, agora com entrada de estoque compatível, também deixa de aceitar novos rateios.
    expect(await lancar(GERENTE_A, u2, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 2, semEntradaEstoque: true } }))
      .toMatchObject({ ok: false, code: "ORIGEM_COM_ENTRADA_ESTOQUE" })
  })

  it("saldo de implantação com custo desconhecido: consumo não confirma o custo médio diluído", async () => {
    const id = await cadastrar(ADMIN_A)
    const cabo = await db.produto.create({ data: { storeId: LOJA_A, name: `Cabo flat ${sufixo}`, sku: `SKU-flat-${sufixo}`, stock: 0, price: 40 } })
    ok(await registrarSaldoInicial({ storeId: LOJA_A, actorLabel: "QA" }, { produtoId: cabo.id, quantidade: 5, custoStatus: "desconhecido", justificativa: "Encontrados no depósito, sem nota" }, db))
    await entrada(cabo.id, 5, 20, null, `qa-flat:${cabo.id}`)
    const l = ok(await lancar(GERENTE_A, id, { operationId: op(), origem: "estoque", categoria: "peca", produtoId: cabo.id }))
    expect(l.lancamento).toMatchObject({ valorCentavos: null, custoStatus: "desconhecido" })
    expect(ok(await custos.obterProntuario(GERENTE_A, id, {}, D)).composicao?.completo).toBe(false)
  })
})

describe("P2-4 — ajuste retroativo auditado de caixa (cenários B e C)", () => {
  it("cenário B grava evento por forma de pagamento na sessão original; fechamento original intacto; replay sem duplicar", async () => {
    const abertaEm = new Date(Date.now() - 3 * 86_400_000)
    const fechadaEm = new Date(abertaEm.getTime() + 9 * 3_600_000)
    const fechamento = { totalContado: 123.45, operador: "Caixa QA original" }
    const sessao = await db.sessaoCaixa.create({ data: { storeId: LOJA_A, operador: "Caixa QA original", status: "FECHADA", abertaEm, fechadaEm, saldoFinal: 123.45, payload: fechamento } })
    const at = new Date(abertaEm.getTime() + 2 * 3_600_000)
    const capa = await produtoComSaldo(LOJA_A, "CapaB", 2, 10)
    const { diaNaLojaV3 } = await import("@/lib/operacoes-v3/datas-operacionais-model")
    const raw = {
      id: `VDA-COM-${sufixo}-b1`, at: at.toISOString(), total: 60, sessaoId: sessao.id, paymentBreakdown: { dinheiro: 20, pix: 40 },
      lines: [{ inventoryId: capa, produtoId: capa, name: "Capa", quantity: 1, unitPrice: 60, lineTotal: 60 }],
      comercial: { retroativa: { modo: "regularizacao", dataEfetivaVenda: diaNaLojaV3(at.toISOString(), "America/Sao_Paulo"), justificativa: "Venda e pagamento anotados no caderno" } },
    }
    const v = validarComercialVenda(raw, { agora: new Date(), operador: "Gerente QA", recursos: { retroativa: true, brindes: true }, limiteDias: 30, podeRetroativa: true, sessao: { id: sessao.id, status: "FECHADA", abertaEm, fechadaEm } })
    if (!v.ok) throw new Error(v.code)
    const vender = () => db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, raw as unknown as SalePayload, "QA", { enforceStock: true, requireCaixaSession: true, allowClosedOriginalSession: true, comercial: v.comercial }), { timeout: 30_000 })
    const r = await vender()
    const regs = await db.caixaRegularizacao.findMany({ where: { storeId: LOJA_A, vendaId: r.venda.id }, orderBy: { formaPagamento: "asc" } })
    expect(regs.map((x) => [x.formaPagamento, x.valorCentavos, x.sessaoId, x.tipo])).toEqual([
      ["dinheiro", 2000, sessao.id, "venda_retroativa_sessao_fechada"], ["pix", 4000, sessao.id, "venda_retroativa_sessao_fechada"],
    ])
    expect(regs[0]).toMatchObject({ operador: "Gerente QA", justificativa: "Venda e pagamento anotados no caderno" })
    const s2 = await db.sessaoCaixa.findUniqueOrThrow({ where: { id: sessao.id } })
    expect(s2).toMatchObject({ status: "FECHADA", saldoFinal: 123.45, operador: "Caixa QA original", payload: fechamento })
    expect(s2.fechadaEm?.getTime()).toBe(fechadaEm.getTime())
    await vender()
    expect(await db.caixaRegularizacao.count({ where: { storeId: LOJA_A, vendaId: r.venda.id } })).toBe(2)
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA_A, referenciaId: r.venda.pedidoId } })).toBe(1)
    expect(await sqlErro(db.$executeRaw`UPDATE "caixa_regularizacoes" SET "valorCentavos" = 1 WHERE "vendaId" = ${r.venda.id}`)).toMatch(/COMERCIAL_APPEND_ONLY/)
  })

  it("cenário C liga o pagamento já registrado sem criar outra entrada nem exigir caixa; não reaproveita o mesmo pagamento", async () => {
    const pagamento = await db.movimentacaoFinanceira.create({ data: { storeId: LOJA_A, tipo: "entrada", origem: "manual", valor: 80, descricao: "Pix recebido sem venda", createdAt: new Date(Date.now() - 2 * 86_400_000) } })
    const capa = await produtoComSaldo(LOJA_A, "CapaC", 3, 10)
    const { hojeNaLojaV3, somarDiasCivisV3 } = await import("@/lib/operacoes-v3/datas-operacionais-model")
    const efetiva = somarDiasCivisV3(hojeNaLojaV3(new Date(), "America/Sao_Paulo"), -2)
    const mk = (n: number) => ({
      id: `VDA-COM-${sufixo}-c${n}`, at: new Date().toISOString(), total: 80, paymentBreakdown: { pix: 80 },
      lines: [{ inventoryId: capa, produtoId: capa, name: "Capa", quantity: 1, unitPrice: 80, lineTotal: 80 }],
      comercial: { retroativa: { modo: "pagamento_existente", dataEfetivaVenda: efetiva, justificativa: "Pix recebido antes, venda registrada agora", pagamentoExistente: { tipo: "movimentacao_financeira", id: pagamento.id } } },
    })
    const ctxC = { agora: new Date(), operador: "Gerente QA", recursos: { retroativa: true, brindes: true }, limiteDias: 30, podeRetroativa: true, sessao: null }
    const vender = (raw: ReturnType<typeof mk>) => {
      const v = validarComercialVenda(raw, ctxC)
      if (!v.ok) throw new Error(v.code)
      return db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, raw as unknown as SalePayload, "QA", { enforceStock: true, requireCaixaSession: true, comercial: v.comercial }), { timeout: 30_000 })
    }
    const abertas = await db.sessaoCaixa.findMany({ where: { storeId: LOJA_A, status: "ABERTA" }, select: { id: true } })
    await db.sessaoCaixa.updateMany({ where: { id: { in: abertas.map((x) => x.id) } }, data: { status: "FECHADA", fechadaEm: new Date() } })
    try {
      const r = await vender(mk(1))
      expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA_A, referenciaId: r.venda.pedidoId } })).toBe(0)
      expect(await db.caixaRegularizacao.findFirstOrThrow({ where: { vendaId: r.venda.id } })).toMatchObject({ tipo: "pagamento_existente_vinculado", origemPagamentoId: pagamento.id, valorCentavos: 8000 })
      await expect(vender(mk(2))).rejects.toThrow(/já foi vinculado/)
      // Valor divergente também é recusado.
      const outro = await db.movimentacaoFinanceira.create({ data: { storeId: LOJA_A, tipo: "entrada", origem: "manual", valor: 79, descricao: "Pix parcial" } })
      const m3 = mk(3)
      m3.comercial.retroativa.pagamentoExistente.id = outro.id
      await expect(vender(m3)).rejects.toThrow(/difere/)
    } finally {
      await db.sessaoCaixa.updateMany({ where: { id: { in: abertas.map((x) => x.id) } }, data: { status: "ABERTA", fechadaEm: null } })
    }
  })
})

describe("Venda retroativa — cenário D (aparelho vendido antes da implantação)", () => {
  it("vincula unidade a venda já registrada, sem estoque nem caixa, com garantia pela entrega efetiva; cancelamento/troca genéricos ficam bloqueados", async () => {
    const cel = await produtoComSaldo(LOJA_A, "CelularGenerico", 1, 900)
    const sale = {
      id: `VDA-COM-${sufixo}-d1`, at: new Date(Date.now() - 20 * 86_400_000).toISOString(), total: 1500, clienteId: clienteA, customerName: "Cliente QA",
      paymentBreakdown: { dinheiro: 1500 },
      lines: [{ inventoryId: cel, produtoId: cel, name: "Celular (anterior ao sistema)", quantity: 1, unitPrice: 1500, lineTotal: 1500 }],
    } as unknown as SalePayload
    const abertas = await db.sessaoCaixa.findMany({ where: { storeId: LOJA_A, status: "ABERTA" }, select: { id: true } })
    const v = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, sale, "QA", { enforceStock: true }), { timeout: 30_000 })
    const movAntes = await db.movimentacaoEstoque.count({ where: { storeId: LOJA_A } })
    const finAntes = await db.movimentacaoFinanceira.count({ where: { storeId: LOJA_A } })
    const { hojeNaLojaV3, somarDiasCivisV3 } = await import("@/lib/operacoes-v3/datas-operacionais-model")
    const hoje = hojeNaLojaV3(new Date(), "America/Sao_Paulo")
    const imeiD = imei()
    const body = {
      operationId: op(), pedidoId: v.venda.pedidoId, dataVenda: somarDiasCivisV3(hoje, -20), dataEntrega: somarDiasCivisV3(hoje, -19),
      precoVenda: 1500, contratualDias: 90, justificativa: "Aparelho vendido antes de usarmos o sistema",
      aparelho: { marca: "Samsung", modelo: "Galaxy A54", condicao: "seminovo", imei1: imeiD },
    }
    const r = ok(await regularizarAparelhoVendidoAntes(GERENTE_A, body, D))
    const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelhoId } })
    expect(unit).toMatchObject({ status: "vendido", propriedade: "loja" })
    expect((await db.produto.findUniqueOrThrow({ where: { id: unit.produtoId } })).stock).toBe(0)
    expect(await db.movimentacaoEstoque.count({ where: { storeId: LOJA_A } })).toBe(movAntes)
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA_A } })).toBe(finAntes)
    const av = await db.aparelhoVenda.findFirstOrThrow({ where: { aparelhoId: unit.id } })
    expect(av).toMatchObject({ vendaId: v.venda.id, status: "ativa", legalDias: 90, contratualDias: 90 })
    // Cobertura = entrega efetiva + contratual + legal (somadas).
    expect(av.coberturaFim.toISOString().slice(0, 10)).toBe(somarDiasCivisV3(somarDiasCivisV3(hoje, -19), 180))
    expect((await db.comercialPerfilUnidade.findFirstOrThrow({ where: { aparelhoId: unit.id } })).preexistente).toBe(true)
    // Replay e duplicidade.
    expect(ok(await regularizarAparelhoVendidoAntes(GERENTE_A, body, D)).replay).toBe(true)
    expect(await regularizarAparelhoVendidoAntes(GERENTE_A, { ...body, operationId: op() }, D)).toMatchObject({ ok: false, code: "APARELHO_JA_REGULARIZADO" })
    // Vendedor não regulariza; preço acima do total é recusado.
    expect(await regularizarAparelhoVendidoAntes(VENDEDOR_A, { ...body, operationId: op() }, D)).toMatchObject({ ok: false, status: 403 })
    expect(await regularizarAparelhoVendidoAntes(GERENTE_A, { ...body, operationId: op(), precoVenda: 9999, aparelho: { ...body.aparelho, imei1: imei() } }, D)).toMatchObject({ ok: false, code: "PRECO_ACIMA_DA_VENDA" })
    // Cancelamento/troca genéricos dessa venda deixariam a garantia ativa: guarda fail-closed.
    expect(await db.$transaction((tx) => vendaTemAparelhoForaDoPayloadTx(tx, { storeId: LOJA_A, vendaId: v.venda.id, aparelhoIdsNoPayload: [] }))).toBe(true)
    // P3: a recusa segue fail-closed e diz o próximo passo concreto (termo, onde atender, quem acionar).
    for (const operacao of ["cancelamento", "troca_devolucao"] as const) {
      const msg = await db.$transaction((tx) => bloqueioReversaoCenarioDTx(tx, { storeId: LOJA_A, vendaId: v.venda.id, aparelhoIdsNoPayload: [] }, operacao))
      expect(msg).toContain(`${unit.codigoInterno} (termo ${r.numeroGarantia})`)
      expect(msg).toContain("nada foi alterado")
      expect(msg).toContain("Próximo passo: para defeito ou garantia, atenda pelo termo em Cadastros HUB → Aparelhos → Garantias")
      expect(msg).toContain(`a venda ${v.venda.pedidoId} e o termo ${r.numeroGarantia}`)
    }
    expect(await db.$transaction((tx) => bloqueioReversaoCenarioDTx(tx, { storeId: LOJA_A, vendaId: v.venda.id, aparelhoIdsNoPayload: [unit.id] }, "cancelamento"))).toBeNull()
    expect(abertas.length).toBeGreaterThan(0)
  })

  it("P3: valor acumulado nunca supera a venda; o mesmo aparelho não é regularizado em duas vendas, nem em paralelo", async () => {
    const { hojeNaLojaV3, somarDiasCivisV3 } = await import("@/lib/operacoes-v3/datas-operacionais-model")
    const hoje = hojeNaLojaV3(new Date(), "America/Sao_Paulo")
    const vendaComum = async (sufixoVenda: string, total: number) => {
      const p = await produtoComSaldo(LOJA_A, `CelD${sufixoVenda}`, 2, 500)
      const sale = {
        id: `VDA-COM-${sufixo}-${sufixoVenda}`, at: new Date(Date.now() - 10 * 86_400_000).toISOString(), total, clienteId: clienteA, customerName: "Cliente QA",
        paymentBreakdown: { dinheiro: total },
        lines: [{ inventoryId: p, produtoId: p, name: "Celulares (anteriores ao sistema)", quantity: 2, unitPrice: total / 2, lineTotal: total }],
      } as unknown as SalePayload
      return (await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, sale, "QA", { enforceStock: true }), { timeout: 30_000 })).venda
    }
    const corpoD = (pedidoId: string, precoVenda: number, imeiD = imei()) => ({
      operationId: op(), pedidoId, dataVenda: somarDiasCivisV3(hoje, -10), precoVenda, contratualDias: 0,
      justificativa: "Aparelhos vendidos antes de usarmos o sistema", aparelho: { marca: "Samsung", modelo: "Galaxy A15", condicao: "seminovo", imei1: imeiD },
    })
    const v1 = await vendaComum("d2", 2000)
    ok(await regularizarAparelhoVendidoAntes(GERENTE_A, corpoD(v1.pedidoId, 1200), D))
    // Cada preço cabe no total (2.000), mas a soma 1.200 + 900 não: recusa com o disponível.
    const excede = await regularizarAparelhoVendidoAntes(GERENTE_A, corpoD(v1.pedidoId, 900), D)
    expect(excede).toMatchObject({ ok: false, status: 422, code: "REGULARIZACAO_EXCEDE_VENDA" })
    expect((excede as apa.Fail).message).toContain("800,00")
    ok(await regularizarAparelhoVendidoAntes(GERENTE_A, corpoD(v1.pedidoId, 800), D))
    expect(await db.aparelhoVenda.aggregate({ where: { vendaId: v1.id, status: "ativa" }, _sum: { precoVenda: true } })).toMatchObject({ _sum: { precoVenda: 2000 } })
    expect(await regularizarAparelhoVendidoAntes(GERENTE_A, corpoD(v1.pedidoId, 0.01), D)).toMatchObject({ ok: false, code: "REGULARIZACAO_EXCEDE_VENDA" })

    // Concorrência na MESMA venda: a trava da venda serializa; só uma cabe no saldo.
    const v2 = await vendaComum("d3", 1000)
    const par = await Promise.all([regularizarAparelhoVendidoAntes(GERENTE_A, corpoD(v2.pedidoId, 700), D), regularizarAparelhoVendidoAntes(GERENTE_A, corpoD(v2.pedidoId, 700), D)])
    expect(par.filter((x) => x.ok)).toHaveLength(1)
    expect(par.find((x) => !x.ok)).toMatchObject({ code: "REGULARIZACAO_EXCEDE_VENDA" })
    expect(await db.aparelhoVenda.count({ where: { vendaId: v2.id, status: "ativa" } })).toBe(1)

    // Mesmo aparelho em DUAS vendas diferentes, em paralelo: um só vínculo; o outro aponta a venda existente.
    const [v3, v4] = [await vendaComum("d4", 1000), await vendaComum("d5", 1000)]
    const mesmo = imei()
    const duas = await Promise.all([regularizarAparelhoVendidoAntes(GERENTE_A, corpoD(v3.pedidoId, 500, mesmo), D), regularizarAparelhoVendidoAntes(GERENTE_A, corpoD(v4.pedidoId, 500, mesmo), D)])
    expect(duas.filter((x) => x.ok)).toHaveLength(1)
    const recusa = duas.find((x) => !x.ok) as apa.Fail
    expect(recusa).toMatchObject({ status: 409, code: "APARELHO_JA_REGULARIZADO" })
    expect(recusa.message).toMatch(/já está vinculado à venda/)
    expect(await db.aparelhoVenda.count({ where: { storeId: LOJA_A, vendaId: { in: [v3.id, v4.id] } } })).toBe(1)
    expect(await db.aparelhoFisico.count({ where: { storeId: LOJA_A, imei1: mesmo } })).toBe(1)
  })
})


describe("Revisão final — correções (P2-1..P2-5, P3)", () => {
  it("transferência entre carteiras nunca vira 'pagamento já registrado' do cliente", async () => {
    const transf = await db.movimentacaoFinanceira.create({ data: { storeId: LOJA_A, tipo: "entrada", origem: "transferencia", valor: 55, descricao: "Transferência interna" } })
    const capa = await produtoComSaldo(LOJA_A, "CapaTransf", 2, 10)
    const { hojeNaLojaV3, somarDiasCivisV3 } = await import("@/lib/operacoes-v3/datas-operacionais-model")
    const raw = {
      id: `VDA-COM-${sufixo}-tr`, at: new Date().toISOString(), total: 55, paymentBreakdown: { pix: 55 },
      lines: [{ inventoryId: capa, produtoId: capa, name: "Capa", quantity: 1, unitPrice: 55, lineTotal: 55 }],
      comercial: { retroativa: { modo: "pagamento_existente", dataEfetivaVenda: somarDiasCivisV3(hojeNaLojaV3(new Date(), "America/Sao_Paulo"), -1), justificativa: "Teste de transferência indevida", pagamentoExistente: { tipo: "movimentacao_financeira", id: transf.id } } },
    }
    const v = validarComercialVenda(raw, { agora: new Date(), operador: "QA", recursos: { retroativa: true, brindes: true }, limiteDias: 30, podeRetroativa: true, sessao: null })
    if (!v.ok) throw new Error(v.code)
    await expect(db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, raw as unknown as SalePayload, "QA", { enforceStock: true, requireCaixaSession: true, comercial: v.comercial })))
      .rejects.toThrow(/recebimento manual avulso/)
  })

  it("verificação reversa por fornecedor: título sem documento apropriado direto bloqueia consumo de entrada do mesmo fornecedor", async () => {
    const [u1, u2] = await Promise.all([cadastrar(ADMIN_A), cadastrar(ADMIN_A)])
    const forn = await db.fornecedor.create({ data: { storeId: LOJA_A, name: `Distribuidora Rev ${sufixo}` } })
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-rev`, descricao: "Conectores sem NF", valor: 40, status: "pago", fornecedorId: forn.id } })
    ok(await lancar(GERENTE_A, u1, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 2, semEntradaEstoque: true } }))
    const con = await db.produto.create({ data: { storeId: LOJA_A, name: `Conector rev ${sufixo}`, sku: `SKU-rev-${sufixo}`, stock: 0, price: 40 } })
    await db.$transaction(async (tx) => {
      const r = await applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId: LOJA_A, principal: null, source: "estoque-actions", operatorLabel: "QA" },
        { kind: "entrada", produtoId: con.id, quantidade: 2, custoUnitario: 20, origem: "manual", fornecedor: forn.name, idempotencyKey: `qa-rev:${con.id}` })
      if (!r.ok) throw new Error(r.code)
    })
    expect(await lancar(GERENTE_A, u2, { operationId: op(), origem: "estoque", categoria: "peca", produtoId: con.id }))
      .toMatchObject({ ok: false, code: "CONSUMO_ORIGEM_JA_APROPRIADA" })
  })

  it("material preexistente é recusado quando o produto tem QUALQUER saldo (mesmo menor que a quantidade)", async () => {
    const id = await cadastrar(ADMIN_A)
    const tela = await produtoComSaldo(LOJA_A, "TelaParcial", 1, 80)
    expect(await lancar(GERENTE_A, id, {
      operationId: op(), origem: "preexistente", categoria: "peca", produtoId: tela, quantidade: 3, descricao: "Telas", valorCentavos: 24000, justificativa: "Telas antigas já pagas",
    })).toMatchObject({ ok: false, code: "PREEXISTENTE_EM_ESTOQUE" })
  })
})

describe("Isolamento entre lojas e permissões (cenários 37, 38)", () => {
  it("loja B não lê, não lança e não rateia custo da loja A", async () => {
    const id = await cadastrar(ADMIN_A)
    expect(await custos.obterProntuario(ADMIN_B, id, {}, D)).toMatchObject({ ok: false, code: "NAO_ENCONTRADO" })
    expect(await lancar(ADMIN_B, id, { operationId: op(), origem: "gerencial", descricao: "x", valorCentavos: 1 }, D)).toMatchObject({ ok: false, code: "NAO_ENCONTRADO" })
    const tituloA = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-iso`, descricao: "Compra A", valor: 100, status: "pendente" } })
    const idB = await cadastrar(ADMIN_B)
    expect(await lancar(ADMIN_B, idB, {
      operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: tituloA.id, quantidadeTotal: 1, semEntradaEstoque: true },
    }, D)).toMatchObject({ ok: false, code: "TITULO_NAO_ENCONTRADO" })
    expect(await registrarSaldoInicial({ storeId: LOJA_B, actorLabel: "QA" }, { produtoId: await produtoComSaldo(LOJA_A, "Iso", 0, 0), quantidade: 1, custoStatus: "desconhecido", justificativa: "teste de isolamento" }, db))
      .toMatchObject({ ok: false, code: "PRODUTO_NAO_ENCONTRADO" })
  })
  it("Gestor Money não publicado: vínculo fica fail-closed", async () => {
    const id = await cadastrar(ADMIN_A)
    expect(await lancar(GERENTE_A, id, {
      operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "gestor_money_gasto", referenciaId: "g1", quantidadeTotal: 1 },
    }, D)).toMatchObject({ ok: false, code: "GESTOR_MONEY_NAO_DISPONIVEL" })
  })
})

describe("P3 — regularização auditada de custo desconhecido", () => {
  const nf = (numero = "NF-123") => ({ tipo: "nota_fiscal", numero })
  const regUnidade = (c: apa.AparelhoCtx, id: string, body: unknown, fin: custos.FinanceiroAcesso = finDe(c)) => regularizarCustoAquisicaoUnidade(c, id, body, fin, D)

  it("unidade: evidência + valor + justificativa + permissão; append-only, replay idempotente, composição passa a completa", async () => {
    const id = await cadastrar(ADMIN_A, { custoAquisicao: 0 })
    ok(await custos.atualizarPerfil(GERENTE_A, id, { custoAquisicaoStatus: "desconhecido", custoAquisicaoJustificativa: "Comprado antes do sistema, sem nota à mão" }, { implantacaoAtiva: true }, D))
    expect(ok(await custos.obterProntuario(GERENTE_A, id, {}, D)).composicao).toMatchObject({ aquisicaoStatus: "desconhecido", completo: false, totalCentavos: null })
    const eventosAntes = await db.aparelhoEvento.findMany({ where: { aparelhoId: id }, orderBy: { createdAt: "asc" } })
    const body = { operationId: op(), valorCentavos: 25000, justificativa: "Nota fiscal de compra localizada no arquivo", evidencia: nf() }

    // Sem permissão / sem evidência / justificativa curta / valor zero: nada é gravado.
    expect(await regUnidade(VENDEDOR_A, id, body)).toMatchObject({ ok: false, status: 403, code: "SEM_PERMISSAO_CUSTO" })
    expect(await regUnidade(GERENTE_A, id, { ...body, evidencia: undefined })).toMatchObject({ ok: false, code: "EVIDENCIA_OBRIGATORIA" })
    expect(await regUnidade(GERENTE_A, id, { ...body, evidencia: { tipo: "recibo", numero: "" } })).toMatchObject({ ok: false, code: "EVIDENCIA_OBRIGATORIA" })
    expect(await regUnidade(GERENTE_A, id, { ...body, justificativa: "curta" })).toMatchObject({ ok: false, code: "JUSTIFICATIVA_OBRIGATORIA" })
    expect(await regUnidade(GERENTE_A, id, { ...body, valorCentavos: 0 })).toMatchObject({ ok: false, code: "VALOR_OBRIGATORIO" })
    expect(await regUnidade(GERENTE_A, id, { ...body, valorCentavos: 250.5 })).toMatchObject({ ok: false, code: "VALOR_OBRIGATORIO" })
    // Título de Contas a Pagar como evidência: exige Financeiro e valor que cubra o custo.
    const titulo = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-regcusto-${sufixo}`, descricao: "Compra antiga", valor: 100, status: "pago", numeroDocumento: "NF-900" } })
    const evTitulo = { tipo: "conta_pagar", contaPagarTituloId: titulo.id }
    expect(await regUnidade(GERENTE_A, id, { ...body, operationId: op(), evidencia: evTitulo }, { view: false, edit: false })).toMatchObject({ ok: false, code: "SEM_PERMISSAO_FINANCEIRO" })
    expect(await regUnidade(GERENTE_A, id, { ...body, operationId: op(), evidencia: evTitulo })).toMatchObject({ ok: false, status: 422, code: "EVIDENCIA_DIVERGENTE" })
    expect(await db.aparelhoEvento.count({ where: { aparelhoId: id } })).toBe(eventosAntes.length)

    const r = ok(await regUnidade(GERENTE_A, id, body))
    expect(r).toMatchObject({ replay: false, custoAquisicaoCentavos: 25000, custoStatus: "conhecido" })
    expect(await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })).toMatchObject({ custoAquisicao: 250, custoTotal: 250 })
    expect(await db.comercialPerfilUnidade.findFirstOrThrow({ where: { aparelhoId: id } })).toMatchObject({ custoAquisicaoStatus: "conhecido" })
    expect(ok(await custos.obterProntuario(GERENTE_A, id, {}, D)).composicao).toMatchObject({ aquisicaoStatus: "conhecido", aquisicaoCentavos: 25000, completo: true })
    // Append-only: eventos anteriores intactos + UM evento novo com de → para, evidência, quem e quando.
    const eventosDepois = await db.aparelhoEvento.findMany({ where: { aparelhoId: id }, orderBy: { createdAt: "asc" } })
    expect(eventosDepois.length).toBe(eventosAntes.length + 1)
    for (const e of eventosAntes) expect(JSON.stringify(eventosDepois.find((x) => x.id === e.id))).toBe(JSON.stringify(e))
    const ev = eventosDepois.find((e) => e.tipo === "custo_aquisicao_regularizado")!
    expect(ev).toMatchObject({ operador: "QA GERENTE", idempotencyKey: `custo-regularizado:${id}:${body.operationId}` })
    expect(ev.dados).toMatchObject({
      statusAnterior: "desconhecido", statusNovo: "conhecido", custo: { deCentavos: 0, paraCentavos: 25000 },
      anterior: { custoAquisicaoStatus: "desconhecido", custoAquisicaoJustificativa: "Comprado antes do sistema, sem nota à mão" },
      evidencia: { tipo: "nota_fiscal", numero: "NF-123" }, justificativa: body.justificativa, custoCongeladoAlterado: false,
    })
    // Replay: mesma operação = mesmo resultado, nada novo; outro conteúdo = 409; nova operação = já não é desconhecido.
    expect(ok(await regUnidade(GERENTE_A, id, body)).replay).toBe(true)
    expect(await regUnidade(GERENTE_A, id, { ...body, valorCentavos: 26000 })).toMatchObject({ ok: false, code: "OPERACAO_REUTILIZADA" })
    expect(await regUnidade(GERENTE_A, id, { ...body, operationId: op() })).toMatchObject({ ok: false, code: "CUSTO_NAO_DESCONHECIDO" })
    expect(await db.aparelhoEvento.count({ where: { aparelhoId: id, tipo: "custo_aquisicao_regularizado" } })).toBe(1)
  })

  it("revisão final P2-B: título como evidência segue a origem única — saldo cumulativo, nunca rateado depois, nunca título já apropriado", async () => {
    const desconhecida = async () => {
      const u = await cadastrar(ADMIN_A, { custoAquisicao: 0 })
      ok(await custos.atualizarPerfil(GERENTE_A, u, { custoAquisicaoStatus: "desconhecido", custoAquisicaoJustificativa: "Comprado antes do sistema, sem nota à mão" }, { implantacaoAtiva: true }, D))
      return u
    }
    const [u1, u2, u3, u4] = [await desconhecida(), await desconhecida(), await cadastrar(ADMIN_A), await desconhecida()]
    const titulo = (k: string, extra: Record<string, unknown> = {}) => db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:qa-p2b-${k}-${sufixo}`, descricao: "Compra antiga", valor: 300, status: "pago", ...extra } })
    const body = (t: string, valorCentavos: number) => ({ operationId: op(), valorCentavos, justificativa: "Título localizado em Contas a Pagar", evidencia: { tipo: "conta_pagar", contaPagarTituloId: t } })
    const T = await titulo("t")
    ok(await regUnidade(GERENTE_A, u1, body(T.id, 30000)))
    // Saldo de evidência esgotado: a 2ª unidade não pode citar o mesmo título.
    expect(await regUnidade(GERENTE_A, u2, body(T.id, 100))).toMatchObject({ ok: false, code: "EVIDENCIA_DIVERGENTE" })
    // Já citado como evidência ⇒ não vira origem de rateio.
    expect(await lancar(GERENTE_A, u3, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: T.id, quantidadeTotal: 1, semEntradaEstoque: true } }))
      .toMatchObject({ ok: false, code: "TITULO_USADO_COMO_EVIDENCIA" })
    // Título já rateado ⇒ não comprova outro custo.
    const T2 = await titulo("t2")
    ok(await lancar(GERENTE_A, u3, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: T2.id, quantidadeTotal: 2, semEntradaEstoque: true } }))
    expect(await regUnidade(GERENTE_A, u2, body(T2.id, 100))).toMatchObject({ ok: false, code: "EVIDENCIA_JA_APROPRIADA" })
    // Título que é a compra de outro aparelho ⇒ não comprova outro custo.
    const T3 = await titulo("t3", { payload: { metadata: { aparelhoAquisicaoId: "aq-qa" } } })
    expect(await regUnidade(GERENTE_A, u4, body(T3.id, 100))).toMatchObject({ ok: false, code: "EVIDENCIA_JA_APROPRIADA" })
    expect(await db.aparelhoEvento.count({ where: { aparelhoId: { in: [u2, u4] }, tipo: "custo_aquisicao_regularizado" } })).toBe(0)
  })

  it("unidade vendida: custo congelado (comercial_vendas_custos) nunca é reescrito — recusa CUSTO_JA_CONGELADO", async () => {
    const id = await cadastrar(TECNICO_A, { custoAquisicao: 900, precoVenda: 0, checklist: { liga: "PASS" }, observacoes: "" })
    await db.aparelhoFisico.update({ where: { id }, data: { precoVenda: 1300 } })
    ok(await apa.registrarConferenciaRestricao(GERENTE_A, id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
    ok(await apa.liberarParaVenda(GERENTE_A, id, D))
    const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })
    const sale = {
      id: `VDA-COM-${sufixo}-regc`, at: new Date().toISOString(), total: 1300, clienteId: clienteA, customerName: "Cliente QA", sessaoId: sessaoA,
      paymentBreakdown: { pix: 1300 },
      lines: [{ inventoryId: unit.produtoId, produtoId: unit.produtoId, name: "iPhone 11", quantity: 1, unitPrice: 1300, lineTotal: 1300, deviceSale: { version: 1, aparelhoId: id, contratualDias: 0 } }],
    } as unknown as SalePayload
    const v = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, sale, "QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 30_000 })
    const antes = await db.comercialVendaCusto.findFirstOrThrow({ where: { vendaId: v.venda.id } })
    expect(antes).toMatchObject({ custoAquisicaoCentavos: null, completo: false })
    const r = await regUnidade(GERENTE_A, id, { operationId: op(), valorCentavos: 90000, justificativa: "Nota localizada depois da venda", evidencia: nf("NF-77") })
    expect(r).toMatchObject({ ok: false, status: 409, code: "CUSTO_JA_CONGELADO" })
    expect((r as apa.Fail).message).toContain("nada foi alterado")
    expect(await db.comercialVendaCusto.findFirstOrThrow({ where: { vendaId: v.venda.id } })).toEqual(antes)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })).custoAquisicao).toBe(0)
  })

  it("regulariza título estornado na unidade vendida e conserva o snapshot completo da venda", async () => {
    const id = await cadastrar(ADMIN_A, { custoAquisicao: 100, precoVenda: 600, checklist: { liga: "PASS" }, observacoes: "" })
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, descricao: "Tela da unidade vendida", valor: 100, status: "pago" } })
    const custo = ok(await lancar(GERENTE_A, id, { operationId: op(), origem: "vinculo_financeiro", categoria: "peca",
      origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 1, semEntradaEstoque: true },
    })).lancamento
    ok(await apa.registrarConferenciaRestricao(GERENTE_A, id, { resultado: "sem_restricao", fonte: "Consulta manual QA" }, D))
    ok(await apa.liberarParaVenda(GERENTE_A, id, D))
    const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id } })
    const sale = {
      id: `VDA-COM-${sufixo}-ajuste`, at: new Date().toISOString(), total: 600, clienteId: clienteA, customerName: "Cliente QA", sessaoId: sessaoA,
      paymentBreakdown: { pix: 600 },
      lines: [{ inventoryId: unit.produtoId, produtoId: unit.produtoId, name: "iPhone 11", quantity: 1, unitPrice: 600, lineTotal: 600, deviceSale: { version: 1, aparelhoId: id, contratualDias: 0 } }],
    } as unknown as SalePayload
    const v = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA_A, sale, "QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 30_000 })
    const antes = await db.comercialVendaCusto.findFirstOrThrow({ where: { vendaId: v.venda.id } })
    expect(antes).toMatchObject({ custoAquisicaoCentavos: 10000, custoAplicadoCentavos: 10000, custoTotalCentavos: 20000, completo: true })

    await db.contaPagarTitulo.update({ where: { id: t.id }, data: { status: "estornada" } })
    const semEscritaFinanceira = await contagens(LOJA_A)
    const le = async (financeiroView: boolean) => ok(await custos.obterProntuario(GERENTE_A, id, { financeiroView }, D))
    expect((await le(false)).alertasApropriacao).toEqual([])
    expect((await le(true)).alertasApropriacao).toMatchObject([{ lancamentoId: custo.id, referenciaId: t.id, valorLiquidoCentavos: 0, excedenteCentavos: 10000 }])
    const body = { operationId: op(), motivo: "Estorno integral confirmado no Financeiro", regularizacaoExcedente: { valorLiquidoCentavos: 0, valorApropriadoCentavos: 10000 } }
    const ajustar = (c: apa.AparelhoCtx, fin = finDe(c)) => custos.regularizarExcedente(c, { tipo: "aparelho" }, custo.id, body, fin, D)
    expect(await ajustar(ADMIN_B)).toMatchObject({ ok: false, status: 404 })
    expect(await ajustar(TECNICO_A)).toMatchObject({ ok: false, status: 403, code: "SEM_PERMISSAO_CUSTO" })
    expect(await ajustar(GERENTE_A, { view: false, edit: true })).toMatchObject({ ok: false, status: 403, code: "SEM_PERMISSAO_FINANCEIRO" })
    expect(await ajustar(GERENTE_A)).toMatchObject({ ok: true, replay: false, regularizacao: { reduzidoCentavos: 10000, substitutoId: null } })
    expect(await ajustar(GERENTE_A)).toMatchObject({ ok: true, replay: true, regularizacao: { reduzidoCentavos: 10000, substitutoId: null } })
    expect((await le(true)).alertasApropriacao).toEqual([])
    const evento = (await le(false)).eventos.find((e) => e.tipo === "custo_excedente_regularizado")
    expect(evento?.dados).toMatchObject({ lancamentoId: custo.id, reduzidoCentavos: 10000 })
    expect(evento?.dados).not.toHaveProperty("referenciaId")
    expect(evento?.dados).not.toHaveProperty("valorApropriadoCentavos")
    const detalheSemCusto = ok(await apa.detalheAparelho(TECNICO_A, id, D))
    const eventoSemCusto = detalheSemCusto.eventos.find((e) => e.tipo === "custo_excedente_regularizado")
    expect(eventoSemCusto?.dados).toHaveProperty("lancamentoId", custo.id)
    expect(eventoSemCusto?.dados).not.toHaveProperty("reduzidoCentavos")
    expect(await db.comercialVendaCusto.findFirstOrThrow({ where: { vendaId: v.venda.id } })).toEqual(antes)
    expect(await db.aparelhoEvento.count({ where: { storeId: LOJA_A, aparelhoId: id, tipo: "custo_excedente_regularizado" } })).toBe(1)
    expect(await contagens(LOJA_A)).toEqual(semEscritaFinanceira)
  })

  it("produto do saldo de implantação: sem movimento de estoque; recusa enquanto o custo médio está diluído; resolve com evidência depois que o saldo zera", async () => {
    const p = await db.produto.create({ data: { storeId: LOJA_A, name: `Película impl ${sufixo}`, sku: `SKU-impl-${sufixo}`, stock: 0, price: 30 } })
    const impl = ok(await registrarSaldoInicial({ storeId: LOJA_A, actorLabel: "QA" }, { produtoId: p.id, quantidade: 2, custoStatus: "desconhecido", justificativa: "Encontradas no depósito, sem nota" }, db))
    const body = { operationId: op(), valorUnitarioCentavos: 800, justificativa: "Nota do fornecedor localizada", evidencia: nf("NF-55") }
    const reg = (c: apa.AparelhoCtx, b: unknown) => regularizarCustoEstoqueProduto(c, p.id, b, finDe(c), D)
    expect(await reg(VENDEDOR_A, body)).toMatchObject({ ok: false, code: "SEM_PERMISSAO_CUSTO" })
    const movAntes = await db.movimentacaoEstoque.count({ where: { produtoId: p.id } })
    const diluido = await reg(GERENTE_A, body)
    expect(diluido).toMatchObject({ ok: false, status: 409, code: "CUSTO_MEDIO_DILUIDO" })
    expect((diluido as apa.Fail).message).toContain("Próximo passo")
    expect((await db.produto.findUniqueOrThrow({ where: { id: p.id } })).metadata).toMatchObject({ comercialCustoEstoque: { desconhecido: true } })

    // O saldo desconhecido sai (consumo real pelo ledger) → o custo médio deixa de conter o saldo de implantação.
    await db.$transaction(async (tx) => {
      const s = await applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId: LOJA_A, principal: null, source: "estoque-actions", operatorLabel: "QA" },
        { kind: "saida", produtoId: p.id, quantidade: 2, origem: "manual", motivo: "Consumo QA", idempotencyKey: `qa-impl-saida:${p.id}` })
      if (!s.ok) throw new Error(s.code)
    })
    const movDepoisSaida = await db.movimentacaoEstoque.count({ where: { produtoId: p.id } })
    const r = ok(await reg(GERENTE_A, body))
    expect(r).toMatchObject({ replay: false, custoEstoqueStatus: "regularizado" })
    // Nenhum movimento de estoque inventado; custo médio intacto.
    expect(await db.movimentacaoEstoque.count({ where: { produtoId: p.id } })).toBe(movDepoisSaida)
    expect(movDepoisSaida).toBe(movAntes + 1)
    const depois = await db.produto.findUniqueOrThrow({ where: { id: p.id } })
    const marcador = (depois.metadata as { comercialCustoEstoque: Record<string, unknown> }).comercialCustoEstoque
    expect(marcador).toMatchObject({ desconhecido: false, movimentacaoId: impl.movimentacaoId, quantidade: 2 })
    expect(typeof marcador.desconhecidoAte).toBe("string")
    expect(marcador.regularizacoes).toEqual([expect.objectContaining({
      operationId: body.operationId, por: "QA GERENTE", valorUnitarioCentavos: 800, evidencia: expect.objectContaining({ numero: "NF-55" }),
      de: { desconhecido: true }, para: { desconhecido: false }, custoMedioAlterado: false, movimentoEstoqueCriado: false,
    })])
    expect(ok(await reg(GERENTE_A, body)).replay).toBe(true)
    expect(await reg(GERENTE_A, { ...body, valorUnitarioCentavos: 900 })).toMatchObject({ ok: false, code: "OPERACAO_REUTILIZADA" })
    expect(await reg(GERENTE_A, { ...body, operationId: op() })).toMatchObject({ ok: false, code: "CUSTO_NAO_DESCONHECIDO" })
    // Isolamento entre lojas.
    expect(await regularizarCustoEstoqueProduto(ADMIN_B, p.id, { ...body, operationId: op() }, finDe(ADMIN_B), D)).toMatchObject({ ok: false, code: "PRODUTO_NAO_ENCONTRADO" })
  })
})
