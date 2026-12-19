import { describe, expect, it } from "vitest"
import { PILOT_DEFAULT_RULES, parseLoyaltyRules, type LoyaltyRulesV1 } from "../contracts/rules"
import type { LotSnapshot, QuoteInput } from "../contracts/quote"
import { isLoyaltyError, LoyaltyError } from "../contracts/errors"
import { computeQuote } from "./quote"
import { applyBpHalfUp, apportion } from "./money"
import { addMonths, dayKey } from "./time"
import { evaluateTier, reviewTierAtExpiry, tierProgress } from "./tiers"
import { lotDates, restoredLotDates, walletSummary } from "./wallet"
import { assertQuoteStillValid, programAllows } from "./guards"
import { osAccrualEffectiveAt, planCreditReversal, proportionalReversal } from "./reversal"
import { nextTierPerkTeaser, perksForTier } from "./perks"
import { rulesDiff, versionAt } from "./versions"
import { DEMO_CARLOS_LOTS, DEMO_MARINA_LOTS, DEMO_NOW, DEMO_RULES_V3, DEMO_RULES_V4_DRAFT, DEMO_VERSIONS, demoCarlosQuoteInput } from "../fixtures/demo"
import { isLoyaltyEnabledForStore } from "../flags"

const R = PILOT_DEFAULT_RULES
const lot = (lotId: string, kind: LotSnapshot["kind"], remainingCentavos: number, releaseAt = "2026-12-01T12:00:00.000Z", expiresAt = "2027-02-01T12:00:00.000Z"): LotSnapshot =>
  ({ lotId, kind, remainingCentavos, releaseAt, expiresAt })

function base(overrides: Partial<QuoteInput> = {}): QuoteInput {
  return {
    rules: R,
    rulesVersionId: "v-test",
    programStatus: "ATIVO",
    now: DEMO_NOW,
    online: true,
    member: { memberId: "m1", tierCode: "T0", status: "ATIVO", staffUserId: null, pointsTodayBefore: 0 },
    actor: { userId: "u-caixa" },
    lines: [{ lineIndex: 0, produtoId: "p-capinha", categoryCode: "capinhas_peliculas", quantity: 1, netCentavos: 10_000, costCentavos: 2_000 }],
    lots: [],
    redeemRequestCentavos: 0,
    payments: null,
    ...overrides,
  }
}

function codeOf(fn: () => unknown): string | null {
  try { fn() } catch (e) { return isLoyaltyError(e) ? e.code : `NAO_LOYALTY:${String(e)}` }
  return null
}

describe("dinheiro: rateio ao centavo e arredondamento", () => {
  it("rateio por maior resto preserva o total", () => {
    expect(apportion(100, [1, 1, 1])).toEqual([34, 33, 33])
    expect(apportion(2000, [6000, 3990, 0])).toEqual([1201, 799, 0])
    const r = apportion(9_999, [7, 13, 0, 29, 1])
    expect(r.reduce((a, b) => a + b, 0)).toBe(9_999)
    expect(r[2]).toBe(0)
  })
  it("cashback por linha arredonda meio para cima", () => {
    expect(applyBpHalfUp(4799, 1300)).toBe(624)
    expect(applyBpHalfUp(5, 1000)).toBe(1)
    expect(applyBpHalfUp(4, 1000)).toBe(0)
  })
})

