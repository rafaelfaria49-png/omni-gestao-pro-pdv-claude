/**
 * Motor de cálculo do Omni Loyalty (quote). PURO: sem banco, sem relógio próprio, sem rede.
 * O mesmo código roda no PDV (prévia), no simulador do HUB e no servidor (autoridade no commit).
 *
 * Ordem do cálculo, por venda:
 *  1. travas (programa, membro, offline, combinações, funcionário);
 *  2. linhas: categoria do Clube, override do produto, descontos de campanha (cupom/troca/benefício);
 *  3. base resgatável = linhas de MERCADORIA elegíveis COM custo, depois dos descontos de campanha;
 *  4. tetos (normal / campanha / combinado) e consumo FEFO; rateio do resgate ao centavo;
 *  5. base de acúmulo = parte paga no ato (a prazo não pontua na V1);
 *  6. taxa: nível (ou produto) → campanha maior substitui → Margin Guard limita;
 *  7. cashback por linha (meio para cima) e pontos com teto diário.
 */
import type { BenefitKind, CategoryDef, LoyaltyRulesV1, ProductOverride } from "../contracts/rules"
import type { CampaignLineDiscount, IneligibleReason, QuoteInput, QuoteLineResult, QuoteResult } from "../contracts/quote"
import { LoyaltyError } from "../contracts/errors"
import { applyBpHalfUp, apportion, stepDownBp } from "./money"
import { addMinutes, iso } from "./time"
import { allocateRedeem, lotDates, redeemCaps, walletSummary } from "./wallet"
import { assertCombinable, assertNoSelfBenefit, programAllows } from "./guards"
import { stableHash } from "./hash"

type ResolvedLine = {
  lineIndex: number
  net: number
  cost: number | null
  category: CategoryDef | null
  override: ProductOverride | null
  campaignDiscount: number
  redeemable: boolean
  ineligible: IneligibleReason | null
}

function resolveLine(rules: LoyaltyRulesV1, line: QuoteInput["lines"][number], discounts: CampaignLineDiscount[]): ResolvedLine {
  if (!Number.isSafeInteger(line.netCentavos) || line.netCentavos < 0) throw new RangeError(`linha ${line.lineIndex}: valor inválido`)
  if (line.costCentavos !== null && (!Number.isSafeInteger(line.costCentavos) || line.costCentavos < 0)) {
    throw new RangeError(`linha ${line.lineIndex}: custo inválido`)
  }
  const override = line.produtoId ? rules.productOverrides.find((o) => o.produtoId === line.produtoId) ?? null : null
  const code = override?.categoryCode ?? line.categoryCode
  const category = code ? rules.categories.find((c) => c.code === code) ?? null : null
  const rawDiscount = discounts.filter((d) => d.lineIndex === line.lineIndex).reduce((s, d) => s + d.centavos, 0)
  const campaignDiscount = Math.min(rawDiscount, line.netCentavos)
  let ineligible: IneligibleReason | null = null
  if (!category) ineligible = "SEM_CATEGORIA"
  else if (override?.eligible === false) ineligible = "PRODUTO"
  else if (category.kind === "LIQUIDACAO") ineligible = "LIQUIDACAO"
  else if (line.costCentavos === null || line.costCentavos <= 0) ineligible = "SEM_CUSTO"
  // D4: resgate só em mercadoria elegível e com custo conhecido (sem custo não dá para proteger a margem).
  const redeemable = !!category && ineligible === null && category.kind === "MERCADORIA" && category.redeemable
  return { lineIndex: line.lineIndex, net: line.netCentavos, cost: line.costCentavos, category, override, campaignDiscount, redeemable, ineligible }
}

/**
 * Margin Guard: maior taxa (bp, no passo configurado) que mantém
 * (receita − custo − cashback) / receita ≥ minMarginBp, com receita = valor da linha após descontos
 * de campanha. O cashback USADO não entra: ele já foi custo da venda que o gerou.
 */
export function marginCapBp(revenue: number, cost: number, earnBase: number, rules: LoyaltyRulesV1): number {
  if (earnBase <= 0 || revenue <= 0) return 0
  const room = revenue * (10_000 - rules.marginGuard.minMarginBp) - cost * 10_000
  if (room <= 0) return 0
  return stepDownBp(Math.floor(room / earnBase), rules.marginGuard.rateStepBp)
}

