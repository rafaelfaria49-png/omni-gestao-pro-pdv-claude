#!/usr/bin/env node
/**
 * OMNI-COMMERCIAL-ENTERPRISE — E2E autenticado, visual e operacional, isolado.
 *
 * App real (build de produção, `next start`) + PostgreSQL DESCARTÁVEL local preparado com
 * baseline + TODAS as migrations da branch (inclusive 20261129120000 e 20261130120000) e drift zero
 * (`scripts/aparelhos/prepare-pg.mjs` = replay equivalente ao `migrate deploy` num banco novo),
 * login NextAuth real e usuários/lojas sintéticos com senha aleatória por execução. As capacidades
 * comerciais são ATIVADAS pelos specs, no banco descartável, pela API real de configurações
 * (a mesma do cartão "Ramo e recursos") — nunca por seed de flag e nunca em produção.
 *
 * Uso:
 *   COMERCIAL_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55494/comercial_e2e \
 *     node scripts/comercial/run-comercial-e2e.mjs [--build] [--serve-only] [-- <args do playwright>]
 *   --build       roda `npm run build` (NODE_OPTIONS heap 6144) antes (senão exige .next existente)
 *   --serve-only  prepara banco + sobe o app e fica de pé (desenvolvimento dos specs); o arquivo
 *                 COMERCIAL_E2E_ENV_FILE recebe as variáveis para rodar o playwright à mão.
 */
import { localFixtureDatasource } from "../../lib/db/datasource-policy.mjs"
import { spawn, spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import net from "node:net"
import path from "node:path"
import bcrypt from "bcryptjs"

const argv = process.argv.slice(2)
const flags = new Set(argv.filter((a) => a === "--build" || a === "--serve-only" || a === "--reuse-db"))
const pwArgs = argv.includes("--") ? argv.slice(argv.indexOf("--") + 1) : argv.filter((a) => !a.startsWith("--build") && a !== "--serve-only" && a !== "--reuse-db")

// ── Preflight: recusa qualquer coisa que não seja banco descartável loopback ──────────────
const database = (process.env.COMERCIAL_TEST_DATABASE_URL ?? "").trim()
if (!database) throw new Error("BLOQUEIO_EXPLICITO_PG: defina COMERCIAL_TEST_DATABASE_URL (PostgreSQL descartável local).")
localFixtureDatasource(database)
const dbUrl = new URL(database)
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(dbUrl.hostname) || !dbUrl.pathname.includes("comercial_e2e")) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: somente banco loopback cujo nome contém comercial_e2e.")
}
for (const key of ["DATABASE_URL", "DIRECT_URL"]) {
  const v = (process.env[key] ?? "").trim()
  if (v && v !== database) console.warn(`[comercial-e2e] ${key} do ambiente ignorado (substituído pelo banco descartável).`)
}

async function freePort(preferred) {
  for (let p = Number(preferred); p < Number(preferred) + 50; p++) {
    const ok = await new Promise((resolve) => {
      const s = net.createServer()
      s.once("error", () => resolve(false))
      s.once("listening", () => s.close(() => resolve(true)))
      s.listen(p, "127.0.0.1")
    })
    if (ok) return String(p)
  }
  throw new Error("COMERCIAL_E2E_NO_FREE_PORT")
}
const PORT = await freePort(process.env.COMERCIAL_E2E_PORT || "3194")
const ORIGIN = `http://127.0.0.1:${PORT}`
const evidence = path.join(process.cwd(), "test-results/comercial-e2e")
const isolatedEnv = { ...process.env, DATABASE_URL: database, DIRECT_URL: database, APARELHOS_TEST_DATABASE_URL: database }

function run(cmd, args, env = isolatedEnv, shell = false) {
  const r = spawnSync(cmd, args, { env, stdio: "inherit", shell })
  if (r.error || r.status !== 0) throw new Error(`COMERCIAL_E2E_STEP_FAILED: ${args.slice(0, 2).join(" ")}`)
}

