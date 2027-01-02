import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { CANONICAL_SELFHOST_DEPLOYMENT_ID } from '../../lib/deploy/deployment-runtime.mjs'
import {
  BUILD_ENV_DENYLIST, buildChildEnv, main, migrationInventory, rootEnvFiles, scanForSecrets, STEPS, validateBuildEnv,
} from './build-release.mjs'

test('build: inventário de migrations lista pastas com migration.sql e marca CONTRACT', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-mig-'))
  const mk = (n, files) => { fs.mkdirSync(path.join(root, 'prisma', 'migrations', n), { recursive: true }); for (const f of files) fs.writeFileSync(path.join(root, 'prisma', 'migrations', n, f), '') }
  mk('0002_b', ['migration.sql', 'CONTRACT'])
  mk('0001_a', ['migration.sql'])
  mk('0003_sem_sql', ['README.md'])
  fs.writeFileSync(path.join(root, 'prisma', 'migrations', 'migration_lock.toml'), '')
  assert.deepEqual(migrationInventory(root), { names: ['0001_a', '0002_b'], contract: ['0002_b'] })
  assert.deepEqual(migrationInventory(path.join(root, 'nada')), { names: [], contract: [] })
  // O repositório real: todas as migrations conhecidas, nenhuma CONTRACT hoje.
  const real = migrationInventory(path.resolve(import.meta.dirname, '..', '..'))
  assert.ok(real.names.length >= 45)
  assert.deepEqual(real.contract, [])
})
import { evaluatePreflight } from './preflight.mjs'
import { buildWorker } from './build-gestor-money-worker.mjs'
import { stockLaboratoryEnvironmentAllowed } from '../../lib/estoque/position/lab-env.mjs'
import { verifyClientBundle } from './verify-client-bundle.mjs'
import { stagingRefusals } from './homologate-staging.mjs'

const SHA = '0123456789abcdef0123456789abcdef01234567'
const buildEnv = { OMNI_DEPLOY_PLATFORM: 'selfhost', OMNI_DEPLOY_ENV: 'production', OMNI_GIT_COMMIT_SHA: SHA }

test('build: passos fechados, sem migration/baseline/db push', () => {
  const flat = STEPS.map(([c, a]) => [c, ...a].join(' ')).join('\n')
  assert.doesNotMatch(flat, /migrate|baseline|db push|db:push|db:migrate/)
  assert.deepEqual(STEPS.map(([c, a]) => [c, ...a].join(' ')), [
    'npx prisma generate', 'npx next build --webpack', 'node scripts/platform/verify-proxy-prisma-artifact.mjs',
    'node scripts/selfhost/verify-client-bundle.mjs',
  ])
})

test('build: recusa VERCEL*, plataforma errada, SHA inválido e guard que não seja SKIP', () => {
  assert.deepEqual(validateBuildEnv(buildEnv), [])
  assert.ok(validateBuildEnv({ ...buildEnv, VERCEL: '1' }).includes('VERCEL_VARIABLES_PRESENT'))
  assert.ok(validateBuildEnv({ ...buildEnv, VERCEL_ENV: 'production', VERCEL_PROJECT_ID: 'prj_wjkHKw2jFQfY8regMYtkYXwgavuz', MIGRATION_AUTHORITY_ENABLED: 'true' })
    .includes('MIGRATION_GUARD_NOT_SKIP'))
  assert.ok(validateBuildEnv({ ...buildEnv, OMNI_DEPLOY_PLATFORM: undefined }).includes('OMNI_DEPLOY_PLATFORM_NOT_SELFHOST'))
  assert.ok(validateBuildEnv({ ...buildEnv, OMNI_GIT_COMMIT_SHA: 'main' }).includes('OMNI_GIT_COMMIT_SHA_INVALID'))
  assert.ok(validateBuildEnv({ ...buildEnv, OMNI_DEPLOY_ENV: 'staging' }).includes('OMNI_DEPLOY_ENV_INVALID'))
})

test('build: subprocessos não recebem credenciais de banco nem autoridade de migration', () => {
  const child = buildChildEnv({ ...buildEnv, DATABASE_URL: 'x', DIRECT_URL: 'y', MIGRATION_AUTHORITY_ENABLED: 'true', AUTH_SECRET: 's' })
  for (const key of BUILD_ENV_DENYLIST) assert.equal(key in child, false, key)
  assert.equal(child.OMNI_BUILD_STANDALONE, '1')
  assert.match(child.NODE_OPTIONS, /max-old-space-size=6144/)
})

test('build: main recusa antes de executar qualquer passo', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-selfhost-'))
  fs.writeFileSync(path.join(root, '.env.production'), 'X=1')
  const logs = []
  assert.equal(main({ env: buildEnv, root, log: (l) => logs.push(l) }), 1)
  assert.deepEqual(logs, ['SELFHOST_BUILD_REFUSED ROOT_ENV_FILES_PRESENT'])
  assert.deepEqual(rootEnvFiles(root), ['.env.production'])
  fs.rmSync(root, { recursive: true, force: true })
})