export function computeQuote(input: QuoteInput): QuoteResult {
  const { rules, now, member } = input
  const campaignDiscounts = input.campaignDiscounts ?? []
  const campaignRates = input.campaignRates ?? []
  const redeemRequest = input.redeemRequestCentavos

  // 1. Travas
  if (input.programStatus === "ENCERRADO") throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { status: input.programStatus })
  if (!Number.isSafeInteger(redeemRequest) || redeemRequest < 0) throw new RangeError("valor de resgate inválido")
  if (member?.status === "BLOQUEADO") throw new LoyaltyError("MEMBER_BLOCKED")
  if (member?.staffUserId && !rules.staff.allowStaffMembers) throw new LoyaltyError("MEMBER_BLOCKED", { reason: "FUNCIONARIO_NAO_PERMITIDO" })
  if (!member && (redeemRequest > 0 || campaignDiscounts.length > 0)) throw new LoyaltyError("MEMBER_NOT_FOUND")
  if (!input.online && (redeemRequest > 0 || campaignDiscounts.length > 0)) throw new LoyaltyError("OFFLINE_BLOCKED")
  if (redeemRequest > 0 && !programAllows(input.programStatus, "REDEEM")) throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { action: "REDEEM" })
  const earnAllowed = programAllows(input.programStatus, "EARN")
  if (campaignDiscounts.length > 0 && !earnAllowed) {
    throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { action: "EARN" })
  }

  const kinds: BenefitKind[] = campaignDiscounts.map((d) => d.kind)
  if (redeemRequest > 0) kinds.push("CASHBACK")
  if (input.lines.some((l) => (l.manualDiscountCentavos ?? 0) > 0)) kinds.push("MANUAL_DISCOUNT")
  assertCombinable(kinds, rules.combinations)

  const tierCode = member?.tierCode ?? rules.tiers[0].code
  if (!rules.tiers.some((t) => t.code === tierCode)) throw new LoyaltyError("RULES_INVALID", { reason: "NIVEL_DESCONHECIDO", tierCode })

  // 2–3. Linhas e base resgatável
  const lines = input.lines.map((l) => resolveLine(rules, l, campaignDiscounts))
  const redeemWeights = lines.map((l) => (l.redeemable ? l.net - l.campaignDiscount : 0))
  const baseCentavos = redeemWeights.reduce((a, b) => a + b, 0)

  // 4. Tetos, FEFO e rateio
  const lots = member ? input.lots : []
  const wallet = walletSummary(lots, now, rules.timezone)
  const caps = redeemCaps(baseCentavos, wallet, rules.caps)
  if (redeemRequest > wallet.availableCentavos) throw new LoyaltyError("INSUFFICIENT_BALANCE", { availableCentavos: wallet.availableCentavos })
  if (redeemRequest > caps.maxCentavos) throw new LoyaltyError("REDEEM_CAP_EXCEEDED", { maxCentavos: caps.maxCentavos })
  const allocation = allocateRedeem(lots, now, redeemRequest, caps)
  if (allocation.reduce((s, a) => s + a.centavos, 0) !== redeemRequest) throw new LoyaltyError("REDEEM_CAP_EXCEEDED", { maxCentavos: caps.maxCentavos })
  const redeemByLine = apportion(redeemRequest, redeemWeights)

  // 5. Base de acúmulo (só o pago no ato)
  const paid = lines.map((l, i) => l.net - l.campaignDiscount - redeemByLine[i])
  const totalToPay = paid.reduce((a, b) => a + b, 0)
  const paidNow = input.payments ? Math.min(input.payments.paidNowCentavos, totalToPay) : totalToPay
  const earnBase = totalToPay > 0 ? apportion(Math.max(0, paidNow), paid) : paid.map(() => 0)

  // Benefício a funcionário que é o próprio operador (ganho ou uso) exige outro aprovador.
  const results: QuoteLineResult[] = lines.map((l, i) => {
    let rateBp = 0
    let rateSource: QuoteLineResult["rateSource"] = "NENHUMA"
    let marginCapped = false
    let reason = l.ineligible
    let cashbackCentavos = 0
    if (earnAllowed && reason === null && l.category) {
      const productRate = l.override?.ratesBp?.[tierCode]
      rateBp = productRate ?? l.category.ratesBp[tierCode] ?? 0
      rateSource = productRate !== undefined ? "PRODUTO" : "NIVEL"
      const camp = campaignRates.filter((c) => c.lineIndex === l.lineIndex).reduce((m, c) => Math.max(m, c.rateBp), 0)
      const campRate = Math.min(camp, Math.min(2000, rules.caps.maxCampaignRateBp))
      if (campRate > rateBp) { rateBp = campRate; rateSource = "CAMPANHA" }
      if (rateBp === 0) { reason = "CATEGORIA"; rateSource = "NENHUMA" }
      else {
        const lineRevenue = l.net - l.campaignDiscount
        const lineCost = l.cost ?? 0
        const cap = marginCapBp(lineRevenue, lineCost, earnBase[i], rules)
        if (cap < rateBp) { rateBp = cap; marginCapped = true }
        if (rateBp === 0) { reason = "MARGEM"; rateSource = "NENHUMA" }
        else {
          const marginRoomCentavos = Math.max(
            0,
            Math.floor((lineRevenue * (10_000 - rules.marginGuard.minMarginBp) - lineCost * 10_000) / 10_000),
          )
          cashbackCentavos = Math.min(applyBpHalfUp(earnBase[i], rateBp), marginRoomCentavos)
        }
      }
    }
    return {
      lineIndex: l.lineIndex,
      redeemable: l.redeemable,
      redeemCentavos: redeemByLine[i],
      campaignDiscountCentavos: l.campaignDiscount,
      paidCentavos: paid[i],
      earnBaseCentavos: earnBase[i],
      rateBp,
      rateSource,
      marginCapped,
      cashbackCentavos,
      points: 0,
      ineligibleReason: reason,
    }
  })

  // 7. Pontos: soma em milésimos e arredonda uma vez; teto diário no dia civil do programa.
  const pointsMilli = lines.map((l, i) => {
    if (!earnAllowed || !l.category || l.override?.eligible === false) return 0
    return earnBase[i] * l.category.pointsPerRealMilli
  })
  const expectedPointsBeforeCap = Math.floor(pointsMilli.reduce((a, b) => a + b, 0) / 100_000)
  const room = Math.max(0, rules.caps.pointsPerDay - (member?.pointsTodayBefore ?? 0))
  const expectedPoints = Math.min(expectedPointsBeforeCap, room)
  if (expectedPoints > 0) apportion(expectedPoints, pointsMilli).forEach((p, i) => { results[i].points = p })

  const expectedCashbackCentavos = results.reduce((s, r) => s + r.cashbackCentavos, 0)
  const grantsBenefit = redeemRequest > 0 || campaignDiscounts.length > 0 || expectedCashbackCentavos > 0 || expectedPoints > 0
  assertNoSelfBenefit({ memberStaffUserId: member?.staffUserId ?? null, actorUserId: input.actor.userId, approverUserId: input.actor.approverUserId, grantsBenefit })

  const discounts: QuoteResult["discounts"] = []
  const remainingCampaignCapByLine = new Map<number, number>(
    results.map((r) => [r.lineIndex, r.campaignDiscountCentavos]),
  )
  for (const d of campaignDiscounts) {
    const capLeft = remainingCampaignCapByLine.get(d.lineIndex) ?? 0
    const applied = Math.min(Math.max(0, d.centavos), capLeft)
    if (applied > 0) {
      discounts.push({ lineIndex: d.lineIndex, kind: d.kind, centavos: applied })
      remainingCampaignCapByLine.set(d.lineIndex, capLeft - applied)
    }
  }
  results.forEach((r) => { if (r.redeemCentavos > 0) discounts.push({ lineIndex: r.lineIndex, kind: "CASHBACK", centavos: r.redeemCentavos }) })

  // `payments` não entra no quoteHash porque o rateio de pagamento é escolhido somente no modal
  // de pagamento (após a prévia do PDV); o hash fixa versão de regras, membro, linhas, descontos, lotes e resgate.
  const quoteHash = stableHash({
    v: input.rulesVersionId,
    m: member ? [member.memberId, member.tierCode, member.staffUserId, member.pointsTodayBefore] : null,
    l: input.lines.map((l) => [l.lineIndex, l.produtoId, l.categoryCode, l.quantity, l.netCentavos, l.costCentavos, l.manualDiscountCentavos ?? 0]),
    cd: campaignDiscounts.map((d) => [d.lineIndex, d.kind, d.centavos, d.campaignId]),
    cr: campaignRates.map((c) => [c.lineIndex, c.rateBp, c.campaignId]),
    lots: lots.map((x) => [x.lotId, x.kind, x.remainingCentavos, x.releaseAt, x.expiresAt]),
    r: redeemRequest,
  })

  return {
    rulesVersionId: input.rulesVersionId,
    memberId: member?.memberId ?? null,
    tierCode,
    wallet,
    redeem: { baseCentavos, ...caps, appliedCentavos: redeemRequest, allocation },
    lines: results,
    discounts,
    totalBeforeCentavos: lines.reduce((s, l) => s + l.net, 0),
    totalToPayCentavos: totalToPay,
    expectedCashbackCentavos,
    expectedPointsBeforeCap,
    expectedPoints,
    expectedRelease: expectedCashbackCentavos > 0 ? lotDates("VENDA", "CASHBACK", now, rules) : null,
    issuedAt: iso(now),
    validUntil: iso(addMinutes(now, rules.quote.ttlMinutes)),
    quoteHash,
  }
}
