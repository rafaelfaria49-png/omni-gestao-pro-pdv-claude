/**
 * OMNI-SAAS-001B — E2E real do cadastro self-service (Playwright + NextAuth real + `next start`).
 *
 * Isolamento: SOMENTE PostgreSQL descartável em loopback, recém-criado e vazio. O preparo usa
 * scripts/saas/prepare-pg.mjs (baseline da main + dados legados sintéticos + migrations 001A/001B
 * + rollback/reaplicação + drift zero). Nenhum .env é lido; nenhum email real sai (modo registro);
 * Turnstile em modo laboratório (token fictício documentado pela Cloudflare).
 *
 * Pré-requisito: `npm run build` já executado nesta worktree.
 * Uso: SAAS_TEST_DATABASE_URL=postgresql://user@localhost:55491/saas_e2e node scripts/saas/run-cadastro-e2e.mjs
 */
import { spawn, spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import bcrypt from "bcryptjs"

const url = (process.env.SAAS_TEST_DATABASE_URL ?? "").trim()
if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina SAAS_TEST_DATABASE_URL (PostgreSQL descartável).")
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(new URL(url).hostname.toLowerCase())) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
if (process.env.VERCEL_ENV === "production") throw new Error("BLOQUEIO_EXPLICITO_PG: nunca em produção.")
for (const name of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  try { await readFile(name); throw new Error("SAAS_E2E_ENV_FILE_FORBIDDEN " + name) } catch (e) { if (e.code !== "ENOENT") throw e }
}

const out = "test-results/saas-cadastro"
await mkdir(out, { recursive: true })
const run = (args, env = process.env) => {
  const r = spawnSync(process.execPath, args, { env, stdio: "inherit" })
  if (r.error || r.status !== 0) throw new Error("SAAS_E2E_STEP_FAILED " + args[0])
}

// 1. Banco precisa estar VAZIO (nada de reaproveitar banco com dados).
const { PrismaClient } = await import("../../generated/prisma/index.js")
const db = new PrismaClient({ datasourceUrl: url })
// Identidade explícita do laboratório: gravada no banco pelo preparador e exigida pelo app.
const laboratorioId = "lab-e2e-" + randomBytes(12).toString("hex")
const segredoLegado = "aA1!" + randomBytes(18).toString("hex")
try {
  const [{ n }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`)
  if (n !== 0) throw new Error("SAAS_E2E_BANCO_NAO_VAZIO")
  run(["scripts/saas/prepare-pg.mjs"], { ...process.env, SAAS_TEST_DATABASE_URL: url, SAAS_LABORATORIO_ID: laboratorioId })
  // 2. Dados sintéticos extras: cliente de OUTRA loja e usuário legado (accessScope null) com senha conhecida.
  await db.cliente.create({ data: { id: "e2e-cliente-loja-2", storeId: "loja-2", name: "Cliente Sintético Loja 2", phone: "11999990002" } })
  await db.adminUser.create({ data: {
    id: "e2e-legado", email: "legado@saas-e2e.invalid", name: "Legado Sintético", role: "ADMIN", lojaId: "loja-1", accessScope: null,
    password: await bcrypt.hash(segredoLegado, 10), adminUserStores: { create: [{ storeId: "loja-1" }] },
  } })
} finally { await db.$disconnect() }

const origin = "http://localhost:3005"
const appSecret = randomBytes(32).toString("base64url")
const webhookToken = "lab-" + randomBytes(24).toString("hex")
const baseEnv = {
  ...process.env, NODE_ENV: "production", DATABASE_URL: url, DIRECT_URL: url, AUTH_SECRET: appSecret, AUTH_TRUST_HOST: "true",
  NEXTAUTH_URL: origin, SAAS_APP_URL: origin, NEXT_TELEMETRY_DISABLED: "1", AUTH_SESSION_REVOCATION: "on",
  SAAS_LABORATORIO_ID: laboratorioId,
  RESEND_API_KEY: "", SAAS_EMAIL_ENVIO: "", TURNSTILE_SECRET_KEY: "", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
}
// Ambiente hospedado é REMOVIDO (não esvaziado): o layout raiz trata `VERCEL_URL` vazio como
// definido e montaria `https://` inválido; a atestação recusa qualquer `VERCEL*` presente.
for (const chave of ["VERCEL", "VERCEL_ENV", "VERCEL_URL"]) delete baseEnv[chave]

async function comServidor(env, fn) {
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "localhost", "-p", "3005"], { env, stdio: ["ignore", "inherit", "inherit"] })
  try {
    const deadline = Date.now() + 120_000
    for (;;) {
      try { if ((await fetch(origin + "/login")).ok) break } catch { /* subindo */ }
      if (Date.now() > deadline || server.exitCode !== null) throw new Error("SAAS_E2E_APP_NOT_READY")
      await new Promise((r) => setTimeout(r, 1000))
    }
    await fn()
  } finally {
    server.kill("SIGTERM")
    await new Promise((r) => setTimeout(r, 1500))
  }
}

