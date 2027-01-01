// @vitest-environment node
//
// OMNI-COMMERCIAL-ENTERPRISE-FINAL-CLOSURE-003 — UPGRADE de banco legado com recursos DESLIGADOS.
//
// 1. Monta o banco no schema da BASE (origin/main = o que está em Production hoje), com dados legados
//    (loja, produto, venda, OS com baixa antiga, título de Contas a Pagar, sessão de caixa, aparelho).
// 2. Aplica, em ordem de nome, TODAS as migrations da branch que a base não tem — exatamente o que o
//    `prisma migrate deploy` faria no deploy — e confere drift ZERO contra o schema da branch.
// 3. Prova que nenhuma coluna legada mudou (hash por tabela só das colunas que existiam antes).
// 4. Prova compatibilidade com flags OFF: loja legada sem capabilities ⇒ todo recurso comercial manual
//    desligado; o código novo lê venda/OS legadas sem erro e não cria nenhum fato.
// Banco PRÓPRIO e descartável (grupo comercial_legacy_upgrade_ci). Sem ambiente = BLOQUEIO_EXPLICITO_PG.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PrismaClient } from "@/generated/prisma"

function exigirBancoLocal(): string {
  const url = (process.env.COMERCIAL_LEGACY_DATABASE_URL ?? "").trim()
  if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina COMERCIAL_LEGACY_DATABASE_URL (banco descartável PRÓPRIO, recriado por este teste).")
  if (!["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
  for (const k of ["DATABASE_URL", "DIRECT_URL"]) {
    if ((process.env[k] ?? "").trim() !== url) throw new Error(`BLOQUEIO_EXPLICITO_PG: ${k} deve ser igual a COMERCIAL_LEGACY_DATABASE_URL.`)
  }
  return url
}

const url = exigirBancoLocal()
const db = new PrismaClient({ datasourceUrl: url })

import { __resetComercialInstaladoParaTestes, comercialInstalado } from "@/lib/comercial/instalacao"
import { MANUAL_ONLY_RESOURCES, resolveBusinessResource } from "@/lib/store-business-capabilities"
import { obterCustosOS } from "@/lib/comercial/os-custos"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { buildReport } from "@/lib/relatorios/service"
import { parseReportQuery } from "@/lib/relatorios/contracts"

const BASE_REF = process.env.COMERCIAL_LEGACY_BASE_REF || "origin/main"
const MIG_DIR = "prisma/migrations"
const npx = process.platform === "win32" ? "npx.cmd" : "npx"
const prismaCli = (args: string[]) =>
  execFileSync(npx, ["prisma", ...args], { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: ["ignore", "pipe", "inherit"], shell: process.platform === "win32" }).toString()

const LOJA = "loja-legada-upg"
const TABELAS = ["stores", "estoque_produtos", "vendas", "ordens_servico", "contas_pagar_titulos", "movimentacoes_estoque", "sessoes_caixa", "aparelhos_fisicos"] as const

async function colunas(tabela: string): Promise<string[]> {
  const rows = await db.$queryRawUnsafe<{ c: string }[]>(
    `SELECT column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY column_name`, tabela)
  return rows.map((r) => r.c)
}
/** Hash determinístico das linhas da tabela, só nas colunas informadas (as que existiam no legado). */
async function hash(tabela: string, cols: string[]): Promise<string> {
  const lista = cols.map((c) => `"${c}"`).join(", ")
  const [r] = await db.$queryRawUnsafe<{ h: string; n: number }[]>(
    `SELECT md5(coalesce(string_agg(t.linha, '|' ORDER BY t.id), '')) AS h, count(*)::int AS n FROM (SELECT id::text AS id, row(${lista})::text AS linha FROM "${tabela}") t`)
  return `${r.n}:${r.h}`
}

const antes = new Map<string, { cols: string[]; hash: string }>()
const aplicadas: string[] = []
let naBaseSet = new Set<string>()
let dir = ""

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "comercial-legacy-"))
  writeFileSync(join(dir, "reset.sql"), "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;")
  prismaCli(["db", "execute", "--url", url, "--file", join(dir, "reset.sql")])
  writeFileSync(join(dir, "base.prisma"), execFileSync("git", ["show", `${BASE_REF}:prisma/schema.prisma`]).toString())
  writeFileSync(join(dir, "baseline.sql"), prismaCli(["migrate", "diff", "--from-empty", "--to-schema-datamodel", join(dir, "base.prisma"), "--script"]))
  prismaCli(["db", "execute", "--url", url, "--file", join(dir, "baseline.sql")])

  // Dados legados (só colunas do schema da base).
  const seed = [
    `INSERT INTO "stores" ("id","updatedAt") VALUES ('${LOJA}', now())`,
    `INSERT INTO "estoque_produtos" ("id","storeId","name","stock","price_cost","price") VALUES ('prod-upg', '${LOJA}', 'Tela legada', 4, 80, 150)`,
    `INSERT INTO "vendas" ("id","storeId","pedidoId","total","payload") VALUES ('venda-upg', '${LOJA}', 'PED-UPG-1', 150, '{"lines":[{"name":"Tela","quantity":1,"unitPrice":150}]}')`,
    `INSERT INTO "ordens_servico" ("id","storeId","numero","payload","valorTotal") VALUES ('os-upg', '${LOJA}', 'OS-UPG-1',
      '{"id":"os-upg","codigo":"OS-UPG-1","status":"em_execucao","cliente":{"nome":"Cliente legado"},"timeline":[]}', 230)`,
    `INSERT INTO "movimentacoes_estoque" ("id","storeId","produtoId","produtoNome","tipo","origem","quantidade","estoqueAntes","estoqueDepois","custoUnitario","documento")
      VALUES ('mov-upg', '${LOJA}', 'prod-upg', 'Tela legada', 'saida', 'os', -1, 5, 4, 80, 'OS-UPG-1')`,
    `INSERT INTO "contas_pagar_titulos" ("id","storeId","localKey","descricao","valor","status","updatedAt") VALUES ('tit-upg', '${LOJA}', 'pagar:manual:${LOJA}:upg', 'Compra legada', 300, 'pendente', now())`,
    `INSERT INTO "sessoes_caixa" ("id","storeId") VALUES ('sessao-upg', '${LOJA}')`,
    `INSERT INTO "aparelhos_fisicos" ("id","storeId","produtoId","codigoInterno","marca","modelo","condicao","origem","updatedAt")
      VALUES ('apa-upg', '${LOJA}', 'prod-upg', 'APA-UPG-1', 'Apple', 'iPhone XR', 'usado', 'compra_cliente', now())`,
  ]
  for (const s of seed) await db.$executeRawUnsafe(s)
  for (const t of TABELAS) {
    const cols = await colunas(t)
    antes.set(t, { cols, hash: await hash(t, cols) })
  }

  // Upgrade: migrations da branch ausentes na base, em ordem (= migrate deploy).
  naBaseSet = new Set(execFileSync("git", ["ls-tree", "--name-only", `${BASE_REF}:${MIG_DIR}`]).toString().split("\n").map((l) => l.trim()).filter(Boolean))
  // O schema do Prisma não descreve funções, mas Production já tem as da base e uma migration nova pode usá-las.
  const funcoes = [...naBaseSet].filter((n) => /^\d/.test(n)).sort().flatMap((n) =>
    execFileSync("git", ["show", `${BASE_REF}:${MIG_DIR}/${n}/migration.sql`]).toString()
      .match(/^CREATE (?:OR REPLACE )?FUNCTION[\s\S]*?\$(\w*)\$[\s\S]*?\$\1\$[^;]*;/gm) ?? [])
  writeFileSync(join(dir, "funcoes.sql"), ["SET check_function_bodies = off;", ...funcoes.map((f) => f.replace(/^CREATE FUNCTION/, "CREATE OR REPLACE FUNCTION"))].join("\n"))
  prismaCli(["db", "execute", "--url", url, "--file", join(dir, "funcoes.sql")])
  const pendentes = readdirSync(MIG_DIR).filter((n) => /^\d/.test(n) && existsSync(join(MIG_DIR, n, "migration.sql")) && !naBaseSet.has(n)).sort()
  for (const n of pendentes) {
    prismaCli(["db", "execute", "--url", url, "--file", join(MIG_DIR, n, "migration.sql")])
    aplicadas.push(n)
  }
}, 600_000)

