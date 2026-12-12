/**
 * Integração REAL com PostgreSQL descartável — OMNI-PDV-TROCAS-DEVOLUCOES-INTEGRIDADE-HISTORICO-P1-001.
 *
 * Roda o serviço de produção (`registrarTroca`, motor canônico de venda, ledger de estoque,
 * crédito, financeiro) e a rota legada `/api/ops/devolucao` contra um banco local com o
 * schema do repositório. Só executa com `TROCAS_PG_URL` em loopback — nunca produção.
 *
 *   TROCAS_PG_URL=postgresql://pgadmin@127.0.0.1:<porta>/<db> npx vitest run lib/pdv/trocas/troca-service.pg.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { ADMIN_AUTHORIZATION_COOKIE, createPinAuthorizationToken } from "@/lib/auth/pin-authorization"
import { ESTORNO_STEP_UP_ACTION } from "@/lib/vendas/estorno-step-up-contract"

const PG_URL = process.env.TROCAS_PG_URL?.trim() ?? ""
function isLoopback(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.replace(/^\[|\]$/g, "")
    return host === "127.0.0.1" || host === "localhost" || host === "::1"
  } catch {
    return false
  }
}
if (PG_URL && !isLoopback(PG_URL)) throw new Error("TROCAS_PG_URL precisa ser um PostgreSQL descartável em loopback.")
const RUN = Boolean(PG_URL)

const SUF = Math.random().toString(36).slice(2, 7)
const LOJA = `trc-a-${SUF}`
const LOJA_B = `trc-b-${SUF}`
const SUPERVISOR_ID = `trc-supervisor-${SUF}`
const PIN_AUTH_SECRET = "qa-trocas-local-estorno-token"

const authState = vi.hoisted(() => ({ session: null as unknown, token: "" }))
vi.mock("@/auth", () => ({ auth: async () => authState.session }))
vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: async () => null }))
vi.mock("@/lib/auth/api-enterprise-guard", () => ({ apiGuardEnterpriseOrOps: async () => null }))
vi.mock("@/lib/auth/guard-enterprise", () => ({ requireEnterpriseWith: async () => ({ ok: true }) }))
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => name === ADMIN_AUTHORIZATION_COOKIE ? { value: authState.token } : undefined }),
}))
vi.mock("@/lib/auth/store-admin-cash-guard", () => ({ storeAdminCashApprovalDenied: async () => null }))
vi.mock("@/lib/ops-api-gate", async (orig) => ({ ...(await orig<Record<string, unknown>>()), opsLojaIdFromRequest: (req: Request) => req.headers.get("x-assistec-loja-id") }))

type Db = any

describe.skipIf(!RUN)("trocas/devoluções — PostgreSQL descartável real", () => {
  let db: Db
  let svc: typeof import("./troca-service")
  let consulta: typeof import("./troca-consulta")
  let legacyPOST: (req: Request) => Promise<Response>
  let cancelarPOST: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>
  let fecharPOST: (req: Request) => Promise<Response>
  let sessaoAberta = ""
  let sessaoFechada = ""
  let opSeq = 0
  const op = () => `trc_pgtest${SUF}${String(++opSeq).padStart(4, "0")}`

  async function produto(id: string, name: string, price: number, stock: number, extra: Record<string, unknown> = {}) {
    await db.produto.create({ data: { id, storeId: LOJA, name, price, stock, ...extra } })
  }

  async function vendaOriginal(pedidoId: string, lines: Array<Record<string, unknown>>, opts: { total?: number; sessaoId?: string; clienteNome?: string; at?: Date } = {}) {
    const total = opts.total ?? lines.reduce((s, l) => s + Number(l.lineTotal), 0)
    await db.venda.create({
      data: {
        storeId: LOJA,
        pedidoId,
        total,
        status: "concluida",
        clienteNome: opts.clienteNome ?? null,
        at: opts.at ?? new Date(Date.now() - 3 * 86_400_000),
        payload: { id: pedidoId, lines, total, sessaoId: opts.sessaoId ?? null, paymentBreakdown: { cartaoCredito: total } },
        itens: {
          create: lines.map((l) => ({
            inventoryId: (l.inventoryId as string) || null,
            nome: l.name as string,
            quantidade: l.quantity as number,
            precoUnitario: l.unitPrice as number,
            lineTotal: l.lineTotal as number,
          })),
        },
      },
    })
  }

  const base = () => ({ storeId: LOJA, operadorLabel: "Operador PG", sessaoId: sessaoAberta })

  async function contagens(pedidoId: string) {
    const devs = await db.devolucaoVenda.findMany({ where: { storeId: LOJA, vendaLocalId: pedidoId } })
    const devIds = devs.map((d: { id: string }) => d.id)
    const novas = await db.venda.findMany({ where: { storeId: LOJA, payload: { path: ["trocaOrigem", "vendaOrigem"], equals: pedidoId } } })
    const creditos = await db.clienteCredito.findMany({ where: { storeId: LOJA, vendaOrigemId: pedidoId } })
    const saidas = await db.movimentacaoFinanceira.findMany({ where: { storeId: LOJA, origem: "devolucao_pdv", referenciaId: { in: devIds } } })
    const entradas = await db.movimentacaoFinanceira.findMany({
      where: { storeId: LOJA, origem: "venda", referenciaId: { in: novas.map((n: { pedidoId: string }) => n.pedidoId) } },
    })
    return { devs, novas, creditos, saidas, entradas }
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = PG_URL
    process.env.DIRECT_URL = PG_URL
    authState.session = { user: { id: "pg-user", name: "Operador PG", role: "ADMIN" } }
    vi.stubEnv("PIN_AUTHORIZATION_SECRET", PIN_AUTH_SECRET)
    vi.stubEnv("SUPERVISOR_PIN_STORE_IDS", LOJA)
    const { PrismaClient } = await import("@/generated/prisma")
    db = new PrismaClient({ datasources: { db: { url: PG_URL } }, log: [] })
    svc = await import("./troca-service")
    consulta = await import("./troca-consulta")
    ;({ POST: legacyPOST } = await import("@/app/api/ops/devolucao/route"))
    ;({ POST: cancelarPOST } = (await import("@/app/api/vendas/[id]/cancelar/route")) as unknown as { POST: typeof cancelarPOST })
    ;({ POST: fecharPOST } = await import("@/app/api/ops/caixa/fechar/route"))

    await db.user.create({ data: { id: SUPERVISOR_ID, name: "Supervisor PG", role: "ADMIN", pin: `opaque:${SUPERVISOR_ID}` } })
    await db.store.create({ data: { id: LOJA, name: "Troca PG A", codigoNumeracaoVenda: `T${SUF.slice(0, 3).toUpperCase()}` } })
    await db.store.create({ data: { id: LOJA_B, name: "Troca PG B", codigoNumeracaoVenda: `U${SUF.slice(0, 3).toUpperCase()}` } })
    sessaoAberta = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "PG", status: "ABERTA" } })).id
    sessaoFechada = (
      await db.sessaoCaixa.create({
        data: { storeId: LOJA, operador: "PG", status: "FECHADA", abertaEm: new Date(Date.now() - 4 * 86_400_000), fechadaEm: new Date(Date.now() - 3 * 86_400_000 + 3_600_000) },
      })
    ).id

    await produto("ps4", "CONTROLE DE VIDEO GAME PS4 WIRELESS", 119.9, 0, { barcode: "0789000000017", sku: "CTRL-PS4" })
    await produto("x360", "CONTROLE DE VIDEO GAME X-360 PC PS3 SEM FIO", 129.9, 5, { barcode: "7890000000024" })
    await produto("cabo", "CABO DE CELULAR USB LIGHTNING 2 METROS KAIDI", 29.99, 10)
    await produto("p2", "CABO DE AUDIO P2 PARA P2 KAIDI KD-29", 15, 10, { barcode: "0001234567895" })
    await produto("barato", "PELICULA 3D", 30, 10)
  }, 120_000)

  afterAll(async () => {
    if (!db) return
    // Aparelhos primeiro (o caso multiloja liga um vínculo da loja B a uma venda da loja A).
    const lojas = { storeId: { in: [LOJA, LOJA_B] } }
    await db.aparelhoEvento.deleteMany({ where: lojas })
    await db.aparelhoVenda.deleteMany({ where: lojas })
    await db.aparelhoFisico.deleteMany({ where: lojas })
    for (const storeId of [LOJA, LOJA_B]) {
      await db.usoCreditoCliente.deleteMany({ where: { storeId } })
      await db.clienteCredito.deleteMany({ where: { storeId } })
      await db.devolucaoVenda.deleteMany({ where: { storeId } })
      await db.movimentacaoFinanceira.deleteMany({ where: { storeId } })
      await db.movimentacaoEstoque.deleteMany({ where: { storeId } })
      await db.venda.deleteMany({ where: { storeId } })
      await db.serieVenda.deleteMany({ where: { storeId } })
      await db.produtoDeposito?.deleteMany?.({ where: { storeId } }).catch(() => undefined)
      await db.contaReceberTitulo.deleteMany({ where: { storeId } })
      await db.produto.deleteMany({ where: { storeId } })
      await db.sessaoCaixa.deleteMany({ where: { storeId } })
    }
    await db.user.deleteMany({ where: { id: SUPERVISOR_ID } })
    await db.$disconnect()
    vi.unstubAllEnvs()
  })

  it("REGRESSÃO 000760: 119,90 → 129,90 com R$ 10,00 em dinheiro, sem CPF, atômica e confirmada após releitura", async () => {
    await vendaOriginal("VDA-PG-000760", [
      { inventoryId: "ps4", produtoId: "ps4", name: "CONTROLE DE VIDEO GAME PS4 WIRELESS", quantity: 1, unitPrice: 119.9, lineTotal: 119.9, itemType: "produto" },
    ], { sessaoId: sessaoFechada })
    const operationId = op()
    const out = await svc.registrarTroca({
      ...base(),
      operationId,
      pedidoIdOrigem: "VDA-PG-000760",
      modo: "troca",
      linhas: [{ lineIndex: 0, quantidade: 1 }],
      novosItens: [{ produtoId: "x360", quantidade: 1 }],
      formaDiferenca: "dinheiro",
      motivo: "nao deu certo",
    })
    expect(out.replayed).toBe(false)
    expect(out.resultado).toMatchObject({ valorDevolvido: 119.9, totalNovaCompra: 129.9, creditoAplicado: 119.9, diferenca: { valor: 10, forma: "dinheiro" }, excedente: { valor: 0 }, valeEmitido: 0 })
    const c = await contagens("VDA-PG-000760")
    expect(c.devs).toHaveLength(1)
    expect(c.novas).toHaveLength(1)
    expect(c.novas[0].pedidoId).toBe(out.resultado.novaVenda!.pedidoId)
    expect(c.novas[0].total).toBe(129.9)
    // Snapshot do código resolvido no servidor na linha da venda substituta (P1-003).
    expect(c.novas[0].payload.lines[0]).toMatchObject({ barcode: "7890000000024" })
    // Crédito da troca: nasce e é consumido na MESMA transação — nenhum vale residual.
    expect(c.creditos).toHaveLength(1)
    expect(c.creditos[0]).toMatchObject({ valorOriginal: 119.9, saldoAtual: 0, status: "zerado", clienteDoc: "" })
    const usos = await db.usoCreditoCliente.findMany({ where: { creditoId: c.creditos[0].id } })
    expect(usos).toHaveLength(1)
    expect(usos[0]).toMatchObject({ valor: 119.9, vendaId: c.novas[0].pedidoId })
    // Financeiro: só R$ 10,00 de entrada efetiva; nenhuma saída fictícia pelo crédito.
    expect(c.saidas).toHaveLength(0)
    expect(c.entradas).toHaveLength(1)
    expect(c.entradas[0].valor).toBe(10)
    // Estoque: PS4 volta (+1), X360 baixa (-1).
    expect((await db.produto.findUnique({ where: { id: "ps4" } })).stock).toBe(1)
    expect((await db.produto.findUnique({ where: { id: "x360" } })).stock).toBe(4)
    // Vínculo persistido e status da original.
    expect((await db.venda.findFirst({ where: { storeId: LOJA, pedidoId: "VDA-PG-000760" } })).status).toBe("devolvida")
    expect(c.devs[0].payload.resultado.novaVenda.pedidoId).toBe(c.novas[0].pedidoId)
    // A sessão histórica FECHADA não foi tocada: devolução e venda nova na sessão aberta.
    expect(c.devs[0].sessaoId).toBe(sessaoAberta)
    expect(c.novas[0].payload.sessaoId).toBe(sessaoAberta)
    // Releitura servidor: disponível 0 e a troca aparece no histórico com a venda substituta.
    const view = await consulta.detalheVendaParaTroca(LOJA, "VDA-PG-000760")
    expect(view!.linhas[0]).toMatchObject({ devolvido: 1, disponivel: 0 })
    expect(view!.devolucoes[0]).toMatchObject({ tipo: "troca", status: "confirmada", novaVenda: { pedidoId: c.novas[0].pedidoId }, diferenca: { valor: 10, forma: "dinheiro" } })
    const nova = await consulta.detalheVendaParaTroca(LOJA, c.novas[0].pedidoId)
    expect(nova!.trocaOrigem).toMatchObject({ vendaOrigem: "VDA-PG-000760" })

    // Reenvio (resposta perdida / clique duplo): mesmo resultado, nada duplicado.
    const replay = await svc.registrarTroca({
      ...base(),
      operationId,
      pedidoIdOrigem: "VDA-PG-000760",
      modo: "troca",
      linhas: [{ lineIndex: 0, quantidade: 1 }],
      novosItens: [{ produtoId: "x360", quantidade: 1 }],
      formaDiferenca: "dinheiro",
      motivo: "nao deu certo",
    })
    expect(replay.replayed).toBe(true)
    expect(replay.resultado.novaVenda!.pedidoId).toBe(c.novas[0].pedidoId)
    const c2 = await contagens("VDA-PG-000760")
    expect([c2.devs.length, c2.novas.length, c2.creditos.length, c2.entradas.length]).toEqual([1, 1, 1, 1])
    expect((await db.produto.findUnique({ where: { id: "x360" } })).stock).toBe(4)

    // Mesma chave com outros dados → recusa explícita.
    await expect(
      svc.registrarTroca({ ...base(), operationId, pedidoIdOrigem: "VDA-PG-000760", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "cabo", quantidade: 1 }], formaDiferenca: "dinheiro" }),
    ).rejects.toMatchObject({ code: "OPERACAO_REUTILIZADA" })
    // Nova operação na mesma venda → nada disponível.
    await expect(
      svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-000760", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "x360", quantidade: 1 }], formaDiferenca: "dinheiro" }),
    ).rejects.toMatchObject({ code: "DEVOLUCAO_ACIMA_DO_DISPONIVEL" })
  }, 60_000)

  it("falha da nova venda (estoque insuficiente) reverte TUDO: sem devolução, crédito ou estoque", async () => {
    await db.produto.update({ where: { id: "barato" }, data: { stock: 0 } })
    await vendaOriginal("VDA-PG-FALHA", [{ inventoryId: "cabo", produtoId: "cabo", name: "CABO DE CELULAR USB LIGHTNING 2 METROS KAIDI", quantity: 1, unitPrice: 29.99, lineTotal: 29.99 }])
    const antes = (await db.produto.findUnique({ where: { id: "cabo" } })).stock
    await expect(
      svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-FALHA", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "barato", quantidade: 1 }], destinoExcedente: "dinheiro" }),
    ).rejects.toBeTruthy()
    const c = await contagens("VDA-PG-FALHA")
    expect([c.devs.length, c.novas.length, c.creditos.length, c.saidas.length]).toEqual([0, 0, 0, 0])
    expect((await db.produto.findUnique({ where: { id: "cabo" } })).stock).toBe(antes)
    await db.produto.update({ where: { id: "barato" }, data: { stock: 10 } })
  })

  it("caixa fechado e sessão de outra loja bloqueiam antes de qualquer escrita", async () => {
    await vendaOriginal("VDA-PG-CAIXA", [{ inventoryId: "cabo", name: "CABO", quantity: 1, unitPrice: 29.99, lineTotal: 29.99 }])
    await expect(
      svc.registrarTroca({ ...base(), sessaoId: sessaoFechada, operationId: op(), pedidoIdOrigem: "VDA-PG-CAIXA", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "x360", quantidade: 1 }] }),
    ).rejects.toMatchObject({ code: "CAIXA_FECHADO" })
    await expect(
      svc.registrarTroca({ ...base(), sessaoId: null, operationId: op(), pedidoIdOrigem: "VDA-PG-CAIXA", modo: "reembolso", formaReembolso: "dinheiro", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
    ).rejects.toMatchObject({ code: "CAIXA_FECHADO" })
    expect((await contagens("VDA-PG-CAIXA")).devs).toHaveLength(0)
  })

  it("concorrência real: duas operações diferentes sobre a última unidade → exatamente uma vence", async () => {
    await vendaOriginal("VDA-PG-CONC", [{ inventoryId: "cabo", produtoId: "cabo", name: "CABO", quantity: 1, unitPrice: 29.99, lineTotal: 29.99 }])
    const mk = () =>
      svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-CONC", modo: "vale_credito", clienteDoc: "12345678909", clienteNome: "Cliente PG", linhas: [{ lineIndex: 0, quantidade: 1 }] })
    const r = await Promise.allSettled([mk(), mk(), mk()])
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1)
    const rej = r.filter((x): x is PromiseRejectedResult => x.status === "rejected")
    expect(rej.every((x) => (x.reason as { code?: string }).code === "DEVOLUCAO_ACIMA_DO_DISPONIVEL")).toBe(true)
    const c = await contagens("VDA-PG-CONC")
    expect(c.devs).toHaveLength(1)
    expect(c.creditos).toHaveLength(1)
    expect(c.saidas).toHaveLength(0) // vale não é saída de caixa
  }, 60_000)

  it("concorrência real: a MESMA operação em duas abas → uma grava, a outra é replay", async () => {
    await vendaOriginal("VDA-PG-ABAS", [{ inventoryId: "cabo", produtoId: "cabo", name: "CABO", quantity: 2, unitPrice: 29.99, lineTotal: 59.98 }])
    const operationId = op()
    const mk = () =>
      svc.registrarTroca({ ...base(), operationId, pedidoIdOrigem: "VDA-PG-ABAS", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "p2", quantidade: 1 }], destinoExcedente: "dinheiro" })
    const [a, b] = await Promise.all([mk(), mk()])
    expect([a.replayed, b.replayed].sort()).toEqual([false, true])
    const c = await contagens("VDA-PG-ABAS")
    expect([c.devs.length, c.novas.length]).toEqual([1, 1])
    // Excedente 29,99 − 15,00 = 14,99 devolvido em dinheiro: saída real, sem vale residual.
    expect(c.saidas).toHaveLength(1)
    expect(c.saidas[0].valor).toBe(14.99)
    expect(c.creditos[0]).toMatchObject({ valorOriginal: 15, saldoAtual: 0 })
    const view = await consulta.detalheVendaParaTroca(LOJA, "VDA-PG-ABAS")
    expect(view!.linhas[0]).toMatchObject({ devolvido: 1, disponivel: 1 })
  }, 60_000)

  it("reembolso, vale, apenas estoque, item avulso e produto removido", async () => {
    await vendaOriginal("VDA-PG-MIX", [
      { inventoryId: "p2", produtoId: "p2", name: "CABO DE AUDIO P2 PARA P2 KAIDI KD-29", quantity: 1, unitPrice: 15, lineTotal: 15 },
      { inventoryId: "avulso-1", name: "Capinha avulsa", quantity: 1, unitPrice: 20, lineTotal: 20, itemType: "avulso", isAvulso: true },
      { inventoryId: "removido-xyz", produtoId: "removido-xyz", name: "Produto apagado", quantity: 1, unitPrice: 10, lineTotal: 10 },
    ])
    const p2Antes = (await db.produto.findUnique({ where: { id: "p2" } })).stock
    // Vale exige titular.
    await expect(
      svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-MIX", modo: "vale_credito", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
    ).rejects.toMatchObject({ code: "TITULAR_OBRIGATORIO" })
    // Apenas estoque em avulso: sem vínculo → recusa (nada inventado).
    await expect(
      svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-MIX", modo: "somente_estoque", linhas: [{ lineIndex: 1, quantidade: 1 }] }),
    ).rejects.toMatchObject({ code: "SEM_VINCULO_ESTOQUE" })
    // Reembolso do avulso + produto removido: saída financeira real, nenhum movimento de estoque.
    const movAntes = await db.movimentacaoEstoque.count({ where: { storeId: LOJA } })
    const r = await svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-MIX", modo: "reembolso", formaReembolso: "pix", linhas: [{ lineIndex: 1, quantidade: 1 }, { lineIndex: 2, quantidade: 1 }] })
    expect(r.resultado.itensDevolvidos.map((i) => i.destino)).toEqual(["sem_vinculo_estoque", "sem_vinculo_estoque"])
    expect(r.resultado.reembolso).toMatchObject({ valor: 30, forma: "pix" })
    expect(await db.movimentacaoEstoque.count({ where: { storeId: LOJA } })).toBe(movAntes)
    // Apenas estoque do produto cadastrado: +1, sem crédito e sem financeiro.
    const e = await svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-MIX", modo: "somente_estoque", linhas: [{ lineIndex: 0, quantidade: 1 }] })
    expect(e.resultado).toMatchObject({ valorDevolvido: 0, valeEmitido: 0, reembolso: null })
    expect((await db.produto.findUnique({ where: { id: "p2" } })).stock).toBe(p2Antes + 1)
    const c = await contagens("VDA-PG-MIX")
    expect(c.saidas).toHaveLength(1)
    expect(c.creditos).toHaveLength(0)
    expect((await db.venda.findFirst({ where: { storeId: LOJA, pedidoId: "VDA-PG-MIX" } })).status).toBe("devolvida")
  }, 60_000)

  it("busca servidor: nome histórico sem acento, EAN com zeros à esquerda, SKU, avulso, cliente e isolamento por loja", async () => {
    await vendaOriginal("VDA-PG-000767", [
      { inventoryId: "p2", produtoId: "p2", name: "CABO DE ÁUDIO P2 PARA P2 KAIDI KD-29", quantity: 1, unitPrice: 15, lineTotal: 15 },
      { inventoryId: "cabo", produtoId: "cabo", name: "CABO DE CELULAR USB LIGHTNING 2 METROS KAIDI", quantity: 1, unitPrice: 29.99, lineTotal: 29.99 },
    ], { clienteNome: "José Antônio" })
    const ids = async (q: string, storeId = LOJA) => (await consulta.buscarVendasParaTroca({ storeId, q, dias: 0, take: 30, skip: 0 })).vendas.map((v) => v.pedidoId)
    expect(await ids("cabo de audio p2")).toContain("VDA-PG-000767")
    expect(await ids("0001234567895")).toContain("VDA-PG-000767")
    expect(await ids("1234567895")).not.toContain("VDA-PG-000767") // zeros à esquerda não são descartados
    expect(await ids("0789000000017")).toContain("VDA-PG-000760") // EAN do PS4 → venda real
    expect(await ids("ctrl-ps4")).toContain("VDA-PG-000760") // SKU, sem diferenciar caixa
    expect(await ids("controle de video game ps4")).toContain("VDA-PG-000760")
    expect(await ids("capinha avulsa")).toContain("VDA-PG-MIX") // item avulso sem cadastro
    expect(await ids("Produto apagado")).toContain("VDA-PG-MIX") // produto removido do cadastro
    expect(await ids("jose antonio")).toContain("VDA-PG-000767")
    expect(await ids("pg-000767")).toEqual(["VDA-PG-000767"])
    expect(await ids("cabo de audio p2", LOJA_B)).toEqual([])
    const r = await consulta.buscarVendasParaTroca({ storeId: LOJA, q: "cabo", dias: 0, take: 2, skip: 0 })
    expect(r.vendas).toHaveLength(2)
    expect(r.hasMore).toBe(true)
    // Detalhe 000767: códigos vêm do CADASTRO ATUAL, rotulados como tal; snapshot vazio.
    const v = await consulta.detalheVendaParaTroca(LOJA, "VDA-PG-000767")
    expect(v!.linhas[0]).toMatchObject({ snapshotBarcode: "", cadastroAtual: { barcode: "0001234567895" }, situacaoCadastro: "cadastrado" })
    expect(await consulta.detalheVendaParaTroca(LOJA_B, "VDA-PG-000767")).toBeNull()
  }, 60_000)

  it("multiloja: a venda de uma loja não é encontrada pela outra", async () => {
    await expect(
      svc.registrarTroca({ ...base(), storeId: LOJA_B, sessaoId: null, operationId: op(), pedidoIdOrigem: "VDA-PG-000767", modo: "somente_estoque", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
    ).rejects.toMatchObject({ code: "VENDA_NAO_ENCONTRADA" })
  })

  describe("cancelamento depois de troca/vale (revisão independente P1)", () => {
    const cancelar = async (pedidoId: string) => {
      authState.token = await createPinAuthorizationToken({
        userId: "pg-user", storeId: LOJA, supervisorId: SUPERVISOR_ID, action: ESTORNO_STEP_UP_ACTION, resource: pedidoId,
      }, PIN_AUTH_SECRET)
      return cancelarPOST(
        new Request(`http://local/api/vendas/${pedidoId}/cancelar`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-assistec-loja-id": LOJA },
          body: JSON.stringify({ motivo: "teste pg", forcar: true }),
        }),
        { params: Promise.resolve({ id: pedidoId }) },
      )
    }

    it("venda à vista virou vale integral: cancelar NÃO estorna em dinheiro o que já virou crédito", async () => {
      await vendaOriginal("VDA-PG-CANC1", [{ inventoryId: "p2", produtoId: "p2", name: "P2", quantity: 1, unitPrice: 15, lineTotal: 15 }])
      await db.movimentacaoFinanceira.create({ data: { storeId: LOJA, tipo: "entrada", valor: 15, descricao: "Venda PDV VDA-PG-CANC1", origem: "venda", referenciaId: "VDA-PG-CANC1" } })
      await svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-CANC1", modo: "vale_credito", clienteDoc: "12345678909", clienteNome: "Cliente PG", linhas: [{ lineIndex: 0, quantidade: 1 }] })
      const res = await cancelar("VDA-PG-CANC1")
      const corpo = await res.json()
      expect(res.status, JSON.stringify(corpo)).toBe(200)
      expect((await db.venda.findFirst({ where: { storeId: LOJA, pedidoId: "VDA-PG-CANC1" } })).status).toBe("cancelada")
      const estornos = await db.movimentacaoFinanceira.findMany({ where: { storeId: LOJA, referenciaId: "VDA-PG-CANC1", origem: "cancelamento_pdv" } })
      expect(estornos.reduce((s: number, m: { valor: number }) => s + m.valor, 0)).toBe(0)
    }, 60_000)

    it("cancela as parcelas legadas da venda autorizada e preserva o título de outro pedido", async () => {
      const pedidoId = "VDA-PG-PARC-A"
      const outroPedidoId = "VDA-PG-PARC-A0"
      for (const id of [pedidoId, outroPedidoId]) {
        await db.venda.create({ data: { storeId: LOJA, pedidoId: id, total: 100, payload: { paymentBreakdown: { aPrazo: 100 } } } })
      }
      const primeira = await db.contaReceberTitulo.create({ data: { storeId: LOJA, localKey: `pdv-aprazo-${pedidoId}-1`, valor: 50 } })
      const segunda = await db.contaReceberTitulo.create({ data: { storeId: LOJA, localKey: `pdv-aprazo-${pedidoId}-2`, valor: 50 } })
      const outro = await db.contaReceberTitulo.create({ data: { storeId: LOJA, localKey: `pdv-aprazo-${outroPedidoId}`, valor: 100, status: "pago" } })
      await db.venda.update({ where: { pedidoId }, data: { contaReceberTituloId: primeira.id } })
      await db.venda.update({ where: { pedidoId: outroPedidoId }, data: { contaReceberTituloId: outro.id } })

      const res = await cancelar(pedidoId)
      const corpo = await res.json()
      expect(res.status, JSON.stringify(corpo)).toBe(200)
      expect(corpo.titulosAprazoCancelados).toBe(2)
      expect(await db.contaReceberTitulo.findUniqueOrThrow({ where: { id: segunda.id } })).toMatchObject({ status: "cancelado" })
      expect(await db.contaReceberTitulo.findUniqueOrThrow({ where: { id: outro.id } })).toMatchObject({ valor: 100, status: "pago" })
    })

    it("recusa a compensação de uma chave legada ambígua sem alterar a venda nem o título", async () => {
      const pedidoId = "VDA-PG-PARC-B"
      const outroPedidoId = "VDA-PG-PARC-B-1"
      for (const id of [pedidoId, outroPedidoId]) {
        await db.venda.create({ data: { storeId: LOJA, pedidoId: id, total: 40, payload: { paymentBreakdown: { aPrazo: 40 } } } })
      }
      const titulo = await db.contaReceberTitulo.create({ data: {
        storeId: LOJA, localKey: `pdv-aprazo-${outroPedidoId}`, valor: 40, payload: { vendas: [{ saleId: pedidoId }] },
      } })

      const res = await cancelar(pedidoId)
      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe("vinculo_titulo_invalido")
      expect(await db.venda.findUniqueOrThrow({ where: { pedidoId } })).toMatchObject({ status: "concluida" })
      expect(await db.contaReceberTitulo.findUniqueOrThrow({ where: { id: titulo.id } })).toMatchObject({ valor: 40, status: "pendente" })
    })

    it("venda substituta de troca não é cancelada pela rota de cancelamento", async () => {
      const nova = (await contagens("VDA-PG-000760")).novas[0]
      const res = await cancelar(nova.pedidoId)
      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe("VENDA_DE_TROCA")
      expect((await db.venda.findFirst({ where: { id: nova.id } })).status).not.toBe("cancelada")
    })
  })

  describe("P1-002 · regularização de troca já realizada (cenário 000760)", () => {
    const H = 3_600_000
    let sessaoOrig = ""
    let vendaAt = new Date()
    beforeAll(async () => {
      const abertura = new Date(Date.now() - 5 * 86_400_000)
      vendaAt = new Date(abertura.getTime() + 4 * H)
      sessaoOrig = (
        await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "PG", status: "FECHADA", abertaEm: abertura, fechadaEm: new Date(abertura.getTime() + 7 * H) } })
      ).id
      await produto("ps4r", "CONTROLE DE VIDEO GAME PS4 WIRELESS", 119.9, 0, { sku: "SKU-PS4R", barcode: "0789000000999" })
      // Preço ATUAL subiu para 149,90 depois da troca; na ocasião foi 129,90 (diferença de 10,00).
      await produto("x360r", "CONTROLE DE VIDEO GAME X-360 PC PS3 SEM FIO", 149.9, 1)
      // Formato real da 000760: inventoryId = SKU, produtoId = id técnico, cartão de crédito, sem cliente.
      await vendaOriginal(
        "VDA-PG-R760",
        [{ inventoryId: "SKU-PS4R", produtoId: "ps4r", name: "CONTROLE DE VIDEO GAME PS4 WIRELESS", quantity: 1, unitPrice: 119.9, lineTotal: 119.9, itemType: "produto" }],
        { sessaoId: sessaoOrig, at: vendaAt },
      )
    })
    const regBody = (over: Record<string, unknown> = {}) => ({
      ...base(),
      operationId: op(),
      pedidoIdOrigem: "VDA-PG-R760",
      modo: "troca" as const,
      linhas: [{ lineIndex: 0, quantidade: 1 }],
      novosItens: [{ produtoId: "x360r", quantidade: 1 }],
      formaDiferenca: "dinheiro" as const,
      motivo: "nao deu certo",
      regularizacao: {
        sessaoId: sessaoOrig,
        dataEconomica: new Date(vendaAt.getTime() + H).toISOString(),
        justificativa: "Troca feita no balcão em 21/11; o sistema não concluiu.",
        horarioAproximado: true,
        valoresConfirmados: { totalNovaCompra: 129.9, diferencaRecebida: 10 },
      },
      ...over,
    })
    const regCom = (sessaoId: string, deltaH: number, justificativa = "justificativa longa o bastante") => ({
      regularizacao: { sessaoId, dataEconomica: new Date(vendaAt.getTime() + deltaH * H).toISOString(), justificativa, valoresConfirmados: { totalNovaCompra: 129.9, diferencaRecebida: 10 } },
    })

    it("validações: sessão aberta, fora da janela, antes da venda e justificativa curta", async () => {
      await expect(svc.registrarTroca(regBody({ regularizacao: { sessaoId: sessaoAberta, dataEconomica: new Date(Date.now() - H).toISOString(), justificativa: "justificativa longa o bastante" } }))).rejects.toMatchObject({ code: "REGULARIZACAO_SESSAO_ABERTA" })
      // Preço histórico: sem valores confirmados bloqueia; incoerente bloqueia; troca normal não aceita valor confirmado.
      const semValor = regBody()
      ;(semValor.regularizacao as Record<string, unknown>).valoresConfirmados = null
      await expect(svc.registrarTroca(semValor)).rejects.toMatchObject({ code: "REGULARIZACAO_VALOR_HISTORICO_OBRIGATORIO" })
      const incoerente = regBody()
      ;(incoerente.regularizacao as Record<string, unknown>).valoresConfirmados = { totalNovaCompra: 129.9, diferencaRecebida: 30 }
      await expect(svc.registrarTroca(incoerente)).rejects.toMatchObject({ code: "REGULARIZACAO_VALORES_INCONSISTENTES" })
      await expect(svc.registrarTroca(regBody(regCom(sessaoOrig, 10)))).rejects.toMatchObject({ code: "REGULARIZACAO_FORA_DA_SESSAO" })
      await expect(svc.registrarTroca(regBody(regCom(sessaoOrig, -1)))).rejects.toMatchObject({ code: "REGULARIZACAO_ANTES_DA_VENDA" })
      await expect(svc.registrarTroca(regBody(regCom(sessaoOrig, 1, "curta")))).rejects.toMatchObject({ code: "REGULARIZACAO_INVALIDA" })
      expect((await contagens("VDA-PG-R760")).devs).toHaveLength(0)
    })

    it("grava na sessão ORIGINAL fechada e na data econômica: R$ 10,00 como recebido na época, nada na gaveta atual", async () => {
      const recentes = () => db.movimentacaoFinanceira.count({ where: { storeId: LOJA, createdAt: { gte: new Date(Date.now() - 120_000) } } })
      const antes = await recentes()
      const out = await svc.registrarTroca(regBody())
      const eco = new Date(vendaAt.getTime() + H)
      expect(out.resultado.regularizacao).toMatchObject({
        dataEconomica: eco.toISOString(),
        sessaoOriginal: sessaoOrig,
        horarioAproximado: true,
        precos: { precoAtual: 149.9, precoConfirmado: 129.9, diferencaRecebida: 10, divergente: true },
      })
      expect(out.resultado.totalNovaCompra).toBe(129.9) // nunca 30,00 de diferença pelo preço atual
      const c = await contagens("VDA-PG-R760")
      expect(c.devs).toHaveLength(1)
      expect(c.devs[0].sessaoId).toBe(sessaoOrig)
      expect(new Date(c.devs[0].at).toISOString()).toBe(eco.toISOString())
      expect(c.novas).toHaveLength(1)
      const nova = c.novas[0]
      expect(new Date(nova.at).toISOString()).toBe(eco.toISOString())
      expect(nova.payload).toMatchObject({ sessaoId: sessaoOrig, retroactiveSync: true, originalSessionClosed: true, regularizacaoTroca: { sessaoOriginal: sessaoOrig } })
      expect(c.entradas).toHaveLength(1)
      expect(c.entradas[0].valor).toBe(10)
      expect(new Date(c.entradas[0].createdAt).toISOString()).toBe(eco.toISOString())
      expect(c.saidas).toHaveLength(0) // nenhuma sangria nem saída fictícia
      expect(c.creditos[0]).toMatchObject({ valorOriginal: 119.9, saldoAtual: 0, status: "zerado" })
      expect((await db.produto.findUnique({ where: { id: "ps4r" } })).stock).toBe(1)
      expect((await db.produto.findUnique({ where: { id: "x360r" } })).stock).toBe(0)
      expect(await recentes()).toBe(antes) // nada lançado com data de hoje
      expect((await db.sessaoCaixa.findUnique({ where: { id: sessaoOrig } })).status).toBe("FECHADA")
      // Fechamento histórico: o original fica; a regularização aparece à parte (+R$ 10,00 em dinheiro).
      const { regularizacoesDaSessao } = await import("./troca-caixa")
      const vendasSessao = await db.venda.findMany({ where: { storeId: LOJA, payload: { path: ["sessaoId"], equals: sessaoOrig } }, select: { pedidoId: true, payload: true } })
      const devsSessao = await db.devolucaoVenda.findMany({ where: { storeId: LOJA, sessaoId: sessaoOrig }, select: { id: true, localId: true, payload: true } })
      const regs = regularizacoesDaSessao(vendasSessao, devsSessao)
      expect(regs.dinheiroLiquido).toBe(10)
      expect(regs.itens.map((i) => i.tipo).sort()).toEqual(["devolucao", "venda_substituta"])
      expect(regs.itens.every((i) => i.horarioAproximado && i.justificativa.length > 0)).toBe(true)
    }, 60_000)
  })

  describe("P1-002 · revisão independente (2ª rodada)", () => {
    const H = 3_600_000
    it("regularização com contagem posterior: não reaplica estoque (retorno nem baixa)", async () => {
      const abertura = new Date(Date.now() - 6 * 86_400_000)
      const vendaAt = new Date(abertura.getTime() + 2 * H)
      const s0 = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "PG", status: "FECHADA", abertaEm: abertura, fechadaEm: new Date(abertura.getTime() + 8 * H) } })).id
      await produto("ps4a", "PS4 CONTADO", 119.9, 1)
      await produto("x360a", "X360 CONTADO", 129.9, 0) // contagem já zerou: foi entregue ao cliente
      await vendaOriginal("VDA-PG-RAJ", [{ inventoryId: "ps4a", produtoId: "ps4a", name: "PS4 CONTADO", quantity: 1, unitPrice: 119.9, lineTotal: 119.9 }], { sessaoId: s0, at: vendaAt })
      for (const [produtoId, nome, depois] of [["ps4a", "PS4 CONTADO", 1], ["x360a", "X360 CONTADO", 0]] as const) {
        await db.movimentacaoEstoque.create({
          data: {
            storeId: LOJA, produtoId, produtoNome: nome, tipo: "ajuste", origem: "manual", quantidade: 0, estoqueAntes: depois, estoqueDepois: depois,
            idempotencyKey: `inventario:inv-pg-1:${produtoId}`, createdAt: new Date(Date.now() - H),
          },
        })
      }
      const out = await svc.registrarTroca({
        ...base(),
        operationId: op(),
        pedidoIdOrigem: "VDA-PG-RAJ",
        modo: "troca",
        linhas: [{ lineIndex: 0, quantidade: 1 }],
        novosItens: [{ produtoId: "x360a", quantidade: 1 }],
        formaDiferenca: "dinheiro",
        regularizacao: {
          sessaoId: s0,
          dataEconomica: new Date(vendaAt.getTime() + H).toISOString(),
          justificativa: "Troca já contada no inventário posterior.",
          valoresConfirmados: { totalNovaCompra: 129.9, diferencaRecebida: 10 },
        },
      })
      expect(out.resultado.estoqueAbsorvidoPorAjuste).toEqual([{ produtoId: "ps4a", quantidade: 1, inventario: "inventario:inv-pg-1:ps4a" }])
      expect((await db.produto.findUnique({ where: { id: "ps4a" } })).stock).toBe(1)
      expect((await db.produto.findUnique({ where: { id: "x360a" } })).stock).toBe(0)
      const nova = await db.venda.findFirst({ where: { storeId: LOJA, pedidoId: out.resultado.novaVenda!.pedidoId } })
      expect(nova.payload.recovery.stockAbsorbedByLaterAdjustment).toEqual([expect.objectContaining({ produtoId: "x360a", quantidade: 1 })])
    }, 60_000)

    it("título de OUTRA venda com prefixo parecido não libera devolução de venda a prazo em aberto", async () => {
      await db.venda.create({
        data: {
          storeId: LOJA, pedidoId: "VDA-PG-1000", total: 60, status: "concluida", at: new Date(Date.now() - 86_400_000),
          payload: { id: "VDA-PG-1000", total: 60, paymentBreakdown: { aPrazo: 60 }, lines: [{ inventoryId: "p2", produtoId: "p2", name: "P2", quantity: 1, unitPrice: 60, lineTotal: 60 }] },
          itens: { create: [{ inventoryId: "p2", nome: "P2", quantidade: 1, precoUnitario: 60, lineTotal: 60 }] },
        },
      })
      await db.contaReceberTitulo.create({ data: { storeId: LOJA, localKey: "pdv-aprazo-VDA-PG-1000", descricao: "1000", valor: 60, status: "pendente" } })
      await db.contaReceberTitulo.create({ data: { storeId: LOJA, localKey: "pdv-aprazo-VDA-PG-10001", descricao: "10001", valor: 80, status: "pago" } })
      await expect(
        svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-1000", modo: "reembolso", formaReembolso: "dinheiro", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
      ).rejects.toMatchObject({ code: "VENDA_COM_SALDO_EM_ABERTO" })
    })

    it("reembolso Pix com sessão já fechada não é vinculado à sessão encerrada", async () => {
      const fechada = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "PG", status: "FECHADA", fechadaEm: new Date() } })).id
      await vendaOriginal("VDA-PG-PIXF", [{ inventoryId: "p2", produtoId: "p2", name: "P2", quantity: 1, unitPrice: 15, lineTotal: 15 }])
      const r = await svc.registrarTroca({ ...base(), sessaoId: fechada, operationId: op(), pedidoIdOrigem: "VDA-PG-PIXF", modo: "reembolso", formaReembolso: "pix", linhas: [{ lineIndex: 0, quantidade: 1 }] })
      const dev = await db.devolucaoVenda.findFirst({ where: { id: r.resultado.devolucaoId } })
      expect(dev.sessaoId).toBeNull()
    })
  })

  describe("P1-003 · estoque e simulação na regularização", () => {
    const H = 3_600_000
    let n = 0
    async function cenario(estoquePs4: number, estoqueX360: number) {
      n += 1
      const abertura = new Date(Date.now() - (8 + n) * 86_400_000)
      const vendaAt = new Date(abertura.getTime() + H)
      const sid = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "PG", status: "FECHADA", abertaEm: abertura, fechadaEm: new Date(abertura.getTime() + 9 * H) } })).id
      const ps4 = `ps4c${n}`
      const x360 = `x360c${n}`
      await produto(ps4, `PS4 C${n}`, 119.9, estoquePs4)
      await produto(x360, `X360 C${n}`, 129.9, estoqueX360)
      const pid = `VDA-PG-C${n}`
      await vendaOriginal(pid, [{ inventoryId: ps4, produtoId: ps4, name: `PS4 C${n}`, quantity: 1, unitPrice: 119.9, lineTotal: 119.9 }], { sessaoId: sid, at: vendaAt })
      const body = (over: Record<string, unknown> = {}) => ({
        ...base(),
        operationId: op(),
        pedidoIdOrigem: pid,
        modo: "troca" as const,
        linhas: [{ lineIndex: 0, quantidade: 1 }],
        novosItens: [{ produtoId: x360, quantidade: 1 }],
        formaDiferenca: "dinheiro" as const,
        motivo: "regularização de teste",
        regularizacao: {
          sessaoId: sid,
          dataEconomica: new Date(vendaAt.getTime() + H).toISOString(),
          justificativa: "Regularização sintética de teste.",
          valoresConfirmados: { totalNovaCompra: 129.9, diferencaRecebida: 10 },
        },
        ...over,
      })
      return { ps4, x360, pid, body }
    }
    const stock = async (id: string) => (await db.produto.findUnique({ where: { id } })).stock

    it("ajuste ADMINISTRATIVO posterior (não inventário) não absorve: estoque é movimentado", async () => {
      const c = await cenario(0, 1)
      await db.movimentacaoEstoque.create({
        data: { storeId: LOJA, produtoId: c.ps4, produtoNome: "PS4", tipo: "ajuste", origem: "manual", quantidade: 0, estoqueAntes: 0, estoqueDepois: 0, createdAt: new Date(Date.now() - H) },
      })
      const out = await svc.registrarTroca(c.body())
      expect(out.resultado.estoqueAbsorvidoPorAjuste ?? []).toEqual([])
      expect(await stock(c.ps4)).toBe(1)
      expect(await stock(c.x360)).toBe(0)
    }, 60_000)

    it("simulação devolve os efeitos e não grava nada; item com defeito não volta ao estoque", async () => {
      const c = await cenario(0, 1)
      const antes = await contagens(c.pid)
      const sim = await svc.registrarTroca(c.body({ simular: true, linhas: [{ lineIndex: 0, quantidade: 1, naoRevendavel: true }], motivo: "tela quebrada" }))
      expect(sim.simulado).toBe(true)
      expect(sim.resultado.itensDevolvidos[0]!.destino).toBe("nao_revendavel")
      expect(sim.resultado.regularizacao?.precos).toMatchObject({ precoConfirmado: 129.9, divergente: false })
      const depois = await contagens(c.pid)
      expect([depois.devs.length, depois.novas.length, depois.creditos.length]).toEqual([antes.devs.length, antes.novas.length, antes.creditos.length])
      expect([await stock(c.ps4), await stock(c.x360)]).toEqual([0, 1])
      // Defeito exige motivo; com motivo, grava sem devolver ao estoque vendável.
      await expect(svc.registrarTroca(c.body({ linhas: [{ lineIndex: 0, quantidade: 1, naoRevendavel: true }], motivo: "" }))).rejects.toMatchObject({ code: "MOTIVO_AVARIA_OBRIGATORIO" })
      const real = await svc.registrarTroca(c.body({ linhas: [{ lineIndex: 0, quantidade: 1, naoRevendavel: true }], motivo: "tela quebrada" }))
      expect(real.resultado.itensDevolvidos[0]!.destino).toBe("nao_revendavel")
      expect([await stock(c.ps4), await stock(c.x360)]).toEqual([0, 0])
    }, 60_000)

    it("concorrência real contagem de inventário × regularização: saldo final = contado, sem dupla contagem", async () => {
      const { applyStockMutationTx } = await import("@/lib/estoque/stock-ledger-service")
      for (let i = 0; i < 4; i++) {
        const c = await cenario(0, 1)
        const contar = () =>
          db.$transaction((tx: unknown) =>
            applyStockMutationTx(
              tx as never,
              { storeId: LOJA, principal: null, source: "inventario-pg" },
              { kind: "ajuste", produtoId: c.ps4, novoSaldo: 1, origem: "manual", motivo: "contagem física", idempotencyKey: `inventario:inv-race-${i}:${c.ps4}` },
            ),
          )
        // Contagem também do item NOVO (entregue ao cliente: físico 0) — baixa pelo motor.
        const contarNovo = () =>
          db.$transaction((tx: unknown) =>
            applyStockMutationTx(
              tx as never,
              { storeId: LOJA, principal: null, source: "inventario-pg" },
              { kind: "ajuste", produtoId: c.x360, novoSaldo: 0, origem: "manual", motivo: "contagem física", idempotencyKey: `inventario:inv-race-${i}:${c.x360}` },
            ),
          )
        const [reg, cont, contNovo] = await Promise.allSettled([svc.registrarTroca(c.body()), contar(), contarNovo()])
        expect(cont.status).toBe("fulfilled")
        expect(contNovo.status).toBe("fulfilled")
        if (reg.status === "rejected") {
          // Aceitável só a recusa explícita (nada gravado) — nunca saldo errado.
          expect((reg.reason as { code?: string }).code ?? String(reg.reason)).toMatch(/INSUFFICIENT_STOCK|ESTOQUE|Estoque/i)
          expect((await contagens(c.pid)).devs).toHaveLength(0)
        }
        // A contagem fixa o físico. Antes: a regularização a reconhece; depois: a sobrescreve.
        expect(await stock(c.ps4)).toBe(1)
        expect(await stock(c.x360)).toBe(0)
      }
    }, 120_000)

    it("valor confirmado com várias linhas fecha por unidade (39,99 em 1 + 3 unidades)", async () => {
      const c = await cenario(0, 2)
      await produto(`pel3-${c.pid}`, "PELICULA 3UN", 10, 5)
      const out = await svc.registrarTroca(
        c.body({
          novosItens: [{ produtoId: c.x360, quantidade: 1 }, { produtoId: `pel3-${c.pid}`, quantidade: 3 }],
          destinoExcedente: "dinheiro",
          regularizacao: {
            ...c.body().regularizacao,
            valoresConfirmados: { totalNovaCompra: 139.99, diferencaRecebida: 20.09 },
          },
        }),
      )
      const linhas = out.resultado.itensNovos
      expect(Math.round(linhas.reduce((s, l) => s + l.valorTotal, 0) * 100)).toBe(13999)
      for (const l of linhas) expect(Math.round(l.valorUnitario * l.quantidade * 100)).toBe(Math.round(l.valorTotal * 100))
    }, 60_000)
  })

  describe("P1-002 · vendas a prazo e carnê", () => {
    async function vendaPrazo(pid: string, pb: Record<string, number>, titulo?: { status: string; valor: number; pago?: number }) {
      await db.venda.create({
        data: {
          storeId: LOJA,
          pedidoId: pid,
          total: 100,
          status: "concluida",
          at: new Date(Date.now() - 86_400_000),
          payload: { id: pid, total: 100, paymentBreakdown: pb, lines: [{ inventoryId: "p2", produtoId: "p2", name: "P2", quantity: 2, unitPrice: 50, lineTotal: 100 }] },
          itens: { create: [{ inventoryId: "p2", nome: "P2", quantidade: 2, precoUnitario: 50, lineTotal: 100 }] },
        },
      })
      if (titulo) {
        await db.contaReceberTitulo.create({
          data: {
            storeId: LOJA,
            localKey: `pdv-aprazo-${pid}`,
            descricao: pid,
            valor: titulo.valor,
            status: titulo.status,
            payload: titulo.pago ? { historico: [{ tipo: "pagamento", valor: titulo.pago }] } : {},
          },
        })
      }
    }
    const reemb = (pid: string) =>
      svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: pid, modo: "reembolso", formaReembolso: "pix", linhas: [{ lineIndex: 0, quantidade: 1 }] })

    it("em aberto, parcialmente recebida, carnê e misto em aberto → financeira bloqueada; estoque permitido", async () => {
      await vendaPrazo("VDA-PG-AP1", { aPrazo: 100 }, { status: "pendente", valor: 100 })
      await vendaPrazo("VDA-PG-AP2", { aPrazo: 100 }, { status: "parcial", valor: 100, pago: 40 })
      await vendaPrazo("VDA-PG-AP3", { dinheiro: 70, carne: 30 })
      await vendaPrazo("VDA-PG-AP4", { dinheiro: 50, aPrazo: 50 }, { status: "pendente", valor: 50 })
      for (const pid of ["VDA-PG-AP1", "VDA-PG-AP2", "VDA-PG-AP3", "VDA-PG-AP4"]) {
        await expect(reemb(pid)).rejects.toMatchObject({ code: "VENDA_COM_SALDO_EM_ABERTO" })
        await expect(
          svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: pid, modo: "vale_credito", clienteDoc: "12345678909", clienteNome: "C", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
        ).rejects.toMatchObject({ code: "VENDA_COM_SALDO_EM_ABERTO" })
        await expect(
          svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: pid, modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "x360", quantidade: 1 }] }),
        ).rejects.toMatchObject({ code: "VENDA_COM_SALDO_EM_ABERTO" })
      }
      expect((await contagens("VDA-PG-AP1")).creditos).toHaveLength(0)
      const e = await svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-AP1", modo: "somente_estoque", linhas: [{ lineIndex: 0, quantidade: 1 }] })
      expect(e.resultado.valorDevolvido).toBe(0)
    }, 60_000)

    it("recusa reembolso quando a única baixa está em uma chave de parcela ambígua", async () => {
      const pedidoId = "VDA-PG-AP-SALDO"
      const outroPedidoId = "VDA-PG-AP-SALDO-1"
      await vendaPrazo(pedidoId, { aPrazo: 100 })
      await vendaPrazo(outroPedidoId, { aPrazo: 100 }, { status: "pago", valor: 100 })
      await expect(reemb(pedidoId)).rejects.toMatchObject({ code: "vinculo_titulo_invalido" })
      expect((await contagens(pedidoId)).devs).toHaveLength(0)
    })

    it("quitada (a prazo pago e misto pago): reembolso, troca mais cara e mais barata liberados", async () => {
      await vendaPrazo("VDA-PG-AP5", { aPrazo: 100 }, { status: "pago", valor: 100 })
      await vendaPrazo("VDA-PG-AP6", { dinheiro: 50, aPrazo: 50 }, { status: "parcial", valor: 50, pago: 50 })
      expect((await reemb("VDA-PG-AP5")).resultado.reembolso).toMatchObject({ valor: 50, forma: "pix" })
      const caro = await svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-AP6", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "x360", quantidade: 1 }], formaDiferenca: "pix" })
      expect(caro.resultado).toMatchObject({ creditoAplicado: 50, diferenca: { valor: 79.9 } })
      const barato = await svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-AP6", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "barato", quantidade: 1 }], destinoExcedente: "dinheiro" })
      expect(barato.resultado).toMatchObject({ creditoAplicado: 30, excedente: { valor: 20, destino: "dinheiro" } })
    }, 60_000)
  })

  describe("P1-002 · fechamento de caixa considera reembolso em dinheiro", () => {
    const fechar = (sessaoId: string, considerado: number) =>
      fecharPOST(
        new Request("http://local/api/ops/caixa/fechar", {
          method: "POST",
          headers: { "content-type": "application/json", "x-assistec-loja-id": LOJA },
          body: JSON.stringify({ sessaoId, saldoFinal: 0, observacao: "", payload: { resumoFechamento: { reembolsosDinheiro: considerado } } }),
        }),
      )

    it("resumo que ignora o reembolso em dinheiro é recusado; o correto fecha e grava o valor do servidor", async () => {
      const sid = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "PG", status: "ABERTA" } })).id
      await vendaOriginal("VDA-PG-FX1", [{ inventoryId: "p2", produtoId: "p2", name: "P2", quantity: 2, unitPrice: 15, lineTotal: 30 }])
      await svc.registrarTroca({ ...base(), sessaoId: sid, operationId: op(), pedidoIdOrigem: "VDA-PG-FX1", modo: "reembolso", formaReembolso: "dinheiro", linhas: [{ lineIndex: 0, quantidade: 1 }] })
      await svc.registrarTroca({ ...base(), sessaoId: sid, operationId: op(), pedidoIdOrigem: "VDA-PG-FX1", modo: "reembolso", formaReembolso: "pix", linhas: [{ lineIndex: 0, quantidade: 1 }] })
      const r409 = await fechar(sid, 0)
      expect(r409.status).toBe(409)
      expect(await r409.json()).toMatchObject({ code: "RESUMO_DESATUALIZADO_DEVOLUCAO", reembolsosDinheiro: 15 })
      expect((await db.sessaoCaixa.findUnique({ where: { id: sid } })).status).toBe("ABERTA")
      const ok = await fechar(sid, 15)
      expect(ok.status).toBe(200)
      const s = await db.sessaoCaixa.findUnique({ where: { id: sid } })
      expect(s.status).toBe("FECHADA")
      expect(s.payload.devolucoesCaixaServer).toMatchObject({ reembolsosDinheiro: 15, reembolsosPix: 15, qtd: 2 })
    }, 60_000)

    it("corrida real devolução × fechamento: nunca fecha com esperado que ignora o dinheiro que saiu", async () => {
      for (let i = 0; i < 5; i++) {
        const sid = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "PG", status: "ABERTA" } })).id
        const pid = `VDA-PG-RACE${i}`
        await vendaOriginal(pid, [{ inventoryId: "p2", produtoId: "p2", name: "P2", quantity: 1, unitPrice: 15, lineTotal: 15 }])
        const [t, fch] = await Promise.allSettled([
          svc.registrarTroca({ ...base(), sessaoId: sid, operationId: op(), pedidoIdOrigem: pid, modo: "reembolso", formaReembolso: "dinheiro", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
          fechar(sid, 0),
        ])
        const fechouOk = fch.status === "fulfilled" && fch.value.status === 200
        const trocaOk = t.status === "fulfilled"
        expect(fechouOk && trocaOk).toBe(false)
        expect(fechouOk || trocaOk).toBe(true)
        if (!trocaOk) expect((t as PromiseRejectedResult).reason).toMatchObject({ code: "CAIXA_FECHADO" })
      }
    }, 120_000)
  })

  describe("aparelho por IMEI — devolução pela unidade física exata", () => {
    let apaSeq = 0
    const MODELO = "mod-iphone"

    async function unidade(storeId: string, produtoId: string, status = "vendido") {
      const id = `apa-${SUF}-${++apaSeq}`
      await db.aparelhoFisico.create({
        data: { id, storeId, produtoId, codigoInterno: `APA-${SUF}-${apaSeq}`, marca: "Apple", modelo: "iPhone 13", condicao: "seminovo", origem: "cadastro_manual", status, propriedade: "loja", imei1: `3567891234${String(apaSeq).padStart(5, "0")}` },
      })
      return id
    }

    /** Venda com UMA linha de aparelho (+ linha comum opcional) e o vínculo de garantia. */
    async function vendaAparelho(pedidoId: string, aparelhoId: string, opts: { avStore?: string; avStatus?: string; extra?: Array<Record<string, unknown>> } = {}) {
      await vendaOriginal(pedidoId, [
        { inventoryId: MODELO, produtoId: MODELO, name: "iPhone 13 128GB", quantity: 1, unitPrice: 3000, lineTotal: 3000, itemType: "produto", deviceSale: { version: 1, aparelhoId, contratualDias: 0 } },
        ...(opts.extra ?? []),
      ], { clienteNome: "Cliente Aparelho" })
      const venda = await db.venda.findFirst({ where: { storeId: LOJA, pedidoId }, select: { id: true } })
      const hoje = new Date()
      await db.aparelhoVenda.create({
        data: {
          storeId: opts.avStore ?? LOJA,
          aparelhoId,
          vendaId: venda.id,
          pedidoId,
          numeroGarantia: `GAR-${SUF}-${apaSeq}`,
          status: opts.avStatus ?? "ativa",
          precoVenda: 3000,
          dataVenda: hoje,
          dataEntrega: hoje,
          legalFim: new Date(hoje.getTime() + 90 * 86_400_000),
          coberturaFim: new Date(hoje.getTime() + 90 * 86_400_000),
          politicaVersao: 1,
          snapshot: {},
          snapshotHash: "0".repeat(64),
        },
      })
      return venda.id as string
    }

    const titular = { clienteDoc: "12345678909", clienteNome: "Cliente Aparelho" }

    beforeAll(async () => {
      await produto(MODELO, "iPhone 13 128GB", 3000, 0, { metadata: { serializedDevice: { version: 1 } } })
      await db.produto.create({ data: { id: `${MODELO}-b`, storeId: LOJA_B, name: "iPhone 13 (B)", price: 3000, stock: 0, metadata: { serializedDevice: { version: 1 } } } })
    })

    it("vale: unidade → devolvido, garantia → devolvida, Produto.stock intacto, crédito único; replay e 2ª devolução", async () => {
      const apa = await unidade(LOJA, MODELO)
      const vendaId = await vendaAparelho("VDA-PG-APA-VALE", apa)
      // Consulta antes: unidade da loja com IMEI/serial MASCARADOS (nunca o valor completo).
      const fisico = await db.aparelhoFisico.findUnique({ where: { id: apa } })
      const antes = await consulta.detalheVendaParaTroca(LOJA, "VDA-PG-APA-VALE")
      expect(antes!.linhas[0]).toMatchObject({ disponivel: 1, aparelho: { codigoInterno: fisico.codigoInterno, imeiMascarado: `••••••••••${fisico.imei1.slice(-5)}` } })
      expect(JSON.stringify(antes)).not.toContain(fisico.imei1)
      expect(antes!.linhas[0]).not.toHaveProperty("vendaId")
      const busca = await consulta.buscarVendasParaTroca({ storeId: LOJA, q: "VDA-PG-APA-VALE", dias: 0, take: 5, skip: 0 })
      expect(busca.vendas[0]!.linhas[0]!.aparelho).toMatchObject({ codigoInterno: fisico.codigoInterno })
      expect(JSON.stringify(busca)).not.toContain(fisico.imei1)
      const stockAntes = (await db.produto.findUnique({ where: { id: MODELO } })).stock
      const movAntes = await db.movimentacaoEstoque.count({ where: { storeId: LOJA, produtoId: MODELO } })
      const operationId = op()
      const pedido = { ...base(), ...titular, operationId, pedidoIdOrigem: "VDA-PG-APA-VALE", modo: "vale_credito" as const, linhas: [{ lineIndex: 0, quantidade: 1 }] }
      const out = await svc.registrarTroca(pedido)
      expect(out.replayed).toBe(false)
      expect(out.resultado).toMatchObject({ valorDevolvido: 3000, valeEmitido: 3000 })
      expect(out.resultado.itensDevolvidos).toEqual([expect.objectContaining({ lineIndex: 0, destino: "aparelho_imei", aparelhoId: apa, quantidade: 1, valor: 3000 })])
      expect(await db.aparelhoFisico.findUnique({ where: { id: apa } })).toMatchObject({ status: "devolvido", version: 2 })
      expect(await db.aparelhoVenda.findFirst({ where: { storeId: LOJA, vendaId, aparelhoId: apa } })).toMatchObject({ status: "devolvida" })
      const eventos = await db.aparelhoEvento.findMany({ where: { storeId: LOJA, aparelhoId: apa } })
      expect(eventos).toHaveLength(1)
      expect(eventos[0]).toMatchObject({ tipo: "venda_devolvida", deStatus: "vendido", paraStatus: "devolvido", idempotencyKey: `venda-devolvida:${operationId}:${apa}` })
      // Nenhum crédito de estoque: o modelo segue com o mesmo saldo e sem movimento no ledger.
      expect((await db.produto.findUnique({ where: { id: MODELO } })).stock).toBe(stockAntes)
      expect(await db.movimentacaoEstoque.count({ where: { storeId: LOJA, produtoId: MODELO } })).toBe(movAntes)
      let c = await contagens("VDA-PG-APA-VALE")
      expect([c.devs.length, c.creditos.length, c.saidas.length]).toEqual([1, 1, 0])
      expect(c.creditos[0]).toMatchObject({ valorOriginal: 3000, saldoAtual: 3000, status: "ativo" })
      expect((await db.venda.findFirst({ where: { storeId: LOJA, pedidoId: "VDA-PG-APA-VALE" } })).status).toBe("devolvida")

      // Replay (mesma operationId): mesmo resultado, nada duplicado.
      const replay = await svc.registrarTroca(pedido)
      expect(replay.replayed).toBe(true)
      c = await contagens("VDA-PG-APA-VALE")
      expect([c.devs.length, c.creditos.length]).toEqual([1, 1])
      expect(await db.aparelhoEvento.count({ where: { storeId: LOJA, aparelhoId: apa } })).toBe(1)
      expect((await db.aparelhoFisico.findUnique({ where: { id: apa } })).version).toBe(2)

      // Segunda devolução da MESMA unidade (nova operação) → recusa, nada gravado.
      await expect(svc.registrarTroca({ ...pedido, operationId: op() })).rejects.toMatchObject({ code: "APARELHO_JA_DEVOLVIDO" })
      expect((await contagens("VDA-PG-APA-VALE")).creditos).toHaveLength(1)
      const view = await consulta.detalheVendaParaTroca(LOJA, "VDA-PG-APA-VALE")
      expect(view!.linhas[0]).toMatchObject({ destino: "aparelho_imei", devolvido: 1, disponivel: 0 })
    }, 60_000)

    it("apenas estoque com aparelho → APARELHO_SOMENTE_ESTOQUE_INVALIDO, nada gravado", async () => {
      const apa = await unidade(LOJA, MODELO)
      const vendaId = await vendaAparelho("VDA-PG-APA-EST", apa)
      await expect(
        svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-APA-EST", modo: "somente_estoque", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
      ).rejects.toMatchObject({ code: "APARELHO_SOMENTE_ESTOQUE_INVALIDO" })
      expect((await contagens("VDA-PG-APA-EST")).devs).toHaveLength(0)
      expect((await db.aparelhoFisico.findUnique({ where: { id: apa } })).status).toBe("vendido")
      expect((await db.aparelhoVenda.findFirst({ where: { vendaId, aparelhoId: apa } })).status).toBe("ativa")
    })

    it("quantidade 2 na linha de aparelho → recusa", async () => {
      const apa = await unidade(LOJA, MODELO)
      await vendaAparelho("VDA-PG-APA-QTD", apa)
      await expect(
        svc.registrarTroca({ ...base(), ...titular, operationId: op(), pedidoIdOrigem: "VDA-PG-APA-QTD", modo: "vale_credito", linhas: [{ lineIndex: 0, quantidade: 2 }] }),
      ).rejects.toMatchObject({ code: "APARELHO_QUANTIDADE_INVALIDA" })
    })

    it("reembolso Pix do aparelho + linha comum: saída financeira real, só a linha comum volta ao estoque", async () => {
      const apa = await unidade(LOJA, MODELO)
      const vendaId = await vendaAparelho("VDA-PG-APA-REE", apa, { extra: [{ inventoryId: "p2", produtoId: "p2", name: "CABO P2", quantity: 1, unitPrice: 15, lineTotal: 15 }] })
      const p2Antes = (await db.produto.findUnique({ where: { id: "p2" } })).stock
      const stockModelo = (await db.produto.findUnique({ where: { id: MODELO } })).stock
      const r = await svc.registrarTroca({ ...base(), operationId: op(), pedidoIdOrigem: "VDA-PG-APA-REE", modo: "reembolso", formaReembolso: "pix", linhas: [{ lineIndex: 0, quantidade: 1 }, { lineIndex: 1, quantidade: 1 }] })
      expect(r.resultado.reembolso).toMatchObject({ valor: 3015, forma: "pix" })
      expect(r.resultado.itensDevolvidos.map((i) => i.destino)).toEqual(["aparelho_imei", "retorna_estoque"])
      expect((await db.produto.findUnique({ where: { id: "p2" } })).stock).toBe(p2Antes + 1)
      expect((await db.produto.findUnique({ where: { id: MODELO } })).stock).toBe(stockModelo)
      expect((await db.aparelhoFisico.findUnique({ where: { id: apa } })).status).toBe("devolvido")
      expect((await db.aparelhoVenda.findFirst({ where: { vendaId, aparelhoId: apa } })).status).toBe("devolvida")
      expect((await contagens("VDA-PG-APA-REE")).saidas).toHaveLength(1)
    }, 60_000)

    it("troca imediata: aparelho devolvido vira crédito da nova compra; aparelho como item NOVO segue recusado", async () => {
      const apa = await unidade(LOJA, MODELO)
      await vendaAparelho("VDA-PG-APA-TRC", apa)
      await expect(
        svc.registrarTroca({ ...base(), ...titular, operationId: op(), pedidoIdOrigem: "VDA-PG-APA-TRC", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: MODELO, quantidade: 1 }], destinoExcedente: "vale" }),
      ).rejects.toMatchObject({ code: "NOVO_ITEM_APARELHO" })
      expect((await db.aparelhoFisico.findUnique({ where: { id: apa } })).status).toBe("vendido")
      const r = await svc.registrarTroca({ ...base(), ...titular, operationId: op(), pedidoIdOrigem: "VDA-PG-APA-TRC", modo: "troca", linhas: [{ lineIndex: 0, quantidade: 1 }], novosItens: [{ produtoId: "x360", quantidade: 1 }], destinoExcedente: "vale" })
      expect(r.resultado).toMatchObject({ valorDevolvido: 3000, totalNovaCompra: 129.9, creditoAplicado: 129.9, excedente: { valor: 2870.1, destino: "vale" } })
      expect(r.resultado.novaVenda).toBeTruthy()
      expect((await db.aparelhoFisico.findUnique({ where: { id: apa } })).status).toBe("devolvido")
    }, 60_000)

    it("garantia não ativa (recomprada) → disponível 0 e recusa, unidade intacta", async () => {
      const apa = await unidade(LOJA, MODELO, "em_avaliacao")
      await vendaAparelho("VDA-PG-APA-REC", apa, { avStatus: "recomprada" })
      const view = await consulta.detalheVendaParaTroca(LOJA, "VDA-PG-APA-REC")
      expect(view!.linhas[0]).toMatchObject({ destino: "aparelho_imei", devolvido: 0, disponivel: 0 })
      await expect(
        svc.registrarTroca({ ...base(), ...titular, operationId: op(), pedidoIdOrigem: "VDA-PG-APA-REC", modo: "vale_credito", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
      ).rejects.toMatchObject({ code: "APARELHO_JA_DEVOLVIDO" })
      expect((await db.aparelhoFisico.findUnique({ where: { id: apa } })).status).toBe("em_avaliacao")
      expect((await contagens("VDA-PG-APA-REC")).devs).toHaveLength(0)
    })

    it("multiloja: outra loja não acha a venda; vínculo/unidade de outra loja nunca são tocados", async () => {
      const apa = await unidade(LOJA, MODELO)
      await vendaAparelho("VDA-PG-APA-ML", apa)
      await expect(
        svc.registrarTroca({ ...base(), storeId: LOJA_B, sessaoId: null, ...titular, operationId: op(), pedidoIdOrigem: "VDA-PG-APA-ML", modo: "vale_credito", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
      ).rejects.toMatchObject({ code: "VENDA_NAO_ENCONTRADA" })
      expect((await db.aparelhoFisico.findUnique({ where: { id: apa } })).status).toBe("vendido")
      // Linha de LOJA apontando para unidade/garantia de LOJA_B: sem vínculo ativo NESTA loja → recusa.
      const apaB = await unidade(LOJA_B, `${MODELO}-b`)
      const vendaId = await vendaAparelho("VDA-PG-APA-ML2", apaB, { avStore: LOJA_B })
      // A consulta da loja A nunca lê a unidade da loja B (nem mascarada) e mostra disponível 0.
      const viewMl = await consulta.detalheVendaParaTroca(LOJA, "VDA-PG-APA-ML2")
      expect(viewMl!.linhas[0]).toMatchObject({ disponivel: 0, aparelho: null })
      await expect(
        svc.registrarTroca({ ...base(), ...titular, operationId: op(), pedidoIdOrigem: "VDA-PG-APA-ML2", modo: "vale_credito", linhas: [{ lineIndex: 0, quantidade: 1 }] }),
      ).rejects.toMatchObject({ code: "APARELHO_JA_DEVOLVIDO" })
      expect((await db.aparelhoFisico.findUnique({ where: { id: apaB } })).status).toBe("vendido")
      expect((await db.aparelhoVenda.findFirst({ where: { vendaId, aparelhoId: apaB } })).status).toBe("ativa")
    })
  })

  describe("rota legada /api/ops/devolucao (fila antiga)", () => {
    function post(body: Record<string, unknown>) {
      return legacyPOST(new Request("http://local/api/ops/devolucao", { method: "POST", headers: { "content-type": "application/json", "x-assistec-loja-id": LOJA }, body: JSON.stringify(body) }))
    }
    const corpo = (localId: string, vendaLocalId: string, inventoryId: string, quantidade: number, tipo = "vale_credito") => ({
      localId,
      vendaLocalId,
      tipo,
      valorTotal: 15 * quantidade,
      creditoEmitido: tipo === "vale_credito" ? 15 * quantidade : 0,
      clienteNome: "Cliente",
      clienteDoc: "12345678909",
      itens: [{ inventoryId, nome: "P2", quantidade, valorUnitario: 15, valorTotal: 15 * quantidade }],
    })

    it("colisão de DEV-AAAA-NNNN entre terminais → 409, nunca ok silencioso", async () => {
      await vendaOriginal("VDA-PG-LEG1", [{ inventoryId: "p2", produtoId: "p2", name: "P2", quantity: 3, unitPrice: 15, lineTotal: 45 }])
      await vendaOriginal("VDA-PG-LEG2", [{ inventoryId: "p2", produtoId: "p2", name: "P2", quantity: 3, unitPrice: 15, lineTotal: 45 }])
      const r1 = await post(corpo(`DEV-2026-0001-${SUF}`, "VDA-PG-LEG1", "p2", 1))
      expect(r1.status).toBe(200)
      const replay = await post(corpo(`DEV-2026-0001-${SUF}`, "VDA-PG-LEG1", "p2", 1))
      expect((await replay.json()).idempotente).toBe(true)
      const colisao = await post(corpo(`DEV-2026-0001-${SUF}`, "VDA-PG-LEG2", "p2", 1))
      expect(colisao.status).toBe(409)
      expect((await colisao.json()).code).toBe("DEVOLUCAO_LOCAL_ID_COLISAO")
    })

    it("quantidade é autoridade do servidor e vale não gera saída financeira", async () => {
      const acima = await post(corpo(`DEV-2026-0002-${SUF}`, "VDA-PG-LEG1", "p2", 3))
      expect(acima.status).toBe(409)
      expect((await acima.json()).code).toBe("DEVOLUCAO_ACIMA_DO_DISPONIVEL")
      const devs = await db.devolucaoVenda.findMany({ where: { storeId: LOJA, vendaLocalId: "VDA-PG-LEG1" }, select: { id: true } })
      const saidas = await db.movimentacaoFinanceira.count({ where: { storeId: LOJA, origem: "devolucao_pdv", referenciaId: { in: devs.map((d: { id: string }) => d.id) } } })
      expect(saidas).toBe(0)
      const reembolso = await post(corpo(`DEV-2026-0003-${SUF}`, "VDA-PG-LEG1", "p2", 1, "devolucao"))
      expect(reembolso.status).toBe(200)
      const id = (await reembolso.json()).devolucaoId
      expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA, origem: "devolucao_pdv", referenciaId: id } })).toBe(1)
    })
  })
})
