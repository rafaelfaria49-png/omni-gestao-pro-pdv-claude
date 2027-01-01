/**
 * Verificação operacional (zero segredos) de IA (G009/G010) e Storage Privado R2 (G003-STORAGE).
 *
 * Uso (somente pelo agente de runtime/operador no ambiente alvo com envs carregadas):
 *   npx tsx scripts/verify-gestor-money-ai-storage.ts [--r2-roundtrip] [--ai-check]
 *
 * Garantias:
 * - Zero `import "server-only"` na cadeia de imports (executa diretamente com `npx tsx`).
 * - Nunca imprime segredos, chaves, tokens, URLs assinadas ou conteúdo sensível.
 * - Usa exclusivamente objetos sintéticos sob `gastos/v1/__homolog_probe_002__/...`
 *   e remove todo artefato sintético em `finally`.
 * - Jamais toca no namespace `contador/...`, banco de produção ou dados reais de clientes.
 */
import crypto from "node:crypto"
import { HeadBucketCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import {
  ENV_KEY_PROVIDER,
  lerStorageProvider,
  lerStorageR2Config,
  StorageConfigError,
  StorageProviderError,
} from "../lib/contador/documentos/config"
import {
  enviarConteudoPrivadoExclusivoR2,
  StorageConflitoExclusivoError,
  storageR2,
} from "../lib/contador/documentos/storage-r2"
import {
  avaliarProvaPrivacidadeR2G003,
  criarVerificadorPrivacidadeR2Real,
  ENV_KEY_G003_STORAGE_ENABLED,
  ENV_KEY_R2_AUDIT_API_TOKEN,
  G003_STORAGE_DOWNLOAD_MAX_TTL_SEG,
  R2_BUCKET_NAME_RE,
} from "../lib/gastos/documentos-storage-verificador-core"
import { diagnosticarCapacidadesMultimodais } from "../lib/gestor-money-assistente/multimodal/contratos"
import { MODELO_TEXTO_E_FOTO } from "../lib/gestor-money-assistente/modelos-ia"

const JURISDICOES_R2 = ["default", "eu", "us", "fedramp", "fedramp-high"] as const

async function auditarOutrosBuckets(cfg: ReturnType<typeof lerStorageR2Config>, auditToken: string) {
  const inventario = await Promise.all(JURISDICOES_R2.map(async jurisdicao => {
    const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/r2/buckets`)
    url.searchParams.set("per_page", "1000")
    const inventarioIncompleto = { jurisdicao, inventarioCompleto: false, buckets: [] as string[] }
    const buckets = new Set<string>()
    const cursores = new Set<string>()
    const signal = AbortSignal.timeout(30_000)
    let total: number | undefined
    do {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${auditToken}`, "cf-r2-jurisdiction": jurisdicao },
        redirect: "error",
        signal,
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { errors?: { code?: number }[] } | null
        const erros = Array.isArray(body?.errors) ? body.errors : []
        const codigos = erros.map(erro => erro.code)
          .filter((codigo): codigo is number => typeof codigo === "number" && Number.isInteger(codigo))
        return { ...inventarioIncompleto, status: res.status, codigos }
      }
      const pagina = await res.json() as {
        success?: boolean
        result?: { buckets?: { name?: string }[] }
        result_info?: { total_count?: number; cursor?: string }
      }
      if (pagina.success !== true || !Array.isArray(pagina.result?.buckets)
        || !Number.isInteger(pagina.result_info?.total_count)) {
        return { ...inventarioIncompleto, status: res.status }
      }
      total ??= pagina.result_info!.total_count
      if (total !== pagina.result_info!.total_count) {
        return { ...inventarioIncompleto, status: res.status }
      }
      for (const { name } of pagina.result.buckets) {
        if (!name || !R2_BUCKET_NAME_RE.test(name) || buckets.has(name)) {
          return { ...inventarioIncompleto, status: res.status }
        }
        buckets.add(name)
      }
      const cursor = pagina.result_info?.cursor
      if (!cursor) break
      if (cursores.has(cursor)) {
        return { ...inventarioIncompleto, status: res.status }
      }
      cursores.add(cursor)
      url.searchParams.set("cursor", cursor)
    } while (true)
    return { jurisdicao, inventarioCompleto: buckets.size === total, status: 200, buckets: [...buckets] }
  }))

  const prefixo = `gastos/v1/__homolog_scope__/${crypto.randomUUID()}/`
  const resultados = await Promise.all(inventario.map(async lote => {
    const { jurisdicao, inventarioCompleto, status, buckets } = lote
    const outros = jurisdicao === "default" ? buckets.filter(bucket => bucket !== cfg.bucket) : buckets
    let negados = 0
    if (inventarioCompleto && outros.length) {
      const endpoint = jurisdicao === "default" ? cfg.endpoint : `https://${cfg.accountId}.${jurisdicao}.r2.cloudflarestorage.com`
      const client = new S3Client({
        region: "auto",
        endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      })
      try {
        for (const bucket of outros) {
          const sonda = { abortSignal: AbortSignal.timeout(10_000) }
          const [head, listar] = await Promise.allSettled([
            client.send(new HeadBucketCommand({ Bucket: bucket }), sonda),
            client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefixo, MaxKeys: 1 }), sonda),
          ])
          const headNegado = head.status === "rejected" && head.reason?.$metadata?.httpStatusCode === 403
          const listarNegado = listar.status === "rejected" && listar.reason?.$metadata?.httpStatusCode === 403
            && (listar.reason?.name === "AccessDenied" || listar.reason?.name === "Forbidden")
          if (headNegado && listarNegado) negados++
        }
      } finally {
        client.destroy()
      }
    }
    const codigos = "codigos" in lote ? lote.codigos : undefined
    return { jurisdicao, inventarioCompleto, status, outrosBuckets: outros.length, negados, codigos }
  }))

  const bucketAlvoNoInventario = inventario.some(lote => lote.jurisdicao === "default" && lote.buckets.includes(cfg.bucket))
  return {
    ok: bucketAlvoNoInventario && resultados.every(lote => lote.inventarioCompleto && lote.negados === lote.outrosBuckets),
    bucketAlvoNoInventario,
    jurisdicoes: resultados,
  }
}