// 1. Build de produção (opcional) — um por vez, heap alto.
if (flags.has("--build")) {
  run("npm", ["run", "build"], { ...isolatedEnv, NODE_OPTIONS: "--max-old-space-size=6144", VERCEL_ENV: "development", MIGRATION_AUTHORITY_ENABLED: "false" }, process.platform === "win32")
}
if (!existsSync(path.join(process.cwd(), ".next/BUILD_ID"))) throw new Error("COMERCIAL_E2E_BUILD_AUSENTE: rode com --build ou `npm run build` antes.")

// 2. Banco: reset + baseline + todas as migrations + drift zero (recusa host não-loopback).
// --reuse-db (só desenvolvimento dos specs): mantém o banco descartável anterior e apenas renova as senhas.
if (!flags.has("--reuse-db")) run(process.execPath, ["scripts/aparelhos/prepare-pg.mjs"])

// 3. Massa sintética base (lojas, usuários, cliente). Nenhuma flag comercial é semeada.
const { PrismaClient, Prisma } = await import("../../generated/prisma/index.js")
const db = new PrismaClient({ datasourceUrl: database })
const secret = () => randomBytes(18).toString("base64url")
const passwords = { dono: secret(), gerente: secret(), vendedor: secret(), caixa: secret() }
// moduleAccess SQL NULL = loja legada com TODOS os módulos (inclui Operações V4/Financeiro), como nos demais E2E isolados.
const moduleAccess = Prisma.DbNull
export const STORE = "e2e-com-loja"
const STORE_OFF = "e2e-com-sem-recursos"
try {
  const [row] = await db.$queryRawUnsafe("SELECT current_database() AS db, inet_server_addr()::text AS addr")
  if (!String(row.db).includes("comercial_e2e")) throw new Error("COMERCIAL_E2E_DATABASE_IDENTITY_MISMATCH")
  if (flags.has("--reuse-db")) {
    for (const [k, v] of Object.entries(passwords)) await db.adminUser.updateMany({ where: { email: `${k}@e2e-comercial.invalid` }, data: { password: await bcrypt.hash(v, 10) } })
  } else {
  if ((await db.store.count()) !== 0 || (await db.adminUser.count()) !== 0) throw new Error("COMERCIAL_E2E_DATABASE_MUST_BE_EMPTY")
  await db.store.createMany({ data: [
    { id: STORE, name: "Loja Comercial E2E", profile: "ASSISTENCIA", moduleAccess, cnpj: "00.000.000/0001-91", phone: "(11) 4000-0000", codigoNumeracaoVenda: "E2EC" },
    { id: STORE_OFF, name: "Loja Sem Recursos E2E", profile: "ASSISTENCIA", moduleAccess, cnpj: "00.000.000/0002-72", phone: "(11) 4000-0001", codigoNumeracaoVenda: "E2ES" },
  ] })
  // Só ramo + layout; as capacidades comerciais entram pelos specs via API real de configurações.
  await db.storeSettings.create({ data: { storeId: STORE, printerConfig: { pdvMainLayout: "classic", capabilities: { version: 1, business: { primaryBranch: "assistencia" } } } } })
  await db.storeSettings.create({ data: { storeId: STORE_OFF, printerConfig: { pdvMainLayout: "classic", capabilities: { version: 1, business: { primaryBranch: "assistencia" } } } } })
  await db.cliente.createMany({ data: [
    { id: "e2e-com-cliente", storeId: STORE, name: "Cliente Comercial E2E", document: "52998224725", documentKey: "52998224725", phone: "11999990000" },
    { id: "e2e-com-cliente2", storeId: STORE, name: "Cliente Troca E2E", document: "11144477735", documentKey: "11144477735", phone: "11999990001" },
  ] })
  await db.produto.createMany({ data: [
    { id: "e2e-com-capa", storeId: STORE, name: "Capa Comercial E2E", sku: "E2E-CAPA", price: 40, precoCusto: 10, stock: 20, category: "Acessórios" },
    { id: "e2e-com-brinde", storeId: STORE, name: "Película Brinde E2E", sku: "E2E-BRINDE", price: 25, precoCusto: 4, stock: 20, category: "Acessórios" },
    { id: "e2e-com-peca", storeId: STORE, name: "Bateria Peça E2E", sku: "E2E-PECA", price: 120, precoCusto: 35, stock: 10, category: "Peças" },
  ] })
  const user = async (email, name, password, role) => db.adminUser.create({ data: {
    email, name, role, lojaId: STORE, accessScope: "STORE", password: await bcrypt.hash(password, 10),
    adminUserStores: { create: [{ storeId: STORE }, { storeId: STORE_OFF }] },
  } })
  await user("dono@e2e-comercial.invalid", "Dono Sintético", passwords.dono, "ADMIN")
  await user("gerente@e2e-comercial.invalid", "Gerente Sintético", passwords.gerente, "GERENTE")
  await user("vendedor@e2e-comercial.invalid", "Vendedor Sintético", passwords.vendedor, "VENDEDOR")
  await user("caixa@e2e-comercial.invalid", "Caixa Sintético", passwords.caixa, "CAIXA")
  }
} finally { await db.$disconnect() }