describe("venda do canvas aprovado (Carlos · Gold VIP)", () => {
  it("versão vigente v3: máximo R$ 24,97, caixa recebe R$ 129,70 e cashback previsto R$ 8,15", () => {
    const q = computeQuote(demoCarlosQuoteInput())
    expect(q.redeem.baseCentavos).toBe(9990)
    expect(q.redeem.maxCentavos).toBe(2497)
    expect(q.redeem.allocation).toEqual([
      { lotId: "demo-lote-c1", kind: "CASHBACK", centavos: 1200 },
      { lotId: "demo-lote-c2", kind: "CASHBACK", centavos: 800 },
    ])
    expect(q.lines.map((l) => l.redeemCentavos)).toEqual([1201, 799, 0])
    expect(q.totalToPayCentavos).toBe(12_970)
    expect(q.lines[0]).toMatchObject({ rateBp: 1300, marginCapped: true, cashbackCentavos: 624 })
    expect(q.lines[1]).toMatchObject({ rateBp: 600, marginCapped: false, cashbackCentavos: 191 })
    expect(q.lines[2]).toMatchObject({ redeemable: false, cashbackCentavos: 0, ineligibleReason: "LIQUIDACAO" })
    expect(q.expectedCashbackCentavos).toBe(815)
    expect(q.discounts.every((d) => d.kind === "CASHBACK")).toBe(true)
    expect(q.discounts.reduce((s, d) => s + d.centavos, 0)).toBe(2000)
    expect(q.expectedRelease).toEqual({ releaseAt: "2026-12-20T17:30:00.000Z", expiresAt: "2027-03-20T17:30:00.000Z" })
  })
  it("rascunho v4 (cabos Gold 7%) daria R$ 8,47 — não afeta a venda feita na v3", () => {
    const q = computeQuote(demoCarlosQuoteInput({ rules: DEMO_RULES_V4_DRAFT, rulesVersionId: "demo-regras-v4" }))
    expect(q.expectedCashbackCentavos).toBe(847)
  })
  it("saldo usado em outro caixa: servidor recusa com QUOTE_STALE e o novo máximo", () => {
    const shown = computeQuote(demoCarlosQuoteInput())
    const lots = DEMO_CARLOS_LOTS.map((l) => (l.lotId === "demo-lote-c3" ? l : { ...l, remainingCentavos: 0 }))
    const recomputed = computeQuote(demoCarlosQuoteInput({ lots, redeemRequestCentavos: 0 }))
    expect(recomputed.redeem.maxCentavos).toBe(1240)
    let err: unknown
    try { assertQuoteStillValid(shown, recomputed, DEMO_NOW) } catch (e) { err = e }
    expect(isLoyaltyError(err) && err.code).toBe("QUOTE_STALE")
    expect((err as LoyaltyError).details).toMatchObject({ previousCentavos: 2000, maxCentavos: 1240 })
    expect(codeOf(() => computeQuote(demoCarlosQuoteInput({ lots })))).toBe("INSUFFICIENT_BALANCE")
  })
  it("quote expirado depois de 10 minutos", () => {
    const shown = computeQuote(demoCarlosQuoteInput())
    expect(codeOf(() => assertQuoteStillValid(shown, shown, new Date(DEMO_NOW.getTime() + 11 * 60_000)))).toBe("QUOTE_EXPIRED")
  })
  it("hash do quote é estável e muda quando o saldo muda", () => {
    const a = computeQuote(demoCarlosQuoteInput()).quoteHash
    const b = computeQuote(demoCarlosQuoteInput({ now: new Date(DEMO_NOW.getTime() + 60_000) })).quoteHash
    const c = computeQuote(demoCarlosQuoteInput({ lots: DEMO_CARLOS_LOTS.slice(0, 2) })).quoteHash
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })
})

describe("tetos de uso (§2)", () => {
  const camp = lot("camp", "CAMPANHA", 6000)
  it("base R$ 100: normal até R$ 25; normal + campanha até R$ 50, nunca R$ 75", () => {
    const onlyCash = computeQuote(base({ lots: [lot("cash", "CASHBACK", 4000)] }))
    expect(onlyCash.redeem.maxCentavos).toBe(2500)
    const both = computeQuote(base({ lots: [lot("cash", "CASHBACK", 4000, undefined, "2027-01-01T12:00:00.000Z"), camp] }))
    expect(both.redeem).toMatchObject({ maxCashbackCentavos: 2500, maxCampaignCentavos: 5000, maxCentavos: 5000 })
    const used = computeQuote(base({ lots: [lot("cash", "CASHBACK", 4000, undefined, "2027-01-01T12:00:00.000Z"), camp], redeemRequestCentavos: 5000 }))
    expect(used.redeem.allocation).toEqual([{ lotId: "cash", kind: "CASHBACK", centavos: 2500 }, { lotId: "camp", kind: "CAMPANHA", centavos: 2500 }])
    expect(codeOf(() => computeQuote(base({ lots: [lot("cash", "CASHBACK", 4000), camp], redeemRequestCentavos: 5001 })))).toBe("REDEEM_CAP_EXCEEDED")
  })
  it("Marina: bônus de R$ 15 no hidrogel de R$ 60 → paga R$ 45 e ganha R$ 4,50 (Bronze 10%)", () => {
    const q = computeQuote(base({
      member: { memberId: "marina", tierCode: "T1", status: "ATIVO", staffUserId: null, pointsTodayBefore: 0 },
      lines: [{ lineIndex: 0, produtoId: "demo-hidrogel", categoryCode: "capinhas_peliculas", quantity: 1, netCentavos: 6000, costCentavos: 3250 }],
      lots: [lot("bonus-os", "CAMPANHA", 1500)],
      redeemRequestCentavos: 1500,
    }))
    expect(q.totalToPayCentavos).toBe(4500)
    expect(q.lines[0]).toMatchObject({ rateBp: 1000, marginCapped: false, cashbackCentavos: 450 })
  })
  it("resgate só em mercadoria com custo conhecido", () => {
    const q = computeQuote(base({
      lines: [
        { lineIndex: 0, produtoId: "a", categoryCode: "capinhas_peliculas", quantity: 1, netCentavos: 5000, costCentavos: null },
        { lineIndex: 1, produtoId: "b", categoryCode: "assistencia", quantity: 1, netCentavos: 20_000, costCentavos: 8000 },
        { lineIndex: 2, produtoId: "c", categoryCode: null, quantity: 1, netCentavos: 1000, costCentavos: 100 },
      ],
      lots: [lot("cash", "CASHBACK", 4000)],
    }))
    expect(q.redeem.baseCentavos).toBe(0)
    expect(q.lines.map((l) => l.ineligibleReason)).toEqual(["SEM_CUSTO", "CATEGORIA", "SEM_CATEGORIA"])
  })
})

