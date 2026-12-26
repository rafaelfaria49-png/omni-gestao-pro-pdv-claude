#!/usr/bin/env node
/**
 * Preflight de inicialização self-host (INFRA-OMNI-SELF-HOSTING-003).
 *
 * Executado pelo systemd (`ExecStartPre`) no diretório da release, ANTES do
 * `node server.js`. Só valida o ambiente: não abre conexão, não lê nem escreve
 * banco, não executa migration. Imprime apenas códigos e nomes de variáveis —
 * nunca valores.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  CANONICAL_SELFHOST_DEPLOYMENT_ID,
  KNOWN_DEPLOY_ENVIRONMENTS,
  normalizePublicOrigin,
  vercelMarkers,
} from '../../lib/deploy/deployment-runtime.mjs'
import { runtimeDatasource } from '../../lib/db/datasource-policy.mjs'

/** Obrigatórias em qualquer ambiente self-host. */
export const REQUIRED_ALWAYS = Object.freeze([
  'NODE_ENV', 'OMNI_DEPLOY_PLATFORM', 'OMNI_DEPLOY_ENV', 'OMNI_DEPLOYMENT_ID', 'OMNI_PUBLIC_URL',
  'OMNI_GIT_COMMIT_SHA', 'AUTH_SECRET', 'NEXTAUTH_URL', 'AUTH_TRUST_HOST', 'DATABASE_URL',
  'HOSTNAME', 'PORT', 'TZ',
])

/**
 * @param {Readonly<Record<string, string | undefined>>} env
 * @param {{ release?: { commit?: string } | null }} [opts]
 * @returns {{ ok: boolean, errors: string[], warnings: string[], datasource: string | null }}
 */
export const FEATURE_FLAG_BY_OPTIONAL_MIGRATION = Object.freeze({
  '20261116090000_identificadores_etiquetas_p03': 'VESTUARIO_P03_ENABLED',
})

