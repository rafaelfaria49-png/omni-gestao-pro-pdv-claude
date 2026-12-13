// @vitest-environment node
//
// OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-08 — apropriação de custos à Ordem de Serviço em
// PostgreSQL REAL e descartável: OS real (`ordens_servico`), adapter oficial de estoque da OS
// (`consumeEstoqueFromOS`), Contas a Pagar/Receber reais e o mesmo serviço de custos dos aparelhos.
// Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Prepare com scripts/aparelhos/prepare-pg.mjs.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"
import { readFileSync } from "node:fs"
import { join } from "node:path"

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
import * as custos from "@/lib/comercial/custos/service"
import { obterCustosOS, type CustosOSOk } from "@/lib/comercial/os-custos"
import { consumeEstoqueFromOS } from "@/lib/operacoes/adapters/os-estoque"
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model"
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"

type Db = Parameters<typeof apa.listarAparelhos>[2]
const D = db as unknown as Db
const sufixo = Date.now().toString(36)
const LOJA_A = `loja-oscus-a-${sufixo}`
const LOJA_B = `loja-oscus-b-${sufixo}`
let seq = 0
const op = () => `oscus_${sufixo}_${++seq}`
let imeiSeq = 600000
const imei = () => { const body = `3567895${String(imeiSeq++).padStart(7, "0")}`; return body + String(luhnCheckDigit(body)) }

const ctx = (storeId: string, role: string): apa.AparelhoCtx => ({ storeId, actorId: `${role}-${storeId}`, actorLabel: `QA ${role}`, perms: aparelhoPermissionsForRole(role) })
const GERENTE_A = ctx(LOJA_A, "GERENTE")
const TECNICO_A = ctx(LOJA_A, "TECNICO")
const ADMIN_B = ctx(LOJA_B, "ADMIN")
const FIN = { view: true, edit: true }
const SEM_FIN = { view: false, edit: false }

const lancar = (osId: string, body: Record<string, unknown>, c = GERENTE_A, fin = FIN) => custos.lancarCustoOS(c, osId, { operationId: op(), ...body }, fin, D)
const ler = async (osId: string, c = GERENTE_A) => ok(await obterCustosOS(c, osId, FIN, D)) as CustosOSOk

function ok<T extends { ok: boolean }>(r: T | apa.Fail): T {
  if (!r.ok) throw new Error(`esperava ok, veio ${(r as apa.Fail).code}: ${(r as apa.Fail).message}`)
  return r as T
}

async function sqlErro(p: Promise<unknown>): Promise<string> {
  try { await p; return "SEM_ERRO" } catch (e) { return String((e as Error).message) }
}

async function produto(storeId: string, nome: string, qtd: number, custoReais: number) {
  const p = await db.produto.create({ data: { storeId, name: `${nome} ${sufixo}`, sku: `SKU-${nome}-${sufixo}-${++seq}`, stock: 0, price: Math.max(1, custoReais * 2) } })
  if (qtd > 0) {
    await db.$transaction(async (tx) => {
      const r = await applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId, principal: null, source: "estoque-actions", operatorLabel: "QA" },
        { kind: "entrada", produtoId: p.id, quantidade: qtd, custoUnitario: custoReais, origem: "manual", idempotencyKey: `qa-oscus-entrada:${p.id}` })
      if (!r.ok) throw new Error(r.code)
    })
  }
  return p.id
}

const estoque = async (id: string) => (await db.produto.findUniqueOrThrow({ where: { id } })).stock

/** OS real V3/V4: orçamento com peças (produtoId) e serviço; status do orçamento configurável. */
async function criarOS(storeId: string, opts: { pecas?: Array<{ produtoId?: string; nome: string; quantidade: number; valorUnitario: number }>; servico?: number; orcamento?: "aprovado" | "enviado" | null } = {}) {
  const id = `os-cus-${sufixo}-${++seq}`
  const codigo = `OS-2026-${String(seq).padStart(5, "0")}`
  const pecas = (opts.pecas ?? []).map((p, i) => ({ id: `pc-${id}-${i}`, ...p }))
  const servicos = opts.servico ? [{ id: `sv-${id}`, descricao: "Mão de obra de reparo", valor: opts.servico }] : []
  const total = pecas.reduce((s, p) => s + p.quantidade * p.valorUnitario, 0) + servicos.reduce((s, x) => s + x.valor, 0)
  const payload: Record<string, unknown> = {
    id, codigo, storeId, status: "em_execucao", cliente: { nome: "Cliente OS custos" },
    equipamento: { id: `eq-${id}`, tipo: "Smartphone", modelo: "Moto G" },
    timeline: [{ id: "t1", tipo: "criacao", conteudo: "OS aberta", criadoEm: "2026-11-20T12:00:00.000Z" }],
    ...(opts.orcamento ? { orcamento: { id: `orc-${id}`, status: opts.orcamento, pecas, servicos, desconto: 0, total } } : {}),
  }
  await db.ordemServico.create({ data: { id, storeId, numero: codigo, payload: payload as Prisma.InputJsonValue, equipamento: "Moto G", defeito: "Tela", valorTotal: total } })
  return { id, codigo, total }
}

