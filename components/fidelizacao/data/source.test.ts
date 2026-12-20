import { generateKeyPairSync, sign } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  PILOT_DEFAULT_RULES,
  campaignDefSchema,
  computeQuote,
  loyaltyRulesV1Schema,
  portalActivationRequestSchema,
  rulesChecksum,
  rulesDiff,
} from "@/lib/loyalty/contracts"
import { DEMO_RULES_V3, DEMO_RULES_V4_DRAFT, demoCarlosQuoteInput } from "@/lib/loyalty/fixtures/demo"
import {
  createPasskeyChallenge,
  hashPortalPin,
  verifyPasskeyAssertionSignature,
  verifyPortalPin,
} from "@/lib/loyalty/server/portal-auth"
import { loyaltyUiDemoAllowed, loadHubDashboard, loadPortal } from "./source"
import { DEMO_CAMPAIGNS } from "./demo-extra"

describe("camada de leitura do Clube (fail-closed e honestidade DEMO × REAL)", () => {
  it("nunca entrega demonstração em produção da Vercel, mesmo com LOYALTY_UI_DEMO=1", () => {
    expect(loyaltyUiDemoAllowed({ VERCEL_ENV: "production", NODE_ENV: "production", LOYALTY_UI_DEMO: "1" })).toBe(false)
  })
  it("self-host só permite DEMO por opt-in em preview/development; produção e conflito recusam", async () => {
    const env = { OMNI_DEPLOY_PLATFORM: "selfhost", NODE_ENV: "production", LOYALTY_UI_DEMO: "1" }
    for (const bad of [
      { ...env, OMNI_DEPLOY_ENV: "production" },
      { ...env, OMNI_DEPLOY_ENV: "preview", VERCEL_ENV: "preview" },
      { ...env, OMNI_DEPLOY_ENV: "invalid" },
      env,
    ]) {
      expect(loyaltyUiDemoAllowed(bad)).toBe(false)
      expect((await loadHubDashboard(bad)).status).toBe("INDISPONIVEL")
      expect((await loadPortal(bad)).status).toBe("INDISPONIVEL")
    }
    const preview = { ...env, OMNI_DEPLOY_ENV: "preview" }
    expect(loyaltyUiDemoAllowed(preview)).toBe(true)
    expect(loyaltyUiDemoAllowed({ ...preview, LOYALTY_UI_DEMO: "" })).toBe(false)
    expect(loyaltyUiDemoAllowed({ ...preview, LOYALTY_KILL_SWITCH: "1" })).toBe(false)
  })
  it("kill switch desliga a demonstração inclusive em dev", () => {
    expect(loyaltyUiDemoAllowed({ NODE_ENV: "development", LOYALTY_KILL_SWITCH: "1" })).toBe(false)
  })
  it("build de produção sem opt-in explícito fica indisponível", () => {
    expect(loyaltyUiDemoAllowed({ NODE_ENV: "production" })).toBe(false)
    expect(loyaltyUiDemoAllowed({ NODE_ENV: "production", LOYALTY_UI_DEMO: "1" })).toBe(true)
  })
  it("next dev liga a demonstração", () => {
    expect(loyaltyUiDemoAllowed({ NODE_ENV: "development" })).toBe(true)
  })
  it("dados entregues sem sessão em dev são sempre marcados como DEMO (e indisponíveis em produção)", async () => {
    const prodHub = await loadHubDashboard({ VERCEL_ENV: "production", NODE_ENV: "production", LOYALTY_UI_DEMO: "1" })
    expect(prodHub.status).toBe("INDISPONIVEL")

    const prodPortal = await loadPortal({ VERCEL_ENV: "production", NODE_ENV: "production", LOYALTY_UI_DEMO: "1" })
    expect(prodPortal.status).toBe("INDISPONIVEL")

    const devHub = await loadHubDashboard({ NODE_ENV: "development" })
    expect(devHub.status).toBe("DEMO")
    if (devHub.status === "DEMO") expect(devHub.data.dashboard.origin).toBe("DEMO")

    const devPortal = await loadPortal({ NODE_ENV: "development" })
    expect(devPortal.status).toBe("DEMO")
    if (devPortal.status === "DEMO") expect(devPortal.data.home.referralCode).toBeTruthy()
  })
})

