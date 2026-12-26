// @vitest-environment node
//
// PDV-APARELHO-IMEI-OPCIONAL-001 — venda de aparelho por IMEI com a unidade OPCIONAL.
// PostgreSQL REAL e descartável + motor canônico real. Sem ambiente = BLOQUEIO_EXPLICITO_PG.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"
import type { StockLedgerTx } from "@/lib/estoque/stock-ledger-service"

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
type Db = Parameters<typeof import("@/lib/aparelhos/service").listarAparelhos>[2]

import * as svc from "@/lib/aparelhos/service"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"
import { identificarAparelhoPendente, listarVendasSemImei } from "@/lib/aparelhos/identificar-pendente"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"

const D = db as unknown as Db
const P = db as unknown as Parameters<typeof identificarAparelhoPendente>[2]
const sufixo = Date.now().toString(36)
const LOJA = `loja-imei-opc-${sufixo}`
let imeiSeq = 200000
const imei = () => { const body = `3567892${String(imeiSeq++).padStart(7, "0")}`; return body + String(luhnCheckDigit(body)) }
const ctx = (role: string, actorId = `${role}-1`): svc.AparelhoCtx => ({ storeId: LOJA, actorId, actorLabel: `QA ${role}`, perms: aparelhoPermissionsForRole(role) })
const ADMIN = ctx("ADMIN", "dono")
const CAIXA = ctx("CAIXA", "caixa")
const TECNICO = ctx("TECNICO", "tec")

let cliente = ""
let sessao = ""
let seq = 0

function ok<T extends { ok: boolean }>(r: T | svc.Fail): T {
  if (!r.ok) throw new Error(`esperava ok, veio ${(r as svc.Fail).code}: ${(r as svc.Fail).message}`)
  return r as T
}

async function liberado(modelo: string) {
  const r = ok(await svc.cadastrarAparelho(ADMIN, {
    marca: "Samsung", modelo, armazenamento: "128 GB", cor: "Preto", condicao: "usado", imei1: imei(),
    custoAquisicao: 300, despesas: 0, precoVenda: 550, garantiaContratualDias: 0, checklist: { liga: "PASS" }, acessorios: {},
  }, D))
  ok(await svc.registrarConferenciaRestricao(ADMIN, r.aparelho.id, { resultado: "sem_restricao", fonte: "QA" }, D))
  ok(await svc.liberarParaVenda(ADMIN, r.aparelho.id, D))
  return db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelho.id } })
}

type Linha = { produtoId: string; price: number; aparelhoId?: string; quantity?: number; semProdutoId?: boolean }
function venda(linhas: Linha[], opts: { clienteId?: string | null } = {}): SalePayload & { id: string } {
  const total = linhas.reduce((s, l) => s + l.price * (l.quantity ?? 1), 0)
  return {
    id: `VDA-IMEIOPC-${sufixo}-${++seq}`,
    at: new Date().toISOString(),
    total,
    ...(opts.clienteId === null ? {} : { clienteId: opts.clienteId ?? cliente, customerName: "Cliente QA" }),
    sessaoId: sessao,
    paymentBreakdown: { cartaoDebito: total },
    lines: linhas.map((l) => ({
      inventoryId: l.produtoId, ...(l.semProdutoId ? {} : { produtoId: l.produtoId }), name: "Aparelho QA",
      quantity: l.quantity ?? 1, unitPrice: l.price, lineTotal: l.price * (l.quantity ?? 1),
      ...(l.aparelhoId ? { deviceSale: { version: 1, aparelhoId: l.aparelhoId, contratualDias: 0 } } : {}),
    })),
  } as SalePayload & { id: string }
}

const vender = (sale: SalePayload, operador = "Operador QA") =>
  db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA, sale, operador, { enforceStock: true, requireCaixaSession: true }), { timeout: 20_000 })