describe("Margin Guard e taxa de campanha", () => {
  it("sem margem suficiente a taxa cai a 0 com motivo MARGEM", () => {
    const q = computeQuote(base({ lines: [{ lineIndex: 0, produtoId: "x", categoryCode: "capinhas_peliculas", quantity: 1, netCentavos: 10_000, costCentavos: 6_600 }] }))
    expect(q.lines[0]).toMatchObject({ rateBp: 0, ineligibleReason: "MARGEM", cashbackCentavos: 0 })
  })
  it("campanha maior SUBSTITUI a taxa do nível (limitada a 20%); menor não muda nada", () => {
    const member = { memberId: "m", tierCode: "T1", status: "ATIVO" as const, staffUserId: null, pointsTodayBefore: 0 }
    const high = computeQuote(base({ member, campaignRates: [{ lineIndex: 0, rateBp: 2500, campaignId: "c1" }] }))
    expect(high.lines[0]).toMatchObject({ rateBp: 2000, rateSource: "CAMPANHA", cashbackCentavos: 2000 })
    const low = computeQuote(base({ member, campaignRates: [{ lineIndex: 0, rateBp: 800, campaignId: "c1" }] }))
    expect(low.lines[0]).toMatchObject({ rateBp: 1000, rateSource: "NIVEL", cashbackCentavos: 1000 })
  })
})

describe("combinações, adesão na mesma visita e funcionário", () => {
  it("cupom + troca de capinha não combinam por padrão", () => {
    expect(codeOf(() => computeQuote(base({ campaignDiscounts: [
      { lineIndex: 0, kind: "COUPON", centavos: 500, campaignId: "insta" },
      { lineIndex: 0, kind: "TRADE_IN", centavos: 1000, campaignId: "troca" },
    ] })))).toBe("BENEFIT_NOT_COMBINABLE")
  })
  it("cliente novo adere e usa a troca da capinha na mesma visita (com cashback junto)", () => {
    const q = computeQuote(base({
      lines: [{ lineIndex: 0, produtoId: "capinha", categoryCode: "capinhas_peliculas", quantity: 1, netCentavos: 5000, costCentavos: 1500 }],
      campaignDiscounts: [{ lineIndex: 0, kind: "TRADE_IN", centavos: 1000, campaignId: "troca" }],
    }))
    expect(q.totalToPayCentavos).toBe(4000)
    expect(q.discounts).toEqual([{ lineIndex: 0, kind: "TRADE_IN", centavos: 1000 }])
    expect(q.lines[0].cashbackCentavos).toBe(200)
  })
  it("funcionário não concede benefício a si mesmo; outro aprovador libera", () => {
    const member = { memberId: "m", tierCode: "T0", status: "ATIVO" as const, staffUserId: "u-joana", pointsTodayBefore: 0 }
    expect(codeOf(() => computeQuote(base({ member, actor: { userId: "u-joana" } })))).toBe("SELF_BENEFIT_FORBIDDEN")
    expect(codeOf(() => computeQuote(base({ member, actor: { userId: "u-joana", approverUserId: "u-joana" } })))).toBe("SELF_BENEFIT_FORBIDDEN")
    expect(codeOf(() => computeQuote(base({ member, actor: { userId: "u-joana", approverUserId: "u-gerente" } })))).toBeNull()
    expect(codeOf(() => computeQuote(base({ member, actor: { userId: "u-outro" } })))).toBeNull()
    const noStaff: LoyaltyRulesV1 = { ...R, staff: { ...R.staff, allowStaffMembers: false } }
    expect(codeOf(() => computeQuote(base({ rules: noStaff, member })))).toBe("MEMBER_BLOCKED")
  })
  it("offline: sem uso de saldo nem cupom; acúmulo é só previsão", () => {
    expect(codeOf(() => computeQuote(base({ online: false, lots: [lot("c", "CASHBACK", 1000)], redeemRequestCentavos: 100 })))).toBe("OFFLINE_BLOCKED")
    expect(computeQuote(base({ online: false })).expectedCashbackCentavos).toBe(500)
  })
})

