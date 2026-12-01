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

  const auditTokenPresente = Boolean(process.env[ENV_KEY_R2_AUDIT_API_TOKEN]?.trim())
  if (!auditTokenPresente) faltando.push(ENV_KEY_R2_AUDIT_API_TOKEN)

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

  if (bloqueioPre || !cfg || !verificador) {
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

  const probeId = `probe-${crypto.randomUUID().slice(0, 12)}`
  const pathSintetico = `gastos/v1/__homolog_probe_002__/${probeId}`
  const payload = Buffer.from(`OMNI_G003_SYNTHETIC_PROBE:${probeId}\n`, "utf8")
  const sha256Esperado = crypto.createHash("sha256").update(payload).digest("hex")

  const roundtrip: Record<string, unknown> = {}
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
    const dlRes = await fetch(dl.signedUrl, { method: "GET", redirect: "error" })
    const dlBytes = Buffer.from(await dlRes.arrayBuffer())
    const dlSha = crypto.createHash("sha256").update(dlBytes).digest("hex")
    const disp = (dlRes.headers.get("content-disposition") ?? "").toLowerCase()
    const cacheCtrl = (dlRes.headers.get("cache-control") ?? "").toLowerCase()
    roundtrip.signedDownloadOk =
      dlRes.status === 200
      && dl.expiresInSec <= G003_STORAGE_DOWNLOAD_MAX_TTL_SEG
      && dlSha === sha256Esperado
      && disp.startsWith("attachment;")
      && cacheCtrl.includes("no-store")

    const strippedUrl = dl.signedUrl.split("?")[0]
    const anonRes = await fetch(strippedUrl, { method: "GET", redirect: "error" })
    await anonRes.body?.cancel?.().catch(() => {})
    roundtrip.acessoAnonimoNegado = anonRes.status === 400 || anonRes.status === 401 || anonRes.status === 403
  } finally {
    let cleanupOk = false
    try {
      await storageR2.removerObjeto(pathSintetico)
      const apos = await storageR2.obterMetadata(pathSintetico)
      cleanupOk = apos === null
    } catch {
      cleanupOk = false
    }
    roundtrip.cleanupOk = cleanupOk
  }

  resultado.roundtrip = roundtrip
  resultado.ok = Boolean(
    avaliacao.ok
    && roundtrip.uploadExclusivoOk
    && roundtrip.sobrescritaBloqueada
    && roundtrip.metadataOk
    && roundtrip.sha256Ok
    && roundtrip.signedDownloadOk
    && roundtrip.acessoAnonimoNegado
    && roundtrip.cleanupOk,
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
      const res = await fetch("https://api.openai.com/v1/models/gpt-4o-mini", {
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
