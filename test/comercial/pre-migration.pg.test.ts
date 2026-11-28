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
  // Reverte a migration comercial com o down.sql versionado (o rollback precisa funcionar).
  const down = readFileSync(join(process.cwd(), "prisma/migrations/20261129120000_comercial_custos_preparacao/down.sql"), "utf8")
  for (const stmt of down.replace(/--.*$/gm, "").split(";").map((x) => x.trim()).filter(Boolean)) await db.$executeRawUnsafe(stmt)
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

describe("Banco anterior à migration comercial (rollout: código antes do apply)", () => {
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
