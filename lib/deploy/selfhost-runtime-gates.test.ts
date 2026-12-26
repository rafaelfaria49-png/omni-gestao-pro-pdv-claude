import { describe, expect, it } from "vitest"

import { CANONICAL_VERCEL_PROJECT_ID } from "@/lib/deploy/canonical-deployment"
import { CANONICAL_SELFHOST_DEPLOYMENT_ID, SELFHOST_STAGING_DEPLOYMENT_ID } from "@/lib/deploy/deployment-runtime.mjs"
import {
  evaluateWsdlCanonicalProductionSurface,
  WSDL_CANONICAL_PRODUCTION_HOST,
  WSDL_CANONICAL_PRODUCTION_SURFACE_REASON,
  WSDL_CANONICAL_SELFHOST_HOST,
} from "@/lib/fiscal/provider/sefaz/wsdl/wsdl-canonical-production-surface"
import { configuracaoPilotoFounder } from "@/lib/gestor-money-assistente/whatsapp/piloto-founder"
import { identificationEnabled } from "@/lib/identificacao/feature-flags.server"
import { mercadoLivreConfig } from "@/lib/marketplace/mercado-livre/config"
import { SALE_WRITER_FLOW } from "@/lib/vendas/sale-identity-contracts"
import { evaluateSaleNumberingWriter, SALE_NUMBERING_GATE_REASON } from "@/lib/vendas/sale-numbering-runtime-gate"
import { vestuarioFeatureFlags } from "@/lib/vestuario/feature-flags.server"

/**
 * INFRA-OMNI-SELF-HOSTING-003 — os gates de produção têm a mesma decisão no
 * self-host (OMNI_*) que na Vercel (VERCEL_*), e conflito nunca vira produção.
 */
const SELFHOST_PROD = {
  OMNI_DEPLOY_PLATFORM: "selfhost",
  OMNI_DEPLOY_ENV: "production",
  OMNI_DEPLOYMENT_ID: CANONICAL_SELFHOST_DEPLOYMENT_ID,
}
const VERCEL_PROD = { VERCEL_ENV: "production", VERCEL_PROJECT_ID: CANONICAL_VERCEL_PROJECT_ID }

describe("numeração de vendas (writer v2)", () => {
  const flag = { SALE_SERVER_NUMBERING_ENABLED: "true" }

  it("Vercel canônica e self-host canônico ativam v2 com a flag exata", () => {
    expect(evaluateSaleNumberingWriter({ ...VERCEL_PROD, ...flag }).writer).toBe(SALE_WRITER_FLOW.V2)
    expect(evaluateSaleNumberingWriter({ ...SELFHOST_PROD, ...flag }).writer).toBe(SALE_WRITER_FLOW.V2)
  })

  it("self-host sem flag, não canônico, não produção ou em conflito usa v1", () => {
    const casos: Array<[Record<string, string | undefined>, string]> = [
      [{ ...SELFHOST_PROD }, SALE_NUMBERING_GATE_REASON.FLAG_ABSENT],
      [{ ...SELFHOST_PROD, ...flag, OMNI_DEPLOYMENT_ID: "omni-staging" }, SALE_NUMBERING_GATE_REASON.NON_CANONICAL_PROJECT],
      [{ ...SELFHOST_PROD, ...flag, OMNI_DEPLOYMENT_ID: undefined }, SALE_NUMBERING_GATE_REASON.MISSING_PROJECT_ID],
      [{ ...SELFHOST_PROD, ...flag, OMNI_DEPLOY_ENV: "preview" }, SALE_NUMBERING_GATE_REASON.NON_PRODUCTION],
      [{ ...SELFHOST_PROD, ...flag, OMNI_DEPLOY_ENV: "staging" }, SALE_NUMBERING_GATE_REASON.UNKNOWN_ENVIRONMENT],
      [{ ...SELFHOST_PROD, ...flag, ...VERCEL_PROD }, SALE_NUMBERING_GATE_REASON.NON_PRODUCTION],
      [{ ...SELFHOST_PROD, ...flag, VERCEL: "1" }, SALE_NUMBERING_GATE_REASON.NON_PRODUCTION],
      // ID canônico da Vercel não vale no self-host.
      [{ ...SELFHOST_PROD, ...flag, OMNI_DEPLOYMENT_ID: CANONICAL_VERCEL_PROJECT_ID }, SALE_NUMBERING_GATE_REASON.NON_CANONICAL_PROJECT],
    ]
    for (const [env, reason] of casos) {
      expect(evaluateSaleNumberingWriter(env)).toEqual({ writer: SALE_WRITER_FLOW.V1, reason })
    }
  })

  it("staging self-host homologa v2 só com o ID exato do staging, em preview e com a flag exata", () => {
    const STAGING = { OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "preview", OMNI_DEPLOYMENT_ID: SELFHOST_STAGING_DEPLOYMENT_ID }
    expect(evaluateSaleNumberingWriter({ ...STAGING, ...flag })).toEqual({ writer: SALE_WRITER_FLOW.V2, reason: SALE_NUMBERING_GATE_REASON.ENABLED })
    const v1: Array<Record<string, string | undefined>> = [
      { ...STAGING },
      { ...STAGING, SALE_SERVER_NUMBERING_ENABLED: "TRUE" },
      { ...STAGING, ...flag, OMNI_DEPLOYMENT_ID: "omni-staging" },
      { ...STAGING, ...flag, OMNI_DEPLOY_ENV: "development" },
      { ...STAGING, ...flag, VERCEL: "1" },
      // Sem a plataforma selfhost, OMNI_* é ignorado; preview da Vercel continua v1.
      { OMNI_DEPLOY_ENV: "preview", OMNI_DEPLOYMENT_ID: SELFHOST_STAGING_DEPLOYMENT_ID, ...flag },
      { VERCEL_ENV: "preview", VERCEL_PROJECT_ID: CANONICAL_VERCEL_PROJECT_ID, ...flag },
      { VERCEL_ENV: "preview", VERCEL_PROJECT_ID: SELFHOST_STAGING_DEPLOYMENT_ID, ...flag },
    ]
    for (const env of v1) expect(evaluateSaleNumberingWriter(env).writer).toBe(SALE_WRITER_FLOW.V1)
  })

  it("OMNI_* sem a plataforma selfhost não altera a Vercel", () => {
    expect(evaluateSaleNumberingWriter({ OMNI_DEPLOY_ENV: "production", OMNI_DEPLOYMENT_ID: CANONICAL_SELFHOST_DEPLOYMENT_ID, ...flag }).writer)
      .toBe(SALE_WRITER_FLOW.V1)
    expect(evaluateSaleNumberingWriter({ ...VERCEL_PROD, ...flag, OMNI_DEPLOY_ENV: "preview" }).writer).toBe(SALE_WRITER_FLOW.V2)
  })
})