describe("pontos, dia civil e níveis", () => {
  it("23:50 e 00:10 de São Paulo caem em dias diferentes (hora do servidor)", () => {
    expect(dayKey(new Date("2026-12-14T02:50:00.000Z"), "America/Sao_Paulo")).toBe("2026-12-13")
    expect(dayKey(new Date("2026-12-14T03:10:00.000Z"), "America/Sao_Paulo")).toBe("2026-12-14")
  })
  it("OS de R$ 400: 200 pontos limitados a 150 → Bronze; bônus de R$ 15 libera na entrega", () => {
    const q = computeQuote(base({ lines: [{ lineIndex: 0, produtoId: null, categoryCode: "assistencia", quantity: 1, netCentavos: 40_000, costCentavos: 18_000 }] }))
    expect(q.expectedCashbackCentavos).toBe(0)
    expect(q.expectedPointsBeforeCap).toBe(200)
    expect(q.expectedPoints).toBe(150)
    expect(evaluateTier(R.tiers, q.expectedPoints, 1).label).toBe("Bronze")
    const delivered = new Date("2026-12-13T21:00:00.000Z")
    expect(lotDates("OS", "CAMPANHA", delivered, R)).toEqual({ releaseAt: "2026-12-13T21:00:00.000Z", expiresAt: "2027-01-27T21:00:00.000Z" })
  })
  it("teto diário considera o que já pontuou hoje", () => {
    const q = computeQuote(base({ member: { memberId: "m", tierCode: "T0", status: "ATIVO", staffUserId: null, pointsTodayBefore: 140 } }))
    expect(q.expectedPointsBeforeCap).toBe(100)
    expect(q.expectedPoints).toBe(10)
  })
  it("N níveis: um 5º nível é só configuração", () => {
    const five = parseLoyaltyRules({
      ...R,
      tiers: [...R.tiers, { code: "T4", label: "Diamond", minPoints: 900, minPurchaseDays: 4 }],
      categories: R.categories.map((c) => ({ ...c, ratesBp: { ...c.ratesBp, T4: c.ratesBp.T3 } })),
    })
    expect(evaluateTier(five.tiers, 950, 4).code).toBe("T4")
    expect(evaluateTier(five.tiers, 950, 2).code).toBe("T2")
    expect(tierProgress(five.tiers, "T1", 240, 1)).toMatchObject({ missingPoints: 60, missingPurchaseDays: 1, progressBp: 7000 })
    expect(reviewTierAtExpiry(five.tiers, "T4", "T0", 1).code).toBe("T3")
  })
  it("a prazo: só a parte paga no ato pontua (R$ 40 PIX + R$ 60 a prazo → base R$ 40)", () => {
    const q = computeQuote(base({ member: { memberId: "m", tierCode: "T1", status: "ATIVO", staffUserId: null, pointsTodayBefore: 0 }, payments: { paidNowCentavos: 4000, deferredCentavos: 6000 } }))
    expect(q.lines[0].earnBaseCentavos).toBe(4000)
    expect(q.expectedCashbackCentavos).toBe(400)
    expect(q.expectedPoints).toBe(40)
  })
})

describe("estado do programa", () => {
  it("acúmulo pausado e encerrando: resgate continua, acúmulo zera; encerrado recusa", () => {
    const lots = [lot("c", "CASHBACK", 1000)]
    for (const programStatus of ["ACUMULO_PAUSADO", "ENCERRANDO"] as const) {
      const q = computeQuote(base({ programStatus, lots, redeemRequestCentavos: 500 }))
      expect(q.redeem.appliedCentavos).toBe(500)
      expect(q.expectedCashbackCentavos).toBe(0)
      expect(q.expectedPoints).toBe(0)
    }
    expect(codeOf(() => computeQuote(base({ programStatus: "ENCERRADO" })))).toBe("PROGRAM_NOT_ACTIVE")
  })
})