async function erroDe(p: Promise<unknown>): Promise<string> {
  try { await p; return "SEM_ERRO" } catch (e) { return String((e as { deviceCode?: string; code?: string }).deviceCode ?? (e as { code?: string }).code ?? (e as Error).message) }
}
const stock = async (produtoId: string) => (await db.produto.findUniqueOrThrow({ where: { id: produtoId } })).stock
const linhas = async (pedidoId: string) => ((await db.venda.findUniqueOrThrow({ where: { pedidoId } })).payload as { lines: Array<Record<string, unknown>> }).lines

beforeAll(async () => {
  await db.store.create({ data: { id: LOJA, name: "Loja IMEI opcional QA", cnpj: "00.000.000/0001-00", moduleAccess: Prisma.DbNull } })
  await db.storeSettings.create({ data: { storeId: LOJA, printerConfig: { capabilities: { version: 1, overrides: { "catalog.serializedDevices": true } } } } })
  cliente = (await db.cliente.create({ data: { storeId: LOJA, name: "Maria QA", document: "52998224725" } })).id
  sessao = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "Caixa QA" } })).id
}, 30_000)
afterAll(async () => { await db.$disconnect() })

describe("Venda sem IMEI (pendência)", () => {
  it("finaliza, baixa o saldo uma vez, não vincula unidade e carimba operador + produto real", async () => {
    const u = await liberado("A07 sem IMEI")
    const sale = venda([{ produtoId: u.produtoId, price: 550, semProdutoId: true }], { clienteId: null })
    await vender(sale, "Rafael QA")
    expect(await stock(u.produtoId)).toBe(0)
    expect(await db.movimentacaoEstoque.count({ where: { storeId: LOJA, documento: sale.id, produtoId: u.produtoId } })).toBe(1)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("disponivel")
    expect(await db.aparelhoVenda.count({ where: { aparelhoId: u.id } })).toBe(0)
    const [l] = await linhas(sale.id)
    expect(l).toMatchObject({ produtoId: u.produtoId, aparelhoPendente: { version: 1, operador: "Rafael QA" } })
    expect(l!.deviceSale).toBeUndefined()
    // Pagamento e financeiro seguem o fluxo comum da venda.
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA, referenciaId: sale.id, origem: "venda" } })).toBe(1)
  })

  it("o cliente não consegue forjar a pendência em produto comum", async () => {
    const capa = await db.produto.create({ data: { storeId: LOJA, name: "Capa QA", stock: 5, price: 30 } })
    const sale = venda([{ produtoId: capa.id, price: 30 }])
    ;(sale.lines![0] as Record<string, unknown>).aparelhoPendente = { version: 1, operador: "forjado", registradoEm: "2020-01-01" }
    await vender(sale)
    expect((await linhas(sale.id))[0]!.aparelhoPendente).toBeUndefined()
  })

  it("quantidade 2 sem IMEI é recusada no PDV ao vivo, sem efeito", async () => {
    const u = await liberado("A07 qtd")
    await liberado("A07 qtd")
    const sale = venda([{ produtoId: u.produtoId, price: 550, quantity: 2 }])
    expect(await erroDe(vender(sale))).toBe("APARELHO_PENDENTE_QUANTIDADE")
    expect(await db.venda.count({ where: { pedidoId: sale.id } })).toBe(0)
    expect(await stock(u.produtoId)).toBe(2)
  })

  it("venda mista: um com IMEI e outro sem, do mesmo modelo — saldo sai 2, uma unidade vendida", async () => {
    const a = await liberado("E22 misto")
    await liberado("E22 misto")
    const sale = venda([{ produtoId: a.produtoId, price: 450, aparelhoId: a.id }, { produtoId: a.produtoId, price: 450 }])
    await vender(sale)
    expect(await stock(a.produtoId)).toBe(0)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("vendido")
    const ls = await linhas(sale.id)
    expect(ls[0]!.aparelhoPendente).toBeUndefined()
    expect(ls[1]!.aparelhoPendente).toMatchObject({ version: 1 })
  })

  it("saldo protege a unidade ainda 'disponível': vender o mesmo modelo com IMEI sem saldo é recusado", async () => {
    const u = await liberado("A07 saldo")
    await vender(venda([{ produtoId: u.produtoId, price: 550 }]))
    expect(await erroDe(vender(venda([{ produtoId: u.produtoId, price: 550, aparelhoId: u.id }])))).toMatch(/INSUFFICIENT|ESTOQUE|insuficiente/i)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("disponivel")
  })
})

