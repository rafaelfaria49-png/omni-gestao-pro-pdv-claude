import "./g004-fixtures"
import { afterAll, afterEach, describe, expect, it, vi } from "vitest"
import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { criarCategoriaGasto, criarCategoriasDespesa, definirCategoriaGastoAtiva, definirLimiteCategoriaGasto } from "@/lib/gastos/categorias"
import { gravarTituloFinanceiro } from "@/lib/gastos/financeiro-scope"
import { diaSaoPaulo } from "@/lib/gastos/operacao-schema"
import { parcelasMensais } from "@/lib/gastos/parcelas"
import {
  alternarRecorrencia, cancelarConta, criarRecorrencia, editarRecorrencia, gerarRecorrenciasPendentes, informarValorDaConta, listarRecorrencias,
} from "@/lib/gastos/recorrencias"
import { somarDiasCivis, vencimentoSeguinte } from "@/lib/gastos/recorrencias-regra"
import { obterSnapshotReal } from "@/lib/gestor-money/server/snapshot-adapter"
import { CATEGORIAS_SUGERIDAS } from "@/lib/gestor-money/contracts"
import { cadastrosGestorMoney } from "@/lib/gestor-money-assistente/adaptador-servidor"
import { planejamentoServidor } from "@/lib/gestor-money-assistente/planejamento-servidor"
import { aplicarG004, fixtureG004, type FixtureG004 } from "./g004-fixtures"

afterAll(async () => { await prisma.$disconnect() })
afterEach(() => { vi.useRealTimers() })

const hoje = diaSaoPaulo(new Date())
const daqui = (dias: number) => somarDiasCivis(hoje, dias)
const noDia = (dias: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(`${daqui(dias)}T15:00:00Z`)) }
const nova = (patch: Record<string, unknown> = {}) => ({ natureza: "PAGAR", chave: randomUUID(), descricao: "Internet da loja", contraparte: "Provedor",
  valorCentavos: "12990", primeiroVencimento: daqui(5), ...patch })
const titulos = (f: FixtureG004, perfilId = f.E1) => prisma.contaPagarTitulo.findMany({ where: { perfilId }, orderBy: { vencimento: "asc" } })
const pagar = (f: FixtureG004, tituloId: string, patch: Record<string, unknown> = { quitar: true }) => aplicarG004(f, { tipo: "PAGAR_TITULO", tituloId,
  carteiraId: f.conta(), formaPagamento: "pix", dataPagamento: new Date().toISOString(), ...patch })