test('build: varredura detecta padrões de segredo sem expor o valor', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-scan-'))
  fs.writeFileSync(path.join(dir, 'ok.js'), 'const u = "postgresql://user@127.0.0.1/db"')
  fs.writeFileSync(path.join(dir, 'bad.js'), `const u = "postgresql://user:${'p'.repeat(12)}@host/db"`)
  fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'blob.js'), `"${'Q'.repeat(10)}EAA${'b'.repeat(80)}"`)
  fs.writeFileSync(path.join(dir, 'b64.js'), `"xyz+EAA${'b'.repeat(80)}=="`)
  assert.deepEqual(scanForSecrets(dir), [{ file: 'bad.js', pattern: 'postgres-url-with-password' }])
  fs.writeFileSync(path.join(dir, 'meta.js'), `const t = "EAA${'b'.repeat(80)}"`)
  assert.ok(scanForSecrets(dir).some((f) => f.file === 'meta.js' && f.pattern === 'meta-access-token'))
  fs.rmSync(dir, { recursive: true, force: true })
})

const runtime = {
  NODE_ENV: 'production', OMNI_DEPLOY_PLATFORM: 'selfhost', OMNI_DEPLOY_ENV: 'production',
  OMNI_DEPLOYMENT_ID: CANONICAL_SELFHOST_DEPLOYMENT_ID, OMNI_PUBLIC_URL: 'https://app.example.test',
  OMNI_GIT_COMMIT_SHA: SHA, AUTH_SECRET: 's', NEXTAUTH_URL: 'https://app.example.test', AUTH_TRUST_HOST: 'true',
  DATABASE_URL: 'postgresql://u:p@db.example.test/db?sslmode=require', HOSTNAME: '127.0.0.1', PORT: '3000', TZ: 'UTC',
  SALE_SERVER_NUMBERING_ENABLED: 'true',
}

test('build: serviço do Gestor Money sai em arquivos únicos, sem segredo e sem dependência solta', () => {
  const root = path.resolve(import.meta.dirname, '..', '..')
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-gm-'))
  try {
    assert.equal(buildWorker({ root, outDir: out }).length, 2)
    assert.deepEqual(fs.readdirSync(path.join(out, 'workers', 'gastos')).sort(), ['index.cjs', 'ops.cjs'])
    assert.deepEqual(scanForSecrets(out), [])
  } finally { fs.rmSync(out, { recursive: true, force: true }) }
})

test('preflight: produção completa passa sem tocar banco', () => {
  const r = evaluatePreflight(runtime, { release: { commit: SHA } })
  assert.deepEqual(r.errors, [])
  assert.equal(r.datasource, 'selfhost-production')
})

test('preflight: recusa VERCEL*, ID não canônico, URL divergente, release diferente', () => {
  const has = (env, code, opts) => evaluatePreflight(env, opts).errors.some((e) => e.startsWith(code))
  assert.ok(has({ ...runtime, VERCEL: '1' }, 'VERCEL_VARIABLES_PRESENT'))
  assert.ok(has({ ...runtime, OMNI_DEPLOYMENT_ID: 'x' }, 'PRODUCTION_DEPLOYMENT_ID_NOT_CANONICAL'))
  for (const v of [undefined, '', 'TRUE', '1']) {
    assert.ok(has({ ...runtime, SALE_SERVER_NUMBERING_ENABLED: v }, 'PRODUCTION_SALE_SERVER_NUMBERING_DISABLED'))
  }
  const p03 = '20261116090000_identificadores_etiquetas_p03'
  assert.ok(has({ ...runtime, OMNI_MIGRATIONS_ALLOWED_PENDING: `x, ${p03}`, VESTUARIO_P03_ENABLED: '1' }, 'FEATURE_ENABLED_WITH_MIGRATION_PENDING'))
  assert.ok(!has({ ...runtime, OMNI_MIGRATIONS_ALLOWED_PENDING: p03 }, 'FEATURE_ENABLED_WITH_MIGRATION_PENDING'))
  assert.ok(!has({ ...runtime, VESTUARIO_P03_ENABLED: '1' }, 'FEATURE_ENABLED_WITH_MIGRATION_PENDING'))
  assert.ok(has({ ...runtime, NEXTAUTH_URL: 'https://other.test' }, 'AUTH_URL_MISMATCH'))
  assert.ok(has({ ...runtime, HOSTNAME: '0.0.0.0' }, 'HOSTNAME_NOT_LOOPBACK'))
  assert.ok(has({ ...runtime, AUTH_TRUST_HOST: '1' }, 'AUTH_TRUST_HOST_NOT_TRUE'))
  assert.ok(has({ ...runtime, OMNI_DEPLOY_ENV: 'preview' }, 'NONPRODUCTION_USES_CANONICAL_DEPLOYMENT_ID'))
  assert.ok(has(runtime, 'RELEASE_COMMIT_MISMATCH', { release: { commit: 'f'.repeat(40) } }))
  assert.ok(has({ ...runtime, AUTH_SECRET: '' }, 'MISSING AUTH_SECRET'))
  assert.ok(has({ ...runtime, TZ: 'America/Sao_Paulo' }, 'TZ_NOT_UTC'))
  // Staging com banco de produção é barrado pela política de datasource.
  assert.ok(has({ ...runtime, OMNI_DEPLOY_ENV: 'preview', OMNI_DEPLOYMENT_ID: 'omni-staging' }, 'DATASOURCE_POLICY_REFUSED'))
})