describe("carteira, estornos e OS", () => {
  it("saldo por data: disponível, pendente e próxima liberação", () => {
    const w = walletSummary(DEMO_MARINA_LOTS, DEMO_NOW, "America/Sao_Paulo")
    expect(w).toMatchObject({ availableCentavos: 225, pendingCentavos: 450, nextRelease: { at: "2026-12-17T15:00:00.000Z", centavos: 450 } })
  })
  it("devolução depois da liberação: estorna até o saldo e registra a perda", () => {
    const plan = planCreditReversal({ amountCentavos: 450, sourceLot: { lotId: "src", remainingCentavos: 0 }, otherLots: [lot("x", "CASHBACK", 225)], now: DEMO_NOW })
    expect(plan).toEqual({ fromSourceLot: 0, fromOtherLots: [{ lotId: "x", centavos: 225 }], lossCentavos: 225 })
    expect(proportionalReversal(191, 3, 1)).toBe(64)
    expect(proportionalReversal(191, 3, 3)).toBe(191)
  })
  it("cashback usado volta no lote original ou em lote novo de 30 dias se faltam menos de 15", () => {
    expect(restoredLotDates("2027-02-01T12:00:00.000Z", DEMO_NOW, R).reuseOriginal).toBe(true)
    expect(restoredLotDates("2026-12-20T12:00:00.000Z", DEMO_NOW, R)).toMatchObject({ reuseOriginal: false, expiresAt: "2027-01-12T17:30:00.000Z" })
  })
  it("OS pontua uma vez, na maior data entre quitação e entrega", () => {
    expect(osAccrualEffectiveAt({ quitadaAt: "2026-12-10T12:00:00.000Z", entregueAt: null })).toBeNull()
    expect(osAccrualEffectiveAt({ quitadaAt: "2026-12-10T12:00:00.000Z", entregueAt: "2026-12-12T12:00:00.000Z" })).toBe("2026-12-12T12:00:00.000Z")
    expect(osAccrualEffectiveAt({ quitadaAt: "2026-12-12T12:00:00.000Z", entregueAt: "2026-12-12T12:00:00.000Z", canceladaAt: "2026-12-13T12:00:00.000Z" })).toBeNull()
  })
})

describe("versões e benefícios do nível", () => {
  it("vale a versão vigente no instante; o diff do rascunho aponta cabos Gold 6% → 7%", () => {
    expect(versionAt(DEMO_VERSIONS, DEMO_NOW)?.id).toBe("demo-regras-v3")
    expect(rulesDiff(DEMO_RULES_V3, DEMO_RULES_V4_DRAFT)).toEqual([{ path: "categories.cabos.ratesBp.T3", from: 600, to: 700 }])
  })
  it("Bronze no portal: película 10% off, limpeza 1 por ano, ofertas; próximo nível libera check-up", () => {
    const perks = perksForTier(R, "T1", "PORTAL", { limpeza_basica: 0 })
    expect(perks.map((p) => [p.code, p.valueText])).toEqual([
      ["reposicao_pelicula", "10% off"],
      ["limpeza_basica", "1 por ano"],
      ["ofertas_exclusivas", "Sim"],
    ])
    expect(perksForTier(R, "T1", "OS", { limpeza_basica: 1 })[0]).toMatchObject({ code: "limpeza_basica", usesLeft: 0, available: false })
    expect(nextTierPerkTeaser(R, "T1")).toEqual({ tierCode: "T2", tierLabel: "Silver", perkLabels: ["Check-up gratuito", "Kit de proteção"] })
  })
})

