import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CANONICAL_SELFHOST_DEPLOYMENT_ID } from '../deploy/deployment-runtime.mjs'
import { localMigrationDatasource, nonproductionDatasource, runtimeDatasource } from './datasource-policy.mjs'

const fakePassword = 'synthetic-password'
const remote = (host, db, role) => `postgresql://${role}:${fakePassword}@${host}/${db}?sslmode=require`
const dev = remote('ep-round-fire-bb21qrlp.c-15.us-east-1.aws.neon.tech', 'omni_dev_synthetic', 'omni_dev_runtime')
const preview = remote('ep-purple-morning-b6ajdsfk.c-2.sa-east-1.aws.neon.tech', 'omnigestao_preview', 'preview_runtime')
const prod = remote('ep-summer-tooth-acltc6wi.sa-east-1.aws.neon.tech', 'omnigestao_prod', 'neondb_owner')
const local = 'postgresql://postgres@127.0.0.1:55432/omni_test?connect_timeout=1'
const pair = (url) => ({ DATABASE_URL: url, DIRECT_URL: url })
const prodAuthority = {
  NODE_ENV: 'production', OMNI_DEPLOY_PLATFORM: 'selfhost', OMNI_DEPLOY_ENV: 'production',
  OMNI_DEPLOYMENT_ID: CANONICAL_SELFHOST_DEPLOYMENT_ID, OMNI_GIT_COMMIT_SHA: '0123456789abcdef0123456789abcdef01234567',
}

test('self-host production com autoridade completa mantém a resolução do Prisma', () => {
  assert.deepEqual(runtimeDatasource({ ...prodAuthority, ...pair(prod) }), { kind: 'selfhost-production' })
})

test('self-host production sem autoridade completa é recusada', () => {
  for (const change of [
    { NODE_ENV: 'development' }, { OMNI_DEPLOYMENT_ID: 'omni-staging' }, { OMNI_DEPLOYMENT_ID: undefined },
    { OMNI_GIT_COMMIT_SHA: undefined }, { OMNI_GIT_COMMIT_SHA: 'main' },
    { VERCEL: '1' }, { VERCEL_ENV: 'production' }, { VERCEL_PROJECT_ID: 'prj_wjkHKw2jFQfY8regMYtkYXwgavuz' },
    { VERCEL_DEPLOYMENT_ID: 'dpl_abc' },
  ]) {
    assert.throws(() => runtimeDatasource({ ...prodAuthority, ...pair(prod), ...change }), /RUNTIME_CONTEXT/, JSON.stringify(change))
  }
})

test('self-host não-produção só aceita os perfis isolados do mesmo ambiente', () => {
  const base = { NODE_ENV: 'production', OMNI_DEPLOY_PLATFORM: 'selfhost', OMNI_DEPLOYMENT_ID: 'omni-staging' }
  assert.deepEqual(runtimeDatasource({ ...base, OMNI_DEPLOY_ENV: 'preview', ...pair(preview) }), { kind: 'nonproduction', url: preview })
  assert.deepEqual(runtimeDatasource({ ...base, OMNI_DEPLOY_ENV: 'development', ...pair(dev) }), { kind: 'nonproduction', url: dev })
  assert.deepEqual(runtimeDatasource({ ...base, DATABASE_URL: local }), { kind: 'nonproduction', url: local })
  assert.throws(() => runtimeDatasource({ ...base, OMNI_DEPLOY_ENV: 'preview', ...pair(prod) }), /DATABASE_URL/)
  assert.throws(() => runtimeDatasource({ ...base, OMNI_DEPLOY_ENV: 'preview', ...pair(dev) }), /DATABASE_URL/)
  assert.throws(() => runtimeDatasource({ ...base, OMNI_DEPLOY_ENV: 'staging', ...pair(preview) }), /RUNTIME_CONTEXT/)
  assert.throws(() => nonproductionDatasource({ ...base, OMNI_DEPLOY_ENV: 'preview', VERCEL: '0', ...pair(preview) }), /RUNTIME_CONTEXT/)
})

test('self-host não herda a exceção de produção da Vercel', () => {
  assert.throws(() => runtimeDatasource({
    NODE_ENV: 'production', OMNI_DEPLOY_PLATFORM: 'selfhost', VERCEL: '1', VERCEL_ENV: 'production',
    VERCEL_PROJECT_ID: 'prj_wjkHKw2jFQfY8regMYtkYXwgavuz', VERCEL_DEPLOYMENT_ID: 'dpl_abc', ...pair(prod),
  }), /RUNTIME_CONTEXT/)
})

test('CLI de migration local recusa self-host fora de development', () => {
  assert.throws(() => localMigrationDatasource({ ...prodAuthority, ...pair(dev) }), /RUNTIME_CONTEXT/)
  assert.throws(() => localMigrationDatasource({ OMNI_DEPLOY_PLATFORM: 'selfhost', OMNI_DEPLOY_ENV: 'preview', ...pair(dev) }), /RUNTIME_CONTEXT/)
})
