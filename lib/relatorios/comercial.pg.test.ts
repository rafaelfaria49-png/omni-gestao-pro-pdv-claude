import { beforeAll, afterAll, describe, it, expect, vi } from "vitest"
import { spawnSync } from "node:child_process"
import { PrismaClient } from "@/generated/prisma"
import { buildReport } from "./service"
import { parseReportQuery, type ReportResponse } from "./contracts"

/**
 * Relatório "Aparelhos e custos comerciais" — cenários sintéticos em PostgreSQL descartável.
 * Banco PRÓPRIO (omni_reports_qa_comercial) no mesmo cluster loopback descartável dos demais testes de relatórios.
 */
const base = process.env.REPORTS_QA_DATABASE_URL ?? ""
if (base) { const u = new URL(base); if (u.hostname !== "127.0.0.1" || u.pathname !== "/omni_reports_qa" || process.env.REPORTS_QA_DISPOSABLE !== "1") throw new Error("REPORTS_QA_REQUIRES_FRESH_DISPOSABLE_LOOPBACK") }
const dbName = "omni_reports_qa_comercial"
const url = base ? (() => { const u = new URL(base); u.pathname = `/${dbName}`; return u.toString() })() : ""

describe.skipIf(!base)("Relatório comercial — PostgreSQL descartável", () => {
  const admin = new PrismaClient({ datasourceUrl: base || "postgresql://omni_qa@127.0.0.1:1/omni_reports_qa" })
  let db: PrismaClient
  const A = "com-qa-a", B = "com-qa-b"
  const at = (day: number) => new Date(Date.UTC(2026, 10, day, 15))
  const query = (extra = "") => parseReportQuery(new URLSearchParams(`from=2026-11-01&to=2026-11-10&${extra}`))
  const report = (store = A, extra = "") => buildReport(db, "comercial", store, query(extra), { compare: false, financial: true })
  const metric = (r: ReportResponse, key: string) => r.metrics.find(m => m.key === key)
  const hash = "a".repeat(64)

  async function unit(storeId: string, id: string, codigo: string, extra: Record<string, unknown>, perfil: Record<string, unknown> = {}) {
    await db.aparelhoFisico.create({ data: { id, storeId, produtoId: `p-${storeId}`, codigoInterno: codigo, marca: "Marca", modelo: `Modelo ${codigo}`, condicao: "seminovo", origem: "cadastro_manual", propriedade: "loja", ...extra } as never })
    await db.comercialPerfilUnidade.create({ data: { storeId, aparelhoId: id, ...perfil } })
  }
  async function sale(storeId: string, id: string, aparelhoId: string, dataVenda: Date, custo?: { preco: number; total: number | null; completo: boolean }, opts: { status?: string; coberturaFim?: Date } = {}) {
    await db.venda.create({ data: { id: `v-${id}`, storeId, pedidoId: `PED-${id}`, total: 500, at: dataVenda, status: "concluida", payload: {} } })
    const av = await db.aparelhoVenda.create({ data: { id, storeId, aparelhoId, vendaId: `v-${id}`, pedidoId: `PED-${id}`, numeroGarantia: `GAR-${id}`, status: opts.status ?? "ativa", precoVenda: 500, dataVenda, dataEntrega: dataVenda,
      legalFim: dataVenda, coberturaFim: opts.coberturaFim ?? dataVenda, politicaVersao: 1, snapshot: {}, snapshotHash: hash } })
    if (custo) await db.comercialVendaCusto.create({ data: { storeId, aparelhoVendaId: av.id, vendaId: `v-${id}`, aparelhoId, precoVendaCentavos: custo.preco, custoAquisicaoCentavos: custo.total, custoAplicadoCentavos: 0,
      custoTotalCentavos: custo.total, completo: custo.completo, estimado: false, componentes: [] } })
  }

  beforeAll(async () => {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE ${dbName}`)
    const push = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: "inherit", windowsHide: true })
    if (push.status !== 0) throw new Error("COMERCIAL_QA_SCHEMA_PUSH_FAILED")
    db = new PrismaClient({ datasourceUrl: url })
    await db.store.createMany({ data: [{ id: A, name: "QA Comercial A" }, { id: B, name: "QA Comercial B" }] })
    await db.produto.createMany({ data: [{ id: `p-${A}`, storeId: A, name: "QA Aparelho" }, { id: `p-${B}`, storeId: B, name: "QA Aparelho B" }] })
    // U1: disponível, adquirido no período, 100 + lançamento 50 = 150
    await unit(A, "u1", "APA-1", { status: "disponivel", custoAquisicao: 100, entradaEstoqueEm: at(2), createdAt: at(2) })
    await db.comercialCustoLancamento.create({ data: { storeId: A, aparelhoId: "u1", categoria: "mao_obra_interna", origem: "gerencial", descricao: "Troca de tela", valorCentavos: 5000, idempotencyKey: "k1", payloadHash: hash, createdAt: at(3) } })
    // U2: em preparação, custo de aquisição DESCONHECIDO (nunca zero)
    await unit(A, "u2", "APA-2", { status: "em_revisao", custoAquisicao: 0, createdAt: at(3) }, { etapaPreparacao: "em_preparacao", custoAquisicaoStatus: "desconhecido" })
    // U3: vendido no período com custo congelado completo (500 - 300 = 200)
    await unit(A, "u3", "APA-3", { status: "vendido", custoAquisicao: 300, entradaEstoqueEm: new Date("2026-10-01T12:00:00Z"), createdAt: new Date("2026-10-01T12:00:00Z") })
    await sale(A, "av3", "u3", at(5), { preco: 50000, total: 30000, completo: true })
    // U4: vendido no período SEM custo congelado (legado) — fora da margem
    await unit(A, "u4", "APA-4", { status: "vendido", custoAquisicao: 100, entradaEstoqueEm: new Date("2026-10-02T12:00:00Z"), createdAt: new Date("2026-10-02T12:00:00Z") })
    await sale(A, "av4", "u4", at(6))
    // U5: estoque parado (> 60 dias)
    await unit(A, "u5", "APA-5", { status: "disponivel", custoAquisicao: 80, entradaEstoqueEm: new Date("2026-08-01T12:00:00Z"), createdAt: new Date("2026-08-01T12:00:00Z") })
    // U6: venda DEVOLVIDA no período (custo congelado completo NÃO pode entrar na margem)
    await unit(A, "u6", "APA-6", { status: "devolvido", custoAquisicao: 100, entradaEstoqueEm: new Date("2026-10-03T12:00:00Z"), createdAt: new Date("2026-10-03T12:00:00Z") })
    await sale(A, "av6", "u6", at(7), { preco: 50000, total: 10000, completo: true }, { status: "devolvida" })
    await db.aparelhoEvento.create({ data: { storeId: A, aparelhoId: "u6", tipo: "venda_devolvida", deStatus: "vendido", paraStatus: "devolvido", dados: { vendaId: "v-av6", pedidoId: "PED-av6" }, createdAt: at(7) } })
    // U7: venda ativa FORA do período, garantia vence em 10 dias (pós-venda)
    await unit(A, "u7", "APA-7", { status: "vendido", custoAquisicao: 100, entradaEstoqueEm: new Date("2026-09-01T12:00:00Z"), createdAt: new Date("2026-09-01T12:00:00Z") })
    await sale(A, "av7", "u7", new Date("2026-10-20T15:00:00Z"), { preco: 40000, total: 20000, completo: true }, { coberturaFim: new Date(Date.now() + 10 * 86_400_000) })
    // Loja B: nunca pode vazar para A
    await unit(B, "ub", "APA-B", { status: "disponivel", custoAquisicao: 9999, entradaEstoqueEm: at(2), createdAt: at(2) })
    // Venda retroativa com brinde (custo histórico = custoUnitario 10 × 2)
    await db.venda.create({ data: { id: "v-retro", storeId: A, pedidoId: "PED-RETRO", total: 10, at: at(8), status: "concluida",
      payload: { comercial: { versao: 1, retroativa: { dataEfetivaVenda: "2026-11-04", modo: "regularizacao" }, brindes: [{ lineIndex: 0, motivo: "cortesia", produtoRef: `p-${A}`, quantidade: 2 }] } } } })
    await db.movimentacaoEstoque.create({ data: { storeId: A, produtoId: `p-${A}`, produtoNome: "QA Aparelho", tipo: "saida", origem: "pdv", quantidade: -2, estoqueAntes: 5, estoqueDepois: 3, custoUnitario: 10, documento: "PED-RETRO" } })
    // Produto com custo de estoque DESCONHECIDO: brinde e consumo contam como custo desconhecido
    await db.produto.create({ data: { id: "p-unk-A", storeId: A, name: "QA Sem custo", metadata: { comercialCustoEstoque: { version: 1, desconhecido: true } } } as never })
    await db.venda.create({ data: { id: "v-gift", storeId: A, pedidoId: "PED-GIFT", total: 10, at: at(8), status: "concluida",
      payload: { comercial: { versao: 1, brindes: [{ lineIndex: 0, motivo: "cortesia", produtoRef: "p-unk-A", quantidade: 1 }] } } } })
    await db.movimentacaoEstoque.create({ data: { storeId: A, produtoId: "p-unk-A", produtoNome: "QA Sem custo", tipo: "saida", origem: "pdv", quantidade: -1, estoqueAntes: 5, estoqueDepois: 4, custoUnitario: 7, documento: "PED-GIFT" } })
    // Negociação de usado (payload.comercial.negociacaoUsado) e pagamento existente retroativo
    await db.venda.create({ data: { id: "v-trade", storeId: A, pedidoId: "PED-TRADE", total: 150, at: at(9), status: "concluida",
      payload: { comercial: { versao: 1, negociacaoUsado: { valorUsadoCentavos: 20000, creditoAplicadoCentavos: 15000, diferencaClienteCentavos: 5000, destinoDiferenca: "conta_pagar" } } } } })
    await db.venda.create({ data: { id: "v-exist", storeId: A, pedidoId: "PED-EXIST", total: 80, at: at(10), status: "concluida",
      payload: { comercial: { versao: 1, retroativa: { dataEfetivaVenda: "2026-11-02", modo: "pagamento_existente" } } } } })
    // Ajustes retroativos de caixa B e C (loja A) e um da loja B (isolamento)
    await db.caixaRegularizacao.create({ data: { storeId: A, tipo: "venda_retroativa_sessao_fechada", vendaId: "v-retro", pedidoId: "PED-RETRO", formaPagamento: "dinheiro", valorCentavos: 1000, dataEfetiva: "2026-11-04", registradoEm: at(6), operador: "qa", justificativa: "ajuste B", idempotencyKey: "reg-b" } })
    await db.caixaRegularizacao.create({ data: { storeId: A, tipo: "pagamento_existente_vinculado", vendaId: "v-exist", pedidoId: "PED-EXIST", formaPagamento: "vinculado", valorCentavos: 8000, dataEfetiva: "2026-11-02", registradoEm: at(7), operador: "qa", justificativa: "ajuste C", idempotencyKey: "reg-c", origemPagamentoTipo: "movimentacao_financeira", origemPagamentoId: "mov-1" } })
    await db.venda.create({ data: { id: "v-b1", storeId: B, pedidoId: "PED-B1", total: 5, at: at(6), status: "concluida" } })
    await db.caixaRegularizacao.create({ data: { storeId: B, tipo: "venda_retroativa_sessao_fechada", vendaId: "v-b1", pedidoId: "PED-B1", formaPagamento: "pix", valorCentavos: 999900, dataEfetiva: "2026-11-06", registradoEm: at(6), operador: "qa", justificativa: "loja B", idempotencyKey: "reg-b-b" } })
    // Custos por origem: nova compra (nova saída de caixa) e consumo de estoque desconhecido (valor nulo)
    await db.comercialCustoLancamento.create({ data: { storeId: A, aparelhoId: "u1", categoria: "peca", origem: "nova_compra", descricao: "Bateria", valorCentavos: 2000, idempotencyKey: "k2", payloadHash: hash, createdAt: at(4) } })
    await db.comercialCustoLancamento.create({ data: { storeId: A, aparelhoId: "u1", categoria: "peca", origem: "estoque", produtoId: "p-unk-A", descricao: "Película", valorCentavos: null, custoStatus: "desconhecido", idempotencyKey: "k3", payloadHash: hash, createdAt: at(4) } })
    // VC-08: custos apropriados a OS ficam FORA dos custos de unidade (métrica à parte, sem tocar capital/margem de aparelhos).
    await db.ordemServico.create({ data: { id: "os-qa-1", storeId: A, numero: "OS-QA-1", payload: {} } })
    await db.comercialCustoLancamento.create({ data: { storeId: A, ordemServicoId: "os-qa-1", categoria: "servico_terceirizado", origem: "nova_compra", descricao: "Solda", valorCentavos: 4000, idempotencyKey: "k-os-1", payloadHash: hash, createdAt: at(4) } })
    await db.comercialCustoLancamento.create({ data: { storeId: A, ordemServicoId: "os-qa-1", categoria: "peca", origem: "preexistente", descricao: "Peça antiga", valorCentavos: null, custoStatus: "desconhecido", idempotencyKey: "k-os-2", payloadHash: hash, createdAt: at(4) } })
  }, 180_000)
  afterAll(async () => { await db?.$disconnect(); await admin.$disconnect() })

  it("indicadores de unidades, capital parcial e custo desconhecido nunca somado como zero", async () => {
    // "Parado há mais de 60 dias" é contado a partir de hoje; o aparelho disponível entrou em 02/11/2026.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T15:00:00Z") })
    const r = await report().finally(() => vi.useRealTimers())
    expect(metric(r, "acquired")?.value).toBe(2)
    expect(metric(r, "inPreparation")?.value).toBe(1)
    expect(metric(r, "available")?.value).toBe(2)
    expect(metric(r, "capital")?.value).toBe(250)
    expect(metric(r, "capital")?.label).toContain("parcial")
    expect(metric(r, "stalled")?.value).toBe(1)
    expect(metric(r, "appliedCosts")?.value).toBe(70)
    expect(metric(r, "unknownCosts")?.value).toBe(1)
    expect(metric(r, "osCosts")?.value).toBe(40)
    expect(metric(r, "osCosts")?.label).toContain("parcial")
    const u2 = r.rows.find(x => x.codigo === "APA-2")
    expect(u2?.total).toBe("Incompleto")
    expect(u2?.acquisition).toBeNull()
  })
  it("margem histórica só com custo congelado completo; venda legada contada à parte", async () => {
    const r = await report()
    expect(metric(r, "sold")?.value).toBe(2)
    expect(metric(r, "margin")?.value).toBe(200)
    expect(metric(r, "salesWithoutCost")?.value).toBe(1)
    expect(r.rows.find(x => x.codigo === "APA-3")?.margin).toBe(200)
    expect(r.rows.find(x => x.codigo === "APA-4")?.margin).toBe("Sem custo completo")
  })
  it("vendas retroativas pela data efetiva e brindes com custo histórico da saída", async () => {
    const r = await report()
    expect(metric(r, "retroactive")?.value).toBe(2)
    expect(metric(r, "gifts")?.value).toBe(2)
    expect(metric(r, "giftsCost")?.value).toBe(20)
    expect(metric(r, "giftsCost")?.label).toContain("parcial")
    expect(r.limitations.join(" ")).toContain("Brindes com custo desconhecido: 1")
    const outside = await buildReport(db, "comercial", A, parseReportQuery(new URLSearchParams("from=2026-11-05&to=2026-11-10")), { compare: false })
    expect(metric(outside, "retroactive")?.value).toBe(0)
  })
  const section = (r: ReportResponse, key: string) => r.sections?.find(x => x.key === key)
  const sm = (r: ReportResponse, sec: string, key: string) => section(r, sec)?.metrics.find(m => m.key === key)?.value
  it("devolução fica fora da margem e aparece em Pós-venda; garantias a vencer", async () => {
    const r = await report()
    expect(metric(r, "sold")?.value).toBe(2)
    expect(metric(r, "margin")?.value).toBe(200)
    expect(r.limitations.join(" ")).toContain("devolvidas")
    expect(sm(r, "posvenda", "returns")).toBe(1)
    expect(sm(r, "posvenda", "returnsValue")).toBe(500)
    expect(sm(r, "posvenda", "warrantiesExpiring")).toBe(1)
  })
  it("negociação de usados", async () => {
    const r = await report()
    expect(sm(r, "negociacao", "tradeIns")).toBe(1)
    expect(sm(r, "negociacao", "tradeShare")).toBe(14.3)
    expect(sm(r, "negociacao", "tradeValue")).toBe(200)
    expect(sm(r, "negociacao", "tradeCredit")).toBe(150)
    expect(sm(r, "negociacao", "tradeDiffPayable")).toBe(50)
    expect(sm(r, "negociacao", "tradeDiffCredit")).toBe(0)
  })
  it("ajustes retroativos de caixa por cenário e vendas retroativas por modo", async () => {
    const r = await report()
    const rows = section(r, "retroativos")?.rows ?? []
    expect(rows.find(x => String(x.tipo).startsWith("B — Venda retroativa"))).toMatchObject({ n: 1, valor: 10 })
    expect(rows.find(x => String(x.tipo).startsWith("C — Pagamento existente vinculado"))).toMatchObject({ n: 1, valor: 80 })
    expect(rows.find(x => x.id === "modo:regularizacao")?.n).toBe(1)
    expect(rows.find(x => x.id === "modo:pagamento_existente")?.n).toBe(1)
    const b = await report(B)
    const brows = section(b, "retroativos")?.rows ?? []
    expect(brows).toHaveLength(1)
    expect(brows[0]).toMatchObject({ n: 1, valor: 9999 })
  })
  it("custos por origem: nova saída de caixa e custo desconhecido do estoque", async () => {
    const r = await report()
    const rows = section(r, "custos-origem")?.rows ?? []
    expect(rows.find(x => x.origem === "Nova compra/serviço")).toMatchObject({ n: 1, valor: 20, saida: "Sim" })
    expect(rows.find(x => x.origem === "Lançamento gerencial")).toMatchObject({ n: 1, valor: 50, saida: "Não" })
    expect(rows.find(x => x.origem === "Material do estoque")).toMatchObject({ n: 1, desconhecidos: 1, valor: 0, saida: "Não" })
  })
  it("custo de estoque regularizado depois (desconhecidoAte) não torna conhecido o brinde anterior", async () => {
    await db.produto.update({ where: { id: "p-unk-A" }, data: { metadata: { comercialCustoEstoque: { version: 1, desconhecido: false, desconhecidoAte: new Date().toISOString(), regularizacoes: [{ qa: true }] } } as never } })
    const r = await report()
    expect(metric(r, "giftsCost")?.value).toBe(20)
    expect(metric(r, "giftsCost")?.label).toContain("parcial")
    expect(r.limitations.join(" ")).toContain("Brindes com custo desconhecido: 1")
  })
  it("isolamento multiloja", async () => {
    const r = await report()
    expect(r.rows.some(x => x.codigo === "APA-B")).toBe(false)
    const b = await report(B)
    expect(b.rows.map(x => x.codigo)).toEqual(["APA-B"])
    expect(metric(b, "sold")?.value).toBe(0)
    expect(sm(b, "posvenda", "returns")).toBe(0)
    expect(sm(b, "negociacao", "tradeIns")).toBe(0)
    expect(section(b, "custos-origem")?.rows).toHaveLength(0)
  })
})
