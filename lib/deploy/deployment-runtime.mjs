/**
 * Identidade de deployment — fonte única (INFRA-OMNI-SELF-HOSTING-003).
 *
 * Duas plataformas são reconhecidas, e nunca se misturam:
 *
 * - **Vercel / legado** (padrão): enquanto `OMNI_DEPLOY_PLATFORM` não for `selfhost`,
 *   toda decisão lê exatamente as variáveis que a Vercel injeta (`VERCEL_ENV`,
 *   `VERCEL_PROJECT_ID`, …), com a mesma semântica que o código tinha antes deste
 *   módulo. Nada muda na produção atual.
 * - **Self-host** (Linux + Node + Nginx + systemd): exige `OMNI_DEPLOY_PLATFORM=selfhost`
 *   e lê somente variáveis `OMNI_*`. Qualquer variável `VERCEL*` presente junto com
 *   `selfhost` é conflito: a identidade vira `conflict`, que nunca é produção e
 *   nunca é canônica. Simular a Vercel no self-host não concede autoridade alguma.
 *
 * Comparações são exatas (sem trim, sem case-fold). Valores nunca são logados.
 * Este módulo não lê banco, domínio, cabeçalho nem relógio.
 */
import { CANONICAL_VERCEL_PROJECT_ID } from '../../scripts/migration-authority-guard.mjs'

export { CANONICAL_VERCEL_PROJECT_ID }

/**
 * Identificador canônico do deployment de produção self-host. Equivale, no
 * self-host, ao `VERCEL_PROJECT_ID` canônico: só o processo configurado com este
 * valor (e com `OMNI_DEPLOY_ENV=production`) é tratado como a produção oficial.
 * Staging/QA self-host DEVEM usar outro valor.
 */
export const CANONICAL_SELFHOST_DEPLOYMENT_ID = 'omni-gestao-pro-selfhost-production'

/**
 * Identificador do staging self-host (banco de teste atestado em `datasource-policy.mjs`).
 * Só serve para homologar, fora de produção, comportamentos que em produção são ligados
 * por flag (ex.: numeração de venda no servidor). Nunca concede autoridade de produção.
 */
export const SELFHOST_STAGING_DEPLOYMENT_ID = 'omni-gestao-pro-selfhost-staging'

export const DEPLOY_PLATFORM = Object.freeze({
  VERCEL: 'vercel',
  SELFHOST: 'selfhost',
  CONFLICT: 'conflict',
})

export const KNOWN_DEPLOY_ENVIRONMENTS = Object.freeze(['production', 'preview', 'development'])

const SHA40 = /^[0-9a-f]{40}$/

/** @param {Readonly<Record<string, string | undefined>>} env */
export function isSelfhostRequested(env) {
  return env.OMNI_DEPLOY_PLATFORM === 'selfhost'
}

/**
 * Nome de variáveis da Vercel com valor não vazio. Usado para recusar conflito no
 * self-host. `NEXT_PUBLIC_VERCEL_*` também conta.
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {string[]}
 */
export function vercelMarkers(env) {
  return Object.keys(env).filter(
    (key) => /^(NEXT_PUBLIC_)?VERCEL(_|$)/.test(key) && env[key] !== undefined && env[key] !== '',
  )
}

/**
 * @typedef {{
 *   platform: 'vercel' | 'selfhost' | 'conflict',
 *   environment: string | undefined,
 *   identity: string | undefined,
 *   canonical: boolean,
 * }} DeploymentIdentity
 */

/**
 * Resolve a identidade do deployment atual.
 *
 * - Vercel/legado: `environment = VERCEL_ENV`, `identity = VERCEL_PROJECT_ID`,
 *   `canonical = identity === CANONICAL_VERCEL_PROJECT_ID` (igual ao código anterior).
 * - Self-host: `environment = OMNI_DEPLOY_ENV`, `identity = OMNI_DEPLOYMENT_ID`,
 *   `canonical = identity === CANONICAL_SELFHOST_DEPLOYMENT_ID`.
 * - Conflito: `environment` e `identity` indefinidos, `canonical = false`.
 *
 * @param {Readonly<Record<string, string | undefined>>} [env]
 * @returns {DeploymentIdentity}
 */
