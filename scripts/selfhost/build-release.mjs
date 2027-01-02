#!/usr/bin/env node
/**
 * Build portátil self-host (INFRA-OMNI-SELF-HOSTING-003).
 *
 * Gera `dist/selfhost/<sha12>/` com o servidor Next.js standalone, estáticos,
 * `public/` e `RELEASE.json`. Rodar num host Linux (GitHub Actions/CI) para
 * obter o engine Prisma de Linux; em Windows serve só para smoke local.
 *
 * Garantias:
 * - NUNCA executa migration, baseline ou `db push` (STEPS é fechado e testado).
 * - O build roda sem DATABASE_URL/DIRECT_URL/MIGRATION_AUTHORITY_ENABLED no
 *   ambiente dos subprocessos: não há como escrever em banco algum.
 * - Recusa qualquer variável VERCEL* (não simula a Vercel) e arquivos `.env*`
 *   na raiz (evita embutir ou copiar segredos).
 * - Varre o pacote por padrões de segredo e falha se encontrar.
 * - Logs só com eventos constantes e nomes de arquivo do próprio pacote.
 */
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { vercelMarkers, KNOWN_DEPLOY_ENVIRONMENTS } from '../../lib/deploy/deployment-runtime.mjs'
import { evaluateMigrationAuthority, MIGRATION_GUARD_ACTION } from '../migration-authority-guard.mjs'
import { buildWorker } from './build-gestor-money-worker.mjs'

export const STEPS = Object.freeze([
  Object.freeze(['npx', ['prisma', 'generate']]),
  Object.freeze(['npx', ['next', 'build', '--webpack']]),
  Object.freeze(['node', ['scripts/platform/verify-proxy-prisma-artifact.mjs']]),
  Object.freeze(['node', ['scripts/selfhost/verify-client-bundle.mjs']]),
])

/** Arquivos copiados para a release para o preflight (sem dependências npm). */
export const RUNTIME_TOOL_FILES = Object.freeze([
  'scripts/selfhost/preflight.mjs',
  'scripts/selfhost/homologate-staging.mjs',
  'lib/deploy/deployment-runtime.mjs',
  'lib/db/datasource-policy.mjs',
  'scripts/migration-authority-guard.mjs',
])

/** Variáveis removidas do ambiente dos subprocessos de build. */
export const BUILD_ENV_DENYLIST = Object.freeze([
  'DATABASE_URL', 'DIRECT_URL', 'MIGRATION_AUTHORITY_ENABLED', 'OMNI_AUDIT_DATABASE_URL',
  'SHADOW_DATABASE_URL',
])

export const SECRET_PATTERNS = Object.freeze([
  ['postgres-url-with-password', /postgres(?:ql)?:\/\/[A-Za-z0-9_.-]+:[^@\s'"`]{6,}@/],
  ['stripe-live-secret', /\bsk_live_[A-Za-z0-9]{10,}/],
  ['stripe-webhook-secret', /\bwhsec_[A-Za-z0-9]{10,}/],
  ['private-key', /-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ['meta-access-token', /(?<![A-Za-z0-9+/])EAA[A-Za-z0-9]{60,}(?![A-Za-z0-9+/=])/],
])

const MIGRATION_TOKENS = /\b(migrate|db\s+push|prisma-baseline|db:push|db:migrate)\b/

/** Valida o ambiente do build. Devolve lista de códigos de erro (vazia = ok). */
export function validateBuildEnv(env) {
  const errors = []
  if (vercelMarkers(env).length > 0) errors.push('VERCEL_VARIABLES_PRESENT')
  if (env.OMNI_DEPLOY_PLATFORM !== 'selfhost') errors.push('OMNI_DEPLOY_PLATFORM_NOT_SELFHOST')
  if (!KNOWN_DEPLOY_ENVIRONMENTS.includes(env.OMNI_DEPLOY_ENV ?? '')) errors.push('OMNI_DEPLOY_ENV_INVALID')
  if (!/^[0-9a-f]{40}$/.test(env.OMNI_GIT_COMMIT_SHA ?? '')) errors.push('OMNI_GIT_COMMIT_SHA_INVALID')
  const decision = evaluateMigrationAuthority(env)
  if (decision.action !== MIGRATION_GUARD_ACTION.SKIP) errors.push('MIGRATION_GUARD_NOT_SKIP')
  for (const [, args] of STEPS) {
    if (args.some((a) => MIGRATION_TOKENS.test(a))) errors.push('MIGRATION_STEP_PRESENT')
  }
  return errors
}

/** Ambiente dos subprocessos: sem credenciais de banco, com standalone ligado. */
export function buildChildEnv(env) {
  const child = { ...env }
  for (const key of BUILD_ENV_DENYLIST) delete child[key]
  child.OMNI_BUILD_STANDALONE = '1'
  child.NEXT_TELEMETRY_DISABLED = '1'
  if (!/max-old-space-size/.test(child.NODE_OPTIONS ?? '')) {
    child.NODE_OPTIONS = `${child.NODE_OPTIONS ?? ''} --max-old-space-size=6144`.trim()
  }
  return child
}

export function rootEnvFiles(root) {
  return fs.readdirSync(root).filter((f) => /^\.env/.test(f) && f !== '.env.example')
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile()) out.push(full)
  }
  return out
}

/**
 * Varre arquivos de texto do pacote. Devolve [{file, pattern}] sem o conteúdo.
 * `node_modules/` é cópia de pacotes publicados no npm (sem valores do ambiente) e fica
 * fora da varredura de conteúdo; arquivos `.env*` são removidos de todo o pacote antes.
 */
export function scanForSecrets(dir) {
  const findings = []
  for (const file of walk(dir)) {
    if (path.relative(dir, file).split(path.sep).includes('node_modules')) continue
    if (!/\.(m?js|cjs|json|html|rsc|txt|map|css|prisma|env|ya?ml|md)$/i.test(file) &&
      !/(^|[\\/])\.env/.test(file)) continue
    if (fs.statSync(file).size > 20 * 1024 * 1024) continue
    const text = fs.readFileSync(file, 'utf8')
    for (const [name, re] of SECRET_PATTERNS) {
      if (re.test(text)) findings.push({ file: path.relative(dir, file), pattern: name })
    }
  }
  return findings
}

/**
 * Inventário das migrations que este código conhece (nomes de pasta, ordenados) e das
 * marcadas como destrutivas (arquivo `CONTRACT` na pasta: drop/rename que código antigo
 * não tolera). Usado por deploy-release.sh para recusar publicar código à frente do
 * schema e rollback para trás de uma migration CONTRACT. Só lê arquivos; não abre banco.
 */
export function migrationInventory(root) {
  const dir = path.join(root, 'prisma', 'migrations')
  if (!fs.existsSync(dir)) return { names: [], contract: [] }
  const names = fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'migration.sql')))
    .map((d) => d.name).sort()
  const contract = names.filter((n) => fs.existsSync(path.join(dir, n, 'CONTRACT')))
  return { names, contract }
}

