// @vitest-environment node
//
// OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 — compatibilidade do código novo com o banco ANTERIOR à
// migration 20261129120000_comercial_custos_preparacao. Flag OFF não garante schema: este teste aplica
// o próprio `down.sql` (provando também o rollback) e exercita os fluxos existentes com o código novo.
// Banco PRÓPRIO e descartável (grupo comercial_pre_migration_ci). Sem ambiente = BLOQUEIO_EXPLICITO_PG.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Prisma, PrismaClient } from "@/generated/prisma"

function exigirBancoLocal(): string {
  const url = (process.env.COMERCIAL_PRE_MIGRATION_DATABASE_URL ?? "").trim()
  if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina COMERCIAL_PRE_MIGRATION_DATABASE_URL (banco descartável PRÓPRIO, preparado e depois revertido por este teste).")
  if (!["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
  for (const k of ["DATABASE_URL", "DIRECT_URL", "APARELHOS_TEST_DATABASE_URL"]) {
    if ((process.env[k] ?? "").trim() !== url) throw new Error(`BLOQUEIO_EXPLICITO_PG: ${k} deve ser igual a COMERCIAL_PRE_MIGRATION_DATABASE_URL.`)
  }
  return url
}

const db = new PrismaClient({ datasourceUrl: exigirBancoLocal() })

import * as apa from "@/lib/aparelhos/service"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"
import { __resetComercialInstaladoParaTestes, comercialInstalado } from "@/lib/comercial/instalacao"
import { vendaTemAparelhoForaDoPayloadTx } from "@/lib/comercial/venda/regularizacao-aparelho"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"
import { buildReport } from "@/lib/relatorios/service"
import { parseReportQuery } from "@/lib/relatorios/contracts"
import * as custos from "@/lib/comercial/custos/service"
import { obterCustosOS } from "@/lib/comercial/os-custos"
import { consumeEstoqueFromOS } from "@/lib/operacoes/adapters/os-estoque"
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"

/** Divide um .sql versionado em comandos, respeitando blocos $tag$…$tag$ (DO/funções) e comentários de linha. */
function comandosSql(sql: string): string[] {
  const out: string[] = []
  let atual = ""
  let tag: string | null = null
  for (const linha of sql.split(/\r?\n/)) {
    const l = tag ? linha : linha.replace(/--.*$/, "")
    let i = 0
    while (i < l.length) {
      const m = /^\$[A-Za-z_]*\$/.exec(l.slice(i))
      if (m) { tag = tag === null ? m[0] : tag === m[0] ? null : tag; atual += m[0]; i += m[0].length; continue }
      const ch = l[i]
      if (ch === ";" && tag === null) { if (atual.trim()) out.push(atual.trim()); atual = "" } else atual += ch
      i += 1
    }
    atual += "\n"
  }
  if (atual.trim()) out.push(atual.trim())
  return out
}
async function aplicarDown(migration: string) {
  const down = readFileSync(join(process.cwd(), `prisma/migrations/${migration}/down.sql`), "utf8")
  for (const stmt of comandosSql(down)) await db.$executeRawUnsafe(stmt)
}

type Db = Parameters<typeof apa.listarAparelhos>[2]
const D = db as unknown as Db
const sufixo = Date.now().toString(36)
const LOJA = `loja-pre-${sufixo}`
let imeiSeq = 400000
const imei = () => { const body = `3567894${String(imeiSeq++).padStart(7, "0")}`; return body + String(luhnCheckDigit(body)) }
const ADMIN: apa.AparelhoCtx = { storeId: LOJA, actorId: "dono", actorLabel: "QA ADMIN", perms: aparelhoPermissionsForRole("ADMIN") }
let clienteId = ""
let sessaoId = ""

function ok<T extends { ok: boolean }>(r: T | apa.Fail): T {
  if (!r.ok) throw new Error(`esperava ok, veio ${(r as apa.Fail).code}: ${(r as apa.Fail).message}`)
  return r as T
}

beforeAll(async () => {
  // VC-08: primeiro reverte SÓ a migration de custos por OS (estado intermediário do rollout);
  // a migration comercial base é revertida no bloco seguinte (o rollback de ambas precisa funcionar).
  await aplicarDown("20261130120000_comercial_custos_os")
  __resetComercialInstaladoParaTestes()
  await db.store.create({ data: { id: LOJA, name: "Loja pré-migration", cnpj: "00.000.000/0001-00", moduleAccess: Prisma.DbNull } })
  // Recursos comerciais LIGADOS na configuração — o código ainda não pode tocar tabelas inexistentes.
  await db.storeSettings.create({ data: { storeId: LOJA, printerConfig: { capabilities: { version: 1, overrides: {
    "catalog.serializedDevices": true, "commercial.historicalCost": true, "commercial.refurbishment": true, "sales.gifts": true,
  } } } } })
  clienteId = (await db.cliente.create({ data: { storeId: LOJA, name: "Cliente pré", document: "12345678909" } })).id
  sessaoId = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "Caixa" } })).id
}, 60_000)

