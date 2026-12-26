import { randomUUID } from "node:crypto"
import type { Session } from "next-auth"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { modulosSinteticos } from "@/test/gastos/sessao-modulos"
import { localFixtureDatasource } from "@/lib/db/datasource-policy.mjs"
import type { ConsultaFinanceiraSnapshot } from "@/lib/gestor-money/contracts"
import type { SalvarRecebimentosInput } from "@/lib/gastos/recebimentos-contas"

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
import { PATCH, POST, PUT } from "@/app/api/gestor-money/contas/route"
import { POST as operar } from "@/app/api/gestor-money/operacoes/route"
import { GET as lerSnapshot } from "@/app/api/gestor-money/snapshot/route"
import { GET as lerAjustesDaLoja, PUT as salvarAjustesDaLoja } from "@/app/api/stores/[id]/settings/route"
import { POST as fecharCaixa } from "@/app/api/ops/caixa/fechar/route"
import { GET as detalheDoCaixa } from "@/app/api/ops/caixa/sessao-detalhe/route"
import { conciliarCarteira } from "@/lib/financeiro/services/conciliacao-service"
import { hojeSaoPaulo } from "@/lib/gestor-money/money"

const CONTAS = "http://localhost/api/gestor-money/contas"
let loja = "", usuario = "", empresa = "", pagbank = "", caixa = ""
const seletor = () => ({ tipo: "EMPRESA" as const, perfilId: empresa, storeId: loja })
const pedido = (url: string, method: string, body: unknown) =>
  new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

async function snapshot(): Promise<ConsultaFinanceiraSnapshot> {
  const res = await lerSnapshot(new Request(`http://localhost/api/gestor-money/snapshot?${new URLSearchParams(seletor())}`))
  const json = await res.json()
  expect(res.status, JSON.stringify(json)).toBe(200)
  return json.snapshot
}
const conta = (s: ConsultaFinanceiraSnapshot, id: string) => s.contas.find(c => c.id === id)!
async function criarConta(nome: string, tipo: string, saldoInicialCentavos: string) {
  const res = await POST(pedido(CONTAS, "POST", { seletor: seletor(), payload: { nome, tipo, saldoInicialCentavos } }))
  const json = await res.json()
  expect(res.status, JSON.stringify(json)).toBe(201)
  return json.feedback.operacaoId as string
}
const regras = (mudar: Partial<SalvarRecebimentosInput["formas"]> = {}): SalvarRecebimentosInput["formas"] => ({
  dinheiro: { contaId: caixa, prazoDias: 0, taxas: [0] }, pix: { contaId: pagbank, prazoDias: 0, taxas: [99] },
  cartaoDebito: { contaId: pagbank, prazoDias: 0, taxas: [199] }, cartaoCredito: { contaId: pagbank, prazoDias: 0, taxas: [300, 450, 520] }, ...mudar,
})
const ligar = (formas = regras(), corrigirTudo = false) => PUT(pedido(CONTAS, "PUT", { seletor: seletor(), recebimentos: { formas, corrigirTudo } }))

/** Do jeito que o PDV grava: uma entrada só, pelo valor cheio e sem conta. */
async function vender(formas: Record<string, number>, extra: Record<string, unknown> = {}) {
  const pedidoId = `VDA-${randomUUID()}`, total = Object.values(formas).reduce((s, v) => s + v, 0), at = new Date()
  await prisma.venda.create({ data: { storeId: loja, pedidoId, total, at, payload: {
    paymentBreakdown: { dinheiro: 0, pix: 0, cartaoDebito: 0, cartaoCredito: 0, carne: 0, aPrazo: 0, creditoVale: 0, ...formas }, ...extra } } })
  await prisma.movimentacaoFinanceira.create({ data: { storeId: loja, tipo: "entrada", descricao: `Venda ${pedidoId}`, valor: total, origem: "venda", referenciaId: pedidoId, createdAt: at } })
  return pedidoId
}
const gastar = (carteiraId: string, valorCentavos: string, formaPagamento = "dinheiro") =>
  operar(pedido("http://localhost/api/gestor-money/operacoes", "POST", { seletor: seletor(), chave: randomUUID(), operacao: "despesa",
    payload: { descricao: "Material de limpeza", valorCentavos, dataGasto: hojeSaoPaulo(), pagoAgora: true, carteiraId, formaPagamento } }))

