#!/usr/bin/env node
/**
 * MARKETPLACE-MELI-AWS-QA-FULL-SETUP-004 — banco de homologação SINTÉTICO no loopback do host QA (EC2).
 *
 * Reproduz o alvo hospedado: schema da base (`QA_BASE_REF`, default origin/main) + `_prisma_migrations` com as
 * migrations da base registradas por `migrate resolve --applied`; as migrations exclusivas da branch (M02) são
 * aplicadas pelo executor oficial `prisma migrate deploy`. Depois: drift zero, papel `meli_qa_app` com a matriz
 * atestada em `qa-datasource.mjs` e dados 100% sintéticos (duas lojas para provar isolamento).
 *
 * Recusa qualquer host fora do loopback. Não imprime senhas: a senha do usuário QA vai para `QA_ADMIN_SECRET_FILE` (0600).
 * Uso (no host, como usuário administrativo, nunca pelo serviço), a partir de um CLONE COMPLETO do commit (com
 * `origin/main` e `npm ci`), não da release instalada (que não tem .git). As URLs ficam num arquivo 0600, nunca na
 * linha de comando:  set -a; . ~/stage/qa-db.env; set +a; node scripts/marketplace/qa-host/provision-db.mjs
 * (qa-db.env define QA_BOOTSTRAP_DATABASE_URL, QA_APP_DATABASE_URL e QA_ADMIN_SECRET_FILE)
 */
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import bcrypt from "bcryptjs"
import { Prisma, PrismaClient } from "../../../generated/prisma/index.js"
import { localFixtureDatasource } from "../../../lib/db/datasource-policy.mjs"
import { marketplaceQaGrants, marketplaceQaOrderReadGrants, marketplaceStoreLockColumn } from "../qa-datasource.mjs"

const bootstrap = process.env.QA_BOOTSTRAP_DATABASE_URL ?? ""
const app = process.env.QA_APP_DATABASE_URL ?? ""
const secretFile = process.env.QA_ADMIN_SECRET_FILE ?? ""
localFixtureDatasource(bootstrap)
localFixtureDatasource(app)
const boot = new URL(bootstrap)
const runtime = new URL(app)
if (boot.hostname !== "127.0.0.1" || runtime.host !== boot.host || runtime.pathname !== boot.pathname ||
    runtime.username !== "meli_qa_app" || boot.username === runtime.username || !secretFile ||
    !/^[A-Za-z0-9]{24,96}$/.test(runtime.password) || runtime.search || boot.search) {
  throw new Error("Use o PostgreSQL do loopback, papel meli_qa_app e senha alfanumérica de 24+ caracteres.")
}

const baseRef = process.env.QA_BASE_REF || "origin/main"
const MIG_DIR = "prisma/migrations"
const isMigration = (name) => /^\d/.test(name) && existsSync(join(MIG_DIR, name, "migration.sql"))
const env = { ...process.env, DATABASE_URL: bootstrap, DIRECT_URL: bootstrap, CHECKPOINT_DISABLE: "1" }
delete env.QA_APP_DATABASE_URL
const prisma = (args, opts = {}) =>
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], { env, stdio: ["ignore", "pipe", "inherit"], ...opts }).toString()

