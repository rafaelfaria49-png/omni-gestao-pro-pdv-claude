// PR 2 comercial (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001) × Gestor Money G004, PostgreSQL REAL.
// Gasto criado pelo motor canônico da #405 serve de ORIGEM de apropriação comercial, sem nenhum fato
// financeiro novo; o mesmo dinheiro não entra duas vezes (gasto × título do gasto × outra loja).
import "./g004-fixtures"
import { afterAll, describe, expect, it } from "vitest"
import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { aplicarG004, estadoG004, fixtureG004, pagoG004, dataGasto, dataPagamento } from "./g004-fixtures"
import * as apa from "@/lib/aparelhos/service"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"
import { lancarCusto, lancarCustoOS } from "@/lib/comercial/custos/service"
import { lerGastoComoOrigemTx } from "@/lib/comercial/custos/gestor-money-origem"

afterAll(async () => { await prisma.$disconnect() })

let seq = 500000
const imei = () => { const b = `3567895${String(seq++).padStart(7, "0")}`; return b + String(luhnCheckDigit(b)) }
const ctxDe = (storeId: string): apa.AparelhoCtx => ({ storeId, actorId: `dono-${storeId}`, actorLabel: "QA", perms: aparelhoPermissionsForRole("ADMIN") })
const FIN = { view: true, edit: true }
async function unidade(storeId: string) {
  const r = await apa.cadastrarAparelho(ctxDe(storeId), { marca: "Apple", modelo: "iPhone XR", condicao: "usado", imei1: imei(), custoAquisicao: 200 })
  if (!r.ok) throw new Error(r.code)
  return r.aparelho.id as string
}
const vinculo = (gastoId: string, extra: Record<string, unknown> = {}) => ({
  operationId: `gm_${randomUUID().replace(/-/g, "")}`, origem: "vinculo_financeiro", categoria: "peca", descricao: "Tela comprada no Gestor Money",
  origemFinanceira: { tipo: "gestor_money_gasto", referenciaId: gastoId, quantidadeTotal: 2, semEntradaEstoque: true }, ...extra,
})

