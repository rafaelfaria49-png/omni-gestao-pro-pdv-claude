#!/usr/bin/env node
/**
 * Homologação de um staging self-host (INFRA-OMNI-LINUX-RELEASE-004).
 *
 * Roda NO servidor de staging, dentro da release (`/srv/omni-gestao/current`), com o
 * MESMO EnvironmentFile do serviço. Não escreve nada em lugar nenhum:
 *
 *  1. Recusa qualquer contexto que não seja staging: exige OMNI_DEPLOY_ENV=preview,
 *     ID de deployment NÃO canônico e `runtimeDatasource` = perfil Neon de preview
 *     atestado em `lib/db/datasource-policy.mjs` (produção é bloqueada pela política).
 *  2. Banco: uma transação READ ONLY que lê só metadados (nome do banco, papel,
 *     última migration aplicada). Sem SELECT em tabela de negócio.
 *  3. HTTP contra a instância local (127.0.0.1:PORT) e, se informado, contra a URL
 *     pública: /api/version com o buildId da release, /login, /sw.js, manifest,
 *     redirect de /dashboard, ausência de HSTS fora de produção.
 *
 * Saída: códigos e contagens; nunca valores de variáveis, URLs de banco ou corpo de
 * resposta. Uso: node scripts/selfhost/homologate-staging.mjs [--public]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { evaluatePreflight } from './preflight.mjs'
import { CANONICAL_SELFHOST_DEPLOYMENT_ID } from '../../lib/deploy/deployment-runtime.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Pré-condições puras. @returns {string[]} códigos de recusa */
export function stagingRefusals(env, release) {
  const refusals = []
  if (env.OMNI_DEPLOY_ENV !== 'preview') refusals.push('NOT_STAGING_ENV')
  if (env.OMNI_DEPLOYMENT_ID === CANONICAL_SELFHOST_DEPLOYMENT_ID) refusals.push('CANONICAL_ID_ON_STAGING')
  const pre = evaluatePreflight(env, { release })
  for (const e of pre.errors) refusals.push(`PREFLIGHT_${e}`)
  if (pre.ok && pre.datasource !== 'nonproduction') refusals.push('DATASOURCE_NOT_NONPRODUCTION')
  return refusals
}

async function dbReadOnlyProbe() {
  const require = createRequire(path.join(ROOT, 'package.json'))
  const { PrismaClient } = require(path.join(ROOT, 'generated', 'prisma'))
  const prisma = new PrismaClient({ log: [] })
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      const [who] = await tx.$queryRawUnsafe('SELECT current_database() AS db, current_user AS role')
      const [mig] = await tx.$queryRawUnsafe(
        `SELECT count(*)::int AS applied, max(migration_name) AS last
           FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
      )
      return { db: who.db, role: who.role, applied: mig.applied, last: mig.last }
    })
  } finally {
    await prisma.$disconnect()
  }
}

async function httpChecks(base, buildId) {
  const out = []
  const get = (p, redirect = 'manual') => fetch(new URL(p, base), { redirect })
  const v = await get('/api/version')
  const body = v.ok ? await v.json() : {}
  out.push(['version', v.status === 200 && body.buildId === buildId])
  for (const p of ['/login', '/sw.js', '/manifest.webmanifest']) out.push([p, (await get(p)).status === 200])
  const d = await get('/dashboard')
  out.push(['/dashboard-redirect', d.status >= 300 && d.status < 400 && /\/login/.test(d.headers.get('location') ?? '')])
  out.push(['no-hsts-on-staging', !(await get('/login')).headers.get('strict-transport-security')])
  return out
}

const isMain = typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  let release
  try { release = JSON.parse(fs.readFileSync(path.join(ROOT, 'RELEASE.json'), 'utf8')) } catch { release = undefined }
  const refusals = stagingRefusals(process.env, release)
  if (!release) refusals.push('RELEASE_JSON_MISSING')
  if (refusals.length) {
    for (const r of refusals) console.error(`HOMOLOGATION_REFUSED ${r}`)
    process.exit(1)
  }
  let failed = 0
  try {
    const db = await dbReadOnlyProbe()
    console.log(`DB_READONLY_OK database=${db.db} role=${db.role} migrations=${db.applied} last=${db.last}`)
  } catch (e) {
    failed++
    console.error(`DB_READONLY_FAIL ${e?.code ?? e?.name ?? 'error'}`)
  }
  const bases = [`http://127.0.0.1:${process.env.PORT}`]
  if (process.argv.includes('--public')) bases.push(process.env.OMNI_PUBLIC_URL)
  for (const base of bases) {
    for (const [name, ok] of await httpChecks(base, release.buildId).catch(() => [['http-unreachable', false]])) {
      console.log(`${ok ? 'HTTP_OK' : 'HTTP_FAIL'} ${base === bases[0] ? 'local' : 'public'} ${name}`)
      if (!ok) failed++
    }
  }
  console.log(failed ? `HOMOLOGATION_FAILED checks=${failed}` : 'HOMOLOGATION_OK')
  process.exit(failed ? 1 : 0)
}