describe("vestuário: produção exige liberação extra também no self-host", () => {
  const base = { VESTUARIO_STORE_ALLOWLIST: "loja-1", VESTUARIO_CATALOG_ENABLED: "1" }
  it("sem VESTUARIO_CATALOG_PRODUCTION_ENABLED o catálogo fica desligado em produção", () => {
    expect(vestuarioFeatureFlags("loja-1", { ...base, VERCEL_ENV: "production" }).enabled.catalog).toBe(false)
    expect(vestuarioFeatureFlags("loja-1", { ...base, ...SELFHOST_PROD }).enabled.catalog).toBe(false)
    expect(vestuarioFeatureFlags("loja-1", { ...base, ...SELFHOST_PROD, VESTUARIO_CATALOG_PRODUCTION_ENABLED: "1" }).enabled.catalog).toBe(true)
    expect(vestuarioFeatureFlags("loja-1", { ...base, OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "preview" }).enabled.catalog).toBe(true)
  })
})

describe("identificação P03", () => {
  const env = {
    VESTUARIO_P03_ENABLED: "1", VESTUARIO_P03_STORE_ALLOWLIST: "a", VESTUARIO_STORE_ALLOWLIST: "a",
    VESTUARIO_CATALOG_ENABLED: "1", VESTUARIO_CATALOG_PRODUCTION_ENABLED: "1", VESTUARIO_P03_PRODUCTION_ENABLED: "1",
  }
  it("mesma decisão em Vercel e self-host", () => {
    expect(identificationEnabled("a", { ...env, VERCEL_ENV: "production" })).toBe(true)
    expect(identificationEnabled("a", { ...env, ...SELFHOST_PROD })).toBe(true)
    expect(identificationEnabled("a", { ...env, ...SELFHOST_PROD, VERCEL: "1" })).toBe(false)
  })
})

describe("Mercado Livre: testSellersOnly só cai em produção", () => {
  const env = {
    MELI_OAUTH_ENABLED: "1", MELI_OAUTH_STORE_ALLOWLIST: "loja-1", MELI_OAUTH_CLIENT_ID: "123",
    MELI_OAUTH_CLIENT_SECRET: "s", MELI_OAUTH_REDIRECT_URI: "https://app.example.test/api/marketplace/mercado-livre/callback",
    MELI_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
  }
  it("Vercel e self-host produção liberam; conflito não", () => {
    expect(mercadoLivreConfig({ ...env, VERCEL_ENV: "production" })?.testSellersOnly).toBe(false)
    expect(mercadoLivreConfig({ ...env, ...SELFHOST_PROD })?.testSellersOnly).toBe(false)
    expect(mercadoLivreConfig({ ...env, ...SELFHOST_PROD, VERCEL_URL: "x.vercel.app" })?.testSellersOnly).toBe(true)
  })
})

