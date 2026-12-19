#!/usr/bin/env node
/**
 * OMNI-SAAS-001A — prepara um PostgreSQL DESCARTÁVEL e PROVA a migration aditiva.
 *
 * 1. Baseline = schema da base (`SAAS_BASE_REF`/`APARELHOS_BASE_REF`, default origin/main) no ponto
 *    IMEDIATAMENTE ANTERIOR à migration do SaaS (mesmo método de scripts/aparelhos/prepare-pg.mjs),
 *    criado por `prisma migrate diff --from-empty`.
 * 2. Semeia dados representativos dos clientes ATUAIS (lojas legadas tipo `loja-1`/`loja-2`, loja de
 *    piloto com pacote básico, ADMIN legado com accessScope NULL, usuários de loja, vínculos,
 *    configurações e produtos) e tira um retrato (md5 por tabela).
 * 3. Aplica, em ordem, a migration do SaaS e todas as posteriores da branch (SQL real de produção).
 * 4. Prova: retrato idêntico (colunas antigas), toda loja com organizationId NULL, tabelas novas
 *    vazias, CHECKs/gatilhos presentes e drift ZERO contra prisma/schema.prisma.
 *
 * Recusa qualquer host que não seja loopback (nunca toca Production), banco fora do padrão
 * `saas_*`, e banco que já tenha QUALQUER tabela de usuário antes do reset (nunca apaga um banco
 * populado — ex.: um banco real exposto em loopback por túnel).
 * Com `SAAS_LABORATORIO_ID`, grava ao final a marca do laboratório no próprio banco
 * (`COMMENT ON DATABASE … IS 'omni-saas-laboratorio:<ID>'`), conferida pelo app em
 * lib/saas/cadastro/laboratorio.ts antes de aceitar cadastro em modo laboratório.
 * Uso: SAAS_TEST_DATABASE_URL=postgresql://user@127.0.0.1:55473/saas_pg node scripts/saas/prepare-pg.mjs
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const url = (process.env.SAAS_TEST_DATABASE_URL ?? "").trim()
if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina SAAS_TEST_DATABASE_URL (PostgreSQL descartável).")
const host = new URL(url).hostname.toLowerCase()
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
const nomeBanco = decodeURIComponent(new URL(url).pathname.slice(1))
if (!/^saas_[a-z0-9_]{1,50}$/.test(nomeBanco)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente banco saas_* descartável.")
const laboratorioId = (process.env.SAAS_LABORATORIO_ID ?? "").trim()
if (laboratorioId && !/^[a-z0-9][a-z0-9-]{15,63}$/.test(laboratorioId)) throw new Error("BLOQUEIO_EXPLICITO_PG: SAAS_LABORATORIO_ID inválido.")

export const SAAS_MIGRATION = "20261124120000_saas_fundacao_comercial"
export const SAAS_001B_MIGRATION = "20261213120000_saas_cadastro_self_service"
export const TABELAS_001B = ["signup_requests", "password_reset_tokens", "saas_rate_limits"]
export const TABELAS_NOVAS = ["organizations", "organization_members", "subscriptions", "subscription_history", "trial_grants", "notification_outbox", "platform_audit_logs", ...TABELAS_001B]
export const SAAS_003_MIGRATION = "20261214120000_saas_billing_asaas"
export const TABELAS_003 = ["billing_charges", "billing_events", "billing_operations"]
export const SAAS_004B_MIGRATION = "20261216120000_saas_platform_rbac_d12"
export const TABELAS_004B = ["platform_operator_roles"]
export const SAAS_005_MIGRATION = "20261217120000_saas_comunicacao_regua_005"
export const TABELAS_005 = ["communication_preferences", "communication_preference_logs", "internal_notification_states"]
/** 16 CHECKs do 001A + 9 do 001B (signup_requests 6, password_reset_tokens 1, saas_rate_limits 1, organizations 1). */
const CHECKS_BASE = 25
/** SAAS-003: 4 CHECKs novos em subscriptions; nas tabelas novas, 7 + 4 + 4 CHECKs e 4 gatilhos. */
const CHECKS_003_SUBSCRIPTIONS = 4
const CHECKS_003_TABELAS = 15
const GATILHOS_003 = 4
/** SAAS-004B: 5 CHECKs novos em subscriptions + 2 CHECKs em platform_operator_roles. */
const CHECKS_004B_SUBSCRIPTIONS = 5
const CHECKS_004B_TABELA = 2
/** SAAS-005: 1 CHECK novo em notification_outbox + 8 CHECKs e 2 gatilhos nas 3 tabelas novas. */
const CHECKS_005_OUTBOX = 1
const CHECKS_005_TABELAS = 8
const GATILHOS_005 = 2
const TABELAS_LEGADAS = ["stores", "store_settings", "admin_users", "admin_user_stores", "estoque_produtos"]

