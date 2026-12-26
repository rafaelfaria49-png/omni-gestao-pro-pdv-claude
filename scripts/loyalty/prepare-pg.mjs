#!/usr/bin/env node
/**
 * OMNI LOYALTY · GOAL 003 · C1 — prepara um PostgreSQL DESCARTÁVEL e prova a migration do Clube.
 *
 * 1. Recusa tudo que não seja loopback + banco `loyalty_*` (nunca toca Production, staging ou RafaCell).
 * 2. Baseline = schema da BASE (`LOYALTY_BASE_REF`, padrão: merge-base com origin/main), via
 *    `prisma migrate diff --from-empty` — o schema atual da main, como em produção antes do Clube.
 * 3. Massa representativa nas tabelas EXISTENTES (lojas e clientes sintéticos `qa-loy-*`) e retrato
 *    de contagem de TODAS as tabelas antes da migration.
 * 4. Aplica `20261214090000_omni_loyalty_foundation/migration.sql` exatamente como em produção.
 * 5. Confere: drift ZERO contra `prisma/schema.prisma` da branch; nenhuma tabela pré-existente mudou de
 *    contagem; todas as tabelas `loyalty_*` nascem VAZIAS (nenhum programa criado para loja existente).
 * 6. `--down-up`: aplica `down.sql`, confere que só as tabelas do Clube sumiram e reaplica a migration.
 *
 * Uso: LOYALTY_TEST_DATABASE_URL=postgresql://user@127.0.0.1:55493/loyalty_c1 node scripts/loyalty/prepare-pg.mjs [--down-up]
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const PRE_MIGRATIONS = [
  "20261213100000_stock_variant_scope_key",
  "20261213103000_omni_stock_position_foundation",
  "20261213113000_omni_stock_atomic_holds",
]
const MIGRATIONS = [
  "20261214090000_omni_loyalty_foundation",
  "20261216090000_omni_loyalty_portal_and_offers",
]
const url = (process.env.LOYALTY_TEST_DATABASE_URL ?? "").trim()
if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina LOYALTY_TEST_DATABASE_URL (PostgreSQL local descartável).")
const parsed = new URL(url)
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname.toLowerCase())) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
if (!/^loyalty_[a-z0-9_]+$/.test(parsed.pathname.slice(1))) throw new Error("BLOQUEIO_EXPLICITO_PG: o banco precisa se chamar loyalty_* (descartável).")

const npx = process.platform === "win32" ? "npx.cmd" : "npx"
const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url }
const prisma = (args) => execFileSync(npx, ["prisma", ...args], { env, stdio: ["ignore", "pipe", "inherit"], shell: process.platform === "win32" }).toString()
const dir = mkdtempSync(join(tmpdir(), "loyalty-pg-"))
const execSql = (name, sql) => {
  const file = join(dir, name)
  writeFileSync(file, sql)
  prisma(["db", "execute", "--url", url, "--file", file])
}

/** Contagem de linhas de todas as tabelas do schema public, via tabela auxiliar (db execute não devolve linhas). */
function snapshot(tag) {
  execSql(`snap-${tag}.sql`, `
    CREATE TABLE IF NOT EXISTS "_qa_loy_snapshot" (tag text, tabela text, linhas bigint);
    DELETE FROM "_qa_loy_snapshot" WHERE tag = '${tag}';
    DO $$ DECLARE r record; n bigint; BEGIN
      FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_qa_loy_snapshot' LOOP
        EXECUTE format('SELECT count(*) FROM %I', r.tablename) INTO n;
        INSERT INTO "_qa_loy_snapshot" VALUES ('${tag}', r.tablename, n);
      END LOOP;
    END $$;`)
}

function assertSql(name, condition, message) {
  // Falha o script inteiro se a condição for falsa (RAISE dentro do banco).
  execSql(`assert-${name}.sql`, `DO $$ BEGIN IF NOT (${condition}) THEN RAISE EXCEPTION 'ASSERT_FALHOU: ${message}'; END IF; END $$;`)
  console.log(`OK ${name}: ${message}`)
}