async function faturar(storeId: string, osId: string, valor: number) {
  await db.contaReceberTitulo.create({
    data: { storeId, localKey: localKeyContaReceberOSV3(storeId, osId), descricao: `OS ${osId}`, valor, vencimento: "2026-12-10", status: "pendente", payload: { ordemServicoId: osId } as Prisma.InputJsonValue },
  })
}

const snapshotOS = async (id: string) => {
  const r = await db.ordemServico.findUniqueOrThrow({ where: { id }, select: { payload: true, valorTotal: true, valorBase: true, status: true, updatedAt: true } })
  return JSON.stringify(r)
}
const contagens = async (storeId: string) => ({
  pagar: await db.contaPagarTitulo.count({ where: { storeId } }),
  receber: await db.contaReceberTitulo.count({ where: { storeId } }),
  movFin: await db.movimentacaoFinanceira.count({ where: { storeId } }),
})

beforeAll(async () => {
  const caps = { version: 1, overrides: { "service.technical": true, "commercial.osCosts": true, "catalog.serializedDevices": true, "commercial.refurbishment": true } }
  for (const id of [LOJA_A, LOJA_B]) {
    await db.store.create({ data: { id, name: `Loja QA ${id}`, cnpj: "00.000.000/0001-00", moduleAccess: Prisma.DbNull } })
    await db.storeSettings.create({ data: { storeId: id, printerConfig: { capabilities: caps } } })
  }
}, 60_000)

afterAll(async () => { await db.$disconnect() })