describe("piloto Founder: destino fixo em produção também no self-host", () => {
  const env = {
    GESTOR_MONEY_ENABLED: "true", GESTOR_MONEY_WHATSAPP_GESTAO: "ligado", GESTOR_MONEY_WHATSAPP_PILOTO_FOUNDER: "ligado",
    GESTOR_MONEY_WHATSAPP_PILOTO_PRIVACIDADE: "founder-app-exclusivo-v1", GESTOR_MONEY_WHATSAPP_PILOTO_USER_ID: "u1",
    GESTOR_MONEY_WHATSAPP_PILOTO_REMETENTE: "+5511999990000", GESTOR_MONEY_WHATSAPP_PILOTO_DESTINO: "+5511888880000",
    GESTOR_MONEY_WHATSAPP_PILOTO_PHONE_ID: "1", GESTOR_MONEY_WHATSAPP_PILOTO_WABA_ID: "2", GESTOR_MONEY_WHATSAPP_PILOTO_APP_ID: "3",
  }
  it("destino diferente do comercial é recusado em produção", () => {
    expect(configuracaoPilotoFounder({ ...env, VERCEL_ENV: "production" })).toBeNull()
    expect(configuracaoPilotoFounder({ ...env, ...SELFHOST_PROD })).toBeNull()
    expect(configuracaoPilotoFounder({ ...env })).not.toBeNull()
  })
})

describe("fiscal WSDL: superfície canônica no self-host (INFRA-OMNI-LINUX-RELEASE-004)", () => {
  const url = (host: string) => `https://${host}/api/fiscal/wsdl/ephemeral-execution`
  const HOST = "app.omni.example"

  it("constante versionada nasce null: self-host com autoridade completa continua fechado", () => {
    expect(WSDL_CANONICAL_SELFHOST_HOST).toBeNull()
    expect(evaluateWsdlCanonicalProductionSurface({
      requestUrl: url(HOST), vercelEnv: undefined, vercelProjectId: undefined, selfhostProductionAuthority: true,
    })).toEqual({ allowed: false, reason: WSDL_CANONICAL_PRODUCTION_SURFACE_REASON.REQUEST_HOST_NOT_CANONICAL })
  })

  it("com host canônico definido, exige as duas provas e nunca mistura Vercel", () => {
    const base = { vercelEnv: undefined, vercelProjectId: undefined, selfhostCanonicalHost: HOST }
    expect(evaluateWsdlCanonicalProductionSurface({ ...base, requestUrl: url(HOST), selfhostProductionAuthority: true }).allowed).toBe(true)
    expect(evaluateWsdlCanonicalProductionSurface({ ...base, requestUrl: url(HOST), selfhostProductionAuthority: false }).allowed).toBe(false)
    expect(evaluateWsdlCanonicalProductionSurface({ ...base, requestUrl: url("outro.example"), selfhostProductionAuthority: true }).allowed).toBe(false)
    expect(evaluateWsdlCanonicalProductionSurface({ ...base, requestUrl: `http://${HOST}/x`, selfhostProductionAuthority: true }).allowed).toBe(false)
    expect(evaluateWsdlCanonicalProductionSurface({ ...base, requestUrl: url(HOST), selfhostProductionAuthority: true, vercelEnv: "production" }).allowed).toBe(false)
    // O host da Vercel nunca vale como host self-host.
    expect(evaluateWsdlCanonicalProductionSurface({ ...base, selfhostCanonicalHost: WSDL_CANONICAL_PRODUCTION_HOST,
      requestUrl: url(WSDL_CANONICAL_PRODUCTION_HOST), selfhostProductionAuthority: true }).allowed).toBe(false)
  })

  it("caminho Vercel inalterado", () => {
    const vercel = { requestUrl: url(WSDL_CANONICAL_PRODUCTION_HOST), vercelEnv: "production", vercelProjectId: CANONICAL_VERCEL_PROJECT_ID }
    expect(evaluateWsdlCanonicalProductionSurface(vercel).allowed).toBe(true)
    expect(evaluateWsdlCanonicalProductionSurface({ ...vercel, selfhostProductionAuthority: false }).allowed).toBe(true)
    expect(evaluateWsdlCanonicalProductionSurface({ ...vercel, vercelEnv: "preview" }).allowed).toBe(false)
  })
})