// Falha cedo: o arquivo da senha sintética precisa ser novo (0600) antes de qualquer escrita no banco.
const secretFd = openSync(secretFile, "wx", 0o600)
const db = new PrismaClient({ datasourceUrl: bootstrap })
const dir = mkdtempSync(join(tmpdir(), "meli-qa-db-"))
try {
  const [existing] = await db.$queryRaw`SELECT count(*)::int AS total FROM pg_tables WHERE schemaname = 'public'`
  if (existing.total !== 0) throw new Error("O banco de QA deve estar vazio.")

  // 1. Baseline = schema da base, como num branch schema-only do alvo.
  writeFileSync(join(dir, "base.prisma"), execFileSync("git", ["show", `${baseRef}:prisma/schema.prisma`]))
  writeFileSync(join(dir, "baseline.sql"), prisma(["migrate", "diff", "--from-empty", "--to-schema-datamodel", join(dir, "base.prisma"), "--script"]))
  prisma(["db", "execute", "--schema", "prisma/schema.prisma", "--file", join(dir, "baseline.sql")])
  const base = new Set(execFileSync("git", ["ls-tree", "--name-only", `${baseRef}:${MIG_DIR}`]).toString().split("\n").map((l) => l.trim()).filter(Boolean))
  const all = readdirSync(MIG_DIR).filter(isMigration).sort()
  const pending = all.filter((name) => !base.has(name))
  for (const name of all.filter((n) => base.has(n))) prisma(["migrate", "resolve", "--applied", name])
  console.log(`BASELINE_OK ${baseRef} (${all.length - pending.length} registradas; pendentes: ${pending.join(", ") || "nenhuma"})`)

  // 2. Executor oficial.
  prisma(["migrate", "deploy"])
  console.log("MIGRATE_DEPLOY_OK")
  try {
    prisma(["migrate", "diff", "--from-schema-datasource", "prisma/schema.prisma", "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code"])
  } catch {
    throw new Error("DRIFT: o banco não corresponde ao schema da branch.")
  }
  console.log("DRIFT_ZERO")

  // 3. Papel restrito com a matriz atestada.
  // Pré-checagem: um CREATE ROLE com erro seria registrado com a senha pelo log de erros do PostgreSQL.
  const [role] = await db.$queryRaw`SELECT count(*)::int AS total FROM pg_roles WHERE rolname = 'meli_qa_app'`
  if (role.total !== 0) throw new Error("O papel meli_qa_app já existe no cluster; remova-o antes de provisionar.")
  await db.$executeRawUnsafe(`CREATE ROLE meli_qa_app LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD '${runtime.password}'`)
  await db.$executeRawUnsafe(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`)
  await db.$executeRawUnsafe(`REVOKE CREATE, TEMPORARY ON DATABASE "${decodeURIComponent(boot.pathname.slice(1))}" FROM PUBLIC`)
  await db.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${decodeURIComponent(boot.pathname.slice(1))}" TO meli_qa_app`)
  await db.$executeRawUnsafe("GRANT USAGE ON SCHEMA public TO meli_qa_app")
  for (const [table, grants] of [...marketplaceQaGrants, ...marketplaceQaOrderReadGrants]) {
    await db.$executeRawUnsafe(`GRANT ${grants.join(", ")} ON TABLE public.${table} TO meli_qa_app`)
  }
  await db.$executeRawUnsafe(`GRANT UPDATE ("${marketplaceStoreLockColumn}") ON TABLE public.stores TO meli_qa_app`)
  console.log("ROLE_MATRIX_OK")

  // 4. Dados sintéticos. Nenhum registro vem de Production.
  const stores = [
    { id: "meli-qa-loja", cnpj: "00.000.000/0011-00", name: "Loja sintética Marketplace QA" },
    { id: "meli-qa-outra", cnpj: "00.000.000/0012-82", name: "Outra loja sintética (isolamento)" },
  ]
  await db.store.createMany({ data: stores.map((s) => ({ ...s, moduleAccess: Prisma.DbNull })) })
  const password = randomBytes(18).toString("base64url")
  const hash = await bcrypt.hash(password, 10)
  await db.adminUser.create({ data: {
    email: "gestor@marketplace-qa.invalid", name: "Gestor QA", lojaId: "meli-qa-loja", role: "ADMIN",
    accessScope: "STORE", password: hash, adminUserStores: { create: [{ storeId: "meli-qa-loja" }] },
  } })
  await db.adminUser.create({ data: {
    email: "outra@marketplace-qa.invalid", name: "Gestor outra loja", lojaId: "meli-qa-outra", role: "ADMIN",
    accessScope: "STORE", password: hash, adminUserStores: { create: [{ storeId: "meli-qa-outra" }] },
  } })
  await db.produto.createMany({ data: [
    { id: "qa-tenis-38", storeId: "meli-qa-loja", name: "Tênis 38 sintético", sku: "QA-TEN-38", price: 180, stock: 4 },
    { id: "qa-ean", storeId: "meli-qa-loja", name: "Tênis 40 por EAN", barcode: "7891234567895", price: 180, stock: 2 },
    { id: "qa-pelicula", storeId: "meli-qa-loja", name: "Película sintética", sku: "QA-PEL", price: 15, stock: 40 },
    { id: "qa-camiseta", storeId: "meli-qa-loja", name: "Camiseta sintética com grade", price: 59.9, stock: 6 },
    { id: "qa-outra-pelicula", storeId: "meli-qa-outra", name: "Película de outra loja", sku: "QA-PEL", price: 15, stock: 7 },
  ] })
  const grade = await db.vestuarioGrade.create({ data: { storeId: "meli-qa-loja", nome: "Adulto", nomeKey: "adulto" } })
  const [m, g] = await Promise.all([
    db.vestuarioTamanho.create({ data: { storeId: "meli-qa-loja", gradeId: grade.id, rotulo: "M", rotuloKey: "m", ordem: 1 } }),
    db.vestuarioTamanho.create({ data: { storeId: "meli-qa-loja", gradeId: grade.id, rotulo: "G", rotuloKey: "g", ordem: 2 } }),
  ])
  const azul = await db.vestuarioCor.create({ data: { storeId: "meli-qa-loja", nome: "Azul", nomeKey: "azul" } })
  await db.vestuarioProdutoGrade.create({ data: { storeId: "meli-qa-loja", produtoId: "qa-camiseta", gradeId: grade.id } })
  for (const [size, sku] of [[m, "QA-CAM-AZ-M"], [g, "QA-CAM-AZ-G"]]) {
    await db.vestuarioVariante.create({ data: { storeId: "meli-qa-loja", produtoId: "qa-camiseta", gradeId: grade.id, corId: azul.id, tamanhoId: size.id, sku } })
  }
  writeFileSync(secretFd, `gestor@marketplace-qa.invalid\noutra@marketplace-qa.invalid\n${password}\n`)
  console.log("SYNTHETIC_SEED_OK (2 lojas, 2 usuários, 5 produtos, 2 variantes)")
} finally {
  closeSync(secretFd)
  await db.$disconnect()
  rmSync(dir, { recursive: true, force: true })
}