export function evaluatePreflight(env, { release = null } = {}) {
  const errors = []
  const warnings = []
  for (const key of REQUIRED_ALWAYS) {
    if (env[key] === undefined || env[key] === '') errors.push(`MISSING ${key}`)
  }
  const markers = vercelMarkers(env)
  if (markers.length) errors.push(`VERCEL_VARIABLES_PRESENT ${markers.sort().join(',')}`)
  if (env.OMNI_DEPLOY_PLATFORM !== undefined && env.OMNI_DEPLOY_PLATFORM !== 'selfhost') {
    errors.push('OMNI_DEPLOY_PLATFORM_NOT_SELFHOST')
  }
  if (env.OMNI_DEPLOY_ENV && !KNOWN_DEPLOY_ENVIRONMENTS.includes(env.OMNI_DEPLOY_ENV)) {
    errors.push('OMNI_DEPLOY_ENV_INVALID')
  }
  if (env.NODE_ENV && env.NODE_ENV !== 'production') errors.push('NODE_ENV_NOT_PRODUCTION')
  if (env.OMNI_GIT_COMMIT_SHA && !/^[0-9a-f]{40}$/.test(env.OMNI_GIT_COMMIT_SHA)) {
    errors.push('OMNI_GIT_COMMIT_SHA_INVALID')
  }
  if (release && release.commit !== env.OMNI_GIT_COMMIT_SHA) errors.push('RELEASE_COMMIT_MISMATCH')

  const origin = normalizePublicOrigin(env.OMNI_PUBLIC_URL)
  if (env.OMNI_PUBLIC_URL && !origin) errors.push('OMNI_PUBLIC_URL_INVALID')
  const authUrl = env.AUTH_URL ?? env.NEXTAUTH_URL
  if (origin && authUrl && normalizePublicOrigin(authUrl) !== origin) errors.push('AUTH_URL_MISMATCH')
  if (env.NEXT_PUBLIC_APP_URL && origin && normalizePublicOrigin(env.NEXT_PUBLIC_APP_URL) !== origin) {
    warnings.push('NEXT_PUBLIC_APP_URL_DIFFERS_FROM_OMNI_PUBLIC_URL')
  }
  if (env.AUTH_TRUST_HOST && env.AUTH_TRUST_HOST !== 'true') errors.push('AUTH_TRUST_HOST_NOT_TRUE')
  if (env.HOSTNAME && !['127.0.0.1', '::1', 'localhost'].includes(env.HOSTNAME)) {
    errors.push('HOSTNAME_NOT_LOOPBACK')
  }
  if (env.PORT && !/^[1-9][0-9]{2,4}$/.test(env.PORT)) errors.push('PORT_INVALID')
  // A Vercel executa em UTC; datas/relatórios assumem isso (ver notas de fuso do PDV).
  if (env.TZ && env.TZ !== 'UTC') errors.push('TZ_NOT_UTC')

  if (env.STOCK_ATOMIC_HOLDS_LAB === '1') errors.push('SELFHOST_STOCK_ATOMIC_LAB_FORBIDDEN')
  if (env.OMNI_DEPLOY_ENV === 'production') {
    if (env.LOYALTY_UI_DEMO === '1') errors.push('PRODUCTION_LOYALTY_DEMO_FORBIDDEN')
    if (env.OMNI_DEPLOYMENT_ID !== CANONICAL_SELFHOST_DEPLOYMENT_ID) {
      errors.push('PRODUCTION_DEPLOYMENT_ID_NOT_CANONICAL')
    }
    if (origin && !origin.startsWith('https://')) errors.push('PRODUCTION_PUBLIC_URL_NOT_HTTPS')
    // A produção (Vercel) numera 100% das vendas no servidor (writer v2). Subir o self-host sem a
    // flag faria o PDV voltar ao número gerado no cliente, que colide entre terminais (GOAL 007).
    if (env.SALE_SERVER_NUMBERING_ENABLED !== 'true') errors.push('PRODUCTION_SALE_SERVER_NUMBERING_DISABLED')
  } else if (env.OMNI_DEPLOYMENT_ID === CANONICAL_SELFHOST_DEPLOYMENT_ID) {
    errors.push('NONPRODUCTION_USES_CANONICAL_DEPLOYMENT_ID')
  }
  // Migration tolerada como pendente (OMNI_MIGRATIONS_ALLOWED_PENDING) só é segura com a feature dela
  // desligada: ligar a flag sem as tabelas quebra a tela em runtime (GOAL 007 · P03 Vestuário).
  const allowedPending = String(env.OMNI_MIGRATIONS_ALLOWED_PENDING ?? '').split(/[\s,]+/).filter(Boolean)
  for (const [migration, flag] of Object.entries(FEATURE_FLAG_BY_OPTIONAL_MIGRATION)) {
    if (allowedPending.includes(migration) && env[flag] === '1') errors.push(`FEATURE_ENABLED_WITH_MIGRATION_PENDING ${flag}`)
  }
  if (env.MIGRATION_AUTHORITY_ENABLED) warnings.push('MIGRATION_AUTHORITY_ENABLED_IGNORED_AT_RUNTIME')

  let datasource = null
  if (errors.length === 0) {
    try {
      datasource = runtimeDatasource(env).kind
    } catch {
      errors.push('DATASOURCE_POLICY_REFUSED')
    }
  }
  return { ok: errors.length === 0, errors, warnings, datasource }
}

function readRelease(dir) {
  const file = path.join(dir, 'RELEASE.json')
  if (!fs.existsSync(file)) return null
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return { commit: 'invalid' }
  }
}

const isMain = typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const result = evaluatePreflight(process.env, { release: readRelease(process.cwd()) })
  for (const w of result.warnings) console.log(`SELFHOST_PREFLIGHT_WARN ${w}`)
  for (const e of result.errors) console.error(`SELFHOST_PREFLIGHT_FAIL ${e}`)
  if (result.ok) console.log(`SELFHOST_PREFLIGHT_OK datasource=${result.datasource}`)
  process.exitCode = result.ok ? 0 : 1
}