test('preflight: veda laboratório de estoque em qualquer self-host e DEMO em produção', () => {
  assert.ok(evaluatePreflight({ ...runtime, LOYALTY_UI_DEMO: '1' }).errors.includes('PRODUCTION_LOYALTY_DEMO_FORBIDDEN'))
  for (const deployment of ['production', 'preview', 'development']) {
    const env = { ...runtime, OMNI_DEPLOY_ENV: deployment, STOCK_ATOMIC_HOLDS_LAB: '1' }
    assert.ok(evaluatePreflight(env).errors.includes('SELFHOST_STOCK_ATOMIC_LAB_FORBIDDEN'))
    assert.equal(stockLaboratoryEnvironmentAllowed(env), false)
  }
  assert.equal(stockLaboratoryEnvironmentAllowed({ VERCEL_ENV: 'preview' }), false)
  assert.equal(stockLaboratoryEnvironmentAllowed({ VERCEL: '1' }), false)
  assert.equal(stockLaboratoryEnvironmentAllowed({ NODE_ENV: 'test' }), true)
})

test('preflight: mensagens nunca contêm valores', () => {
  const r = evaluatePreflight({ ...runtime, VERCEL_URL: 'segredo-unico.vercel.app', AUTH_SECRET: '' })
  assert.equal(JSON.stringify(r).includes('segredo-unico'), false)
})

test('bundle público: acusa Prisma, política, IDs e hosts; aceita bundle limpo', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-bundle-'))
  const chunks = path.join(root, '.next', 'static', 'chunks')
  fs.mkdirSync(chunks, { recursive: true })
  fs.writeFileSync(path.join(chunks, 'ok.js'), 'console.log("ok")')
  assert.deepEqual(verifyClientBundle(root).findings, [])
  fs.writeFileSync(path.join(chunks, 'bad.js'), [
    '"PrismaClient is unable to run in this browser environment"', '"ISOLATION_SCOPE_BLOCKED"',
    '"prj_' + 'x'.repeat(28) + '"', '"ep-a.sa-east-1.aws.neon.tech"',
  ].join(';'))
  const markers = verifyClientBundle(root).findings.map((f) => f.marker).sort()
  assert.deepEqual(markers, ['datasource-policy', 'neon-host', 'prisma-browser-stub', 'vercel-project-id'])
  fs.rmSync(root, { recursive: true, force: true })
  assert.throws(() => verifyClientBundle(path.join(os.tmpdir(), 'inexistente-omni')), /CLIENT_BUNDLE_MISSING/)
})

test('homologação staging: só preview + perfil Neon atestado; produção recusada', () => {
  const host = 'ep-purple-morning-b6ajdsfk.c-2.sa-east-1.aws.neon.tech'
  const url = `postgresql://preview_runtime:synthetic@${host}:5432/omnigestao_preview?sslmode=require`
  const staging = {
    ...runtime, OMNI_DEPLOY_ENV: 'preview', OMNI_DEPLOYMENT_ID: 'omni-gestao-pro-selfhost-staging',
    DATABASE_URL: url, DIRECT_URL: url,
  }
  assert.deepEqual(stagingRefusals(staging, { commit: SHA }), [])
  assert.ok(stagingRefusals(runtime, { commit: SHA }).includes('NOT_STAGING_ENV'))
  assert.ok(stagingRefusals({ ...staging, OMNI_DEPLOYMENT_ID: CANONICAL_SELFHOST_DEPLOYMENT_ID }, { commit: SHA })
    .includes('CANONICAL_ID_ON_STAGING'))
  // Banco fora dos perfis atestados (ex.: produção) é recusado pela política de datasource.
  const prodLike = 'postgresql://u:p@ep-x.sa-east-1.aws.neon.tech:5432/neondb?sslmode=require'
  assert.ok(stagingRefusals({ ...staging, DATABASE_URL: prodLike, DIRECT_URL: prodLike }, { commit: SHA })
    .some((r) => r.startsWith('PREFLIGHT_')))
})