describe("regras e flags", () => {
  it("o padrão do piloto é válido; erros de configuração são recusados", () => {
    expect(parseLoyaltyRules(R)).toBeTruthy()
    expect(() => parseLoyaltyRules({ ...R, tiers: [...R.tiers, { code: "T1", label: "Dup", minPoints: 999, minPurchaseDays: 0 }] })).toThrow()
    expect(() => parseLoyaltyRules({ ...R, caps: { ...R.caps, combinedRedeemCapBp: 2000 } })).toThrow()
    expect(() => parseLoyaltyRules({ ...R, categories: [{ ...R.categories[0], ratesBp: { T0: 500 } }, ...R.categories.slice(1)] })).toThrow()
    expect(() => parseLoyaltyRules({ ...R, marginGuard: { ...R.marginGuard, unknownCost: "ELIGIBLE" } })).toThrow()
  })
  it("flag fail-closed: sem env nada liga; kill switch vence; sem curinga", () => {
    expect(isLoyaltyEnabledForStore("loja-1", {})).toBe(false)
    expect(isLoyaltyEnabledForStore("loja-1", { LOYALTY_ENABLED_STORE_IDS: "loja-2, loja-1" })).toBe(true)
    expect(isLoyaltyEnabledForStore("loja-1", { LOYALTY_ENABLED_STORE_IDS: "loja-1", LOYALTY_KILL_SWITCH: "1" })).toBe(false)
    expect(isLoyaltyEnabledForStore("loja-1", { LOYALTY_ENABLED_STORE_IDS: "*" })).toBe(false)
    expect(isLoyaltyEnabledForStore(null, { LOYALTY_ENABLED_STORE_IDS: "loja-1" })).toBe(false)
  })
  it("GOAL 004 invariantes: tetos rígidos (25%/50%/20%/margem>=5%), arredondamento Margin Guard, quoteHash sem payments, ACUMULO_PAUSADO e addMonths", () => {
    // Tetos contratuais rígidos
    expect(() => parseLoyaltyRules({ ...R, caps: { ...R.caps, redeemPctBp: 2501 } })).toThrow()
    expect(() => parseLoyaltyRules({ ...R, caps: { ...R.caps, campaignRedeemPctBp: 5001 } })).toThrow()
    expect(() => parseLoyaltyRules({ ...R, caps: { ...R.caps, combinedRedeemCapBp: 5001 } })).toThrow()
    expect(() => parseLoyaltyRules({ ...R, caps: { ...R.caps, maxCampaignRateBp: 2001 } })).toThrow()
    expect(() => parseLoyaltyRules({ ...R, marginGuard: { ...R.marginGuard, minMarginBp: 499 } })).toThrow()

    // Invariante de arredondamento do Margin Guard (minMarginBp = 3500 -> 35% de 1001c = 350.35c)
    // Com custo 649c, sobram 352c -> folga real = 1.65c -> cashback máximo = 1c (nunca arredonda para 2c)
    const tightLine = {
      lineIndex: 0,
      produtoId: "p-tight",
      categoryCode: "capinhas_peliculas",
      quantity: 1,
      netCentavos: 1001, // R$ 10,01
      costCentavos: 649,
      isClearance: false,
      isService: false,
    }
    const qTight = computeQuote(
      base({
        lines: [tightLine],
        payments: { paidNowCentavos: 1001, deferredCentavos: 0 },
      }),
    )
    expect(qTight.lines[0].cashbackCentavos).toBeLessThanOrEqual(1)
    const netAfter = tightLine.netCentavos - tightLine.costCentavos - qTight.lines[0].cashbackCentavos
    expect(netAfter * 10_000).toBeGreaterThanOrEqual(tightLine.netCentavos * R.marginGuard.minMarginBp)

    // Custo zero tratado como SEM_CUSTO (nunca libera cashback sem custo positivo)
    const qZeroCost = computeQuote(
      base({
        lines: [{ ...tightLine, costCentavos: 0 }],
        payments: { paidNowCentavos: 1001, deferredCentavos: 0 },
      }),
    )
    expect(qZeroCost.lines[0].ineligibleReason).toBe("SEM_CUSTO")
    expect(qZeroCost.lines[0].cashbackCentavos).toBe(0)

    // PDV P0-1: quoteHash da prévia (payments: null) coincide com o commit (payments preenchido)
    const qPreview = computeQuote(base({ payments: null }))
    const qCommit = computeQuote(base({ payments: { paidNowCentavos: 10000, deferredCentavos: 0 } }))
    expect(qPreview.quoteHash).toBe(qCommit.quoteHash)

    // ACUMULO_PAUSADO bloqueia ENROLL e EARN, mas preserva REDEEM
    expect(programAllows("ACUMULO_PAUSADO", "ENROLL")).toBe(false)
    expect(programAllows("ACUMULO_PAUSADO", "EARN")).toBe(false)
    expect(programAllows("ACUMULO_PAUSADO", "REDEEM")).toBe(true)

    // addMonths sem overflow de fim de mês (31/01 + 1 mês = 28/02)
    const jan31 = new Date("2026-01-31T15:00:00.000Z")
    const feb = addMonths(jan31, 1)
    expect(feb.getUTCMonth()).toBe(1) // Fevereiro (0-indexed)
    expect(feb.getUTCDate()).toBe(28)
  })
})