describe("VC-08 — peças do orçamento: custo LIDO do adapter oficial, nunca baixado de novo", () => {
  it("antes da baixa: previsto (estimado); depois: custo do razão; peça do orçamento recusada como extra", async () => {
    const tela = await produto(LOJA_A, "TelaOS", 10, 40)
    const os = await criarOS(LOJA_A, { orcamento: "aprovado", pecas: [{ produtoId: tela, nome: "Tela", quantidade: 2, valorUnitario: 150 }], servico: 100 })

    const antes = await ler(os.id)
    expect(antes.baixaPendente).toBe(true)
    expect(antes.composicao!.materiais).toMatchObject({ valorCentavos: 8000, estimados: 1 })
    expect(antes.composicao!.receita).toMatchObject({ valorCentavos: 40000, situacao: "aprovada" })
    expect(antes.composicao!.margemBrutaCentavos).toBeNull()
    expect(antes.composicao!.margemEstimadaCentavos).toBe(32000)
    expect(await estoque(tela)).toBe(10) // ler nunca baixa

    // Peça do orçamento (ainda não baixada) não pode virar custo extra.
    expect(await lancar(os.id, { origem: "estoque", categoria: "peca", produtoId: tela })).toMatchObject({ ok: false, code: "PECA_BAIXADA_PELA_OS" })

    const r = await consumeEstoqueFromOS({ storeId: LOJA_A, osId: os.id, operador: "QA" })
    expect(r).toMatchObject({ ok: true, status: "consumed" })
    expect(await estoque(tela)).toBe(8)
    const depois = await ler(os.id)
    expect(depois.baixaPendente).toBe(false)
    expect(depois.composicao!.componentes.filter((c) => c.grupo === "materiais")).toEqual([
      expect.objectContaining({ fonte: "consumo_os", quantidade: 2, valorCentavos: 8000, custoStatus: "conhecido" }),
    ])
    // Já baixada pelo adapter: continua recusada, e o estoque não sai duas vezes.
    expect(await lancar(os.id, { origem: "estoque", categoria: "peca", produtoId: tela })).toMatchObject({ ok: false, code: "PECA_BAIXADA_PELA_OS" })
    expect(await estoque(tela)).toBe(8)
    // Replay do adapter também não baixa de novo, e a composição não duplica.
    expect(await consumeEstoqueFromOS({ storeId: LOJA_A, osId: os.id })).toMatchObject({ ok: true, status: "already_consumed" })
    expect((await ler(os.id)).composicao!.materiais.valorCentavos).toBe(8000)
  })

  it("revisão final P2-A: custo do estoque regularizado DEPOIS da baixa não torna conhecida a saída da OS", async () => {
    const tela = await produto(LOJA_A, "TelaDilu", 5, 40)
    await db.produto.update({ where: { id: tela }, data: { metadata: { comercialCustoEstoque: { version: 1, desconhecido: true } } as Prisma.InputJsonValue } })
    const os = await criarOS(LOJA_A, { orcamento: "aprovado", pecas: [{ produtoId: tela, nome: "Tela", quantidade: 1, valorUnitario: 150 }] })
    ok(await consumeEstoqueFromOS({ storeId: LOJA_A, osId: os.id, operador: "QA" }))
    await faturar(LOJA_A, os.id, 150)
    const antes = await ler(os.id)
    expect(antes.composicao!.materiais.valorCentavos).toBeNull()
    // Regularização auditada posterior (marcador resolvido com desconhecidoAte = agora).
    await db.produto.update({ where: { id: tela }, data: { metadata: { comercialCustoEstoque: { version: 1, desconhecido: false, desconhecidoAte: new Date().toISOString(), regularizacoes: [{ qa: true }] } } as Prisma.InputJsonValue } })
    const depois = await ler(os.id)
    expect(depois.composicao!.componentes.find((c) => c.fonte === "consumo_os")).toMatchObject({ custoStatus: "desconhecido", valorCentavos: null })
    expect(depois.composicao!.margemBrutaCentavos).toBeNull()
  })

  it("peça EXTRA fora do orçamento sai pelo boundary canônico; estorno devolve; replay e CAS", async () => {
    const cola = await produto(LOJA_A, "ColaB7000", 5, 12.5)
    const os = await criarOS(LOJA_A, { orcamento: "aprovado", servico: 200 })
    const o = op()
    const l = ok(await custos.lancarCustoOS(TECNICO_A, os.id, { operationId: o, origem: "estoque", categoria: "outro", produtoId: cola, quantidade: 2 }, SEM_FIN, D))
    expect(l.lancamento.valorCentavos).toBeNull() // técnico não vê custo
    expect(await estoque(cola)).toBe(3)
    const row = await db.comercialCustoLancamento.findUniqueOrThrow({ where: { id: l.lancamento.id } })
    expect(row).toMatchObject({ ordemServicoId: os.id, aparelhoId: null, valorCentavos: 2500, custoStatus: "conhecido", origem: "estoque" })
    const mov = await db.movimentacaoEstoque.findFirstOrThrow({ where: { storeId: LOJA_A, produtoId: cola, tipo: "saida" } })
    expect(mov).toMatchObject({ origem: "preparacao_comercial", documento: os.codigo })
    // Replay idempotente (mesmo operationId + conteúdo): nada sai de novo.
    expect(await custos.lancarCustoOS(TECNICO_A, os.id, { operationId: o, origem: "estoque", categoria: "outro", produtoId: cola, quantidade: 2 }, SEM_FIN, D)).toMatchObject({ ok: true, replay: true })
    expect(await custos.lancarCustoOS(TECNICO_A, os.id, { operationId: o, origem: "estoque", categoria: "outro", produtoId: cola, quantidade: 1 }, SEM_FIN, D)).toMatchObject({ ok: false, code: "OPERACAO_REUTILIZADA" })
    expect(await estoque(cola)).toBe(3)
    expect((await ler(os.id)).composicao!.materiais.valorCentavos).toBe(2500)

    // Estorno: motivo obrigatório; outra OS não acha; rota de aparelho recusa lançamento de OS.
    expect(await custos.estornarCustoOS(GERENTE_A, os.id, l.lancamento.id, { motivo: "x" }, D)).toMatchObject({ ok: false, code: "MOTIVO_OBRIGATORIO" })
    const outra = await criarOS(LOJA_A, {})
    expect(await custos.estornarCustoOS(GERENTE_A, outra.id, l.lancamento.id, { motivo: "lançado errado" }, D)).toMatchObject({ ok: false, code: "NAO_ENCONTRADO" })
    expect(await custos.estornarCusto(GERENTE_A, l.lancamento.id, { motivo: "lançado errado" }, D)).toMatchObject({ ok: false, code: "LANCAMENTO_DE_OS" })
    // Dois estornos concorrentes: um efetiva, o outro é replay (CAS ativo → estornado); estoque volta UMA vez.
    const [e1, e2] = await Promise.all([
      custos.estornarCustoOS(GERENTE_A, os.id, l.lancamento.id, { motivo: "lançado errado" }, D),
      custos.estornarCustoOS(GERENTE_A, os.id, l.lancamento.id, { motivo: "lançado errado" }, D),
    ])
    expect([e1, e2].map((e) => (e as { replay?: boolean }).replay).sort()).toEqual([false, true])
    expect(await estoque(cola)).toBe(5)
    expect(await custos.estornarCustoOS(GERENTE_A, os.id, l.lancamento.id, { motivo: "de novo" }, D)).toMatchObject({ ok: true, replay: true })
    expect(await estoque(cola)).toBe(5)
    expect((await ler(os.id)).composicao!.materiais.valorCentavos).toBe(0)
  })
})