afterAll(async () => { await db.$disconnect() })

describe("VC-08 — banco com a migration comercial base e SEM a de custos por OS", () => {
  it("down.sql da OS reverteu a coluna e o código trata como não instalado", async () => {
    const col = await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'comercial_custos_lancamentos' AND column_name = 'ordemServicoId'`
    expect(col[0]?.n).toBe(0)
    expect(await db.$queryRaw<Array<{ t: string | null }>>`SELECT to_regclass('public.comercial_custos_lancamentos')::text AS t`).toEqual([{ t: "comercial_custos_lancamentos" }])
    expect(await comercialInstalado(db)).toBe(false)
  })

  it("custos da OS respondem 503 e a OS segue funcionando intacta (baixa oficial de estoque inclusive)", async () => {
    const p = await db.produto.create({ data: { storeId: LOJA, name: `Tela OS pré ${sufixo}`, sku: `SKU-ospre-${sufixo}`, stock: 0, price: 100 } })
    await db.$transaction(async (tx) => {
      const r = await applyStockMutationTx(tx as unknown as StockLedgerTx, { storeId: LOJA, principal: null, source: "estoque-actions", operatorLabel: "QA" },
        { kind: "entrada", produtoId: p.id, quantidade: 3, custoUnitario: 40, origem: "manual", idempotencyKey: `qa-ospre:${p.id}` })
      if (!r.ok) throw new Error(r.code)
    })
    const osId = `os-pre-${sufixo}`
    const pecas = [{ id: "pc1", nome: "Tela", produtoId: p.id, quantidade: 1, valorUnitario: 180 }]
    const payload = { id: osId, codigo: `OS-PRE-${sufixo}`, storeId: LOJA, status: "em_execucao", orcamento: { id: "orc1", status: "aprovado", pecas, servicos: [], desconto: 0, total: 180 } }
    await db.ordemServico.create({ data: { id: osId, storeId: LOJA, numero: payload.codigo, payload: payload as Prisma.InputJsonValue, valorTotal: 180 } })
    const antes = JSON.stringify(await db.ordemServico.findUniqueOrThrow({ where: { id: osId } }))
    const fin = { view: true, edit: true }
    expect(await custos.lancarCustoOS(ADMIN, osId, { operationId: `pre_${sufixo}_1`, origem: "gerencial", descricao: "Hora", valorCentavos: 100 }, fin, D))
      .toMatchObject({ ok: false, status: 503, code: "COMERCIAL_NAO_INSTALADO" })
    expect(await obterCustosOS(ADMIN, osId, fin, D)).toMatchObject({ ok: false, status: 503, code: "COMERCIAL_NAO_INSTALADO" })
    expect(await custos.estornarCustoOS(ADMIN, osId, "x", { motivo: "motivo qualquer" }, D)).toMatchObject({ ok: false, status: 503, code: "COMERCIAL_NAO_INSTALADO" })
    expect(JSON.stringify(await db.ordemServico.findUniqueOrThrow({ where: { id: osId } }))).toBe(antes)
    // Fluxo oficial da OS continua: baixa real de estoque pelo adapter, sem tocar em tabelas comerciais.
    expect(await consumeEstoqueFromOS({ storeId: LOJA, osId, operador: "QA" })).toMatchObject({ ok: true, status: "consumed" })
    expect((await db.produto.findUniqueOrThrow({ where: { id: p.id } })).stock).toBe(2)
  })

  it("liberação de aparelho não toca na tabela comercial sem a coluna nova", async () => {
    const a = ok(await apa.cadastrarAparelho(ADMIN, { marca: "Apple", modelo: "iPhone 13", condicao: "seminovo", imei1: imei(), custoAquisicao: 1500, precoVenda: 2100, checklist: { liga: "PASS" } }, D))
    ok(await apa.registrarConferenciaRestricao(ADMIN, a.aparelho.id, { resultado: "sem_restricao", fonte: "Manual" }, D))
    ok(await apa.liberarParaVenda(ADMIN, a.aparelho.id, D))
  })
})

describe("Banco anterior à migration comercial (rollout: código antes do apply)", () => {
  beforeAll(async () => {
    // Reverte a migration comercial base com o down.sql versionado (o rollback precisa funcionar).
    await aplicarDown("20261129120000_comercial_custos_preparacao")
    __resetComercialInstaladoParaTestes()
  }, 60_000)
  it("down.sql removeu as tabelas e o código detecta a ausência", async () => {
    const r = await db.$queryRaw<Array<{ t: string | null }>>`SELECT to_regclass('public.comercial_custos_lancamentos')::text AS t`
    expect(r[0]?.t).toBeNull()
    expect(await db.$queryRaw<Array<{ t: string | null }>>`SELECT to_regclass('public.caixa_regularizacoes')::text AS t`).toEqual([{ t: null }])
    expect(await comercialInstalado(db)).toBe(false)
  })

  it("cadastro, liberação e venda de aparelho seguem funcionando (sem congelar custo, sem erro)", async () => {
    const a = ok(await apa.cadastrarAparelho(ADMIN, { marca: "Apple", modelo: "iPhone 12", condicao: "seminovo", imei1: imei(), custoAquisicao: 1500, precoVenda: 2000, checklist: { liga: "PASS" } }, D))
    ok(await apa.registrarConferenciaRestricao(ADMIN, a.aparelho.id, { resultado: "sem_restricao", fonte: "Manual" }, D))
    ok(await apa.liberarParaVenda(ADMIN, a.aparelho.id, D))
    const unit = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: a.aparelho.id } })
    const sale = {
      id: `VDA-PRE-${sufixo}-1`, at: new Date().toISOString(), total: 2000, clienteId, customerName: "Cliente pré", sessaoId, paymentBreakdown: { pix: 2000 },
      lines: [{ inventoryId: unit.produtoId, produtoId: unit.produtoId, name: "iPhone 12", quantity: 1, unitPrice: 2000, lineTotal: 2000, deviceSale: { version: 1, aparelhoId: unit.id, contratualDias: 0 } }],
    } as unknown as SalePayload
    const r = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA, sale, "QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 30_000 })
    expect(r.venda.pedidoId).toBe(`VDA-PRE-${sufixo}-1`)
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe("vendido")
    // Guarda do cenário D não consulta tabela inexistente.
    expect(await db.$transaction((tx) => vendaTemAparelhoForaDoPayloadTx(tx, { storeId: LOJA, vendaId: r.venda.id, aparelhoIdsNoPayload: [] }))).toBe(false)
  })

  it("venda comum sem dados comerciais grava payload sem o campo comercial", async () => {
    const p = await db.produto.create({ data: { storeId: LOJA, name: `Capa pré ${sufixo}`, sku: `SKU-pre-${sufixo}`, stock: 3, price: 30 } })
    const r = await db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA, {
      id: `VDA-PRE-${sufixo}-2`, at: new Date().toISOString(), total: 30, sessaoId, paymentBreakdown: { dinheiro: 30 },
      lines: [{ inventoryId: p.id, produtoId: p.id, name: "Capa", quantity: 1, unitPrice: 30, lineTotal: 30 }],
    } as unknown as SalePayload, "QA", { enforceStock: false, requireCaixaSession: true }), { timeout: 30_000 })
    expect((await db.venda.findUniqueOrThrow({ where: { id: r.venda.id } })).payload).not.toHaveProperty("comercial")
  })

  it("relatório comercial responde vazio com limitação declarada (nunca 500)", async () => {
    const rep = await buildReport(db, "comercial", LOJA, parseReportQuery(new URLSearchParams("from=2026-01-01&to=2026-12-31")), { compare: false, financial: true })
    expect(rep.rows).toHaveLength(0)
    expect(rep.limitations.join(" ")).toMatch(/não instalados/i)
  })
})