// 4. App real.
await mkdir(evidence, { recursive: true })
const appEnv = {
  ...isolatedEnv, NODE_ENV: "production", PORT, HOSTNAME: "127.0.0.1",
  AUTH_SECRET: secret(), AUTH_TRUST_HOST: "true", NEXTAUTH_URL: ORIGIN, AUTH_URL: ORIGIN, NEXT_TELEMETRY_DISABLED: "1",
  VERCEL_ENV: "development", MIGRATION_AUTHORITY_ENABLED: "false",
}
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", PORT], { env: appEnv, stdio: ["ignore", "inherit", "inherit"] })
const pwEnv = {
  ...isolatedEnv, COMERCIAL_E2E_BASE_URL: ORIGIN, COMERCIAL_E2E_DATABASE_URL: database,
  COMERCIAL_E2E_PW_DONO: passwords.dono, COMERCIAL_E2E_PW_GERENTE: passwords.gerente,
  COMERCIAL_E2E_PW_VENDEDOR: passwords.vendedor, COMERCIAL_E2E_PW_CAIXA: passwords.caixa,
}
let status = "FAIL"
try {
  const deadline = Date.now() + 120_000
  for (;;) {
    try { if ((await fetch(`${ORIGIN}/login`)).ok) break } catch { /* subindo */ }
    if (Date.now() > deadline || server.exitCode !== null) throw new Error("COMERCIAL_E2E_SERVER_NOT_READY")
    await new Promise((r) => setTimeout(r, 1000))
  }
  if (flags.has("--serve-only")) {
    const envFile = process.env.COMERCIAL_E2E_ENV_FILE
    if (!envFile) throw new Error("COMERCIAL_E2E_ENV_FILE obrigatório com --serve-only")
    const keys = Object.keys(pwEnv).filter((k) => k.startsWith("COMERCIAL_E2E_") || k === "DATABASE_URL" || k === "DIRECT_URL" || k === "APARELHOS_TEST_DATABASE_URL")
    await writeFile(envFile, keys.map((k) => `${k}=${pwEnv[k]}`).join("\n") + "\n")
    console.log(`SERVE_ONLY_READY ${ORIGIN}`)
    await new Promise((resolve) => server.once("exit", resolve))
  } else {
    run(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "--config", "e2e/comercial.playwright.config.ts", ...pwArgs], pwEnv)
    status = "PASS"
  }
} finally {
  server.kill("SIGTERM")
  let redactions = 0
  for (const name of await readdir(evidence, { recursive: true }).catch(() => [])) {
    if (!/\.(json|md|txt|log)$/.test(name)) continue
    const file = path.join(evidence, name)
    const text = await readFile(file, "utf8")
    let clean = text
    for (const v of Object.values(passwords)) clean = clean.split(v).join("[REDACTED]")
    if (clean !== text) { redactions += 1; await writeFile(file, clean) }
  }
  await writeFile(path.join(evidence, "isolation.json"), JSON.stringify({
    status, credentialRedactions: redactions, app: `next start (build de produção) em ${ORIGIN}`,
    database: "PostgreSQL descartável loopback (baseline + todas as migrations da branch + drift zero)",
    auth: "NextAuth Credentials real; usuários sintéticos com senha aleatória por execução",
    capabilities: "ativadas pelos specs via PUT /api/stores/:id/settings no banco descartável",
    productionWrites: 0,
  }, null, 2) + "\n")
}
