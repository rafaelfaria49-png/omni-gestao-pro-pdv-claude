import { afterEach, describe, expect, it, vi } from "vitest"
import { DocumentoStorageFixture, documentoStorageRef } from "./documentos-fixture"
import {
  avaliarProvaPrivacidadeR2G003,
  criarStoragePrivadoR2G003,
  GateStorageG003Error,
  type EventoAuditoriaStorageG003,
} from "./documentos-storage"
import {
  criarVerificadorPrivacidadeR2Real,
  ENV_KEY_R2_AUDIT_API_TOKEN,
  limparCacheVerificadorPrivacidadeR2,
  possuiProvaPrivacidadeR2EmCache,
  verificadorPrivacidadeR2Configurado,
  type SondaS3EscopoPort,
} from "./documentos-storage-verificador"
import { diagnosticarStorageComprovantes } from "@/lib/gestor-money/server/documents-adapter"

const ENV_BASE_R2: Record<string, string> = {
  GESTOR_MONEY_STORAGE_G003_ENABLED: "true",
  CONTADOR_STORAGE_PROVIDER: "r2",
  R2_ACCOUNT_ID: "acct_homolog_002",
  R2_ACCESS_KEY_ID: "ak-synthetic-002-never-leak",
  R2_SECRET_ACCESS_KEY: "sk-synthetic-002-never-leak",
  R2_BUCKET: "omni-contador-documentos-prod",
  [ENV_KEY_R2_AUDIT_API_TOKEN]: "cf-audit-token-synthetic-never-leak",
}

function criarFetchMock(opcoes: {
  r2DevEnabled?: boolean
  customDomains?: string[]
  anonStatus?: number
  managedStatus?: number
  customStatus?: number
} = {}): typeof fetch {
  const {
    r2DevEnabled = false,
    customDomains = [],
    anonStatus = 403,
    managedStatus = 200,
    customStatus = 200,
  } = opcoes

  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.redirect).toBe("error")
    const url = String(input)
    if (url.includes("/domains/managed")) {
      return new Response(
        JSON.stringify({ success: managedStatus === 200, result: { enabled: r2DevEnabled } }),
        { status: managedStatus, headers: { "Content-Type": "application/json" } },
      )
    }
    if (url.includes("/domains/custom")) {
      return new Response(
        JSON.stringify({
          success: customStatus === 200,
          result: { domains: customDomains.map(d => ({ domain: d })) },
        }),
        { status: customStatus, headers: { "Content-Type": "application/json" } },
      )
    }
    if (url.includes(".r2.cloudflarestorage.com/")) {
      // Probe anônimo jamais pode enviar Authorization
      const headers = new Headers(init?.headers)
      expect(headers.get("authorization")).toBeNull()
      return new Response("AccessDenied", { status: anonStatus })
    }
    throw new Error(`URL inesperada: ${url}`)
  }) as unknown as typeof fetch
}

function criarSondaS3Mock(opcoes: {
  headTargetOk?: boolean
  listBucketsStatus?: number | "OK"
  headOtherStatus?: number | "OK"
} = {}): SondaS3EscopoPort {
  const { headTargetOk = true, listBucketsStatus = 403, headOtherStatus = 403 } = opcoes
  return {
    async headBucket(bucket: string) {
      if (bucket === ENV_BASE_R2.R2_BUCKET) {
        return headTargetOk ? { ok: true } : { ok: false, status: 404, name: "NotFound" }
      }
      if (headOtherStatus === "OK") return { ok: true }
      return { ok: false, status: headOtherStatus, name: headOtherStatus === 403 ? "AccessDenied" : "NotFound" }
    },
    async listBuckets() {
      if (listBucketsStatus === "OK") return { ok: true }
      return { ok: false, status: listBucketsStatus, name: listBucketsStatus === 403 ? "AccessDenied" : "Error" }
    },
  }
}

