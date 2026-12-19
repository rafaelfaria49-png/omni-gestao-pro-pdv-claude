/**
 * Snapshot do acúmulo (GOAL 003 · C2/C3) — PURO.
 *
 * No commit da venda/OS o servidor roda o motor com a versão vigente NAQUELE instante e congela, por
 * linha, a taxa final (nível/produto/campanha, já limitada pelo Margin Guard) e os pontos por real.
 * O processador da fila aplica esse snapshot depois, com exatamente as mesmas fórmulas do motor —
 * publicar regras novas nunca muda um documento já registrado.
 */
import type { LoyaltyProgramStatus, LoyaltyRulesV1 } from "../contracts/rules"
import type { AccrualLineSnapshot, AccrualRequest } from "../contracts/ledger"
import type { QuoteInput, QuoteResult } from "../contracts/quote"
import { programAllows } from "../engine/guards"
import { applyBpHalfUp, apportion } from "../engine/money"
import { dayKey } from "../engine/time"

/** Pedido de acúmulo como fica na fila: contrato C0 + o necessário para estorno e campanha. */
export type AccrualPayload = AccrualRequest & {
  kind: "VENDA" | "OS"
  /** Dia civil (fuso do programa) do `effectiveAt`: chave do teto diário de pontos. */
  dayKey: string
  /** Quantidade por linha (estorno proporcional na devolução). */
  quantities: { lineIndex: number; quantity: number }[]
  /** Linhas com taxa de CASHBACK_ESPECIAL: se o orçamento da campanha acabar, vale a taxa sem campanha. */
  campaignLines: { lineIndex: number; campaignId: string; fallbackRateBp: number }[]
  /** Total da OS (bônus pós-assistência com valor mínimo). */
  documentTotalCentavos: number
  /** Resgate feito no commit (restauração em devolução/cancelamento). */
  redeemKey: string | null
}

function categoryOf(rules: LoyaltyRulesV1, line: QuoteInput["lines"][number]) {
  const override = line.produtoId ? rules.productOverrides.find((o) => o.produtoId === line.produtoId) ?? null : null
  const code = override?.categoryCode ?? line.categoryCode
  return { override, category: code ? rules.categories.find((c) => c.code === code) ?? null : null }
}

/**
 * Monta o pedido a partir do quote do commit (`withCampaign`) e do mesmo quote sem taxas especiais
 * (`withoutCampaign`, para a taxa de reserva). Mesmo programa, versão, nível no início e linhas.
 */
export function buildAccrualPayload(a: {
  kind: "VENDA" | "OS"
  sourceKey: string
  storeId: string
  programId: string
  memberId: string
  rules: LoyaltyRulesV1
  rulesVersionId: string
  programStatus: LoyaltyProgramStatus
  tierCodeAtStart: string
  input: Pick<QuoteInput, "lines" | "payments">
  withCampaign: QuoteResult
  withoutCampaign: QuoteResult
  campaignRates: { lineIndex: number; rateBp: number; campaignId: string }[]
  effectiveAt: Date
  documentTotalCentavos: number
  redeemKey: string | null
}): AccrualPayload {
  const earn = programAllows(a.programStatus, "EARN")
  const lines: AccrualLineSnapshot[] = a.input.lines.map((l, i) => {
    const q = a.withCampaign.lines[i]
    const { override, category } = categoryOf(a.rules, l)
    const pointsPerRealMilli = earn && category && override?.eligible !== false ? category.pointsPerRealMilli : 0
    return {
      lineIndex: l.lineIndex, produtoId: l.produtoId, categoryCode: category?.code ?? null, netCentavos: l.netCentavos, costCentavos: l.costCentavos,
      campaignDiscountCentavos: q.campaignDiscountCentavos, redeemCentavos: q.redeemCentavos, rateBp: q.rateBp, marginCapped: q.marginCapped, pointsPerRealMilli,
    }
  })
  const campaignLines = a.withCampaign.lines.flatMap((q, i) => {
    if (q.rateSource !== "CAMPANHA") return []
    const best = a.campaignRates.filter((c) => c.lineIndex === q.lineIndex).sort((x, y) => y.rateBp - x.rateBp)[0]
    return best ? [{ lineIndex: q.lineIndex, campaignId: best.campaignId, fallbackRateBp: a.withoutCampaign.lines[i].rateBp }] : []
  })
  const totalToPay = a.withCampaign.totalToPayCentavos
  return {
    kind: a.kind, sourceKey: a.sourceKey, storeId: a.storeId, programId: a.programId, memberId: a.memberId, rulesVersionId: a.rulesVersionId, tierCodeAtStart: a.tierCodeAtStart,
    lines, paidNowCentavos: a.input.payments ? Math.min(a.input.payments.paidNowCentavos, totalToPay) : totalToPay, deferredCentavos: a.input.payments?.deferredCentavos ?? 0,
    effectiveAt: a.effectiveAt.toISOString(), dayKey: dayKey(a.effectiveAt, a.rules.timezone),
    quantities: a.input.lines.map((l) => ({ lineIndex: l.lineIndex, quantity: l.quantity })), campaignLines, documentTotalCentavos: a.documentTotalCentavos, redeemKey: a.redeemKey,
  }
}