describe("VC-08 — origens não-estoque na OS", () => {
  it("preexistente (sem pagamento; recusado com saldo), serviço terceirizado e frete por nova compra, mão de obra interna", async () => {
    const os = await criarOS(LOJA_A, { orcamento: "aprovado", servico: 500 })
    await faturar(LOJA_A, os.id, 500)
    const antesCont = await contagens(LOJA_A)
    const comSaldo = await produto(LOJA_A, "Conector", 2, 10)
    expect(await lancar(os.id, { origem: "preexistente", categoria: "peca", produtoId: comSaldo, descricao: "Conector antigo", valorCentavos: 1500, justificativa: "Sobra de 2025, já paga antes do sistema" }))
      .toMatchObject({ ok: false, code: "PREEXISTENTE_EM_ESTOQUE" })
    ok(await lancar(os.id, { origem: "preexistente", categoria: "peca", descricao: "Tela antiga já paga", valorCentavos: 9000, justificativa: "Comprada em 2025, antes da implantação" }))
    expect(await contagens(LOJA_A)).toEqual(antesCont)

    // Nova compra: UMA obrigação pendente canônica, idempotente pelo operationId.
    const o = op()
    const corpo = { operationId: o, origem: "nova_compra", categoria: "servico_terceirizado", descricao: "Micro-solda terceirizada", valorCentavos: 12000, novaCompra: { condicao: "a_vista", fornecedorNome: "Lab Solda", numeroDocumento: "RPS-77" } }
    const nc = ok(await custos.lancarCustoOS(GERENTE_A, os.id, corpo, FIN, D))
    expect(ok(await custos.lancarCustoOS(GERENTE_A, os.id, corpo, FIN, D))).toMatchObject({ replay: true })
    const titulos = await db.contaPagarTitulo.findMany({ where: { storeId: LOJA_A, id: nc.lancamento.contaPagarTituloId! } })
    expect(titulos).toHaveLength(1)
    expect(titulos[0]).toMatchObject({ status: "pendente", valor: 120 })
    expect((titulos[0].payload as { metadata?: Record<string, unknown> }).metadata).toMatchObject({ comercialCustoOrdemServicoId: os.id, comercialCustoOperationId: o })
    expect((await contagens(LOJA_A)).pagar).toBe(antesCont.pagar + 1)
    expect((await contagens(LOJA_A)).movFin).toBe(antesCont.movFin) // nenhum pagamento criado
    // Mesmo operationId numa OUTRA OS não reaproveita o título (escopo da chave).
    const os2 = await criarOS(LOJA_A, {})
    const nc2 = ok(await custos.lancarCustoOS(GERENTE_A, os2.id, corpo, FIN, D))
    expect(nc2.lancamento.contaPagarTituloId).not.toBe(nc.lancamento.contaPagarTituloId)

    ok(await lancar(os.id, { origem: "nova_compra", categoria: "frete", descricao: "Motoboy da peça", valorCentavos: 1500, novaCompra: { condicao: "a_vista" } }))
    const antesGer = await contagens(LOJA_A)
    ok(await lancar(os.id, { origem: "gerencial", descricao: "1 h técnico interno", valorCentavos: 6000 }))
    expect(await contagens(LOJA_A)).toEqual(antesGer) // mão de obra interna: nenhum fato financeiro

    const c = (await ler(os.id)).composicao!
    expect(c.receita).toMatchObject({ valorCentavos: 50000, situacao: "faturada" })
    expect(c.materiais.valorCentavos).toBe(9000)
    expect(c.servicos.valorCentavos).toBe(13500)
    expect(c.gerencial.valorCentavos).toBe(6000)
    expect(c.custoTotalCentavos).toBe(28500)
    expect(c.margemBrutaCentavos).toBe(21500)
    expect(c.margemBrutaPercent).toBe(43)
    expect(c.margemEstimadaCentavos).toBeNull()
  })

  it("permissões: técnico só material do estoque; origem financeira exige Financeiro", async () => {
    const os = await criarOS(LOJA_A, {})
    expect(await lancar(os.id, { origem: "gerencial", descricao: "Hora", valorCentavos: 100 }, TECNICO_A, SEM_FIN)).toMatchObject({ ok: false, code: "SEM_PERMISSAO_CUSTO" })
    expect(await lancar(os.id, { origem: "nova_compra", categoria: "frete", descricao: "Frete", valorCentavos: 100, novaCompra: { condicao: "a_vista" } }, GERENTE_A, { view: true, edit: false }))
      .toMatchObject({ ok: false, code: "SEM_PERMISSAO_FINANCEIRO" })
    expect(await lancar(os.id, { origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: "x", quantidadeTotal: 1, semEntradaEstoque: true } }, GERENTE_A, SEM_FIN))
      .toMatchObject({ ok: false, code: "SEM_PERMISSAO_FINANCEIRO" })
  })
})

