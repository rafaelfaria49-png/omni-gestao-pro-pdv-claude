import { describe, expect, it } from "vitest"
import type { QuoteInput } from "../contracts/quote"
import { PILOT_DEFAULT_RULES } from "../contracts/rules"
import { computeQuote } from "../engine/quote"
import { DEMO_NOW, demoCarlosQuoteInput } from "../fixtures/demo"
import { accrualAmounts, buildAccrualPayload } from "./accrual-snapshot"

/**
 * O processador da fila aplica o snapshot congelado no commit. Este teste garante que ele chega
 * EXATAMENTE aos valores que o motor mostrou no PDV (cashback, pontos antes e depois do teto).
 */
function snapshotOf(input: QuoteInput) {
  const withCampaign = computeQuote(input)
  const withoutCampaign = computeQuote({ ...input, campaignRates: [] })
  const payload = buildAccrualPayload({
    kind: "VENDA", sourceKey: "venda:t", storeId: "s", programId: "p", memberId: input.member?.memberId ?? "m",
    rules: input.rules, rulesVersionId: input.rulesVersionId, programStatus: input.programStatus, tierCodeAtStart: input.member?.tierCode ?? "T0",
    input, withCampaign, withoutCampaign, campaignRates: input.campaignRates ?? [], effectiveAt: input.now, documentTotalCentavos: 0, redeemKey: null,
  })
  return { q: withCampaign, qBase: withoutCampaign, payload }
}

const base = (o: Partial<QuoteInput> = {}): QuoteInput => ({
  rules: PILOT_DEFAULT_RULES, rulesVersionId: "v", programStatus: "ATIVO", now: DEMO_NOW, online: true,
  member: { memberId: "m1", tierCode: "T1", status: "ATIVO", staffUserId: null, pointsTodayBefore: 0 },
  actor: { userId: "u" }, lots: [], redeemRequestCentavos: 0, payments: null,
  lines: [
    { lineIndex: 0, produtoId: "cap", categoryCode: "capinhas_peliculas", quantity: 2, netCentavos: 7_990, costCentavos: 2_100 },
    { lineIndex: 1, produtoId: "cab", categoryCode: "cabos", quantity: 1, netCentavos: 4_999, costCentavos: 2_900 },
    { lineIndex: 2, produtoId: null, categoryCode: "assistencia", quantity: 1, netCentavos: 25_000, costCentavos: 9_000 },
  ],
  ...o,
})

describe("snapshot do acúmulo = motor do PDV", () => {
  const cases: [string, QuoteInput][] = [
    ["venda do canvas (Carlos, resgate e Margin Guard)", demoCarlosQuoteInput()],
    ["três categorias, tudo pago no ato", base()],
    ["parte a prazo não pontua", base({ payments: { paidNowCentavos: 20_000, deferredCentavos: 17_989 } })],
    ["teto diário já quase cheio", base({ member: { memberId: "m1", tierCode: "T1", status: "ATIVO", staffUserId: null, pointsTodayBefore: 140 } })],
    ["campanha de cashback especial em uma linha", base({ campaignRates: [{ lineIndex: 0, rateBp: 1500, campaignId: "c-esp" }] })],
  ]
  for (const [name, input] of cases) {
    it(name, () => {
      const { q, payload } = snapshotOf(input)
      const room = input.rules.caps.pointsPerDay - (input.member?.pointsTodayBefore ?? 0)
      const a = accrualAmounts(payload, room)
      expect(a.cashbackCentavos).toBe(q.expectedCashbackCentavos)
      expect(a.pointsBeforeCap).toBe(q.expectedPointsBeforeCap)
      expect(a.points).toBe(q.expectedPoints)
      expect(a.lines.map((l) => l.cashbackCentavos)).toEqual(q.lines.map((l) => l.cashbackCentavos))
      expect(a.cashbackCentavos + a.points).toBeGreaterThan(0)
    })
  }

  it("campanha sem orçamento volta à taxa sem campanha e o extra vira reserva do orçamento", () => {
    const input = base({ campaignRates: [{ lineIndex: 0, rateBp: 1500, campaignId: "c-esp" }] })
    const { q, qBase, payload } = snapshotOf(input)
    expect(payload.campaignLines).toEqual([{ lineIndex: 0, campaignId: "c-esp", fallbackRateBp: qBase.lines[0].rateBp }])
    const full = accrualAmounts(payload, 150)
    const fallback = accrualAmounts(payload, 150, new Set(["c-esp"]))
    expect(fallback.cashbackCentavos).toBe(qBase.expectedCashbackCentavos)
    expect(full.campaignDeltas).toEqual([{ campaignId: "c-esp", centavos: q.expectedCashbackCentavos - qBase.expectedCashbackCentavos }])
    expect(fallback.campaignDeltas).toEqual([])
  })

  it("acúmulo pausado congela taxa zero e pontos zero", () => {
    const { payload } = snapshotOf(base({ programStatus: "ACUMULO_PAUSADO" }))
    const a = accrualAmounts(payload, 150)
    expect([a.cashbackCentavos, a.points]).toEqual([0, 0])
  })
})