describe("G003-STORAGE — Verificador real de privacidade e escopo mínimo Cloudflare R2", () => {
  afterEach(() => {
    limparCacheVerificadorPrivacidadeR2()
  })

  it("retorna null (fail-closed) sem CLOUDFLARE_R2_AUDIT_API_TOKEN ou com segredo em NEXT_PUBLIC_*", () => {
    const semToken = { ...ENV_BASE_R2 }
    delete semToken[ENV_KEY_R2_AUDIT_API_TOKEN]
    expect(criarVerificadorPrivacidadeR2Real(semToken)).toBeNull()

    const diagSemToken = diagnosticarStorageComprovantes(semToken)
    expect(diagSemToken.runtimeLiberado).toBe(false)
    expect(diagSemToken.bloqueioCodigo).toBe("privacidade_bucket_nao_comprovada")
    expect(diagSemToken.variaveisFaltando).toContain(ENV_KEY_R2_AUDIT_API_TOKEN)

    const vazado = { ...ENV_BASE_R2, NEXT_PUBLIC_CLOUDFLARE_R2_AUDIT_API_TOKEN: "vazado" }
    expect(criarVerificadorPrivacidadeR2Real(vazado)).toBeNull()
    const diagVazado = diagnosticarStorageComprovantes(vazado)
    expect(diagVazado.runtimeLiberado).toBe(false)
    expect(diagVazado.bloqueioCodigo).toBe("segredo_em_next_public")
    expect(JSON.stringify(diagVazado)).not.toContain("cf-audit-token-synthetic-never-leak")
    expect(JSON.stringify(diagVazado)).not.toContain("ak-synthetic-002-never-leak")
    expect(JSON.stringify(diagVazado)).not.toContain("sk-synthetic-002-never-leak")

    // Quando CLOUDFLARE_R2_AUDIT_API_TOKEN está presente mas R2_BUCKET é inválido, não acusa falta do token.
    const bucketInvalido = { ...ENV_BASE_R2, R2_BUCKET: "INVALID_UPPERCASE" }
    expect(verificadorPrivacidadeR2Configurado(bucketInvalido)).toBe(false)
    const diagBucketInv = diagnosticarStorageComprovantes(bucketInvalido)
    expect(diagBucketInv.bloqueioCodigo).toBe("config_r2_incompleta")
    expect(diagBucketInv.variaveisFaltando).not.toContain(ENV_KEY_R2_AUDIT_API_TOKEN)
  })

  it("diagnosticarStorageComprovantes reporta honestamente privacidadeComprovadaNoRuntime=false antes da primeira sonda real e true após cache válido", async () => {
    expect(verificadorPrivacidadeR2Configurado(ENV_BASE_R2)).toBe(true)
    expect(possuiProvaPrivacidadeR2EmCache(ENV_BASE_R2)).toBe(false)

    const diagAntes = diagnosticarStorageComprovantes(ENV_BASE_R2)
    expect(diagAntes.runtimeLiberado).toBe(true)
    expect(diagAntes.bloqueioCodigo).toBeNull()
    expect(diagAntes.privacidadeComprovadaNoRuntime).toBe(false)
    expect(diagAntes.motivo).toContain("será verificada em runtime")

    const verificador = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
      fetchFn: criarFetchMock(),
      sondaS3: criarSondaS3Mock(),
    })!
    await verificador.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint: `https://${ENV_BASE_R2.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    })

    expect(possuiProvaPrivacidadeR2EmCache(ENV_BASE_R2)).toBe(true)
    const diagDepois = diagnosticarStorageComprovantes(ENV_BASE_R2)
    expect(diagDepois.privacidadeComprovadaNoRuntime).toBe(true)
    expect(diagDepois.motivo).toContain("Cloudflare R2 privado verificado")
  })

  it("comprova bucket privado (r2.dev OFF, 0 domínios, sonda anônima 403, token bucket-scoped) e libera G003-STORAGE", async () => {
    const fetchMock = criarFetchMock({ r2DevEnabled: false, customDomains: [], anonStatus: 403 })
    const sondaS3 = criarSondaS3Mock({ headTargetOk: true, listBucketsStatus: 403, headOtherStatus: 403 })

    let agora = 10_000
    const verificador = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
      fetchFn: fetchMock,
      sondaS3,
      agora: () => agora,
      cacheTtlMs: 60_000,
    })
    expect(verificador).not.toBeNull()

    const endpoint = `https://${ENV_BASE_R2.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    const prova = await verificador!.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint,
    })

    expect(prova).toEqual({
      bucketExiste: true,
      r2DevPublico: false,
      dominiosPublicosCount: 0,
      probeAnonimoNegado: true,
      escopoCredencial: {
        restritoAoBucket: true,
        escopoGlobalConta: false,
        podeListarTodosBuckets: false,
        bucketAutorizado: ENV_BASE_R2.R2_BUCKET,
      },
    })
    expect(avaliarProvaPrivacidadeR2G003({ existe: true, publico: null }, prova, ENV_BASE_R2.R2_BUCKET)).toEqual({
      ok: true,
      bucket: { existe: true, publico: false },
    })

    // Segunda chamada dentro do TTL usa cache (não refaz IO externo)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    await verificador!.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint,
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)

    // Após expirar TTL, revalida contra Cloudflare/R2
    agora += 61_000
    await verificador!.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint,
    })
    expect(fetchMock).toHaveBeenCalledTimes(6)

    // Rotação de credencial invalida cache imediatamente
    const verificadorRotacionado = criarVerificadorPrivacidadeR2Real(
      { ...ENV_BASE_R2, R2_ACCESS_KEY_ID: "ak-rotacionado-003" },
      { fetchFn: fetchMock, sondaS3, agora: () => agora, cacheTtlMs: 60_000 },
    )
    await verificadorRotacionado!.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint,
    })
    expect(fetchMock).toHaveBeenCalledTimes(9)
  })

  it("bloqueia quando r2.dev está ativo, há domínio customizado público ou acesso anônimo não é negado (200 ou 404)", async () => {
    const endpoint = `https://${ENV_BASE_R2.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    const sondaOk = criarSondaS3Mock()

    // r2.dev ativo
    const vR2Dev = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
      fetchFn: criarFetchMock({ r2DevEnabled: true }),
      sondaS3: sondaOk,
    })!
    const pR2Dev = await vR2Dev.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint,
    })
    expect(avaliarProvaPrivacidadeR2G003({ existe: true, publico: null }, pR2Dev, ENV_BASE_R2.R2_BUCKET)).toEqual({
      ok: false,
      code: "bucket_publico_detectado",
    })

    // Domínio customizado público
    const vCustom = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
      fetchFn: criarFetchMock({ customDomains: ["arquivos.exemplo.com.br"] }),
      sondaS3: sondaOk,
    })!
    const pCustom = await vCustom.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint,
    })
    expect(avaliarProvaPrivacidadeR2G003({ existe: true, publico: null }, pCustom, ENV_BASE_R2.R2_BUCKET)).toEqual({
      ok: false,
      code: "bucket_publico_detectado",
    })

    // Acesso anônimo retornando 200 ou 404 (nunca aceito como prova de negação!)
    for (const status of [200, 404]) {
      const vAnon = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
        fetchFn: criarFetchMock({ anonStatus: status }),
        sondaS3: sondaOk,
      })!
      const pAnon = await vAnon.verificarPrivacidadeEEscopo({
        accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
        bucket: ENV_BASE_R2.R2_BUCKET,
        endpoint,
      })
      expect(pAnon.probeAnonimoNegado).toBe(false)
      expect(avaliarProvaPrivacidadeR2G003({ existe: true, publico: null }, pAnon, ENV_BASE_R2.R2_BUCKET)).toEqual({
        ok: false,
        code: "privacidade_bucket_nao_comprovada",
      })
    }
  })

  it("bloqueia credenciais superprivilegiadas (ListBuckets permitido ou HeadBucket de outro bucket com 404/200)", async () => {
    const endpoint = `https://${ENV_BASE_R2.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    const fetchOk = criarFetchMock()

    // ListBuckets permitido (escopo global)
    const vList = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
      fetchFn: fetchOk,
      sondaS3: criarSondaS3Mock({ listBucketsStatus: "OK", headOtherStatus: 403 }),
    })!
    const pList = await vList.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint,
    })
    expect(avaliarProvaPrivacidadeR2G003({ existe: true, publico: null }, pList, ENV_BASE_R2.R2_BUCKET)).toEqual({
      ok: false,
      code: "escopo_credencial_invalido",
    })

    // HeadBucket em outro bucket retorna 404 em vez de 403 (permissão ampla na conta)
    const vOther = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
      fetchFn: fetchOk,
      sondaS3: criarSondaS3Mock({ listBucketsStatus: 403, headOtherStatus: 404 }),
    })!
    const pOther = await vOther.verificarPrivacidadeEEscopo({
      accountId: ENV_BASE_R2.R2_ACCOUNT_ID,
      bucket: ENV_BASE_R2.R2_BUCKET,
      endpoint,
    })
    expect(avaliarProvaPrivacidadeR2G003({ existe: true, publico: null }, pOther, ENV_BASE_R2.R2_BUCKET)).toEqual({
      ok: false,
      code: "escopo_credencial_invalido",
    })
  })

  it("integra verificador real com criarStoragePrivadoR2G003, isola namespaces por perfil e falha fechado em erro de API", async () => {
    const fixtureBase = new DocumentoStorageFixture()
    const eventos: EventoAuditoriaStorageG003[] = []
    const baseFake = {
      verificarBucket: async () => ({ existe: true, publico: null }),
      enviarConteudoPrivado: fixtureBase.enviarConteudoPrivado.bind(fixtureBase),
      obterMetadata: fixtureBase.obterMetadata.bind(fixtureBase),
      abrirConteudoPrivado: fixtureBase.abrirConteudoPrivado.bind(fixtureBase),
      criarDownloadAssinado: fixtureBase.criarDownloadAssinado.bind(fixtureBase),
      removerObjeto: fixtureBase.removerObjeto.bind(fixtureBase),
    }

    const verificadorOk = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
      fetchFn: criarFetchMock(),
      sondaS3: criarSondaS3Mock(),
    })!

    const storage = criarStoragePrivadoR2G003({
      env: ENV_BASE_R2,
      storageBase: baseFake,
      verificadorPrivacidade: verificadorOk,
      onAuditoria: ev => eventos.push(ev),
    })

    expect(await storage.verificarBucket()).toEqual({ existe: true, publico: false })

    // Isolamento de namespace entre perfil pessoal, loja 1 e loja 2
    const refPessoal = documentoStorageRef("perfil_pessoal_u1", "doc_01")
    const refLoja1 = documentoStorageRef("perfil_empresa_loja1", "doc_01")
    const refLoja2 = documentoStorageRef("perfil_empresa_loja2", "doc_01")
    expect(new Set([refPessoal, refLoja1, refLoja2]).size).toBe(3)
    expect(refPessoal.startsWith("gastos/v1/perfil_pessoal_u1/")).toBe(true)
    expect(refLoja1.startsWith("gastos/v1/perfil_empresa_loja1/")).toBe(true)
    expect(refLoja2.startsWith("gastos/v1/perfil_empresa_loja2/")).toBe(true)

    await storage.enviarConteudoPrivado(refPessoal, Buffer.from("pessoal"), "text/plain")
    await storage.enviarConteudoPrivado(refLoja1, Buffer.from("loja1"), "text/plain")
    expect((await storage.abrirConteudoPrivado(refPessoal)).toString()).toBe("pessoal")
    expect((await storage.abrirConteudoPrivado(refLoja1)).toString()).toBe("loja1")
    await expect(storage.abrirConteudoPrivado(refLoja2)).rejects.toMatchObject({ status: 404 })

    // Falha na API Cloudflare (503) devolve publico: null -> gate bloqueado sem cachear
    limparCacheVerificadorPrivacidadeR2()
    const verificadorFalhaApi = criarVerificadorPrivacidadeR2Real(ENV_BASE_R2, {
      fetchFn: criarFetchMock({ managedStatus: 503 }),
      sondaS3: criarSondaS3Mock(),
    })!
    const storageFalha = criarStoragePrivadoR2G003({
      env: ENV_BASE_R2,
      storageBase: baseFake,
      verificadorPrivacidade: verificadorFalhaApi,
    })
    expect(await storageFalha.verificarBucket()).toEqual({ existe: true, publico: null })

    // Sem flag habilitada: GateStorageG003Error (503)
    expect(() =>
      criarStoragePrivadoR2G003({
        env: { ...ENV_BASE_R2, GESTOR_MONEY_STORAGE_G003_ENABLED: "false" },
        verificadorPrivacidade: verificadorOk,
      }),
    ).toThrow(GateStorageG003Error)

    // Auditoria jamais vaza segredos
    const auditJson = JSON.stringify(eventos)
    expect(auditJson).not.toContain(ENV_BASE_R2.R2_ACCESS_KEY_ID)
    expect(auditJson).not.toContain(ENV_BASE_R2.R2_SECRET_ACCESS_KEY)
    expect(auditJson).not.toContain(ENV_BASE_R2[ENV_KEY_R2_AUDIT_API_TOKEN])
  })
})