describe("Vínculo comercial com gasto do Gestor Money (origem canônica única)", () => {
  it("gasto pago de R$ 40 rateado entre 2 aparelhos (R$ 20 cada) sem nenhum fato financeiro novo; 3º excede", async () => {
    const f = await fixtureG004()
    const a = await aplicarG004(f, pagoG004(f))
    const gastoId = a.resultado.gastoId as string
    const [u1, u2, u3] = [await unidade(f.L1), await unidade(f.L1), await unidade(f.L1)]
    const antes = await estadoG004(f)
    const r1 = await lancarCusto(ctxDe(f.L1), u1, vinculo(gastoId), FIN)
    const r2 = await lancarCusto(ctxDe(f.L1), u2, vinculo(gastoId), FIN)
    expect(r1).toMatchObject({ ok: true, lancamento: { valorCentavos: 2000 } })
    expect(r2).toMatchObject({ ok: true, lancamento: { valorCentavos: 2000 } })
    expect(await lancarCusto(ctxDe(f.L1), u3, vinculo(gastoId), FIN)).toMatchObject({ ok: false, code: "APROPRIACAO_EXCEDE_ORIGEM" })
    // Nenhum gasto, título, pagamento, alocação, movimento ou carteira mudou.
    expect(await estadoG004(f)).toBe(antes)
  })

  it("título de um gasto não vira 2ª origem; outra loja não enxerga o gasto; módulo desligado falha fechado", async () => {
    const f = await fixtureG004()
    const conta = await aplicarG004(f, { tipo: "CONTA_PAGAR", descricao: "Peças a prazo", valorCentavos: "30000", dataGasto, vencimento: "2026-11-10" })
    const tituloId = conta.resultado.tituloIds[0] as string
    const u = await unidade(f.L1)
    expect(await lancarCusto(ctxDe(f.L1), u, {
      operationId: `gm_${randomUUID().replace(/-/g, "")}`, origem: "vinculo_financeiro", categoria: "peca", descricao: "x",
      origemFinanceira: { tipo: "conta_pagar", referenciaId: tituloId, quantidadeTotal: 1, semEntradaEstoque: true },
    }, FIN)).toMatchObject({ ok: false, code: "TITULO_DE_GASTO" })
    // Pela origem correta (o gasto) funciona.
    expect(await lancarCusto(ctxDe(f.L1), u, vinculo(conta.resultado.gastoId as string, { origemFinanceira: { tipo: "gestor_money_gasto", referenciaId: conta.resultado.gastoId, quantidadeTotal: 3, semEntradaEstoque: true } }), FIN))
      .toMatchObject({ ok: true, lancamento: { valorCentavos: 10000 } })
    const uOutra = await unidade(f.L2)
    expect(await lancarCusto(ctxDe(f.L2), uOutra, vinculo(conta.resultado.gastoId as string), FIN)).toMatchObject({ ok: false, code: "GASTO_NAO_ENCONTRADO" })
    await expect(prisma.$transaction((tx) => lerGastoComoOrigemTx(tx, { storeId: f.L1, gastoId: conta.resultado.gastoId as string, env: {} })))
      .rejects.toMatchObject({ code: "GESTOR_MONEY_NAO_DISPONIVEL" })
  })

  it("revisão final P1: título de gasto é recusado também com o Gestor Money DESLIGADO (sem 2ª porta ao alternar a flag)", async () => {
    const f = await fixtureG004()
    const conta = await aplicarG004(f, { tipo: "CONTA_PAGAR", descricao: "Telas a prazo", valorCentavos: "50000", dataGasto, vencimento: "2026-11-10" })
    const gastoId = conta.resultado.gastoId as string, tituloId = conta.resultado.tituloIds[0] as string
    const [u1, u2] = [await unidade(f.L1), await unidade(f.L1)]
    expect(await lancarCusto(ctxDe(f.L1), u1, vinculo(gastoId, { origemFinanceira: { tipo: "gestor_money_gasto", referenciaId: gastoId, quantidadeTotal: 1, semEntradaEstoque: true } }), FIN))
      .toMatchObject({ ok: true, lancamento: { valorCentavos: 50000 } })
    const antes = process.env.GESTOR_MONEY_ENABLED
    process.env.GESTOR_MONEY_ENABLED = "false"
    try {
      expect(await lancarCusto(ctxDe(f.L1), u2, {
        operationId: `gm_${randomUUID().replace(/-/g, "")}`, origem: "vinculo_financeiro", categoria: "peca", descricao: "x",
        origemFinanceira: { tipo: "conta_pagar", referenciaId: tituloId, quantidadeTotal: 1, semEntradaEstoque: true },
      }, FIN)).toMatchObject({ ok: false, code: "TITULO_DE_GASTO" })
    } finally {
      process.env.GESTOR_MONEY_ENABLED = antes
    }
  })

  it("revisão final P2-6: entrada de estoque pelo TÍTULO do gasto bloqueia o vínculo pelo gasto", async () => {
    const f = await fixtureG004()
    const conta = await aplicarG004(f, { tipo: "CONTA_PAGAR", descricao: "Baterias a prazo", valorCentavos: "20000", dataGasto, vencimento: "2026-11-10" })
    const tituloId = conta.resultado.tituloIds[0] as string
    const p = await prisma.produto.create({ data: { storeId: f.L1, name: `Bateria GM ${randomUUID().slice(0, 6)}`, stock: 0, price: 150 } })
    await prisma.$transaction(async (tx) => {
      const { applyStockMutationTx } = await import("@/lib/estoque/stock-ledger-service")
      const r = await applyStockMutationTx(tx as never, { storeId: f.L1, principal: null, source: "estoque-actions", operatorLabel: "QA" },
        { kind: "entrada", produtoId: p.id, quantidade: 2, custoUnitario: 100, origem: "manual", documento: tituloId, idempotencyKey: `gm-ent:${p.id}` })
      if (!r.ok) throw new Error(r.code)
    })
    const u = await unidade(f.L1)
    expect(await lancarCusto(ctxDe(f.L1), u, vinculo(conta.resultado.gastoId as string), FIN)).toMatchObject({ ok: false, code: "ORIGEM_COM_ENTRADA_ESTOQUE" })
  })

  it("VC-08: o mesmo gasto rateado entre um aparelho e uma OS divide a MESMA capacidade; sem fato financeiro novo", async () => {
    const f = await fixtureG004()
    const a = await aplicarG004(f, pagoG004(f))
    const gastoId = a.resultado.gastoId as string
    const osId = `os-gm-${randomUUID().slice(0, 8)}`
    await prisma.ordemServico.create({ data: { id: osId, storeId: f.L1, numero: `OS-GM-${osId.slice(-4)}`, equipamento: "Moto G", defeito: "Tela",
      payload: { id: osId, codigo: `OS-GM-${osId.slice(-4)}`, storeId: f.L1, status: "em_execucao", cliente: { nome: "QA" }, timeline: [] } } })
    const osAntes = await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true, valorTotal: true } })
    const antes = await estadoG004(f)
    const u = await unidade(f.L1)
    expect(await lancarCusto(ctxDe(f.L1), u, vinculo(gastoId), FIN)).toMatchObject({ ok: true, lancamento: { valorCentavos: 2000 } })
    expect(await lancarCustoOS(ctxDe(f.L1), osId, vinculo(gastoId, { categoria: "servico_terceirizado", descricao: "Serviço de terceiro (Gestor Money)" }), FIN))
      .toMatchObject({ ok: true, lancamento: { valorCentavos: 2000 } })
    expect(await lancarCustoOS(ctxDe(f.L1), osId, vinculo(gastoId), FIN)).toMatchObject({ ok: false, code: "APROPRIACAO_EXCEDE_ORIGEM" })
    expect(await estadoG004(f)).toBe(antes)
    expect(await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true, valorTotal: true } })).toEqual(osAntes)
  })

  it("revisão final P2-C: estorno PARCIAL reduz a capacidade ao líquido; estorno depois do 1º rateio trava o rateio", async () => {
    const f = await fixtureG004()
    const a = await aplicarG004(f, pagoG004(f))
    await aplicarG004(f, { tipo: "ESTORNAR_PAGAMENTO", pagamentoId: a.resultado.pagamentoId, valorCentavos: "1500", dataPagamento, motivo: "Devolução parcial" })
    const gastoId = a.resultado.gastoId as string
    const [u1, u2, u3] = [await unidade(f.L1), await unidade(f.L1), await unidade(f.L1)]
    // Líquido R$ 25,00 para 2 itens: R$ 12,50 cada; a 3ª excede.
    expect(await lancarCusto(ctxDe(f.L1), u1, vinculo(gastoId), FIN)).toMatchObject({ ok: true, lancamento: { valorCentavos: 1250 } })
    expect(await lancarCusto(ctxDe(f.L1), u2, vinculo(gastoId), FIN)).toMatchObject({ ok: true, lancamento: { valorCentavos: 1250 } })
    expect(await lancarCusto(ctxDe(f.L1), u3, vinculo(gastoId), FIN)).toMatchObject({ ok: false, code: "APROPRIACAO_EXCEDE_ORIGEM" })

    const g = await fixtureG004()
    const b = await aplicarG004(g, pagoG004(g))
    const [v1, v2] = [await unidade(g.L1), await unidade(g.L1)]
    expect(await lancarCusto(ctxDe(g.L1), v1, vinculo(b.resultado.gastoId as string), FIN)).toMatchObject({ ok: true, lancamento: { valorCentavos: 2000 } })
    await aplicarG004(g, { tipo: "ESTORNAR_PAGAMENTO", pagamentoId: b.resultado.pagamentoId, valorCentavos: "1500", dataPagamento, motivo: "Devolução parcial" })
    expect(await lancarCusto(ctxDe(g.L1), v2, vinculo(b.resultado.gastoId as string), FIN)).toMatchObject({ ok: false, code: "GASTO_ALTERADO" })
  })

  it("revisão final P2-7: gasto pago e depois estornado por inteiro não é origem de apropriação", async () => {
    const f = await fixtureG004()
    const a = await aplicarG004(f, pagoG004(f))
    await aplicarG004(f, { tipo: "ESTORNAR_PAGAMENTO", pagamentoId: a.resultado.pagamentoId, valorCentavos: "4000", dataPagamento, motivo: "Compra desfeita" })
    const u = await unidade(f.L1)
    expect(await lancarCusto(ctxDe(f.L1), u, vinculo(a.resultado.gastoId as string), FIN)).toMatchObject({ ok: false, code: "GASTO_ESTORNADO" })
  })
})
