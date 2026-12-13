/**
 * Núcleo puro/Node-compatível do gate e verificador real G003-STORAGE (Cloudflare R2).
 *
 * Sem `import "server-only"` para permitir reutilização direta por scripts CLI operacionais
 * (`scripts/verify-gestor-money-ai-storage.ts`). Os wrappers `documentos-storage.ts` e
 * `documentos-storage-verificador.ts` impõem `import "server-only"` para proteção no Next.js.
 */
import { createHash } from "node:crypto"
import {
  HeadBucketCommand,
  ListBucketsCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { lerStorageR2Config, type StorageR2Config } from "@/lib/contador/documentos/config"
import type { BucketEstado } from "@/lib/contador/documentos/storage-types"

export const ENV_KEY_G003_STORAGE_ENABLED = "GESTOR_MONEY_STORAGE_G003_ENABLED" as const
export const ENV_KEY_R2_AUDIT_API_TOKEN = "CLOUDFLARE_R2_AUDIT_API_TOKEN" as const
export const G003_STORAGE_DOWNLOAD_MAX_TTL_SEG = 60 as const
export const R2_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/

const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4"
const TIMEOUT_PROBE_MS = 10_000
const DEFAULT_CACHE_TTL_MS = 5 * 60_000

type EnvLike = Record<string, string | undefined>

export type CodigoBloqueioGateStorageG003 =
  | "flag_desligada"
  | "provider_invalido"
  | "config_r2_incompleta"
  | "segredo_em_next_public"
  | "bucket_inexistente"
  | "privacidade_bucket_nao_comprovada"
  | "bucket_publico_detectado"
  | "escopo_credencial_invalido"
  | "verificador_indisponivel"

export type ProvaEscopoCredencialR2 = Readonly<{
  /** A credencial deve estar explicitamente restrita ao bucket configurado. */
  restritoAoBucket: boolean
  /** Deve ser `false`: credenciais globais/admin da conta são recusadas. */
  escopoGlobalConta: boolean
  /** Deve ser `false`: permissão ampla de `ListBuckets` indica privilégio excessivo. */
  podeListarTodosBuckets: boolean
  /** Nome do bucket ao qual o token está efetivamente escopado. */
  bucketAutorizado: string
}>

export type ProvaPrivacidadeBucketR2 = Readonly<{
  /** Estado bruto devolvido por `HeadBucket` (`existe: true`). `publico: null` NÃO basta sozinho. */
  bucketExiste: boolean
  /** Deve ser `false`: subdomínio público `*.r2.dev` desligado. */
  r2DevPublico: boolean | null
  /** Deve ser `0`: nenhum domínio customizado público associado ao bucket. */
  dominiosPublicosCount: number | null
  /** Deve ser `true`: tentativa anônima HTTPS sem credenciais foi recusada (400/401/403). */
  probeAnonimoNegado: boolean | null
  /** Validação de privilégio mínimo da credencial utilizada. */
  escopoCredencial: ProvaEscopoCredencialR2 | null
}>

export interface VerificadorPrivacidadeR2G003 {
  verificarPrivacidadeEEscopo(cfg: Readonly<{
    accountId: string
    bucket: string
    endpoint: string
  }>): Promise<ProvaPrivacidadeBucketR2>
}

export type SondaS3EscopoPort = Readonly<{
  headBucket(bucket: string): Promise<{ ok: true } | { ok: false; status: number | null; name: string }>
  listBuckets(): Promise<{ ok: true } | { ok: false; status: number | null; name: string }>
}>

export type CriarVerificadorPrivacidadeR2Options = Readonly<{
  fetchFn?: typeof fetch
  sondaS3?: SondaS3EscopoPort
  timeoutMs?: number
  cacheTtlMs?: number
  agora?: () => number
}>

/**
 * Avaliação pura e estrita da prova de privacidade real e escopo mínimo do R2.
 * Nunca trata `null`/`undefined` como privado.
 */
export function avaliarProvaPrivacidadeR2G003(
  bucketHead: BucketEstado,
  prova: ProvaPrivacidadeBucketR2 | null | undefined,
  bucketEsperado: string,
): Readonly<{ ok: true; bucket: Readonly<{ existe: true; publico: false }> } | { ok: false; code: CodigoBloqueioGateStorageG003 }> {
  if (!bucketHead.existe || !prova?.bucketExiste) {
    return Object.freeze({ ok: false, code: "bucket_inexistente" })
  }
  if (bucketHead.publico === true || prova.r2DevPublico === true || (typeof prova.dominiosPublicosCount === "number" && prova.dominiosPublicosCount > 0)) {
    return Object.freeze({ ok: false, code: "bucket_publico_detectado" })
  }
  // `publico: null` no HeadBucket (padrão S3 do R2) NUNCA é prova de privacidade:
  // exigimos comprovação positiva explícita dos 3 sinais de privacidade.
  if (
    prova.r2DevPublico !== false
    || prova.dominiosPublicosCount !== 0
    || prova.probeAnonimoNegado !== true
  ) {
    return Object.freeze({ ok: false, code: "privacidade_bucket_nao_comprovada" })
  }
  const escopo = prova.escopoCredencial
  if (
    !escopo
    || escopo.restritoAoBucket !== true
    || escopo.escopoGlobalConta !== false
    || escopo.podeListarTodosBuckets !== false
    || escopo.bucketAutorizado.trim() !== bucketEsperado.trim()
  ) {
    return Object.freeze({ ok: false, code: "escopo_credencial_invalido" })
  }
  return Object.freeze({
    ok: true,
    bucket: Object.freeze({ existe: true as const, publico: false as const }),
  })
}

function erroHttpStatus(err: unknown): { status: number | null; name: string } {
  const name = typeof (err as { name?: unknown } | null)?.name === "string"
    ? (err as { name: string }).name
    : ""
  const code = (err as { $metadata?: { httpStatusCode?: unknown } } | null)?.$metadata?.httpStatusCode
  const status = typeof code === "number" && Number.isInteger(code) ? code : null
  return { status, name }
}

function ehNegado403(res: { status: number | null; name: string }): boolean {
  return (
    res.status === 403
    || res.name === "AccessDenied"
    || res.name === "Forbidden"
    || res.name === "403"
  )
}

type S3MemoEntry = {
  fingerprint: string
  client: S3Client
}

let s3Memo: S3MemoEntry | null = null

function obterS3ClientEscopo(cfg: StorageR2Config): S3Client {
  const fp = createHash("sha256")
    .update(`${cfg.accountId}|${cfg.endpoint}|${cfg.accessKeyId}|${cfg.secretAccessKey}`)
    .digest("hex")
  if (s3Memo && s3Memo.fingerprint === fp) {
    return s3Memo.client
  }
  if (s3Memo) {
    s3Memo.client.destroy?.()
  }
  const client = new S3Client({
    region: "auto",
    endpoint: cfg.endpoint,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    forcePathStyle: true,
  })
  s3Memo = { fingerprint: fp, client }
  return client
}

function criarSondaS3Lazy(cfg: StorageR2Config): SondaS3EscopoPort {
  return {
    async headBucket(bucket: string) {
      const client = obterS3ClientEscopo(cfg)
      try {
        await client.send(new HeadBucketCommand({ Bucket: bucket }))
        return { ok: true }
      } catch (e) {
        return { ok: false, ...erroHttpStatus(e) }
      }
    },
    async listBuckets() {
      const client = obterS3ClientEscopo(cfg)
      try {
        await client.send(new ListBucketsCommand({}))
        return { ok: true }
      } catch (e) {
        return { ok: false, ...erroHttpStatus(e) }
      }
    },
  }
}

async function fetchComTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchFn(url, {
      ...init,
      redirect: "error",
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

async function descartarCorpoResposta(res: Response | null): Promise<void> {
  if (!res) return
  try {
    await res.body?.cancel?.()
  } catch {
    // noop
  }
}

type CacheEntrada = {
  fingerprint: string
  expiresAt: number
  prova: ProvaPrivacidadeBucketR2
}

const cacheVerificacoesOk = new Map<string, CacheEntrada>()

/** Limpa cache em memória e cliente S3 memoizado (uso em testes ou rotação forçada). */
export function limparCacheVerificadorPrivacidadeR2(): void {
  cacheVerificacoesOk.clear()
  if (s3Memo) {
    s3Memo.client.destroy?.()
    s3Memo = null
  }
}

function calcularFingerprint(cfg: StorageR2Config, auditToken: string): string {
  return createHash("sha256")
    .update(`${cfg.accountId}|${cfg.bucket}|${cfg.accessKeyId}|${cfg.secretAccessKey}|${auditToken}`)
    .digest("hex")
}

function lerConfigVerificador(env: EnvLike): { cfg: StorageR2Config; auditToken: string } | null {
  const auditToken = (env[ENV_KEY_R2_AUDIT_API_TOKEN] ?? "").trim()
  if (!auditToken) return null

  let cfg: StorageR2Config
  try {
    cfg = lerStorageR2Config(env)
  } catch {
    return null
  }

  if (!R2_BUCKET_NAME_RE.test(cfg.bucket)) return null
  return { cfg, auditToken }
}

/**
 * Verificação síncrona e ZERO alocação de que o verificador real pode ser instanciado.
 * Não executa IO de rede nem aloca `S3Client`.
 */
export function verificadorPrivacidadeR2Configurado(env: EnvLike = process.env): boolean {
  return lerConfigVerificador(env) !== null
}

/**
 * Verificação síncrona e ZERO IO de que já existe uma prova viva aprovada em cache
 * válida para as credenciais e bucket atuais (sem expirar).
 */
export function possuiProvaPrivacidadeR2EmCache(
  env: EnvLike = process.env,
  agora: () => number = Date.now,
): boolean {
  const parsed = lerConfigVerificador(env)
  if (!parsed) return false
  const cacheKey = `${parsed.cfg.accountId}:${parsed.cfg.bucket}`
  const cached = cacheVerificacoesOk.get(cacheKey)
  if (!cached) return false
  const fp = calcularFingerprint(parsed.cfg, parsed.auditToken)
  return cached.fingerprint === fp && agora() < cached.expiresAt
}

/**
 * Cria o verificador real de privacidade e escopo mínimo do Cloudflare R2 para G003-STORAGE.
 *
 * Retorna `null` (fail-closed) quando `CLOUDFLARE_R2_AUDIT_API_TOKEN` ou a config R2
 * não estão presentes/válidos no ambiente — preservando o bloqueio seguro até configuração completa.
 * O `S3Client` é alocado sob demanda (lazy) somente em cache miss.
 */
export function criarVerificadorPrivacidadeR2Real(
  env: EnvLike = process.env,
  options: CriarVerificadorPrivacidadeR2Options = {},
): VerificadorPrivacidadeR2G003 | null {
  const parsed = lerConfigVerificador(env)
  if (!parsed) return null

  const { cfg, auditToken } = parsed
  const fetchFn = options.fetchFn ?? fetch
  const sondaS3 = options.sondaS3 ?? criarSondaS3Lazy(cfg)
  const timeoutMs = options.timeoutMs ?? TIMEOUT_PROBE_MS
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  const agora = options.agora ?? Date.now
  const fingerprint = calcularFingerprint(cfg, auditToken)
  const cacheKey = `${cfg.accountId}:${cfg.bucket}`

  return {
    async verificarPrivacidadeEEscopo(alvo): Promise<ProvaPrivacidadeBucketR2> {
      if (alvo.accountId !== cfg.accountId || alvo.bucket !== cfg.bucket || alvo.endpoint !== cfg.endpoint) {
        return Object.freeze({
          bucketExiste: false,
          r2DevPublico: null,
          dominiosPublicosCount: null,
          probeAnonimoNegado: null,
          escopoCredencial: null,
        })
      }

      const cached = cacheVerificacoesOk.get(cacheKey)
      if (cached && cached.fingerprint === fingerprint && agora() < cached.expiresAt) {
        return cached.prova
      }

      const cfHeaders = {
        Authorization: `Bearer ${auditToken}`,
        Accept: "application/json",
      }
      const bucketEncoded = encodeURIComponent(cfg.bucket)
      const managedUrl = `${CLOUDFLARE_API_BASE}/accounts/${cfg.accountId}/r2/buckets/${bucketEncoded}/domains/managed`
      const customUrl = `${CLOUDFLARE_API_BASE}/accounts/${cfg.accountId}/r2/buckets/${bucketEncoded}/domains/custom`
      const anonUrl = `${cfg.endpoint}/${bucketEncoded}/gastos/v1/__g003_anon_probe__/__probe__`
      const outroBucket = cfg.bucket === "omni-g003-scope-probe-invalid"
        ? "omni-g003-scope-probe-invalid-alt"
        : "omni-g003-scope-probe-invalid"

      const [managedRes, customRes, anonRes, headAlvo, listRes, headOutro] = await Promise.all([
        fetchComTimeout(fetchFn, managedUrl, { method: "GET", headers: cfHeaders }, timeoutMs).catch(() => null),
        fetchComTimeout(fetchFn, customUrl, { method: "GET", headers: cfHeaders }, timeoutMs).catch(() => null),
        fetchComTimeout(fetchFn, anonUrl, { method: "GET" }, timeoutMs).catch(() => null),
        sondaS3.headBucket(cfg.bucket),
        sondaS3.listBuckets(),
        sondaS3.headBucket(outroBucket),
      ])

      let r2DevPublico: boolean | null = null
      if (managedRes?.ok) {
        try {
          const json = (await managedRes.json()) as {
            success?: unknown
            result?: { enabled?: unknown }
          }
          if (json?.success === true && typeof json?.result?.enabled === "boolean") {
            r2DevPublico = json.result.enabled
          }
        } catch {
          r2DevPublico = null
        }
      } else {
        await descartarCorpoResposta(managedRes)
      }

      let dominiosPublicosCount: number | null = null
      if (customRes?.ok) {
        try {
          const json = (await customRes.json()) as {
            success?: unknown
            result?: { domains?: unknown }
          }
          if (json?.success === true && Array.isArray(json?.result?.domains)) {
            dominiosPublicosCount = json.result.domains.length
          }
        } catch {
          dominiosPublicosCount = null
        }
      } else {
        await descartarCorpoResposta(customRes)
      }

      // Apenas 400/401/403 comprovam bloqueio de autenticação/autorização no endpoint S3 do R2.
      // 2xx, 3xx ou 404 (que pode ocorrer em bucket público para chave inexistente) NUNCA aprovam.
      const probeAnonimoNegado: boolean | null = anonRes
        ? anonRes.status === 400 || anonRes.status === 401 || anonRes.status === 403
        : null
      await descartarCorpoResposta(anonRes)

      const bucketExiste = headAlvo.ok
      const podeListarTodosBuckets = listRes.ok ? true : !ehNegado403(listRes)
      const outroNegado403 = !headOutro.ok && ehNegado403(headOutro)
      const restritoAoBucket = bucketExiste && !podeListarTodosBuckets && outroNegado403
      const escopoGlobalConta = podeListarTodosBuckets || !outroNegado403

      const prova: ProvaPrivacidadeBucketR2 = Object.freeze({
        bucketExiste,
        r2DevPublico,
        dominiosPublicosCount,
        probeAnonimoNegado,
        escopoCredencial: Object.freeze({
          restritoAoBucket,
          escopoGlobalConta,
          podeListarTodosBuckets,
          bucketAutorizado: restritoAoBucket ? cfg.bucket : "",
        }),
      })

      // Cacheia SOMENTE provas integralmente aprovadas pela avaliação canônica.
      const avaliacao = avaliarProvaPrivacidadeR2G003(
        { existe: bucketExiste, publico: null },
        prova,
        cfg.bucket,
      )
      if (avaliacao.ok && cacheTtlMs > 0) {
        cacheVerificacoesOk.set(cacheKey, {
          fingerprint,
          expiresAt: agora() + cacheTtlMs,
          prova,
        })
      } else {
        cacheVerificacoesOk.delete(cacheKey)
      }

      return prova
    },
  }
}