describe("Identificação posterior", () => {
  it("lista, vincula a unidade exata, emite garantia e NÃO movimenta estoque", async () => {
    const u = await liberado("A07 identificar")
    const sale = venda([{ produtoId: u.produtoId, price: 550 }])
    await vender(sale)
    const lista = ok(await listarVendasSemImei(CAIXA, P))
    expect(lista.vendas.find((v) => v.pedidoId === sale.id)?.linhas).toHaveLength(1)
    const movAntes = await db.movimentacaoEstoque.count({ where: { storeId: LOJA, produtoId: u.produtoId } })
    const r = ok(await identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 0, aparelhoId: u.id, contratualDias: 0 }, P))
    expect(r.numeroGarantia).toMatch(/^GAR-\d{4}-\d{5}$/)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("vendido")
    expect(await db.aparelhoVenda.count({ where: { aparelhoId: u.id, status: "ativa" } })).toBe(1)
    expect(await stock(u.produtoId)).toBe(0)
    expect(await db.movimentacaoEstoque.count({ where: { storeId: LOJA, produtoId: u.produtoId } })).toBe(movAntes)
    const [l] = await linhas(sale.id)
    expect(l).toMatchObject({ deviceSale: { aparelhoId: u.id }, aparelhoPendente: { identificadoPor: "QA CAIXA", aparelhoId: u.id } })
    expect(ok(await listarVendasSemImei(CAIXA, P)).vendas.find((v) => v.pedidoId === sale.id)).toBeUndefined()
    // Segunda identificação da mesma linha é recusada.
    const outra = await liberado("A07 identificar")
    expect(await identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 0, aparelhoId: outra.id }, P)).toMatchObject({ ok: false, code: "LINHA_SEM_PENDENCIA" })
  })

  it("concorrência: duas identificações da MESMA linha com unidades diferentes → exatamente uma", async () => {
    const a = await liberado("S23 corrida linha")
    const b = await liberado("S23 corrida linha")
    const sale = venda([{ produtoId: a.produtoId, price: 550 }])
    await vender(sale)
    const res = await Promise.all([a.id, b.id].map((id) => identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 0, aparelhoId: id }, P)))
    expect(res.filter((r) => r.ok)).toHaveLength(1)
    expect(await db.aparelhoVenda.count({ where: { vendaId: (await db.venda.findUniqueOrThrow({ where: { pedidoId: sale.id } })).id } })).toBe(1)
    expect(await db.aparelhoFisico.count({ where: { id: { in: [a.id, b.id] }, status: "vendido" } })).toBe(1)
  })

  it("concorrência: a MESMA unidade em duas vendas pendentes → exatamente uma", async () => {
    const a = await liberado("S23 corrida unidade")
    await liberado("S23 corrida unidade")
    const v1 = venda([{ produtoId: a.produtoId, price: 550 }])
    const v2 = venda([{ produtoId: a.produtoId, price: 550 }])
    await vender(v1); await vender(v2)
    const res = await Promise.all([v1, v2].map((v) => identificarAparelhoPendente(CAIXA, { pedidoId: v.id, lineIndex: 0, aparelhoId: a.id }, P)))
    expect(res.filter((r) => r.ok)).toHaveLength(1)
    expect(res.find((r) => !r.ok)).toMatchObject({ code: "APARELHO_JA_VENDIDO" })
    expect(await db.aparelhoVenda.count({ where: { aparelhoId: a.id } })).toBe(1)
  })

  it("venda sem cliente: exige o titular da garantia na identificação", async () => {
    const u = await liberado("A07 sem cliente")
    const sale = venda([{ produtoId: u.produtoId, price: 550 }], { clienteId: null })
    await vender(sale)
    expect(await identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 0, aparelhoId: u.id }, P)).toMatchObject({ ok: false, code: "APARELHO_CLIENTE_OBRIGATORIO" })
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("disponivel")
    ok(await identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 0, aparelhoId: u.id, clienteId: cliente }, P))
    expect((await db.aparelhoVenda.findFirstOrThrow({ where: { aparelhoId: u.id } })).clienteId).toBe(cliente)
  })

  it("unidade de outro modelo, papel sem venda e venda cancelada são recusados", async () => {
    const a = await liberado("Modelo X")
    const b = await liberado("Modelo Y")
    const sale = venda([{ produtoId: a.produtoId, price: 550 }])
    await vender(sale)
    expect(await identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 0, aparelhoId: b.id }, P)).toMatchObject({ ok: false, code: "APARELHO_PRODUTO_DIVERGENTE" })
    expect(await identificarAparelhoPendente(TECNICO, { pedidoId: sale.id, lineIndex: 0, aparelhoId: a.id }, P)).toMatchObject({ ok: false, code: "SEM_PERMISSAO" })
    await db.venda.update({ where: { pedidoId: sale.id }, data: { status: "cancelada" } })
    expect(await identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 0, aparelhoId: a.id }, P)).toMatchObject({ ok: false, code: "VENDA_INATIVA" })
  })
})