const baseRef = process.env.SAAS_BASE_REF || process.env.APARELHOS_BASE_REF || "origin/main"
const MIG_DIR = "prisma/migrations"
const isMigration = (name) => /^\d/.test(name) && existsSync(join(MIG_DIR, name, "migration.sql"))
const npx = process.platform === "win32" ? "npx.cmd" : "npx"
const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url }
const prisma = (args) => execFileSync(npx, ["prisma", ...args], { env, stdio: ["ignore", "pipe", "inherit"], shell: process.platform === "win32" }).toString()

const dir = mkdtempSync(join(tmpdir(), "saas-pg-"))
const { PrismaClient } = await import("../../generated/prisma/index.js")
const db = new PrismaClient({ datasourceUrl: url })
const execSql = (nome, sql) => {
  writeFileSync(join(dir, nome), sql)
  prisma(["db", "execute", "--url", url, "--file", join(dir, nome)])
}

async function retrato() {
  const out = {}
  for (const t of TABELAS_LEGADAS) {
    // Só as colunas que já existiam: a coluna nova sai do hash.
    const [r] = await db.$queryRawUnsafe(
      `SELECT count(*)::int AS n, coalesce(md5(string_agg((to_jsonb(t) - 'organizationId')::text, '|' ORDER BY t.id)), '') AS h FROM "${t}" t`,
    )
    out[t] = r
  }
  return out
}