describe("contas fixas no PostgreSQL", () => {
  it("cria a conta deste mês uma vez só, mesmo repetindo o pedido ou abrindo a tela em dois aparelhos", async () => {
    const f = await fixtureG004(), ctx = await f.contexto(), pedido = nova()
    const a = await criarRecorrencia(ctx, pedido), b = await criarRecorrencia(ctx, pedido)
    expect(b.id).toBe(a.id)
    const [t, ...resto] = await titulos(f)
    expect(resto).toEqual([])
    expect(t).toMatchObject({ descricao: "Internet da loja", vencimento: daqui(5), status: "pendente", storeId: f.L1, payload: { recorrenciaId: a.id, fornecedorNome: "Provedor" } })
    expect(t.valorCentavos?.toString()).toBe("12990")
    const seguinte = vencimentoSeguinte(daqui(5), "MENSAL", Number(daqui(5).slice(8)))
    noDia(20)
    await Promise.all([gerarRecorrenciasPendentes(ctx), gerarRecorrenciasPendentes(ctx)])
    expect((await titulos(f)).map(x => x.vencimento)).toEqual([daqui(5), seguinte])
    expect(await gerarRecorrenciasPendentes(ctx)).toBe(0)
    expect(await prisma.movimentacaoFinanceira.count({ where: { perfilId: f.E1 } })).toBe(0)
  })

  it("conta atrasada recente entra como atrasada; data muito antiga é recusada", async () => {
    const f = await fixtureG004(), ctx = await f.contexto()
    await criarRecorrencia(ctx, nova({ primeiroVencimento: daqui(-10) }))
    expect((await titulos(f))[0].vencimento).toBe(daqui(-10))
    await expect(criarRecorrencia(ctx, nova({ primeiroVencimento: daqui(-61) }))).rejects.toMatchObject({ status: 422 })
    for (const errado of [{ valorCentavos: "0" }, { valorCentavos: "-5" }, { frequencia: "DIARIA" }, { fimEm: daqui(1) }, { categoriaId: "de-outro-perfil" }]) {
      await expect(criarRecorrencia(ctx, nova(errado))).rejects.toMatchObject({ status: 422 })
    }
  })

  it("editar muda a conta em aberto, mantém a paga, a atrasada e o valor real já informado", async () => {
    const f = await fixtureG004(), ctx = await f.contexto()
    const r = await criarRecorrencia(ctx, nova({ frequencia: "SEMANAL", primeiroVencimento: daqui(-3), valorVaria: true }))
    const [atrasada, paga, informada, aberta] = await titulos(f)
    await pagar(f, paga.id)
    await informarValorDaConta(ctx, { tituloId: informada.id, natureza: "PAGAR", valorCentavos: "15555" })
    const { contasAtualizadas } = await editarRecorrencia(ctx, { id: r.id, descricao: "Internet nova", valorCentavos: "20000", valorVaria: true })
    expect(contasAtualizadas).toBeGreaterThanOrEqual(2)
    const depois = new Map((await titulos(f)).map(t => [t.id, t]))
    const ver = (id: string) => [depois.get(id)!.descricao, depois.get(id)!.valorCentavos?.toString()]
    expect(ver(atrasada.id)).toEqual(["Internet da loja", "12990"])
    expect(ver(paga.id)).toEqual(["Internet da loja", "12990"])
    expect(ver(informada.id)).toEqual(["Internet nova", "15555"])
    expect(ver(aberta.id)).toEqual(["Internet nova", "20000"])
    expect(depois.get(informada.id)!.payload).not.toHaveProperty("valorEstimado")
    expect(depois.get(aberta.id)!.payload).toMatchObject({ valorEstimado: true })
    await expect(informarValorDaConta(ctx, { tituloId: paga.id, natureza: "PAGAR", valorCentavos: "1" })).rejects.toMatchObject({ status: 409 })
  })

  it("desligar para de criar, tira da lista só se pedir, e ligar de novo devolve sem repetir", async () => {
    const f = await fixtureG004(), ctx = await f.contexto(), r = await criarRecorrencia(ctx, nova())
    expect((await alternarRecorrencia(ctx, { id: r.id, ativo: false })).contasCanceladas).toBe(0)
    expect((await titulos(f))[0].status).toBe("pendente")
    await alternarRecorrencia(ctx, { id: r.id, ativo: true })
    expect((await alternarRecorrencia(ctx, { id: r.id, ativo: false, cancelarAbertas: true })).contasCanceladas).toBe(1)
    expect((await titulos(f))[0]).toMatchObject({ status: "cancelado", payload: { status: "cancelado", motivoCancelamento: "Conta fixa desligada" } })
    noDia(40)
    expect(await gerarRecorrenciasPendentes(ctx)).toBe(0)
    vi.useRealTimers()
    await alternarRecorrencia(ctx, { id: r.id, ativo: true })
    const lista = await titulos(f)
    expect(lista.map(t => t.status)).toEqual(["pendente"])
    expect(lista[0].payload).not.toHaveProperty("motivoCancelamento")
    const snapshot = await obterSnapshotReal(ctx)
    expect(snapshot.dividas.filter(d => d.status !== "quitada").map(d => d.saldoRestanteCentavos)).toEqual(["12990"])
  })

  it("tirar da lista: só o que nasceu aqui e sem pagamento; dívida em parcelas sai inteira", async () => {
    const f = await fixtureG004(), ctx = await f.contexto()
    const parcelada = await aplicarG004(f, { tipo: "CONTA_PAGAR", descricao: "Lançada errado", valorCentavos: "30000", dataGasto: hoje, vencimento: daqui(9), parcelas: parcelasMensais("30000", 3, daqui(9)) })
    const motivo = "Lancei repetido"
    expect(await cancelarConta(ctx, { tituloId: parcelada.resultado.tituloIds[1], natureza: "PAGAR", motivo })).toEqual({ canceladas: 3 })
    expect(await cancelarConta(ctx, { tituloId: parcelada.resultado.tituloIds[1], natureza: "PAGAR", motivo })).toEqual({ canceladas: 0 })
    const comPagamento = await gravarTituloFinanceiro(ctx, { natureza: "PAGAR", chave: "paga", descricao: "Já paga em parte", valorCentavos: "10000", vencimento: daqui(3) })
    await pagar(f, comPagamento.id, { valorCentavos: "1000" })
    await expect(cancelarConta(ctx, { tituloId: comPagamento.id, natureza: "PAGAR", motivo })).rejects.toMatchObject({ status: 409 })
    const deCompra = await prisma.contaPagarTitulo.create({ data: { perfilId: f.E1, storeId: f.L1, localKey: `compra:${f.id}`, descricao: "Compra de estoque", valor: 50, valorCentavos: "5000", precisaoStatus: "CENTAVOS", vencimento: daqui(3) } })
    await expect(cancelarConta(ctx, { tituloId: deCompra.id, natureza: "PAGAR", motivo })).rejects.toMatchObject({ status: 409 })
    const { dividas } = await obterSnapshotReal(ctx)
    const abertas = dividas.filter(d => d.saldoRestanteCentavos !== "0").map(d => [d.descricao, d.podeCancelar]).sort()
    expect(abertas).toEqual([["Compra de estoque", false], ["Já paga em parte", false]])
  })

  it("a receber: entra todo mês e o recebimento credita a conta uma vez", async () => {
    const f = await fixtureG004(), ctx = await f.contexto()
    await criarRecorrencia(ctx, nova({ natureza: "RECEBER", descricao: "Contrato mensal", contraparte: "Escola", valorCentavos: "45000" }))
    const [t] = (await obterSnapshotReal(ctx)).receber
    expect(t).toMatchObject({ descricao: "Contrato mensal", contraparte: "Escola", restanteCentavos: "45000", podeCancelar: true, contaFixa: { valorEstimado: false } })
    const a = await aplicarG004(f, { tipo: "RECEBER_TITULO", tituloId: t.id, quitar: true, carteiraId: f.conta(), formaPagamento: "pix", dataPagamento: new Date().toISOString() })
    expect(a.resultado.valorCentavos).toBe("45000")
    const depois = await obterSnapshotReal(ctx)
    expect([depois.receber[0].restanteCentavos, depois.contas[0].saldoCentavos]).toEqual(["0", "145000"])
  })

  it("perfil pessoal é só do dono, e uma conta fixa não atravessa de perfil", async () => {
    const f = await fixtureG004(), pessoal = await f.contexto(f.P1), empresa = await f.contexto()
    const r = await criarRecorrencia(pessoal, nova({ descricao: "Aluguel de casa" }))
    expect((await titulos(f, f.P1))[0]).toMatchObject({ storeId: null, localKey: null })
    expect((await listarRecorrencias(pessoal)).map(c => c.descricao)).toEqual(["Aluguel de casa"])
    expect(await listarRecorrencias(empresa)).toEqual([])
    await expect(alternarRecorrencia(empresa, { id: r.id, ativo: false })).rejects.toMatchObject({ status: 404 })
    await expect(editarRecorrencia(empresa, { id: r.id, descricao: "x", valorCentavos: "1" })).rejects.toMatchObject({ status: 404 })
    const outra = await criarCategoriaGasto(empresa, { nome: "Energia da loja", natureza: "DESPESA" })
    await expect(editarRecorrencia(pessoal, { id: r.id, descricao: "x", valorCentavos: "1", categoriaId: outra.id })).rejects.toMatchObject({ status: 422 })
  })

  it("limite por categoria só para gasto, pode ser retirado e aparece na tela", async () => {
    const f = await fixtureG004(), ctx = await f.contexto()
    const gasto = await criarCategoriaGasto(ctx, { nome: "Combustível", natureza: "DESPESA" }), receita = await criarCategoriaGasto(ctx, { nome: "Serviços", natureza: "RECEITA" })
    await definirLimiteCategoriaGasto(ctx, { id: gasto.id, limiteMensalCentavos: "40000" })
    const limite = async () => (await obterSnapshotReal(ctx)).categorias.find(c => c.id === gasto.id)?.limiteMensalCentavos
    expect(await limite()).toBe("40000")
    await expect(definirLimiteCategoriaGasto(ctx, { id: gasto.id, limiteMensalCentavos: "0" })).rejects.toMatchObject({ status: 422 })
    await expect(definirLimiteCategoriaGasto(ctx, { id: receita.id, limiteMensalCentavos: "100" })).rejects.toThrow()
    await definirLimiteCategoriaGasto(ctx, { id: gasto.id, limiteMensalCentavos: null })
    expect(await limite()).toBeNull()
  })

  it("categorias sugeridas: cria as que faltam, não mexe nas que existem e a conversa reaproveita", async () => {
    const f = await fixtureG004(), ctx = await f.contexto()
    const energia = await criarCategoriaGasto(ctx, { nome: "energia", natureza: "DESPESA" })
    await definirCategoriaGastoAtiva(ctx, { id: energia.id, ativo: false })
    expect(await criarCategoriasDespesa(ctx, CATEGORIAS_SUGERIDAS.EMPRESA)).toBe(CATEGORIAS_SUGERIDAS.EMPRESA.length - 1)
    expect(await criarCategoriasDespesa(ctx, CATEGORIAS_SUGERIDAS.EMPRESA)).toBe(0)
    const { categorias } = await obterSnapshotReal(ctx)
    expect(categorias.find(c => c.id === energia.id)).toMatchObject({ nome: "energia", ativo: false })
    expect(categorias.filter(c => c.icone === "Tag")).toEqual([])
    const aluguel = categorias.find(c => c.nome === "Aluguel")!
    expect(await cadastrosGestorMoney.criarCategoria(ctx, "Aluguel")).toEqual({ id: aluguel.id, nome: "Aluguel" })
    await expect(cadastrosGestorMoney.criarCategoria(ctx, "Energia")).rejects.toThrow()
  })

  it("pela conversa: mesma conta, mesmo limite e mesma previsão das telas", async () => {
    const f = await fixtureG004(), ctx = await f.contexto()
    const proposta = { tipo: "CONTA_FIXA" as const, natureza: "PAGAR" as const, descricao: "Internet", valorCentavos: "12000", valorVaria: false,
      frequencia: "MENSAL" as const, primeiroVencimento: daqui(2) }
    const chave = randomUUID()
    const a = await planejamentoServidor.aplicar(ctx, { chave, proposta }), b = await planejamentoServidor.aplicar(ctx, { chave, proposta })
    expect(a).toMatchObject({ ok: true, valorCentavos: "12000" })
    expect(b).toEqual(a)
    expect(await titulos(f)).toHaveLength(1)
    expect(await planejamentoServidor.contasFixas(ctx)).toMatchObject([{ descricao: "Internet", natureza: "PAGAR", ativo: true, frequencia: "MENSAL" }])

    expect(await planejamentoServidor.limites(ctx)).toEqual([])
    const mercado = await criarCategoriaGasto(ctx, { nome: "Mercado", natureza: "DESPESA" })
    expect(await planejamentoServidor.aplicar(ctx, { chave: randomUUID(), proposta: { tipo: "LIMITE_CATEGORIA", categoriaId: mercado.id, valorCentavos: "5000" } })).toMatchObject({ ok: true })
    await aplicarG004(f, { tipo: "GASTO_PAGO", descricao: "Compra", dataGasto: hoje, valorCentavos: "4500", categoriaId: mercado.id, carteiraId: f.conta(), formaPagamento: "pix", dataPagamento: new Date().toISOString() })
    expect(await planejamentoServidor.limites(ctx)).toMatchObject([{ categoriaId: mercado.id, categoria: "Mercado", gastoCentavos: "4500", restaCentavos: "500", tom: "aviso" }])

    const { meses } = await planejamentoServidor.previsao(ctx)
    expect(meses[0]).toMatchObject({ mes: hoje.slice(0, 7), comecaCentavos: "95500" })
    expect(meses.flatMap(m => m.saidas).some(s => s.titulo === "Internet")).toBe(true)
  })

  it("pela conversa: recusa diz o motivo e não grava nada", async () => {
    const f = await fixtureG004(), ctx = await f.contexto()
    const limite = { tipo: "LIMITE_CATEGORIA" as const, categoriaId: "de-outro-perfil", valorCentavos: "5000" }
    expect(await planejamentoServidor.aplicar(ctx, { chave: randomUUID(), proposta: limite })).toMatchObject({ ok: false, tipo: "DEFINITIVO" })
    const antiga = { tipo: "CONTA_FIXA" as const, natureza: "PAGAR" as const, descricao: "Antiga", valorCentavos: "100", valorVaria: false, frequencia: "MENSAL" as const, primeiroVencimento: daqui(-90) }
    expect(await planejamentoServidor.aplicar(ctx, { chave: randomUUID(), proposta: antiga })).toMatchObject({ ok: false, tipo: "DEFINITIVO", mensagem: expect.any(String) })
    // Perdeu o acesso entre o resumo e o "confirmar".
    await prisma.perfilMembro.updateMany({ where: { perfilId: f.E1, adminUserId: f.U1 }, data: { revogadoEm: new Date() } })
    expect(await planejamentoServidor.aplicar(ctx, { chave: randomUUID(), proposta: { ...antiga, primeiroVencimento: daqui(2) } })).toMatchObject({ ok: false, codigo: "acesso_negado" })
    expect(await titulos(f)).toEqual([])
  })
})