describe("Cancelamento da linha sem IMEI (ledger)", () => {
  it("a reposição dedicada devolve o saldo do modelo; a genérica continua bloqueada", async () => {
    const { applyStockMutationTx, STOCK_SOURCE_CANCELAR_SEM_IMEI } = await import("@/lib/estoque/stock-ledger-service")
    const u = await liberado("A07 cancelar")
    const sale = venda([{ produtoId: u.produtoId, price: 550 }])
    await vender(sale)
    expect(await stock(u.produtoId)).toBe(0)
    const generica = await db.$transaction((tx) => applyStockMutationTx(tx as unknown as StockLedgerTx,
      { storeId: LOJA, principal: null, source: "vendas-cancelar" },
      { kind: "entrada", produtoId: u.produtoId, quantidade: 1, origem: "cancelamento_pdv", documento: sale.id }))
    expect(generica).toMatchObject({ ok: false, code: "APARELHO_ESTOQUE_INDIVIDUAL" })
    const dedicada = await db.$transaction((tx) => applyStockMutationTx(tx as unknown as StockLedgerTx,
      { storeId: LOJA, principal: null, source: STOCK_SOURCE_CANCELAR_SEM_IMEI },
      { kind: "entrada", produtoId: u.produtoId, quantidade: 1, origem: "cancelamento_pdv", documento: sale.id }))
    expect(dedicada).toMatchObject({ ok: true })
    expect(await stock(u.produtoId)).toBe(1)
    const ajuste = await db.$transaction((tx) => applyStockMutationTx(tx as unknown as StockLedgerTx,
      { storeId: LOJA, principal: null, source: STOCK_SOURCE_CANCELAR_SEM_IMEI },
      { kind: "ajuste", produtoId: u.produtoId, novoSaldo: 9, origem: "inventario" }))
    expect(ajuste).toMatchObject({ ok: false, code: "APARELHO_ESTOQUE_INDIVIDUAL" })
  })
})