const pw = (grep, extra) => run(["node_modules/@playwright/test/cli.js", "test", "--config", "e2e/saas-cadastro.playwright.config.ts", "--grep", grep], {
  ...process.env, SAAS_E2E_BASE_URL: origin, SAAS_TEST_DATABASE_URL: url, SAAS_E2E_AUTH_SECRET: appSecret, SAAS_E2E_SENHA_LEGADO: segredoLegado, SAAS_E2E_WEBHOOK_TOKEN: webhookToken, ...extra,
})

let status = "FAIL"
try {
  // SAAS_E2E_SOMENTE=006a roda só a fase F (iteração local); o CI roda todas.
  if (process.env.SAAS_E2E_SOMENTE !== "006a") {
    // Fase A: cadastro em LABORATÓRIO (flag pública continua OFF).
    await comServidor({ ...baseEnv, SAAS_CADASTRO_LABORATORIO: "on", SAAS_CADASTRO_PUBLICO: "" }, async () => pw("@laboratorio"))
    // Fase B: sem laboratório e com a flag pública ligada — enforcement inativo ⇒ continua indisponível.
    await comServidor({ ...baseEnv, SAAS_CADASTRO_LABORATORIO: "", SAAS_CADASTRO_PUBLICO: "on" }, async () => pw("@indisponivel"))
    // Fase C: laboratório ligado com TODAS as variáveis certas, mas identidade que NÃO bate com a marca
    // gravada no banco (simula um banco real alcançado em loopback) ⇒ indisponível, nada gravado.
    await comServidor({ ...baseEnv, SAAS_CADASTRO_LABORATORIO: "on", SAAS_CADASTRO_PUBLICO: "", SAAS_LABORATORIO_ID: "lab-identidade-divergente-000" }, async () => pw("@atestacao"))
    // Fase D (SAAS-002): enforcement EFETIVO — teste/48 h, vagas, vencimento sem cron, suspensão e loja
    // legada intacta. Cadastro público continua fechado (literal + proxy confiável ausente).
    await comServidor({ ...baseEnv, SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_CADASTRO_LABORATORIO: "", SAAS_CADASTRO_PUBLICO: "on" }, async () => pw("@saas002|@indisponivel"))
    // Fase E (SAAS-003): cobrança em LABORATÓRIO — provedor sintético em memória do servidor, webhook
    // real com token, banco atestado. Nenhuma chamada externa; produção desligada por literal.
    await comServidor({ ...baseEnv, SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_COBRANCA: "on", SAAS_COBRANCA_AMBIENTE: "laboratorio", ASAAS_WEBHOOK_TOKEN: webhookToken, ASAAS_API_KEY: "" }, async () => pw("@saas003"))
  }
  // Fase F (SAAS-006A): a MESMA organização percorre o ciclo comercial completo — cadastro em
  // laboratório + enforcement efetivo + cobrança sintética, no mesmo servidor. Nada sai da máquina.
  if (!process.env.SAAS_E2E_SOMENTE || process.env.SAAS_E2E_SOMENTE === "006a") {
    await comServidor({ ...baseEnv, SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_CADASTRO_LABORATORIO: "on", SAAS_CADASTRO_PUBLICO: "", SAAS_COBRANCA: "on", SAAS_COBRANCA_AMBIENTE: "laboratorio", ASAAS_WEBHOOK_TOKEN: webhookToken, ASAAS_API_KEY: "" }, async () => pw("@saas006a"))
  }
  status = "PASS"
} finally {
  await writeFile(`${out}/isolation.json`, JSON.stringify({ status, database: "PostgreSQL descartável em loopback, criado vazio, com marca de laboratório atestada na conexão", emailsReais: 0, cobrancasReais: 0, chamadasExternasDeCobranca: 0, productionWrites: 0, publicSignup: "OFF" }, null, 2))
}