function run([cmd, args], env, cwd) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', env, cwd, shell: process.platform === 'win32' })
  return res.error ? 1 : (res.status ?? 1)
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

export function main({ env = process.env, root = process.cwd(), log = console.log } = {}) {
  const errors = validateBuildEnv(env)
  const envFiles = rootEnvFiles(root)
  if (envFiles.length > 0) errors.push('ROOT_ENV_FILES_PRESENT')
  if (errors.length) {
    for (const e of errors) log(`SELFHOST_BUILD_REFUSED ${e}`)
    return 1
  }

  const child = buildChildEnv(env)
  for (const step of STEPS) {
    const code = run(step, child, root)
    if (code !== 0) {
      log('SELFHOST_BUILD_STEP_FAILED')
      return code || 1
    }
  }

  const sha = env.OMNI_GIT_COMMIT_SHA
  const out = path.join(root, 'dist', 'selfhost', sha.slice(0, 12))
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.cpSync(path.join(root, '.next', 'standalone'), out, { recursive: true })
  fs.cpSync(path.join(root, '.next', 'static'), path.join(out, '.next', 'static'), { recursive: true })
  fs.cpSync(path.join(root, 'public'), path.join(out, 'public'), { recursive: true })
  // Preflight roda fora do bundle do Next: leva o script e suas dependências puras.
  for (const rel of RUNTIME_TOOL_FILES) {
    fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true })
    fs.copyFileSync(path.join(root, rel), path.join(out, rel))
  }
  // Serviço do Gestor Money no WhatsApp: vai junto, desligado (gestor-money-whatsapp.sh).
  buildWorker({ root, outDir: out })

  // Next copia .env* para o standalone; o pacote nunca leva arquivo de ambiente.
  for (const file of walk(out)) {
    if (/^\.env/.test(path.basename(file))) fs.rmSync(file)
  }

  const findings = scanForSecrets(out)
  if (findings.length) {
    for (const f of findings) log(`SELFHOST_BUILD_SECRET_PATTERN ${f.pattern} ${f.file}`)
    return 1
  }

  const files = walk(out)
  const inventory = migrationInventory(root)
  const manifest = {
    schema: 'omni-selfhost-release/1',
    commit: sha,
    ref: env.OMNI_GIT_COMMIT_REF ?? null,
    deployEnvAtBuild: env.OMNI_DEPLOY_ENV,
    loyaltyHubNavEnabledAtBuild: env.NEXT_PUBLIC_LOYALTY_HUB_NAV === '1',
    builtAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    buildId: sha.slice(0, 12),
    files: files.length,
    serverSha256: sha256(path.join(out, 'server.js')),
    migrations: 'not-executed',
    migrationSet: inventory.names,
    contractMigrations: inventory.contract,
  }
  fs.writeFileSync(path.join(out, 'RELEASE.json'), JSON.stringify(manifest, null, 2) + '\n')
  log(`SELFHOST_BUILD_OK ${path.relative(root, out)} files=${files.length}`)
  return 0
}

const isMain = typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) process.exitCode = main()