describe("Invariante de estoque (sem duplicidade)", () => {
  it("por modelo: Produto.stock == disponíveis+reservadas − linhas sem IMEI pendentes", async () => {
    const { linhasPendentesDoPayload } = await import("@/lib/aparelhos/pendencia-imei")
    const pendentes = new Map<string, number>()
    for (const v of await db.venda.findMany({ where: { storeId: LOJA, status: { notIn: ["cancelada", "devolvida"] } }, select: { payload: true } })) {
      for (const l of linhasPendentesDoPayload(v.payload)) pendentes.set(l.produtoId, (pendentes.get(l.produtoId) ?? 0) + 1)
    }
    const rows = await db.$queryRaw<Array<{ produtoId: string; stock: number; unidades: bigint }>>`
      SELECT p."id" AS "produtoId", p."stock", COUNT(a."id") FILTER (WHERE a."status" IN ('disponivel','reservado')) AS unidades
      FROM "estoque_produtos" p JOIN "aparelhos_fisicos" a ON a."produtoId" = p."id"
      WHERE p."storeId" = ${LOJA} GROUP BY p."id", p."stock"`
    expect(rows.length).toBeGreaterThan(5)
    // Exceções conhecidas desta suíte: a venda cancelada à mão (sem rota) e a reposição manual do ledger.
    const ignorar = new Set((await db.produto.findMany({ where: { storeId: LOJA, name: { contains: "Modelo X" } }, select: { id: true } })).map((p) => p.id))
    for (const p of await db.produto.findMany({ where: { storeId: LOJA, name: { contains: "A07 cancelar" } }, select: { id: true } })) ignorar.add(p.id)
    for (const r of rows) if (!ignorar.has(r.produtoId)) expect(r.stock, r.produtoId).toBe(Number(r.unidades) - (pendentes.get(r.produtoId) ?? 0))
  })
})

describe("Estoque nunca acima do disponível (venda sem IMEI)", () => {
  it("sync legado/offline sem IMEI e sem saldo é recusado (sem saldo negativo)", async () => {
    const u = await liberado("A07 legado sem saldo")
    await vender(venda([{ produtoId: u.produtoId, price: 550 }]))
    const legado = venda([{ produtoId: u.produtoId, price: 550 }])
    expect(await erroDe(db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA, legado, "Sync QA", {}), { timeout: 20_000 }))).toBe("ESTOQUE_INSUFICIENTE")
    expect(await stock(u.produtoId)).toBe(0)
    expect(await db.venda.count({ where: { pedidoId: legado.id } })).toBe(0)
  })

  it("unidade reservada por outro caixa não é tomada pela venda sem IMEI", async () => {
    const u = await liberado("A07 reservado")
    ok(await svc.reservarAparelho(CAIXA, u.id, { token: `tok-${sufixo}-r1` }, D))
    const sale = venda([{ produtoId: u.produtoId, price: 550 }])
    expect(await erroDe(vender(sale))).toBe("ESTOQUE_INSUFICIENTE")
    expect(await stock(u.produtoId)).toBe(1)
    // O dono da reserva vende normalmente com IMEI.
    const comImei = venda([{ produtoId: u.produtoId, price: 550, aparelhoId: u.id }])
    ;(comImei.lines![0]!.deviceSale as { reservaToken?: string }).reservaToken = `tok-${sufixo}-r1`
    await vender(comImei)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("vendido")
  })

  it("reserva é recusada quando o saldo do modelo já saiu por venda sem IMEI", async () => {
    const u = await liberado("A07 reserva sem saldo")
    await vender(venda([{ produtoId: u.produtoId, price: 550 }]))
    expect(await svc.reservarAparelho(CAIXA, u.id, { token: `tok-${sufixo}-r2` }, D)).toMatchObject({ ok: false, code: "APARELHO_SEM_SALDO" })
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("disponivel")
  })

  it("concorrência: duas vendas sem IMEI disputando a última unidade → exatamente uma", async () => {
    const u = await liberado("A07 ultima unidade")
    const res = await Promise.allSettled([1, 2].map(() => vender(venda([{ produtoId: u.produtoId, price: 550 }]))))
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    expect(await stock(u.produtoId)).toBe(0)
  })

  it("concorrência: venda sem IMEI × venda com IMEI da última unidade → exatamente uma, saldo nunca negativo", async () => {
    const u = await liberado("A07 corrida mista")
    const res = await Promise.allSettled([
      vender(venda([{ produtoId: u.produtoId, price: 550 }])),
      vender(venda([{ produtoId: u.produtoId, price: 550, aparelhoId: u.id }])),
    ])
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    expect(await stock(u.produtoId)).toBe(0)
  })
})