describe.skipIf(!dbUrl)("vendas da loja nas contas com PostgreSQL descartável", () => {
  beforeAll(async () => {
    localFixtureDatasource(dbUrl!)
    const [role] = await prisma.$queryRaw<Array<{ seguro: boolean }>>`
      SELECT NOT rolsuper AND NOT rolbypassrls AS seguro FROM pg_roles WHERE rolname = current_user`
    expect(role.seguro).toBe(true)
    vi.stubEnv("GESTOR_MONEY_ENABLED", "true")
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await prisma.$disconnect()
  })
  beforeEach(async () => {
    const id = randomUUID()
    loja = `gm-vendas-${id}`; usuario = `dono-${id}`
    await prisma.store.create({ data: { id: loja, name: "Loja teste vendas" } })
    await prisma.adminUser.create({ data: { id: usuario, email: `${usuario}@example.invalid`, password: "sintetico", role: "ADMIN", lojaId: loja } })
    await prisma.adminUserStore.create({ data: { adminUserId: usuario, storeId: loja } })
    empresa = (await prisma.financeiroPerfil.create({ data: { tipo: "EMPRESA", storeId: loja } })).id
    await prisma.perfilMembro.create({ data: { perfilId: empresa, storeId: loja, adminUserId: usuario } })
    session.current = { expires: "2099-01-01T00:00:00.000Z", user: { id: usuario, role: "ADMIN", name: "Teste", lojaId: loja,
      allowedStoreIds: [loja], storeAccess: "restricted", storeModules: modulosSinteticos([loja]) } } as Session
    pagbank = await criarConta("PagBank", "banco", "100000")
    caixa = await criarConta("Caixa", "dinheiro", "30000")
  })

  it("sem o vínculo, nada muda; ligado, cada venda entra líquida e volta quando é cancelada", { timeout: 60_000 }, async () => {
    const credito = await vender({ cartaoCredito: 100 })
    const antes = await snapshot()
    expect(antes.recebimentos).toBeUndefined()
    expect(conta(antes, pagbank)).not.toHaveProperty("taxasCentavos")
    expect(conta(antes, pagbank).saldoCentavos).toBe("100000")

    const res = await ligar()
    expect(res.status, await res.clone().text()).toBe(200)
    await vender({ dinheiro: 50, cartaoCredito: 150 }, { cartaoCreditoParcelas: [{ valor: 150, parcelas: 3 }] })
    await vender({ pix: 200 })
    const s = await snapshot()
    // 100 − 3% · 150 em 3x − 5,2% · 200 no Pix − 0,99%
    expect(conta(s, pagbank)).toMatchObject({ saldoCentavos: String(100000 + 9700 + 14220 + 19802), taxasCentavos: String(300 + 780 + 198), aCairCentavos: "0" })
    expect(conta(s, caixa)).toMatchObject({ saldoCentavos: "35000", taxasCentavos: "0" })
    expect(s.receitasCentavos).toBe("50000")
    expect(s.despesasCentavos).toBe("1278")
    expect(s.gastosPorCategoria).toMatchObject([{ categoria: "Taxas de cartão e Pix", despesaCentavos: "1278" }])
    // A venda de duas formas continua sendo um movimento só no Financeiro.
    expect(await prisma.movimentacaoFinanceira.count({ where: { storeId: loja } })).toBe(3)

    await prisma.movimentacaoFinanceira.create({ data: { storeId: loja, tipo: "saida", descricao: "Cancelamento", valor: 100, origem: "cancelamento_pdv", referenciaId: credito } })
    const depois = await snapshot()
    expect(conta(depois, pagbank)).toMatchObject({ saldoCentavos: String(100000 + 14220 + 19802), taxasCentavos: "978" })
    expect(BigInt(depois.receitasCentavos) - BigInt(depois.despesasCentavos)).toBe(BigInt(50000 - 10000 - 978))
  })

  it("o dinheiro das vendas paga despesa e transferência, até o limite do que entrou", { timeout: 60_000 }, async () => {
    await ligar()
    await vender({ dinheiro: 100 })
    const alto = await gastar(caixa, "40001")
    expect(alto.status).toBe(409)
    expect((await alto.json()).code).toBe("saldo_conta_insuficiente")
    const ok = await gastar(caixa, "35000")
    expect(ok.status, await ok.clone().text()).toBe(200)
    expect(conta(await snapshot(), caixa).saldoCentavos).toBe("5000")
    const transferir = await operar(pedido("http://localhost/api/gestor-money/operacoes", "POST", { seletor: seletor(), chave: randomUUID(), operacao: "transferir",
      payload: { descricao: "Depósito", valorCentavos: "5000", carteiraOrigemId: caixa, carteiraDestinoId: pagbank, dataTransferencia: hojeSaoPaulo() } }))
    expect(transferir.status, await transferir.clone().text()).toBe(200)
    expect(conta(await snapshot(), caixa).saldoCentavos).toBe("0")
  })

  it("O.S. paga de duas formas e devolução seguem a forma registrada", { timeout: 60_000 }, async () => {
    await ligar()
    const titulo = await prisma.contaReceberTitulo.create({ data: { storeId: loja, localKey: `os:${randomUUID()}`, descricao: "O.S. 10", valor: 300, status: "pago",
      vencimento: hojeSaoPaulo(), payload: { historico: [{ tipo: "liquidacao", valor: 300, at: new Date().toISOString() }] } } })
    await prisma.movimentacaoFinanceira.create({ data: { storeId: loja, tipo: "entrada", descricao: "O.S. 10", valor: 300, origem: "receber", referenciaId: titulo.id } })
    const sessao = await prisma.sessaoCaixa.create({ data: { storeId: loja } })
    const operacaoId = randomUUID()
    for (const [formaPagamento, valor] of [["dinheiro", 120], ["cartao_debito", 180]] as const) {
      await prisma.caixaOperacao.create({ data: { sessaoId: sessao.id, storeId: loja, tipo: "recebimento_cr", valor, payload: { tituloId: titulo.id, operacaoId, formaPagamento } } })
    }
    const venda = await vender({ cartaoCredito: 100 })
    const devolucao = await prisma.devolucaoVenda.create({ data: { storeId: loja, localId: `DEV-${randomUUID()}`, vendaLocalId: venda, tipo: "troca", valorTotal: 40,
      payload: { schema: "pdv-troca-v1", resultado: { reembolso: { forma: "dinheiro", valor: 40 } } } } })
    await prisma.movimentacaoFinanceira.create({ data: { storeId: loja, tipo: "saida", descricao: "Devolução", valor: 40, origem: "devolucao_pdv", referenciaId: devolucao.id } })
    const s = await snapshot()
    expect(conta(s, caixa).saldoCentavos).toBe(String(30000 + 12000 - 4000))
    expect(conta(s, pagbank).saldoCentavos).toBe(String(100000 + 18000 - 358 + 9700))
  })

  it("acertar o saldo lança só a diferença, sem virar gasto, e recusa valor desatualizado", { timeout: 60_000 }, async () => {
    await ligar()
    await vender({ pix: 100 })
    const visto = conta(await snapshot(), pagbank).saldoCentavos
    const acertar = (saldoCentavos: string, saldoVistoCentavos: string) => PATCH(pedido(CONTAS, "PATCH", { seletor: seletor(), contaId: pagbank, saldoCentavos, saldoVistoCentavos }))
    expect((await acertar("109000", "100000")).status).toBe(409)
    const [a, b] = await Promise.all([acertar("109000", visto), acertar("109000", visto)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    const s = await snapshot()
    expect(conta(s, pagbank).saldoCentavos).toBe("109000")
    expect(s.despesasCentavos).toBe("99")
    expect(s.receitasCentavos).toBe("10000")
    expect((await acertar("109000", "109000")).status).toBe(422)
  })

  it("o fechamento do caixa desconta o gasto em dinheiro uma vez e recusa resumo desatualizado", { timeout: 60_000 }, async () => {
    const cabecalho = { "content-type": "application/json", "x-assistec-loja-id": loja }
    const detalhe = async (id: string) => {
      const res = await detalheDoCaixa(new Request(`http://localhost/api/ops/caixa/sessao-detalhe?sessaoId=${id}`, { headers: cabecalho }))
      const json = await res.json()
      expect(res.status, JSON.stringify(json)).toBe(200)
      return json.totais as { gastosDinheiro?: number }
    }
    const fechar = (sessaoId: string, gastosDinheiro?: number) => fecharCaixa(new Request("http://localhost/api/ops/caixa/fechar", { method: "POST", headers: cabecalho,
      body: JSON.stringify({ sessaoId, saldoFinal: 0, payload: { resumoFechamento: { ...(gastosDinheiro === undefined ? {} : { gastosDinheiro }) } } }) }))
    const abrir = async (abertaEm: Date) => (await prisma.sessaoCaixa.create({ data: { storeId: loja, abertaEm } })).id
    const esquecida = await abrir(new Date(Date.now() - 3 * 86_400_000)), atual = await abrir(new Date(Date.now() - 60_000))
    expect(await detalhe(atual)).not.toHaveProperty("gastosDinheiro")

    await ligar()
    expect((await detalhe(atual)).gastosDinheiro).toBe(0)
    expect((await gastar(caixa, "5000")).status).toBe(200)
    expect((await gastar(pagbank, "7000", "pix")).status).toBe(200)
    const visto = conta(await snapshot(), caixa).saldoCentavos
    expect((await PATCH(pedido(CONTAS, "PATCH", { seletor: seletor(), contaId: caixa, saldoCentavos: "26000", saldoVistoCentavos: visto }))).status).toBe(200)
    // Só o gasto em dinheiro: nem o do banco, nem o acerto de saldo, e nunca nas duas sessões.
    expect((await detalhe(atual)).gastosDinheiro).toBe(50)
    expect((await detalhe(esquecida)).gastosDinheiro).toBe(0)

    const recusado = await fechar(atual, 0)
    expect(recusado.status).toBe(409)
    expect((await recusado.json()).code).toBe("RESUMO_DESATUALIZADO_GASTOS")
    const ok = await fechar(atual, 50)
    expect(ok.status, await ok.clone().text()).toBe(200)
    expect((await prisma.sessaoCaixa.findUniqueOrThrow({ where: { id: atual } })).payload).toMatchObject({ gastosDinheiroServer: 50 })
    // Tela de versão anterior, sem o campo, continua fechando.
    expect((await fechar(esquecida)).status).toBe(200)
  })

  it("a conciliação compara com o saldo que já tem as vendas", { timeout: 60_000 }, async () => {
    await ligar()
    await vender({ pix: 100 })
    expect(await conciliarCarteira(loja, pagbank, 1099.01)).toMatchObject({ saldoSistema: 1099.01, status: "conciliado" })
  })

  it("não aceita conta errada, protege a conta ligada e só vale na Empresa", { timeout: 60_000 }, async () => {
    expect((await ligar(regras({ dinheiro: { contaId: pagbank, prazoDias: 0, taxas: [0] } }))).status).toBe(422)
    expect((await ligar(regras({ pix: { contaId: "de-outra-loja", prazoDias: 0, taxas: [0] } }))).status).toBe(422)
    expect((await ligar()).status).toBe(200)
    const desligar = await PATCH(pedido(CONTAS, "PATCH", { seletor: seletor(), contaId: caixa, ativo: false }))
    expect(desligar.status).toBe(409)
    expect((await desligar.json()).error).toMatch(/recebe as vendas da loja/)
    const nenhuma = { contaId: null, prazoDias: 0, taxas: [0] }
    expect((await ligar({ dinheiro: nenhuma, pix: nenhuma, cartaoDebito: nenhuma, cartaoCredito: nenhuma })).status).toBe(200)
    expect((await PATCH(pedido(CONTAS, "PATCH", { seletor: seletor(), contaId: caixa, ativo: false }))).status).toBe(200)
  })

  it("as configurações da loja não mostram nem apagam o cadastro das taxas", { timeout: 60_000 }, async () => {
    await ligar()
    const ctx = { params: Promise.resolve({ id: loja }) }, url = `http://localhost/api/stores/${loja}/settings`
    const lido = await (await lerAjustesDaLoja(new Request(url), ctx)).json()
    expect(lido.settings.cardFees).toBeNull()
    const salvo = await salvarAjustesDaLoja(pedido(url, "PUT", { cardFees: { maquininhas: [{ id: "m1" }] } }), ctx)
    expect((await salvo.json()).settings.cardFees).toEqual({ maquininhas: [{ id: "m1" }] })
    expect((await snapshot()).recebimentos?.formas.pix.contaId).toBe(pagbank)
  })
})