export type AccrualAmounts = {
  lines: { lineIndex: number; quantity: number; earnBaseCentavos: number; rateBp: number; cashbackCentavos: number; pointsMilli: number; points: number }[]
  cashbackCentavos: number
  pointsBeforeCap: number
  points: number
  /** Cashback extra por campanha (taxa especial − taxa de reserva), para reservar no orçamento. */
  campaignDeltas: { campaignId: string; centavos: number }[]
}

/**
 * Valores do acúmulo a partir do snapshot — mesmas fórmulas do motor (rateio do pago no ato, meio
 * para cima por linha, pontos somados em milésimos e arredondados uma vez, teto diário com `room`).
 * `fallbackCampaigns`: campanhas sem orçamento, cujas linhas voltam para a taxa de reserva.
 */
export function accrualAmounts(p: AccrualPayload, pointsRoom: number, fallbackCampaigns: ReadonlySet<string> = new Set()): AccrualAmounts {
  const paid = p.lines.map((l) => l.netCentavos - l.campaignDiscountCentavos - l.redeemCentavos)
  const totalToPay = paid.reduce((s, v) => s + v, 0)
  const earnBase = totalToPay > 0 ? apportion(Math.max(0, Math.min(p.paidNowCentavos, totalToPay)), paid) : paid.map(() => 0)
  const deltas = new Map<string, number>()
  const lines = p.lines.map((l, i) => {
    const camp = p.campaignLines.find((c) => c.lineIndex === l.lineIndex)
    const rateBp = camp && fallbackCampaigns.has(camp.campaignId) ? camp.fallbackRateBp : l.rateBp
    const cashbackCentavos = applyBpHalfUp(earnBase[i], rateBp)
    if (camp && !fallbackCampaigns.has(camp.campaignId)) deltas.set(camp.campaignId, (deltas.get(camp.campaignId) ?? 0) + cashbackCentavos - applyBpHalfUp(earnBase[i], camp.fallbackRateBp))
    return { lineIndex: l.lineIndex, quantity: p.quantities.find((q) => q.lineIndex === l.lineIndex)?.quantity ?? 1, earnBaseCentavos: earnBase[i], rateBp, cashbackCentavos, pointsMilli: earnBase[i] * l.pointsPerRealMilli, points: 0 }
  })
  const pointsBeforeCap = Math.floor(lines.reduce((s, l) => s + l.pointsMilli, 0) / 100_000)
  const points = Math.min(pointsBeforeCap, Math.max(0, pointsRoom))
  if (points > 0) apportion(points, lines.map((l) => l.pointsMilli)).forEach((v, i) => { lines[i].points = v })
  return {
    lines,
    cashbackCentavos: lines.reduce((s, l) => s + l.cashbackCentavos, 0),
    pointsBeforeCap,
    points,
    campaignDeltas: [...deltas].map(([campaignId, centavos]) => ({ campaignId, centavos: Math.max(0, centavos) })),
  }
}