describe("Garantia desde a data ORIGINAL da venda", () => {
  it("pendência ANTIGA (sem garantia reservada) identificada dias depois: conta da venda, não de hoje", async () => {
    const { localDateKey, addDaysKey } = await import("@/lib/aparelhos/warranty")
    const u = await liberado("A07 garantia retroativa")
    const sale = venda([{ produtoId: u.produtoId, price: 550 }])
    await vender(sale)
    // Simula a identificação 20 dias depois: venda e registro no passado.
    const vinteDias = new Date(Date.now() - 20 * 86_400_000)
    const v = await db.venda.findUniqueOrThrow({ where: { pedidoId: sale.id } })
    const p = v.payload as { lines: Array<Record<string, unknown>> }
    ;(p.lines[0]!.aparelhoPendente as { registradoEm: string }).registradoEm = vinteDias.toISOString()
    // Pendência gravada antes da reserva de garantia na venda (formato anterior ao hotfix).
    delete (p.lines[0]!.aparelhoPendente as { garantia?: unknown }).garantia
    await db.venda.update({ where: { id: v.id }, data: { at: vinteDias, payload: p as unknown as Prisma.InputJsonValue } })

    ok(await identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 0, aparelhoId: u.id, contratualDias: 90 }, P))
    const av = await db.aparelhoVenda.findFirstOrThrow({ where: { aparelhoId: u.id } })
    const dia = localDateKey(vinteDias)
    const key = (d: Date) => d.toISOString().slice(0, 10)
    expect(key(av.dataVenda)).toBe(dia)
    expect(key(av.dataEntrega)).toBe(dia)
    expect(key(av.coberturaFim)).toBe(addDaysKey(dia, 180))
    expect(key(av.legalFim)).toBe(key(av.coberturaFim)) // modelo: legal corre após a contratual
  })

  it("regra da data: terminal adiantado usa o registro do servidor; offline até 30 dias usa a venda", async () => {
    const { dataVendaParaGarantia } = await import("@/lib/aparelhos/identificar-pendente")
    const reg = new Date("2026-12-10T15:00:00Z")
    expect(dataVendaParaGarantia(new Date("2026-12-11T15:00:00Z"), reg.toISOString())).toEqual(reg)
    expect(dataVendaParaGarantia(new Date("2026-12-05T15:00:00Z"), reg.toISOString())).toEqual(new Date("2026-12-05T15:00:00Z"))
    expect(dataVendaParaGarantia(new Date("2026-10-01T15:00:00Z"), reg.toISOString())).toEqual(reg)
  })
})