async function verificarR2(executarRoundtrip: boolean) {
  const faltando: string[] = []
  const flagHabilitada = (process.env[ENV_KEY_G003_STORAGE_ENABLED] ?? "").trim().toLowerCase() === "true"
  if (!flagHabilitada) faltando.push(ENV_KEY_G003_STORAGE_ENABLED)

  let providerOk = false
  try {
    lerStorageProvider(process.env)
    providerOk = true
  } catch (e) {
    if (e instanceof StorageProviderError) faltando.push(ENV_KEY_PROVIDER)
  }

  let cfg: ReturnType<typeof lerStorageR2Config> | null = null
  let segredoPublico = false
  try {
    const lida = lerStorageR2Config(process.env)
    if (!R2_BUCKET_NAME_RE.test(lida.bucket)) {
      faltando.push("R2_BUCKET (formato inválido)")
    } else {
      cfg = lida
    }
  } catch (e) {
    if (e instanceof StorageConfigError) {
      faltando.push(...e.faltando)
      segredoPublico = e.faltando.some(item => item.includes("NEXT_PUBLIC"))
    }
  }

  const auditToken = process.env[ENV_KEY_R2_AUDIT_API_TOKEN]?.trim()
  if (!auditToken) faltando.push(ENV_KEY_R2_AUDIT_API_TOKEN)

  const verificador = criarVerificadorPrivacidadeR2Real(process.env)
  const bloqueioPre = segredoPublico
    ? "segredo_em_next_public"
    : !flagHabilitada
      ? "flag_desligada"
      : !providerOk
        ? "provider_invalido"
        : !cfg
          ? "config_r2_incompleta"
          : !verificador
            ? "privacidade_bucket_nao_comprovada"
            : null

  if (bloqueioPre || !cfg || !verificador || !auditToken) {
    return {
      ok: false,
      etapa: "config",
      bloqueioCodigo: bloqueioPre ?? "privacidade_bucket_nao_comprovada",
      variaveisFaltando: faltando,
    }
  }

  const head = await storageR2.verificarBucket()
  const prova = await verificador.verificarPrivacidadeEEscopo({
    accountId: cfg.accountId,
    bucket: cfg.bucket,
    endpoint: cfg.endpoint,
  })
  const avaliacao = avaliarProvaPrivacidadeR2G003(head, prova, cfg.bucket)

  const resultado: Record<string, unknown> = {
    ok: avaliacao.ok,
    bloqueioCodigo: avaliacao.ok ? null : avaliacao.code,
    bucketExiste: prova.bucketExiste,
    r2DevPublico: prova.r2DevPublico,
    dominiosPublicosCount: prova.dominiosPublicosCount,
    probeAnonimoNegado: prova.probeAnonimoNegado,
    escopoCredencial: prova.escopoCredencial
      ? {
          restritoAoBucket: prova.escopoCredencial.restritoAoBucket,
          escopoGlobalConta: prova.escopoCredencial.escopoGlobalConta,
          podeListarTodosBuckets: prova.escopoCredencial.podeListarTodosBuckets,
          bucketAutorizadoCorresponde: prova.escopoCredencial.bucketAutorizado === cfg.bucket,
        }
      : null,
  }

  if (!avaliacao.ok || !executarRoundtrip) {
    return resultado
  }

  const escopoReal = await auditarOutrosBuckets(cfg, auditToken).catch(() => null)
  resultado.escopoBucketsReais = escopoReal
  if (!escopoReal?.ok) {
    resultado.ok = false
    resultado.bloqueioCodigo = "escopo_buckets_reais_nao_comprovado"
    if (!escopoReal?.bucketAlvoNoInventario || escopoReal.jurisdicoes.some(lote => lote.negados !== lote.outrosBuckets)) {
      return resultado
    }
  }

  const probeId = `probe-${crypto.randomUUID()}`
  const pathSintetico = `gastos/v1/__homolog_probe_002__/${probeId}`
  const payload = Buffer.from(`OMNI_G003_SYNTHETIC_PROBE:${probeId}\n`, "utf8")
  const sha256Esperado = crypto.createHash("sha256").update(payload).digest("hex")

  const roundtrip: Record<string, unknown> = {}
  let removerFixture = true
  try {
    await enviarConteudoPrivadoExclusivoR2(pathSintetico, payload, "text/plain", process.env)
    roundtrip.uploadExclusivoOk = true

    try {
      await enviarConteudoPrivadoExclusivoR2(pathSintetico, Buffer.from("overwrite"), "text/plain", process.env)
      roundtrip.sobrescritaBloqueada = false
    } catch (err) {
      roundtrip.sobrescritaBloqueada = err instanceof StorageConflitoExclusivoError
    }

    const meta = await storageR2.obterMetadata(pathSintetico)
    roundtrip.metadataOk = meta?.bytes === payload.length && meta?.mime === "text/plain"

    const baixado = await storageR2.abrirConteudoPrivado(pathSintetico)
    const sha256Lido = crypto.createHash("sha256").update(baixado).digest("hex")
    roundtrip.sha256Ok = sha256Lido === sha256Esperado

    const dl = await storageR2.criarDownloadAssinado(
      pathSintetico,
      "comprovante-sintetico.txt",
      G003_STORAGE_DOWNLOAD_MAX_TTL_SEG,
    )
    const urlAssinada = new URL(dl.signedUrl)
    const ttlNaAssinatura = Number(urlAssinada.searchParams.get("X-Amz-Expires"))
    const dlRes = await fetch(urlAssinada, { redirect: "error", signal: AbortSignal.timeout(10_000) })
    const dlBytes = Buffer.from(await dlRes.arrayBuffer())
    const dlSha = crypto.createHash("sha256").update(dlBytes).digest("hex")
    const disp = (dlRes.headers.get("content-disposition") ?? "").toLowerCase()
    const cacheCtrl = (dlRes.headers.get("cache-control") ?? "").toLowerCase().split(",").map(item => item.trim())
    roundtrip.ttlAssinadoOk = Number.isInteger(ttlNaAssinatura)
      && ttlNaAssinatura > 0
      && ttlNaAssinatura <= G003_STORAGE_DOWNLOAD_MAX_TTL_SEG
      && ttlNaAssinatura === dl.expiresInSec
    roundtrip.cacheControlPrivadoOk = cacheCtrl.includes("private") && cacheCtrl.includes("no-store")
    roundtrip.signedDownloadOk =
      dlRes.status === 200
      && roundtrip.ttlAssinadoOk
      && dlSha === sha256Esperado
      && disp.startsWith("attachment;")
      && roundtrip.cacheControlPrivadoOk

    urlAssinada.search = ""
    const anonRes = await fetch(urlAssinada, { redirect: "error", signal: AbortSignal.timeout(10_000) })
    await anonRes.body?.cancel?.().catch(() => {})
    roundtrip.acessoAnonimoNegado = anonRes.status === 400 || anonRes.status === 401 || anonRes.status === 403
  } catch (erro) {
    if (erro instanceof StorageConflitoExclusivoError && !roundtrip.uploadExclusivoOk) removerFixture = false
    roundtrip.erro = "falha_operacao_r2"
  } finally {
    let cleanupOk = !removerFixture
    try {
      if (removerFixture) {
        await storageR2.removerObjeto(pathSintetico)
        cleanupOk = await storageR2.obterMetadata(pathSintetico) === null
      }
    } catch {
      cleanupOk = false
    }
    roundtrip.cleanupOk = cleanupOk
  }

  resultado.roundtrip = roundtrip
  resultado.ok = Boolean(
    avaliacao.ok
    && escopoReal?.ok
    && roundtrip.uploadExclusivoOk
    && roundtrip.sobrescritaBloqueada
    && roundtrip.metadataOk
    && roundtrip.sha256Ok
    && roundtrip.signedDownloadOk
    && roundtrip.acessoAnonimoNegado
    && roundtrip.cleanupOk
    && !roundtrip.erro,
  )
  return resultado
}