export function resolveDeploymentIdentity(env = process.env) {
  if (!isSelfhostRequested(env)) {
    const identity = env.VERCEL_PROJECT_ID
    return Object.freeze({
      platform: DEPLOY_PLATFORM.VERCEL,
      environment: env.VERCEL_ENV,
      identity,
      canonical: typeof identity === 'string' && identity === CANONICAL_VERCEL_PROJECT_ID,
    })
  }
  if (vercelMarkers(env).length > 0) {
    return Object.freeze({
      platform: DEPLOY_PLATFORM.CONFLICT,
      environment: undefined,
      identity: undefined,
      canonical: false,
    })
  }
  const identity = env.OMNI_DEPLOYMENT_ID
  return Object.freeze({
    platform: DEPLOY_PLATFORM.SELFHOST,
    environment: env.OMNI_DEPLOY_ENV,
    identity,
    canonical: typeof identity === 'string' && identity === CANONICAL_SELFHOST_DEPLOYMENT_ID,
  })
}

/**
 * Ambiente do deployment ("production" | "preview" | "development" | outro | undefined).
 * Substitui leituras diretas de `env.VERCEL_ENV` em gates de runtime.
 * @param {Readonly<Record<string, string | undefined>>} [env]
 */
export function deploymentEnvironment(env = process.env) {
  return resolveDeploymentIdentity(env).environment
}

/** @param {Readonly<Record<string, string | undefined>>} [env] */
export function isProductionDeployment(env = process.env) {
  return deploymentEnvironment(env) === 'production'
}

/**
 * Produção self-host com autoridade de runtime (equivalente ao `vercelProduction`
 * da política de datasource): NODE_ENV=production, plataforma selfhost sem
 * marcadores Vercel, ambiente production, deployment canônico e release
 * identificada por commit SHA completo (gerado pelo pipeline de release).
 * @param {Readonly<Record<string, string | undefined>>} [env]
 */
export function isSelfhostProductionAuthority(env = process.env) {
  const id = resolveDeploymentIdentity(env)
  return (
    env.NODE_ENV === 'production' &&
    id.platform === DEPLOY_PLATFORM.SELFHOST &&
    id.environment === 'production' &&
    id.canonical &&
    SHA40.test(env.OMNI_GIT_COMMIT_SHA ?? '')
  )
}

/**
 * Normaliza uma origem pública https (ou http só em loopback). Devolve `undefined`
 * para qualquer valor com caminho, query, credenciais ou protocolo inválido.
 * @param {string | undefined} value
 */
export function normalizePublicOrigin(value) {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  try {
    const url = new URL(value.trim())
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return undefined
    if (url.username || url.password || url.search || url.hash) return undefined
    if (url.pathname !== '/' && url.pathname !== '') return undefined
    return url.origin
  } catch {
    return undefined
  }
}

/**
 * URL pública do app (metadataBase, CORS). Precedência preservada para a Vercel:
 * `VERCEL_URL` (só fora do self-host) → `OMNI_PUBLIC_URL` → `NEXT_PUBLIC_APP_URL`.
 * @param {Readonly<Record<string, string | undefined>>} [env]
 */
export function resolvePublicUrl(env = process.env) {
  if (!isSelfhostRequested(env) && env.VERCEL_URL != null) return `https://${env.VERCEL_URL}`
  return normalizePublicOrigin(env.OMNI_PUBLIC_URL) ?? (env.NEXT_PUBLIC_APP_URL?.trim() || undefined)
}

/**
 * Identidade do build em execução (diagnóstico, carimbo PWA). Sem segredos.
 * @param {Readonly<Record<string, string | undefined>>} [env]
 */
export function resolveBuildIdentity(env = process.env) {
  const selfhost = isSelfhostRequested(env)
  const pick = (vercelKey, omniKey) =>
    (selfhost ? undefined : env[vercelKey]?.trim()) || env[omniKey]?.trim() || null
  return {
    platform: resolveDeploymentIdentity(env).platform,
    commit: pick('VERCEL_GIT_COMMIT_SHA', 'OMNI_GIT_COMMIT_SHA') ||
      (selfhost ? null : env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.trim() || null),
    ref: pick('VERCEL_GIT_COMMIT_REF', 'OMNI_GIT_COMMIT_REF'),
    deploymentId: pick('VERCEL_DEPLOYMENT_ID', 'OMNI_RELEASE_ID'),
    environment: deploymentEnvironment(env) ?? null,
  }
}
