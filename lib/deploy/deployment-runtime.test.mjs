import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  CANONICAL_SELFHOST_DEPLOYMENT_ID, CANONICAL_VERCEL_PROJECT_ID, deploymentEnvironment,
  isSelfhostProductionAuthority, normalizePublicOrigin, resolveBuildIdentity, resolveDeploymentIdentity,
  resolvePublicUrl, vercelMarkers,
} from './deployment-runtime.mjs'

const SHA = 'a'.repeat(40)
const selfhostProd = {
  NODE_ENV: 'production', OMNI_DEPLOY_PLATFORM: 'selfhost', OMNI_DEPLOY_ENV: 'production',
  OMNI_DEPLOYMENT_ID: CANONICAL_SELFHOST_DEPLOYMENT_ID, OMNI_GIT_COMMIT_SHA: SHA,
}

test('Vercel/legado: lê exatamente VERCEL_ENV e VERCEL_PROJECT_ID (semântica anterior)', () => {
  const id = resolveDeploymentIdentity({ VERCEL: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_ID: CANONICAL_VERCEL_PROJECT_ID })
  assert.deepEqual({ ...id }, { platform: 'vercel', environment: 'production', identity: CANONICAL_VERCEL_PROJECT_ID, canonical: true })
  assert.equal(resolveDeploymentIdentity({ VERCEL_ENV: 'production', VERCEL_PROJECT_ID: 'prj_other' }).canonical, false)
  assert.equal(deploymentEnvironment({ VERCEL_ENV: 'preview' }), 'preview')
  assert.equal(deploymentEnvironment({}), undefined)
  // OMNI_* sem a plataforma selfhost é ignorado: Vercel não muda.
  assert.equal(deploymentEnvironment({ OMNI_DEPLOY_ENV: 'production' }), undefined)
  assert.equal(deploymentEnvironment({ VERCEL_ENV: 'preview', OMNI_DEPLOY_ENV: 'production' }), 'preview')
})

test('Self-host: lê só OMNI_*; canônico exige o ID exato', () => {
  const id = resolveDeploymentIdentity(selfhostProd)
  assert.deepEqual({ ...id }, { platform: 'selfhost', environment: 'production', identity: CANONICAL_SELFHOST_DEPLOYMENT_ID, canonical: true })
  assert.equal(resolveDeploymentIdentity({ ...selfhostProd, OMNI_DEPLOYMENT_ID: 'omni-staging' }).canonical, false)
  assert.equal(resolveDeploymentIdentity({ ...selfhostProd, OMNI_DEPLOYMENT_ID: ` ${CANONICAL_SELFHOST_DEPLOYMENT_ID}` }).canonical, false)
  assert.equal(resolveDeploymentIdentity({ ...selfhostProd, OMNI_DEPLOYMENT_ID: CANONICAL_VERCEL_PROJECT_ID }).canonical, false)
})

test('Self-host + qualquer VERCEL* = conflito: nunca produção, nunca canônico', () => {
  for (const extra of [{ VERCEL: '1' }, { VERCEL_ENV: 'production' }, { VERCEL_PROJECT_ID: CANONICAL_VERCEL_PROJECT_ID },
    { VERCEL: '0' }, { NEXT_PUBLIC_VERCEL_URL: 'x.vercel.app' }]) {
    const id = resolveDeploymentIdentity({ ...selfhostProd, ...extra })
    assert.equal(id.platform, 'conflict')
    assert.equal(id.environment, undefined)
    assert.equal(id.canonical, false)
    assert.equal(isSelfhostProductionAuthority({ ...selfhostProd, ...extra }), false)
  }
  assert.deepEqual(vercelMarkers({ VERCEL: '', VERCEL_URL: undefined, OMNI_X: '1' }), [])
})

test('Autoridade de produção self-host exige todas as condições', () => {
  assert.equal(isSelfhostProductionAuthority(selfhostProd), true)
  assert.equal(isSelfhostProductionAuthority({ ...selfhostProd, NODE_ENV: 'development' }), false)
  assert.equal(isSelfhostProductionAuthority({ ...selfhostProd, OMNI_DEPLOY_ENV: 'preview' }), false)
  assert.equal(isSelfhostProductionAuthority({ ...selfhostProd, OMNI_GIT_COMMIT_SHA: 'abc' }), false)
  assert.equal(isSelfhostProductionAuthority({ ...selfhostProd, OMNI_GIT_COMMIT_SHA: 'A'.repeat(40) }), false)
  assert.equal(isSelfhostProductionAuthority({ ...selfhostProd, OMNI_DEPLOYMENT_ID: undefined }), false)
  assert.equal(isSelfhostProductionAuthority({ ...selfhostProd, OMNI_DEPLOY_PLATFORM: 'Selfhost' }), false)
  // Na Vercel, esta autoridade nunca existe (lá vale vercelProduction da política).
  assert.equal(isSelfhostProductionAuthority({ NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'production' }), false)
})

test('URL pública: precedência Vercel preservada; self-host ignora VERCEL_URL', () => {
  assert.equal(resolvePublicUrl({ VERCEL_URL: 'a.vercel.app', NEXT_PUBLIC_APP_URL: 'https://b.com' }), 'https://a.vercel.app')
  assert.equal(resolvePublicUrl({ NEXT_PUBLIC_APP_URL: ' https://b.com ' }), 'https://b.com')
  assert.equal(resolvePublicUrl({ OMNI_PUBLIC_URL: 'https://app.omni.com/', NEXT_PUBLIC_APP_URL: 'https://b.com' }), 'https://app.omni.com')
  assert.equal(resolvePublicUrl({ ...selfhostProd, VERCEL_URL: 'a.vercel.app', OMNI_PUBLIC_URL: 'https://app.omni.com' }), 'https://app.omni.com')
  assert.equal(resolvePublicUrl({}), undefined)
})

test('normalizePublicOrigin recusa caminho, query, credenciais e http fora de loopback', () => {
  assert.equal(normalizePublicOrigin('https://app.omni.com'), 'https://app.omni.com')
  assert.equal(normalizePublicOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000')
  for (const bad of ['http://app.omni.com', 'https://app.omni.com/x', 'https://u:p@app.omni.com', 'https://app.omni.com/?a=1', 'ftp://x', '', undefined, 'nope']) {
    assert.equal(normalizePublicOrigin(bad), undefined, String(bad))
  }
})

test('Identidade de build: Vercel primeiro; self-host só OMNI_*', () => {
  assert.equal(resolveBuildIdentity({ VERCEL_GIT_COMMIT_SHA: 'v', OMNI_GIT_COMMIT_SHA: 'o' }).commit, 'v')
  assert.equal(resolveBuildIdentity({ ...selfhostProd, OMNI_RELEASE_ID: 'rel-1' }).deploymentId, 'rel-1')
  const s = resolveBuildIdentity({ ...selfhostProd })
  assert.equal(s.commit, SHA)
  assert.equal(s.platform, 'selfhost')
  assert.equal(s.environment, 'production')
})