describe("contratos compartilhados estendidos (retrocompatíveis com C0–C3)", () => {
  it("reproduz os números do Carlos na v3 (máx R$ 24,97 · caixa R$ 129,70 · previsto R$ 8,15)", () => {
    const q = computeQuote(demoCarlosQuoteInput())
    expect(q.redeem.maxCentavos).toBe(2497)
    expect(q.totalToPayCentavos).toBe(12970)
    expect(q.expectedCashbackCentavos).toBe(815)
  })
  it("rascunho v4 muda só cabos Gold VIP (ALTERADO)", () => {
    const changes = rulesDiff(DEMO_RULES_V3, DEMO_RULES_V4_DRAFT)
    expect(changes.map((c) => c.path)).toEqual(["categories.cabos.ratesBp.T3"])
    expect(loyaltyRulesV1Schema.safeParse(DEMO_RULES_V4_DRAFT).success).toBe(true)
  })
  it("aceita identidade do clube, mapeamento de categorias e elegibilidade OS preservando checksum C0 quando ausentes", () => {
    const baseHash = rulesChecksum(PILOT_DEFAULT_RULES)
    const parsedBase = loyaltyRulesV1Schema.parse(PILOT_DEFAULT_RULES)
    expect(rulesChecksum(parsedBase)).toBe(baseHash)

    const extended = loyaltyRulesV1Schema.parse({
      ...PILOT_DEFAULT_RULES,
      identity: { clubName: "Clube RafaCell", shortName: "RafaCell", accent: "primary" },
      categoryMapping: { "Capas e Películas": "capinhas_peliculas", Cabos: "cabos" },
      osEligibility: { eligibleServiceKeywords: ["tela", "bateria"], excludedServiceKeywords: ["orcamento"] },
    })
    expect(extended.identity?.clubName).toBe("Clube RafaCell")
    expect(extended.categoryMapping?.Cabos).toBe("cabos")

    // Rejeita mapeamento apontando para categoria inexistente
    const bad = loyaltyRulesV1Schema.safeParse({
      ...PILOT_DEFAULT_RULES,
      categoryMapping: { Cabos: "categoria_inexistente" },
    })
    expect(bad.success).toBe(false)
  })
  it("campanhas de demonstração e compra mínima da troca de capinha respeitam o contrato", () => {
    for (const c of DEMO_CAMPAIGNS) expect(campaignDefSchema.safeParse(c.def).success).toBe(true)
    const tradeIn = campaignDefSchema.parse({
      ...DEMO_CAMPAIGNS[0]!.def,
      params: { kind: "TROCA_CAPINHA", discountCentavos: 1000, minPurchaseCentavos: 3500, categoryCodes: ["capinhas_peliculas"], perMember: { uses: 1, periodMonths: 3 } },
    })
    expect(tradeIn.params.kind === "TROCA_CAPINHA" && tradeIn.params.minPurchaseCentavos).toBe(3500)
  })
})

describe("primitivas criptográficas do Portal (PIN scrypt + Passkey WebAuthn)", () => {
  it("valida formato de ativação, hash de PIN scrypt e verificação timing-safe", () => {
    expect(portalActivationRequestSchema.safeParse({ code: "ABCD-2345", pin: "482910" }).success).toBe(true)
    expect(portalActivationRequestSchema.safeParse({ code: "123", pin: "abc" }).success).toBe(false)

    const h1 = hashPortalPin("482910")
    const h2 = hashPortalPin("482910")
    expect(h1).not.toBe(h2) // sal único
    expect(verifyPortalPin("482910", h1)).toBe(true)
    expect(verifyPortalPin("482911", h1)).toBe(false)
  })

  it("gera desafio Passkey e verifica assinatura ECDSA P-256 SPKI", () => {
    const ch = createPasskeyChallenge()
    expect(ch.challenge.length).toBeGreaterThanOrEqual(32)
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    const spkiB64 = publicKey.export({ type: "spki", format: "der" }).toString("base64")
    const payload = Buffer.from(`portal-auth:${ch.challenge}`, "utf8")
    const sig = sign("sha256", payload, privateKey)
    expect(verifyPasskeyAssertionSignature({ publicKeySpkiBase64: spkiB64, payload, signature: sig })).toBe(true)
    expect(verifyPasskeyAssertionSignature({ publicKeySpkiBase64: spkiB64, payload: Buffer.from("tampered"), signature: sig })).toBe(false)
  })
})