try {
  const baseRef = process.env.LOYALTY_BASE_REF || execFileSync("git", ["merge-base", "HEAD", "origin/main"]).toString().trim()
  writeFileSync(join(dir, "base.prisma"), execFileSync("git", ["show", `${baseRef}:prisma/schema.prisma`]))
  execSql("reset.sql", "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;")
  writeFileSync(join(dir, "baseline.sql"), prisma(["migrate", "diff", "--from-empty", "--to-schema-datamodel", join(dir, "base.prisma"), "--script"]))
  prisma(["db", "execute", "--url", url, "--file", join(dir, "baseline.sql")])
  console.log(`BASELINE_OK schema de ${baseRef.slice(0, 12)}`)

  for (const pre of PRE_MIGRATIONS) {
    const preFile = join("prisma", "migrations", pre, "migration.sql")
    if (existsSync(preFile)) {
      prisma(["db", "execute", "--url", url, "--file", preFile])
      console.log(`PRE_MIGRATION_OK ${pre}`)
    }
  }

  // Massa representativa: 2 lojas, clientes com e sem documento, sem nada do Clube.
  execSql("seed.sql", `
    INSERT INTO "stores" ("id","name","updatedAt") VALUES ('qa-loy-loja-a','Loja A (QA)',now()),('qa-loy-loja-b','Loja B (QA)',now());
    INSERT INTO "clientes_importados" ("id","storeId","name","phone") VALUES
      ('qa-loy-cli-a1','qa-loy-loja-a','Cliente A1','11900000001'),
      ('qa-loy-cli-a2','qa-loy-loja-a','Cliente A2',NULL),
      ('qa-loy-cli-b1','qa-loy-loja-b','Cliente B1','11900000003');`)
  snapshot("antes")

  for (const mig of MIGRATIONS) {
    const migrationFile = join("prisma", "migrations", mig, "migration.sql")
    prisma(["db", "execute", "--url", url, "--file", migrationFile])
    console.log(`MIGRATION_OK ${mig}`)
  }
  snapshot("depois")

  const drift = prisma(["migrate", "diff", "--from-url", url, "--to-schema-datamodel", "prisma/schema.prisma", "--script"])
  const statements = drift.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--") && !l.includes("_qa_loy_snapshot"))
  if (statements.length > 0) {
    console.error(drift)
    throw new Error("DRIFT: banco migrado difere do schema da branch.")
  }
  console.log("DRIFT_ZERO")

  assertSql("tabelas_existentes_intactas",
    `NOT EXISTS (SELECT 1 FROM "_qa_loy_snapshot" a JOIN "_qa_loy_snapshot" d ON d.tabela = a.tabela AND d.tag = 'depois' WHERE a.tag = 'antes' AND a.linhas <> d.linhas)`,
    "nenhuma tabela pré-existente mudou de contagem")
  assertSql("clube_vazio",
    `(SELECT count(*) FROM "_qa_loy_snapshot" WHERE tag = 'depois' AND tabela LIKE 'loyalty_%') = 22 AND NOT EXISTS (SELECT 1 FROM "_qa_loy_snapshot" WHERE tag = 'depois' AND tabela LIKE 'loyalty_%' AND linhas > 0)`,
    "22 tabelas do Clube criadas (C1 + C1-B) e todas vazias (nenhum programa ativado)")
  assertSql("gatilhos", `(SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'loyalty_%' AND NOT tgisinternal) = 15`, "15 gatilhos de integridade (incluindo NO TRUNCATE em todas as tabelas append-only)")
  assertSql("rls_clube", `(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'loyalty_%' AND c.relrowsecurity = true) = 22`, "RLS habilitada em todas as 22 tabelas do Clube")
  assertSql("policies_clube", `(SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'loyalty_%' AND policyname = 'omni_runtime_access') = 22`, "Policy RLS estrita omni_runtime_access ativa em todas as 22 tabelas do Clube")
  assertSql("checks", `(SELECT count(*) FROM pg_constraint WHERE conname LIKE 'loyalty_%_chk' AND contype = 'c') >= 48`, "CHECKs do Clube presentes (C1 + C1-B)")

  if (process.argv.includes("--down-up")) {
    for (const mig of [...MIGRATIONS].reverse()) {
      prisma(["db", "execute", "--url", url, "--file", join("prisma", "migrations", mig, "down.sql")])
    }
    snapshot("revertido")
    assertSql("down_so_clube",
      `NOT EXISTS (SELECT 1 FROM "_qa_loy_snapshot" WHERE tag = 'revertido' AND tabela LIKE 'loyalty_%')
       AND NOT EXISTS (SELECT 1 FROM "_qa_loy_snapshot" a LEFT JOIN "_qa_loy_snapshot" r ON r.tabela = a.tabela AND r.tag = 'revertido' WHERE a.tag = 'antes' AND (r.linhas IS NULL OR r.linhas <> a.linhas))`,
      "down.sql removeu só o Clube (C1-B + C1); tabelas existentes e dados intactos")
    for (const mig of MIGRATIONS) {
      prisma(["db", "execute", "--url", url, "--file", join("prisma", "migrations", mig, "migration.sql")])
    }
    console.log("REAPLICADA_OK depois do down.sql")
  }

  execSql("cleanup.sql", `DROP TABLE IF EXISTS "_qa_loy_snapshot";`)
  console.log("PREPARO_LOYALTY_OK")
} finally {
  rmSync(dir, { recursive: true, force: true })
}