describe("VC-08 — compra registrada: capacidade COMPARTILHADA entre aparelho e OS", () => {
  it("título de 2 telas: 1 no aparelho + 1 na OS; a 3ª apropriação excede; regras de origem única valem na OS", async () => {
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:oscus-telas`, descricao: "2 telas", valor: 300, vencimento: "2026-11-20", status: "pago" } })
    const vinculo = (qt = 2) => ({ origem: "vinculo_financeiro", categoria: "peca", descricao: "Tela", origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: qt, semEntradaEstoque: true } })
    const os1 = await criarOS(LOJA_A, {})
    const os2 = await criarOS(LOJA_A, {})
    // Declaração obrigatória no primeiro vínculo.
    expect(await lancar(os1.id, { ...vinculo(), origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 2 } })).toMatchObject({ ok: false, code: "DECLARACAO_ESTOQUE_OBRIGATORIA" })

    const ADMIN_A = ctx(LOJA_A, "ADMIN")
    const u = ok(await apa.cadastrarAparelho(ADMIN_A, { marca: "Apple", modelo: "iPhone 11", condicao: "usado", imei1: imei(), custoAquisicao: 30, checklist: { liga: "FAIL" } }, D))
    const dev = ok(await custos.lancarCusto(GERENTE_A, u.aparelho.id, { operationId: op(), ...vinculo() }, FIN, D))
    expect(dev.lancamento.valorCentavos).toBe(15000)
    const naOS = ok(await lancar(os1.id, vinculo()))
    expect(naOS.lancamento.valorCentavos).toBe(15000)
    // Terceira apropriação (outra OS) excede o título — a capacidade é a MESMA para aparelhos e OS.
    expect(await lancar(os2.id, vinculo())).toMatchObject({ ok: false, code: "APROPRIACAO_EXCEDE_ORIGEM" })
    // Estornar na OS libera a capacidade para a outra OS.
    ok(await custos.estornarCustoOS(GERENTE_A, os1.id, naOS.lancamento.id, { motivo: "OS errada" }, D))
    expect(ok(await lancar(os2.id, vinculo())).lancamento.valorCentavos).toBe(15000)

    // Título cuja compra deu entrada no estoque: recusado também na OS.
    const doc = `NF-OS-${sufixo}`
    const t2 = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, localKey: `pagar:manual:${LOJA_A}:oscus-nf`, descricao: "NF baterias", valor: 200, status: "pago", numeroDocumento: doc } })
    const bat = await db.produto.create({ data: { storeId: LOJA_A, name: `Bateria OS ${sufixo}`, sku: `SKU-batos-${sufixo}`, stock: 0, price: 150 } })
    await db.$transaction(async (tx) => {
      const r = await applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId: LOJA_A, principal: null, source: "estoque-actions", operatorLabel: "QA" },
        { kind: "entrada", produtoId: bat.id, quantidade: 2, custoUnitario: 100, origem: "manual", documento: doc, idempotencyKey: `qa-oscus-nf:${bat.id}` })
      if (!r.ok) throw new Error(r.code)
    })
    expect(await lancar(os2.id, { origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: t2.id, quantidadeTotal: 2, semEntradaEstoque: true } }))
      .toMatchObject({ ok: false, code: "ORIGEM_COM_ENTRADA_ESTOQUE" })
    // Título criado por uma nova compra de custo (de OS) não é rateado de novo.
    const nc = ok(await lancar(os2.id, { origem: "nova_compra", categoria: "peca", descricao: "Flex", valorCentavos: 3000, novaCompra: { condicao: "a_vista" } }))
    expect(await lancar(os1.id, { origem: "vinculo_financeiro", categoria: "peca", origemFinanceira: { tipo: "conta_pagar", referenciaId: nc.lancamento.contaPagarTituloId!, quantidadeTotal: 1, semEntradaEstoque: true } }))
      .toMatchObject({ ok: false, code: "TITULO_JA_APROPRIADO" })
  })

  it("detecta redução do título em ambos os alvos, resolve só o excesso e reaproveita capacidade compatível", async () => {
    const t = await db.contaPagarTitulo.create({ data: { storeId: LOJA_A, descricao: "Três serviços do fornecedor", valor: 900, status: "pendente" } })
    const u = ok(await apa.cadastrarAparelho(ctx(LOJA_A, "ADMIN"), { marca: "Apple", modelo: "iPhone 11", condicao: "usado", imei1: imei(), custoAquisicao: 30, checklist: { liga: "FAIL" } }, D))
    const os1 = await criarOS(LOJA_A, {})
    const os2 = await criarOS(LOJA_A, {})
    const vinculo = { origem: "vinculo_financeiro", categoria: "servico_terceirizado", descricao: "Serviço externo",
      origemFinanceira: { tipo: "conta_pagar", referenciaId: t.id, quantidadeTotal: 3, semEntradaEstoque: true } }
    const dispositivo = ok(await custos.lancarCusto(GERENTE_A, u.aparelho.id, { operationId: op(), ...vinculo, valorCentavos: 30000 }, FIN, D)).lancamento
    const ordem = ok(await lancar(os1.id, { ...vinculo, valorCentavos: 50000 })).lancamento
    const osAntes = await snapshotOS(os1.id)
    const tituloAlterado = await db.contaPagarTitulo.update({ where: { id: t.id }, data: { valor: 550 } })
    const antes = await contagens(LOJA_A)
    const alerta = { referenciaId: t.id, valorLiquidoCentavos: 55000, valorApropriadoCentavos: 80000, excedenteCentavos: 25000, reducaoCentavos: 25000 }
    const leAparelho = async () => ok(await custos.obterProntuario(GERENTE_A, u.aparelho.id, { financeiroView: true }, D))
    expect((await leAparelho()).alertasApropriacao).toMatchObject([{ ...alerta, lancamentoId: dispositivo.id }])
    expect((await ler(os1.id)).alertasApropriacao).toMatchObject([{ ...alerta, lancamentoId: ordem.id }])
    expect(ok(await obterCustosOS(GERENTE_A, os1.id, SEM_FIN, D)).alertasApropriacao).toEqual([])
    expect(await lancar(os2.id, vinculo)).toMatchObject({ ok: false, code: "APROPRIACAO_EXCEDENTE" })

    const body = { operationId: op(), motivo: "Fornecedor concedeu abatimento", regularizacaoExcedente: alerta }
    const alvo = { tipo: "os", ordemServicoId: os1.id } as const
    const ajustar = (b = body) => custos.regularizarExcedente(GERENTE_A, alvo, ordem.id, b, FIN, D)
    expect(await custos.regularizarExcedente(GERENTE_A, { ...alvo, ordemServicoId: os2.id }, ordem.id, body, FIN, D)).toMatchObject({ ok: false, status: 404 })
    const simultaneos = (await Promise.all([ajustar(), ajustar()])).map((r) => ok(r))
    expect(simultaneos.map((r) => r.replay).sort()).toEqual([false, true])
    expect(await ajustar({ ...body, motivo: "Motivo divergente" })).toMatchObject({ ok: false, code: "OPERACAO_REUTILIZADA" })
    expect(await custos.regularizarExcedente(GERENTE_A, { tipo: "aparelho" }, dispositivo.id, { ...body, operationId: op() }, FIN, D))
      .toMatchObject({ ok: false, code: "APROPRIACAO_DESATUALIZADA" })

    const apos = await ler(os1.id)
    expect(apos.alertasApropriacao).toEqual([])
    expect((await leAparelho()).alertasApropriacao).toEqual([])
    expect(apos.lancamentos).toHaveLength(2)
    expect(apos.lancamentos).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: ordem.id, status: "estornado", valorCentavos: 50000, motivoEstorno: body.motivo }),
      expect.objectContaining({ status: "ativo", valorCentavos: 25000, origemFinanceiraId: ordem.origemFinanceiraId, quantidade: 1 }),
    ]))
    expect(apos.composicao?.servicos.valorCentavos).toBe(25000)
    const logs = await db.logsAuditoria.findMany({ where: { action: "comercial_custo_excedente_regularizado", detail: { contains: ordem.id } } })
    expect(logs).toHaveLength(1)
    expect(JSON.parse(logs[0].metadata!)).toMatchObject({
      storeId: LOJA_A, referenciaId: t.id, lancamentoId: ordem.id, motivo: body.motivo, valorLiquidoCentavos: 55000, valorApropriadoCentavos: 80000, excedenteCentavos: 25000,
      ajuste: { reduzidoCentavos: 25000, substitutoId: apos.lancamentos.find((l) => l.status === "ativo")!.id },
    })
    expect(await db.contaPagarTitulo.findUniqueOrThrow({ where: { id: t.id } })).toEqual(tituloAlterado)
    expect(await snapshotOS(os1.id)).toBe(osAntes)
    expect(await contagens(LOJA_A)).toEqual(antes)

    await db.contaPagarTitulo.update({ where: { id: t.id }, data: { valor: 700 } })
    expect(ok(await lancar(os2.id, vinculo)).lancamento.valorCentavos).toBe(15000)
    expect(await db.comercialCustoOrigem.findUniqueOrThrow({ where: { id: ordem.origemFinanceiraId! } })).toMatchObject({ valorTotalCentavos: 90000, quantidadeTotal: 3 })
  })
})

describe("VC-08 — honestidade: desconhecido sem margem, estimado marcado, OS intacta, loja isolada", () => {
  it("custo desconhecido ⇒ total e margens nulos (nunca zero)", async () => {
    const semCusto = await db.produto.create({ data: { storeId: LOJA_A, name: `Parafuso ${sufixo}`, sku: `SKU-par-${sufixo}`, stock: 4, price: 2 } })
    const os = await criarOS(LOJA_A, { orcamento: "aprovado", servico: 100 })
    await faturar(LOJA_A, os.id, 100)
    const l = ok(await lancar(os.id, { origem: "estoque", categoria: "peca", produtoId: semCusto.id }))
    expect(l.lancamento).toMatchObject({ valorCentavos: null, custoStatus: "desconhecido" })
    const c = (await ler(os.id)).composicao!
    expect(c.completo).toBe(false)
    expect(c.materiais.valorCentavos).toBeNull()
    expect(c.custoTotalCentavos).toBeNull()
    expect(c.margemBrutaCentavos).toBeNull()
    expect(c.margemEstimadaCentavos).toBeNull()
    expect(c.avisos.join(" ")).toMatch(/desconhecido/i)
  })

  it("custo estimado (ou receita só orçada) ⇒ margem ESTIMADA, não bruta", async () => {
    const os = await criarOS(LOJA_A, { orcamento: "aprovado", servico: 300 })
    await faturar(LOJA_A, os.id, 300)
    ok(await lancar(os.id, { origem: "gerencial", descricao: "Diagnóstico interno", valorCentavos: 5000, custoStatus: "estimado" }))
    const c = (await ler(os.id)).composicao!
    expect(c.custoEstimado).toBe(true)
    expect(c.margemBrutaCentavos).toBeNull()
    expect(c.margemEstimadaCentavos).toBe(25000)
    const orcada = await criarOS(LOJA_A, { orcamento: "enviado", servico: 300 })
    const co = (await ler(orcada.id)).composicao!
    expect(co.receita).toMatchObject({ situacao: "orcada", valorCentavos: 30000 })
    expect(co.margemEstimadaCentavos).toBe(30000)
    expect(co.margemBrutaCentavos).toBeNull()
  })

  it("apropriações nunca alteram o payload, valores, status nem recebíveis da OS", async () => {
    const tela = await produto(LOJA_A, "TelaIntacta", 3, 50)
    const extra = await produto(LOJA_A, "FitaIntacta", 3, 5)
    const os = await criarOS(LOJA_A, { orcamento: "aprovado", pecas: [{ produtoId: tela, nome: "Tela", quantidade: 1, valorUnitario: 200 }], servico: 80 })
    await faturar(LOJA_A, os.id, 280)
    ok(await consumeEstoqueFromOS({ storeId: LOJA_A, osId: os.id }))
    const antes = await snapshotOS(os.id)
    const receberAntes = await db.contaReceberTitulo.findMany({ where: { storeId: LOJA_A }, orderBy: { id: "asc" } })
    const l1 = ok(await lancar(os.id, { origem: "estoque", categoria: "outro", produtoId: extra }))
    ok(await lancar(os.id, { origem: "gerencial", descricao: "Montagem", valorCentavos: 2000 }))
    ok(await lancar(os.id, { origem: "nova_compra", categoria: "frete", descricao: "Frete", valorCentavos: 900, novaCompra: { condicao: "a_vista" } }))
    ok(await custos.estornarCustoOS(GERENTE_A, os.id, l1.lancamento.id, { motivo: "não usada" }, D))
    expect(await snapshotOS(os.id)).toBe(antes)
    expect(await db.contaReceberTitulo.findMany({ where: { storeId: LOJA_A }, orderBy: { id: "asc" } })).toEqual(receberAntes)
    expect(await db.ordemServicoItem.count({ where: { ordemServicoId: os.id } })).toBe(1) // só o item real do adapter
  })

  it("OS de outra loja é recusada (serviço e banco)", async () => {
    const os = await criarOS(LOJA_A, {})
    expect(await custos.lancarCustoOS(ADMIN_B, os.id, { operationId: op(), origem: "gerencial", descricao: "Hora", valorCentavos: 100 }, FIN, D)).toMatchObject({ ok: false, code: "OS_NAO_ENCONTRADA" })
    expect(await obterCustosOS(ADMIN_B, os.id, FIN, D)).toMatchObject({ ok: false, code: "OS_NAO_ENCONTRADA" })
    const hash = "0".repeat(64)
    // Trigger de loja: lançamento da loja B apontando para OS da loja A.
    expect(await sqlErro(db.comercialCustoLancamento.create({ data: { storeId: LOJA_B, ordemServicoId: os.id, categoria: "mao_obra_interna", origem: "gerencial", descricao: "x", valorCentavos: 1, idempotencyKey: `k-${op()}`, payloadHash: hash } })))
      .toMatch(/COMERCIAL_CUSTO_OS_OUTRA_LOJA/)
    // CHECK de alvo: nenhum alvo, ou os dois.
    expect(await sqlErro(db.comercialCustoLancamento.create({ data: { storeId: LOJA_A, categoria: "mao_obra_interna", origem: "gerencial", descricao: "x", valorCentavos: 1, idempotencyKey: `k-${op()}`, payloadHash: hash } })))
      .toMatch(/comercial_custos_lanc_alvo_ck/)
    // Imutabilidade inclui o alvo OS.
    const l = ok(await lancar(os.id, { origem: "gerencial", descricao: "Hora", valorCentavos: 100 }))
    const os2 = await criarOS(LOJA_A, {})
    expect(await sqlErro(db.$executeRaw`UPDATE "comercial_custos_lancamentos" SET "ordemServicoId" = ${os2.id} WHERE "id" = ${l.lancamento.id}`)).toMatch(/COMERCIAL_CUSTO_IMUTAVEL/)
    expect(await sqlErro(db.$executeRaw`DELETE FROM "comercial_custos_lancamentos" WHERE "id" = ${l.lancamento.id}`)).toMatch(/COMERCIAL_CUSTO_IMUTAVEL/)
    // OS com custo não pode ser apagada (FK RESTRICT).
    expect(await sqlErro(db.$executeRaw`DELETE FROM "ordens_servico" WHERE "id" = ${os.id}`)).not.toBe("SEM_ERRO")
    // down.sql recusa reverter com lançamentos de OS (o primeiro comando é a verificação).
    const down = readFileSync(join(process.cwd(), "prisma/migrations/20261130120000_comercial_custos_os/down.sql"), "utf8")
    const verificacao = down.slice(down.indexOf("DO $chk$"), down.indexOf("$chk$;") + "$chk$".length)
    expect(await sqlErro(db.$executeRawUnsafe(verificacao))).toMatch(/COMERCIAL_CUSTOS_OS_COM_DADOS/)
    expect(await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'comercial_custos_lancamentos' AND column_name = 'ordemServicoId'`).toEqual([{ n: 1 }])
  })
})
