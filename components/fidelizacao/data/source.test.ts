import { describe, expect, it } from "vitest"
import { computeQuote, loyaltyRulesV1Schema, rulesDiff } from "@/lib/loyalty/contracts"
import { DEMO_RULES_V3, DEMO_RULES_V4_DRAFT, demoCarlosQuoteInput } from "@/lib/loyalty/fixtures/demo"
import { campaignDefSchema } from "@/lib/loyalty/contracts"
import { loyaltyUiDemoAllowed, loadHubDashboard, loadPortal } from "./source"
import { DEMO_CAMPAIGNS } from "./demo-extra"

describe("camada de leitura do Clube (fail-closed)", () => {
  it("nunca entrega demonstração em produção da Vercel, mesmo com LOYALTY_UI_DEMO=1", () => {
    expect(loyaltyUiDemoAllowed({ VERCEL_ENV: "production", NODE_ENV: "production", LOYALTY_UI_DEMO: "1" })).toBe(false)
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
  it("dados entregues são sempre marcados como DEMO", () => {
    const r = loadHubDashboard()
    if (r.status === "DEMO") expect(r.data.dashboard.origin).toBe("DEMO")
    const p = loadPortal()
    if (p.status === "DEMO") expect(p.data.home.referralCode).toBeTruthy()
  })
})

describe("simulador e diff usam o motor do contrato", () => {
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
  it("campanhas de demonstração respeitam o contrato", () => {
    for (const c of DEMO_CAMPAIGNS) expect(campaignDefSchema.safeParse(c.def).success).toBe(true)
  })
})