try {
  if (!isMigration(SAAS_MIGRATION)) throw new Error(`MIGRATION_AUSENTE: ${SAAS_MIGRATION} não está na branch.`)
  // Identidade lida DO SERVIDOR e banco vazio ANTES de qualquer DDL.
  const [ident] = await db.$queryRawUnsafe(
    `SELECT current_database() AS banco, (SELECT count(*)::int FROM pg_catalog.pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')) AS tabelas`)
  if (ident?.banco !== nomeBanco) throw new Error("BLOQUEIO_EXPLICITO_PG: identidade do banco diverge da URL.")
  if (ident.tabelas !== 0) throw new Error("BLOQUEIO_EXPLICITO_PG: o banco precisa estar VAZIO (nunca reseta banco populado).")
  const introducao = execFileSync("git", ["log", baseRef, "--diff-filter=A", "--format=%H", "-1", "--", `${MIG_DIR}/${SAAS_MIGRATION}/migration.sql`]).toString().trim()
  const baselineRef = introducao ? `${introducao}^` : baseRef
  writeFileSync(join(dir, "base.prisma"), execFileSync("git", ["show", `${baselineRef}:prisma/schema.prisma`]).toString())
  execSql("reset.sql", "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;")
  execSql("baseline.sql", prisma(["migrate", "diff", "--from-empty", "--to-schema-datamodel", join(dir, "base.prisma"), "--script"]))
  console.log(`BASELINE_OK (${baselineRef === baseRef ? baseRef : `${baseRef} antes de ${SAAS_MIGRATION}`})`)

  // Dados representativos dos clientes atuais (sintéticos; nenhum dado real).
  execSql("seed-legado.sql", `
    INSERT INTO stores (id, name, cnpj, "moduleAccess", "updatedAt") VALUES
      ('loja-1', 'Loja Legada Um (sintética)', '00.000.000/0001-01', NULL, now()),
      ('loja-2', 'Loja Legada Dois (sintética)', '00.000.000/0001-02', NULL, now()),
      ('cliente-00000000-0000-4000-8000-000000000001', 'Piloto Sintético', '', '{"version":1,"modules":["home","pdv","sales","cash","catalog","stock","reports","settings"]}', now());
    INSERT INTO store_settings (id, "storeId", "updatedAt") VALUES ('ss-1', 'loja-1', now()), ('ss-2', 'loja-2', now()), ('ss-p', 'cliente-00000000-0000-4000-8000-000000000001', now());
    INSERT INTO admin_users (id, name, email, password, role, "lojaId", "accessScope", "updatedAt") VALUES
      ('legado-owner', 'Dono Legado', 'owner@legado.invalid', '$2a$10$sinteticosinteticosintuOq1Xy9mE0o0y3f6l1Yl2m3n4o5p6q', 'ADMIN', NULL, NULL, now()),
      ('legado-caixa', 'Caixa Loja 1', 'caixa@legado.invalid', '$2a$10$sinteticosinteticosintuOq1Xy9mE0o0y3f6l1Yl2m3n4o5p6q', 'CAIXA', 'loja-1', 'STORE', now()),
      ('piloto-admin', 'Admin Piloto', 'admin@piloto.invalid', '$2a$10$sinteticosinteticosintuOq1Xy9mE0o0y3f6l1Yl2m3n4o5p6q', 'ADMIN', 'cliente-00000000-0000-4000-8000-000000000001', 'STORE', now());
    INSERT INTO admin_user_stores (id, "adminUserId", "storeId") VALUES
      ('aus-1', 'legado-caixa', 'loja-1'), ('aus-2', 'legado-caixa', 'loja-2'), ('aus-3', 'piloto-admin', 'cliente-00000000-0000-4000-8000-000000000001');
    INSERT INTO estoque_produtos (id, "storeId", name, "updatedAt") VALUES
      ('prod-l1', 'loja-1', 'Capa sintética', now()), ('prod-l2', 'loja-2', 'Película sintética', now()),
      ('prod-p1', 'cliente-00000000-0000-4000-8000-000000000001', 'Pão sintético', now());
  `)
  const antes = await retrato()

  const noBaseline = new Set(execFileSync("git", ["ls-tree", "--name-only", `${baselineRef}:${MIG_DIR}`]).toString().split("\n").map((l) => l.trim()).filter(Boolean))
  const aplicar = readdirSync(MIG_DIR).filter((n) => isMigration(n) && !noBaseline.has(n)).sort()
  if (!aplicar.includes(SAAS_MIGRATION)) throw new Error(`BASELINE_INVALIDO: ${SAAS_MIGRATION} já estava no baseline.`)
  // O baseline vem só do datamodel: funções SQL de migrations JÁ no baseline não existem. A P03 (pendente
  // quando a base é a branch da 001B) chama as travas de identificação criadas pela P02 — sem elas,
  // todo INSERT em estoque_produtos falha (42883). Recria só essas funções, copiadas da própria P02.
  const P02 = "20261115120000_vestuario_p02_grades_catalogo"
  if (aplicar.includes("20261116090000_identificadores_etiquetas_p03") && noBaseline.has(P02)) {
    const fonte = readFileSync(join(MIG_DIR, P02, "migration.sql"), "utf8")
    const funcoes = fonte.match(/CREATE OR REPLACE FUNCTION "vestuario_ident_lock(?:_shared)?"\(p_store TEXT\)[\s\S]*?\$fn\$;/g) ?? []
    if (funcoes.length !== 2) throw new Error("BASELINE_INVALIDO: travas de identificação da P02 não encontradas.")
    execSql("deps-p02.sql", funcoes.join("\n"))
    console.log("DEPENDENCIAS_SQL_OK (travas de identificação da P02)")
  }
  for (const name of aplicar) {
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, name, "migration.sql")])
    console.log(`MIGRATION_OK ${name}`)
  }

  const depois = await retrato()
  if (JSON.stringify(antes) !== JSON.stringify(depois)) {
    console.error(JSON.stringify({ antes, depois }, null, 2))
    throw new Error("DADOS_LEGADOS_ALTERADOS")
  }
  const [{ comOrg }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS "comOrg" FROM stores WHERE "organizationId" IS NOT NULL`)
  if (comOrg !== 0) throw new Error("LOJA_LEGADA_VINCULADA")
  for (const t of TABELAS_NOVAS) {
    const [{ n }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t}"`)
    if (n !== 0) throw new Error(`TABELA_NOVA_NAO_VAZIA ${t}`)
  }
  const [{ checks, gatilhos }] = await db.$queryRawUnsafe(`
    SELECT (SELECT count(*)::int FROM pg_constraint WHERE contype = 'c' AND conrelid::regclass::text = ANY($1)) AS checks,
           (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text = ANY($1)) AS gatilhos`,
    TABELAS_NOVAS)
  const aplica003 = aplicar.includes(SAAS_003_MIGRATION)
  const aplica004B = aplicar.includes(SAAS_004B_MIGRATION)
  const aplica005 = aplicar.includes(SAAS_005_MIGRATION)
  const CHECKS_ESPERADOS = CHECKS_BASE + (aplica003 ? CHECKS_003_SUBSCRIPTIONS : 0) + (aplica004B ? CHECKS_004B_SUBSCRIPTIONS : 0) + (aplica005 ? CHECKS_005_OUTBOX : 0)
  if (checks !== CHECKS_ESPERADOS || gatilhos !== 4) throw new Error(`INTEGRIDADE_AUSENTE checks=${checks} gatilhos=${gatilhos}`)
  if (aplica005) {
    for (const t of TABELAS_005) {
      const [{ n }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t}"`)
      if (n !== 0) throw new Error(`TABELA_NOVA_NAO_VAZIA ${t}`)
    }
    const [i5] = await db.$queryRawUnsafe(`
      SELECT (SELECT count(*)::int FROM pg_constraint WHERE contype = 'c' AND conrelid::regclass::text = ANY($1)) AS checks,
             (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text = ANY($1)) AS gatilhos`,
      TABELAS_005)
    if (i5.checks !== CHECKS_005_TABELAS || i5.gatilhos !== GATILHOS_005) throw new Error(`INTEGRIDADE_005_AUSENTE checks=${i5.checks} gatilhos=${i5.gatilhos}`)
    console.log(`INTEGRIDADE_005_OK checks=${i5.checks} gatilhos=${i5.gatilhos}`)
  }
  if (aplica004B) {
    for (const t of TABELAS_004B) {
      const [{ n }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t}"`)
      if (n !== 0) throw new Error(`TABELA_NOVA_NAO_VAZIA ${t}`)
    }
    const [i4] = await db.$queryRawUnsafe(`
      SELECT (SELECT count(*)::int FROM pg_constraint WHERE contype = 'c' AND conrelid::regclass::text = ANY($1)) AS checks`,
      TABELAS_004B)
    if (i4.checks !== CHECKS_004B_TABELA) throw new Error(`INTEGRIDADE_004B_AUSENTE checks=${i4.checks}`)
    console.log(`INTEGRIDADE_004B_OK checks=${i4.checks}`)
  }
  if (aplica003) {
    for (const t of TABELAS_003) {
      const [{ n }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t}"`)
      if (n !== 0) throw new Error(`TABELA_NOVA_NAO_VAZIA ${t}`)
    }
    const [i3] = await db.$queryRawUnsafe(`
      SELECT (SELECT count(*)::int FROM pg_constraint WHERE contype = 'c' AND conrelid::regclass::text = ANY($1)) AS checks,
             (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text = ANY($1)) AS gatilhos`,
      TABELAS_003)
    if (i3.checks !== CHECKS_003_TABELAS || i3.gatilhos !== GATILHOS_003) throw new Error(`INTEGRIDADE_003_AUSENTE checks=${i3.checks} gatilhos=${i3.gatilhos}`)
    console.log(`INTEGRIDADE_003_OK checks=${i3.checks} gatilhos=${i3.gatilhos}`)
  }

  const semDrift = (etapa) => {
    const drift = prisma(["migrate", "diff", "--from-url", url, "--to-schema-datamodel", "prisma/schema.prisma", "--script"])
    if (drift.split("\n").some((l) => l.trim() && !l.trim().startsWith("--"))) {
      console.error(drift)
      throw new Error(`DRIFT (${etapa}): banco migrado difere do schema da branch.`)
    }
  }
  semDrift("migrations")

  // OMNI-SAAS-001B: rollback REAL (down.sql) com as tabelas novas vazias → re-aplica → drift zero.
  if (aplicar.includes(SAAS_001B_MIGRATION)) {
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, SAAS_001B_MIGRATION, "down.sql")])
    const [{ restantes, coluna }] = await db.$queryRawUnsafe(
      `SELECT (SELECT count(*)::int FROM unnest($1::text[]) t WHERE to_regclass('public.' || t) IS NOT NULL) AS restantes,
              (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'organizations' AND column_name = 'origemCadastroId') AS coluna`,
      TABELAS_001B)
    if (restantes !== 0 || coluna !== 0) throw new Error(`ROLLBACK_001B_INCOMPLETO tabelas=${restantes} coluna=${coluna}`)
    if (JSON.stringify(await retrato()) !== JSON.stringify(antes)) throw new Error("ROLLBACK_001B_ALTEROU_LEGADO")
    console.log("ROLLBACK_001B_OK")
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, SAAS_001B_MIGRATION, "migration.sql")])
    semDrift("reaplicacao 001B")
    console.log("REAPLICACAO_001B_OK")
  }
  // OMNI-SAAS-003: rollback REAL (down.sql) → re-aplica → drift zero. Roda por último (depende do 001A).
  if (aplicar.includes(SAAS_003_MIGRATION)) {
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, SAAS_003_MIGRATION, "down.sql")])
    const [{ restantes, colunas }] = await db.$queryRawUnsafe(
      `SELECT (SELECT count(*)::int FROM unnest($1::text[]) t WHERE to_regclass('public.' || t) IS NOT NULL) AS restantes,
              (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'subscriptions'
                 AND column_name IN ('provedorAmbiente', 'metodoPagamento', 'statusAntesSuspensao', 'geracaoCobranca', 'ultimaConciliacaoEm')) AS colunas`,
      TABELAS_003)
    if (restantes !== 0 || colunas !== 0) throw new Error(`ROLLBACK_003_INCOMPLETO tabelas=${restantes} colunas=${colunas}`)
    if (JSON.stringify(await retrato()) !== JSON.stringify(antes)) throw new Error("ROLLBACK_003_ALTEROU_LEGADO")
    console.log("ROLLBACK_003_OK")
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, SAAS_003_MIGRATION, "migration.sql")])
    semDrift("reaplicacao 003")
    console.log("REAPLICACAO_003_OK")
  }
  // OMNI-SAAS-004B: rollback REAL (down.sql) → re-aplica → drift zero.
  if (aplicar.includes(SAAS_004B_MIGRATION)) {
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, SAAS_004B_MIGRATION, "down.sql")])
    const [{ restantes, colunas }] = await db.$queryRawUnsafe(
      `SELECT (SELECT count(*)::int FROM unnest($1::text[]) t WHERE to_regclass('public.' || t) IS NOT NULL) AS restantes,
              (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'subscriptions'
                 AND column_name IN ('precoPersonalizadoPorLojaCentavos', 'descontoTipo', 'descontoValor', 'descontoEscopo', 'descontoValidoAte', 'descontoMotivo')) AS colunas`,
      TABELAS_004B)
    if (restantes !== 0 || colunas !== 0) throw new Error(`ROLLBACK_004B_INCOMPLETO tabelas=${restantes} colunas=${colunas}`)
    if (JSON.stringify(await retrato()) !== JSON.stringify(antes)) throw new Error("ROLLBACK_004B_ALTEROU_LEGADO")
    console.log("ROLLBACK_004B_OK")
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, SAAS_004B_MIGRATION, "migration.sql")])
    semDrift("reaplicacao 004B")
    console.log("REAPLICACAO_004B_OK")
  }
  // OMNI-SAAS-005: rollback REAL (down.sql) → re-aplica → drift zero.
  if (aplicar.includes(SAAS_005_MIGRATION)) {
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, SAAS_005_MIGRATION, "down.sql")])
    const [{ restantes, colunas }] = await db.$queryRawUnsafe(
      `SELECT (SELECT count(*)::int FROM unnest($1::text[]) t WHERE to_regclass('public.' || t) IS NOT NULL) AS restantes,
              (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'notification_outbox'
                 AND column_name IN ('suprimidoMotivo', 'origemNotificacaoId')) AS colunas`,
      TABELAS_005)
    if (restantes !== 0 || colunas !== 0) throw new Error(`ROLLBACK_005_INCOMPLETO tabelas=${restantes} colunas=${colunas}`)
    if (JSON.stringify(await retrato()) !== JSON.stringify(antes)) throw new Error("ROLLBACK_005_ALTEROU_LEGADO")
    console.log("ROLLBACK_005_OK")
    prisma(["db", "execute", "--url", url, "--file", join(MIG_DIR, SAAS_005_MIGRATION, "migration.sql")])
    semDrift("reaplicacao 005")
    console.log("REAPLICACAO_005_OK")
  }
  if (laboratorioId) {
    // Nome e ID já validados por regex (sem aspas possíveis).
    execSql("marca-laboratorio.sql", `COMMENT ON DATABASE "${nomeBanco}" IS 'omni-saas-laboratorio:${laboratorioId}';`)
    console.log("MARCA_LABORATORIO_OK")
  }
  console.log(`LEGADO_PRESERVADO ${JSON.stringify(depois)}`)
  console.log(`INTEGRIDADE_OK checks=${checks} gatilhos=${gatilhos}`)
  console.log("DRIFT_ZERO")
} finally {
  await db.$disconnect()
  rmSync(dir, { recursive: true, force: true })
}