afterAll(async () => {
  await db.$disconnect()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

describe("Upgrade de banco legado (base → branch) com recursos desligados", () => {
  it("aplica as migrations novas em ordem, incluindo as duas comerciais, com drift zero", () => {
    const todas = readdirSync(MIG_DIR).filter((n) => /^\d/.test(n) && existsSync(join(MIG_DIR, n, "migration.sql"))).sort()
    const alvo = naBaseSet.has("20261129120000_comercial_custos_preparacao") ? todas : aplicadas
    expect(alvo).toContain("20261129120000_comercial_custos_preparacao")
    expect(alvo).toContain("20261130120000_comercial_custos_os")
    expect(alvo.indexOf("20261129120000_comercial_custos_preparacao")).toBeLessThan(alvo.indexOf("20261130120000_comercial_custos_os"))
    const drift = prismaCli(["migrate", "diff", "--from-url", url, "--to-schema-datamodel", "prisma/schema.prisma", "--script"])
    expect(drift.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--"))).toEqual([])
  })

  it("nenhum dado legado muda: hash das colunas antigas idêntico em todas as tabelas", async () => {
    for (const t of TABELAS) {
      const a = antes.get(t)!
      expect(await hash(t, a.cols), t).toBe(a.hash)
    }
  })

  it("flags OFF: loja legada sem capabilities ⇒ todo recurso comercial manual desligado", async () => {
    const settings = await db.storeSettings.findFirst({ where: { storeId: LOJA } })
    expect(settings).toBeNull()
    const comerciais = [...MANUAL_ONLY_RESOURCES].filter((k) => k.startsWith("commercial.") || k.startsWith("sales."))
    expect(comerciais.length).toBeGreaterThan(0)
    for (const k of comerciais) expect(resolveBusinessResource(null, k).operational, k).toBe(false)
  })

  it("código novo lê venda e OS legadas sem erro e sem criar fato; tabelas comerciais vazias", async () => {
    __resetComercialInstaladoParaTestes()
    expect(await comercialInstalado(db)).toBe(true)
    const venda = await db.venda.findUniqueOrThrow({ where: { id: "venda-upg" }, include: { regularizacoesCaixa: true } })
    expect(venda.regularizacoesCaixa).toEqual([])
    const ctx = { storeId: LOJA, actorId: "dono", actorLabel: "QA", perms: aparelhoPermissionsForRole("ADMIN") }
    const r = await obterCustosOS(ctx, "os-upg", { view: true, edit: true }, db)
    expect(r).toMatchObject({ ok: true, lancamentos: [] })
    const rep = await buildReport(db, "comercial", LOJA, parseReportQuery(new URLSearchParams("from=2026-01-01&to=2026-12-31")), { compare: false })
    expect(rep).toBeTruthy()
    const [n] = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT (
      (SELECT count(*) FROM comercial_custos_lancamentos) + (SELECT count(*) FROM comercial_custos_origens) +
      (SELECT count(*) FROM comercial_vendas_custos) + (SELECT count(*) FROM caixa_regularizacoes) + (SELECT count(*) FROM comercial_perfis_unidade))::int AS n`)
    expect(n.n).toBe(0)
    for (const t of TABELAS) expect(await hash(t, antes.get(t)!.cols), t).toBe(antes.get(t)!.hash)
  })

  it("rollback fail-closed: com dado comercial, o down.sql base recusa e nada é apagado", async () => {
    await db.$executeRawUnsafe(`INSERT INTO "comercial_perfis_unidade" ("id","storeId","aparelhoId","updatedAt") VALUES ('perfil-upg', '${LOJA}', 'apa-upg', now())`)
    prismaCli(["db", "execute", "--url", url, "--file", join(MIG_DIR, "20261130120000_comercial_custos_os", "down.sql")])
    expect(() => prismaCli(["db", "execute", "--url", url, "--file", join(MIG_DIR, "20261129120000_comercial_custos_preparacao", "down.sql")])).toThrow()
    const [r] = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "comercial_perfis_unidade"`)
    expect(r.n).toBe(1)
  })
})