async function verificarIa(liveProbe: boolean) {
  const diag = diagnosticarCapacidadesMultimodais(process.env, {
    canalOficialDisponivel: false,
    storagePermanenteDisponivel: false,
    storageMotivo: "verificado separadamente",
  })
  const base: Record<string, unknown> = {
    audioProvider: diag.audioG009.providerId,
    audioConfigurado: diag.audioG009.providerConfigurado,
    audioHomologadoFlag: diag.audioG009.homologacaoConcluida,
    documentoProvider: diag.documentoG010.providerId,
    documentoConfigurado: diag.documentoG010.providerConfigurado,
    documentoHomologadoFlag: diag.documentoG010.homologacaoConcluida,
  }
  if (liveProbe && process.env.OPENAI_API_KEY?.trim()) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const res = await fetch(`https://api.openai.com/v1/models/${MODELO_TEXTO_E_FOTO}`, {
        method: "GET",
        redirect: "error",
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY.trim()}` },
        signal: controller.signal,
      })
      await res.body?.cancel?.().catch(() => {})
      base.openaiAuthReachable = res.status === 200
    } catch {
      base.openaiAuthReachable = false
    } finally {
      clearTimeout(timer)
    }
  }
  return base
}

async function main() {
  const args = new Set(process.argv.slice(2))
  const r2Roundtrip = args.has("--r2-roundtrip")
  const aiCheck = args.has("--ai-check")
  const [r2, ia] = await Promise.all([verificarR2(r2Roundtrip), verificarIa(aiCheck)])
  const saida = {
    checkedAt: new Date().toISOString(),
    ia,
    r2,
  }
  console.log(JSON.stringify(saida, null, 2))
  if (!r2.ok) process.exitCode = 2
}

main().catch(() => {
  console.error(JSON.stringify({ ok: false, error: "falha_verificacao_operacional" }))
  process.exit(1)
})