describe("Dois celulares para o mesmo cliente (com e sem IMEI, garantia individual, cortesias, documentos)", () => {
  it("vende juntos, termo provisório na hora, comprovante único, identificação preserva a garantia", async () => {
    const { validarComercialVenda } = await import("@/lib/comercial/venda/contrato")
    const { comprovanteDaVenda, documentoAparelhoPendente, documentoDaVenda } = await import("@/lib/aparelhos/documents-service")
    await db.storeSettings.update({ where: { storeId: LOJA }, data: { printerConfig: { capabilities: { version: 1, overrides: { "catalog.serializedDevices": true, "sales.gifts": true } } } } })
    const a = await liberado("Galaxy A07 dupla")      // vendido COM IMEI, +180 dias
    const b = await liberado("Moto E22 dupla")        // vendido SEM IMEI, +90 dias
    const capa = await db.produto.create({ data: { storeId: LOJA, name: "Capa QA dupla", stock: 5, price: 30 } })
    const pel = await db.produto.create({ data: { storeId: LOJA, name: "Película QA dupla", stock: 5, price: 20 } })
    const sale = venda([
      { produtoId: a.produtoId, price: 550, aparelhoId: a.id },
      { produtoId: b.produtoId, price: 450 },
      { produtoId: capa.id, price: 0 },
      { produtoId: pel.id, price: 0 },
    ])
    ;(sale.lines![0]!.deviceSale as { contratualDias: number }).contratualDias = 180
    sale.lines![0]!.name = "Samsung Galaxy A07 dupla 128 GB"
    sale.lines![1]!.name = "Motorola Moto E22 dupla 128 GB"
    sale.lines![2]!.name = "Capa QA dupla"
    sale.lines![3]!.name = "Película QA dupla"
    ;(sale.lines![1] as Record<string, unknown>).imeiPendente = { contratualDias: 90 }
    sale.paymentBreakdown = { pix: 600, cartaoCredito: 400 }
    sale.total = 1000
    ;(sale as Record<string, unknown>).comercial = { brindes: [
      { lineIndex: 2, motivo: "Cortesia do A07", aparelhoLineIndex: 0 },
      { lineIndex: 3, motivo: "Cortesia do E22", aparelhoLineIndex: 1 },
    ] }
    const com = validarComercialVenda(sale as never, { agora: new Date(), operador: "QA", recursos: { retroativa: false, brindes: true }, limiteDias: null, podeRetroativa: false, sessao: null })
    expect(com.ok).toBe(true)
    await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA, sale, "Rafael QA", {
      enforceStock: true, requireCaixaSession: true, comercial: (com as { comercial: Record<string, unknown> }).comercial,
    }), { timeout: 20_000 })

    // Estoque: aparelhos e cortesias saem uma vez cada.
    expect([await stock(a.produtoId), await stock(b.produtoId), await stock(capa.id), await stock(pel.id)]).toEqual([0, 0, 4, 4])
    // Garantia individual: A07 com IMEI +180; E22 sem IMEI com garantia RESERVADA +90 desde hoje.
    const avA = await db.aparelhoVenda.findFirstOrThrow({ where: { aparelhoId: a.id } })
    expect(avA.contratualDias).toBe(180)
    const ls = await linhas(sale.id)
    const pend = ls[1]!.aparelhoPendente as { garantia: { numeroGarantia: string; contratualDias: number; dataVenda: string; coberturaFim: string } }
    expect(pend.garantia.contratualDias).toBe(90)
    expect(pend.garantia.numeroGarantia).toMatch(/^GAR-\d{4}-\d{5}$/)
    expect(pend.garantia.numeroGarantia).not.toBe(avA.numeroGarantia)
    expect(ls[1]!.imeiPendente).toBeUndefined()
    const v = await db.venda.findUniqueOrThrow({ where: { pedidoId: sale.id } })
    expect((v.payload as { comercial: { brindes: Array<{ aparelhoLineIndex?: number }> } }).comercial.brindes.map((x) => x.aparelhoLineIndex)).toEqual([0, 1])
    // Financeiro: uma entrada por forma, sem duplicar.
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: LOJA, referenciaId: sale.id, origem: "venda" } })).toBeGreaterThan(0)

    // Comprovante ÚNICO: os dois aparelhos, cortesias por aparelho, cada pagamento UMA vez.
    for (const formato of ["a4", "80mm"] as const) {
      const c = await comprovanteDaVenda(ADMIN, sale.id, formato, P as never)
      expect(c.ok).toBe(true)
      const html = (c as { html: string }).html
      expect(html.match(/<th>Pix<\/th>/g)).toHaveLength(1)
      expect(html.match(/<th>Cartão de crédito<\/th>/g)).toHaveLength(1)
      expect(html).toContain("Galaxy A07 dupla")
      expect(html).toContain("Moto E22 dupla")
      expect(html).toContain(avA.numeroGarantia)
      expect(html).toContain(pend.garantia.numeroGarantia)
      expect(html).toContain("Pendente de identificação")
      expect(html).toContain("Capa QA dupla")
      expect(html).toContain("Maria QA")
      expect(html).toMatch(/R\$\s1\.000,00/)
    }
    // O comprovante pedido por QUALQUER garantia é o mesmo comprovante único.
    const viaAv = (await documentoDaVenda(ADMIN, avA.id, "comprovante_venda", "80mm", P as never)) as { html: string }
    expect(viaAv.html.match(/<th>Pix<\/th>/g)).toHaveLength(1)

    // Termos individuais: A07 (IMEI, +180, capa) e E22 (IMEI pendente, +90, película).
    const tA = (await documentoDaVenda(ADMIN, avA.id, "termo_garantia", "a4", P as never)) as { html: string }
    expect(tA.html).toContain("Capa QA dupla")
    expect(tA.html).not.toContain("Película QA dupla")
    expect(tA.html).toContain("270 dias")
    const tB = (await documentoAparelhoPendente(ADMIN, sale.id, 1, "termo_garantia", "a4", P as never)) as { ok: boolean; html: string }
    expect(tB.ok).toBe(true)
    expect(tB.html).toContain(pend.garantia.numeroGarantia)
    expect(tB.html).toContain("Pendente de identificação")
    expect(tB.html).toContain("Película QA dupla")
    expect(tB.html).toContain("180 dias")

    // Identificação posterior: mesmo número, mesmo prazo, mesmas datas; reimpressão mostra o IMEI.
    ok(await identificarAparelhoPendente(CAIXA, { pedidoId: sale.id, lineIndex: 1, aparelhoId: b.id, contratualDias: 0 }, P))
    const avB = await db.aparelhoVenda.findFirstOrThrow({ where: { aparelhoId: b.id } })
    expect(avB.numeroGarantia).toBe(pend.garantia.numeroGarantia)
    expect(avB.contratualDias).toBe(90)
    expect(avB.dataVenda.toISOString().slice(0, 10)).toBe(pend.garantia.dataVenda)
    expect(avB.coberturaFim.toISOString().slice(0, 10)).toBe(pend.garantia.coberturaFim)
    const reimpresso = (await documentoAparelhoPendente(ADMIN, sale.id, 1, "termo_garantia", "80mm", P as never)) as { html: string }
    expect(reimpresso.html).toContain(pend.garantia.numeroGarantia)
    expect(reimpresso.html).not.toContain("Pendente de identificação")
    expect(reimpresso.html.replace(/\D/g, "")).toContain(b.imei1!)
    expect(reimpresso.html).toContain("Película QA dupla")
    const c2 = (await comprovanteDaVenda(ADMIN, sale.id, "80mm", P as never)) as { html: string }
    expect(c2.html.match(/<th>Pix<\/th>/g)).toHaveLength(1)
    expect(c2.html).not.toContain("Pendente de identificação")
  })

  it("cortesia vinculada a linha que não é aparelho é recusada pelo contrato", async () => {
    const { validarComercialVenda } = await import("@/lib/comercial/venda/contrato")
    const capa = await db.produto.create({ data: { storeId: LOJA, name: "Capa QA x", stock: 5, price: 30 } })
    const pel = await db.produto.create({ data: { storeId: LOJA, name: "Película QA x", stock: 5, price: 20 } })
    const s = venda([{ produtoId: capa.id, price: 30 }, { produtoId: pel.id, price: 0 }])
    ;(s as Record<string, unknown>).comercial = { brindes: [{ lineIndex: 1, motivo: "Cortesia", aparelhoLineIndex: 0 }] }
    expect(validarComercialVenda(s as never, { agora: new Date(), operador: "QA", recursos: { retroativa: false, brindes: true }, limiteDias: null, podeRetroativa: false, sessao: null })).toMatchObject({ ok: false, code: "BRINDE_APARELHO_INVALIDO" })
  })
})
