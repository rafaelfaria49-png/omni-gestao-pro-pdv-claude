/**
 * Carteira em lotes do Omni Loyalty: estado por data (sem job), FEFO e datas de liberação/validade. Puro.
 */
import type { Centavos, LoyaltyRulesV1 } from "../contracts/rules"
import type { LotKind, LotOrigin } from "../contracts/ledger"
import type { LotSnapshot } from "../contracts/quote"
import { applyBpFloor } from "./money"
import { addDays, dayKey, iso } from "./time"

export type LotTiming = "PENDENTE" | "DISPONIVEL" | "VENCIDO"

export function lotTiming(lot: Pick<LotSnapshot, "releaseAt" | "expiresAt">, now: Date): LotTiming {
  const t = now.getTime()
  if (t < Date.parse(lot.releaseAt)) return "PENDENTE"
  if (t >= Date.parse(lot.expiresAt)) return "VENCIDO"
  return "DISPONIVEL"
}

/** Ordem FEFO estável: vence antes, sai antes; depois libera antes; depois id. */
export function fefoOrder<T extends LotSnapshot>(lots: readonly T[]): T[] {
  return [...lots].sort((a, b) =>
    Date.parse(a.expiresAt) - Date.parse(b.expiresAt) || Date.parse(a.releaseAt) - Date.parse(b.releaseAt) || a.lotId.localeCompare(b.lotId))
}

export type WalletSummary = {
  availableCentavos: Centavos
  availableCashbackCentavos: Centavos
  availableCampaignCentavos: Centavos
  pendingCentavos: Centavos
  nextRelease: { at: string; centavos: Centavos } | null
  nextExpiry: { at: string; centavos: Centavos } | null
}

export function walletSummary(lots: readonly LotSnapshot[], now: Date, timeZone: string): WalletSummary {
  let cash = 0, camp = 0, pending = 0
  const pend: LotSnapshot[] = [], avail: LotSnapshot[] = []
  for (const l of lots) {
    if (l.remainingCentavos <= 0) continue
    const s = lotTiming(l, now)
    if (s === "PENDENTE") { pending += l.remainingCentavos; pend.push(l) }
    if (s === "DISPONIVEL") { avail.push(l); if (l.kind === "CASHBACK") cash += l.remainingCentavos; else camp += l.remainingCentavos }
  }
  const sameDaySum = (list: LotSnapshot[], pick: (l: LotSnapshot) => string) => {
    if (!list.length) return null
    const first = list.reduce((a, b) => (Date.parse(pick(a)) <= Date.parse(pick(b)) ? a : b))
    const day = dayKey(new Date(pick(first)), timeZone)
    const centavos = list.filter((l) => dayKey(new Date(pick(l)), timeZone) === day).reduce((s, l) => s + l.remainingCentavos, 0)
    return { at: pick(first), centavos }
  }
  return {
    availableCentavos: cash + camp,
    availableCashbackCentavos: cash,
    availableCampaignCentavos: camp,
    pendingCentavos: pending,
    nextRelease: sameDaySum(pend, (l) => l.releaseAt),
    nextExpiry: sameDaySum(avail, (l) => l.expiresAt),
  }
}

export type RedeemCaps = { maxCentavos: Centavos; maxCashbackCentavos: Centavos; maxCampaignCentavos: Centavos }

/**
 * Tetos de uso numa venda. Normal ≤ `redeemPctBp`; campanha ≤ `campaignRedeemPctBp`; juntos ≤
 * `combinedRedeemCapBp` — o teto combinado NUNCA é a soma dos tetos (§2). Arredonda para baixo.
 */
export function redeemCaps(baseCentavos: Centavos, wallet: Pick<WalletSummary, "availableCashbackCentavos" | "availableCampaignCentavos">, caps: LoyaltyRulesV1["caps"]): RedeemCaps {
  const normalBp = Math.min(2500, Math.max(0, caps.redeemPctBp))
  const campBp = Math.min(5000, Math.max(0, caps.campaignRedeemPctBp))
  const combinedBp = Math.min(5000, Math.max(normalBp, caps.combinedRedeemCapBp))
  const maxCashbackCentavos = Math.min(wallet.availableCashbackCentavos, applyBpFloor(baseCentavos, normalBp))
  const maxCampaignCentavos = Math.min(wallet.availableCampaignCentavos, applyBpFloor(baseCentavos, campBp))
  const maxCentavos = Math.min(maxCashbackCentavos + maxCampaignCentavos, applyBpFloor(baseCentavos, combinedBp))
  return { maxCentavos, maxCashbackCentavos, maxCampaignCentavos }
}

/** Consome `request` dos lotes disponíveis em FEFO respeitando os tetos por tipo e o combinado. */
export function allocateRedeem(lots: readonly LotSnapshot[], now: Date, request: Centavos, caps: RedeemCaps): { lotId: string; kind: LotKind; centavos: Centavos }[] {
  if (request <= 0) return []
  let left = Math.min(request, caps.maxCentavos)
  const kindLeft: Record<LotKind, number> = { CASHBACK: caps.maxCashbackCentavos, CAMPANHA: caps.maxCampaignCentavos }
  const out: { lotId: string; kind: LotKind; centavos: Centavos }[] = []
  for (const l of fefoOrder(lots.filter((x) => x.remainingCentavos > 0 && lotTiming(x, now) === "DISPONIVEL"))) {
    if (left <= 0) break
    const take = Math.min(l.remainingCentavos, left, kindLeft[l.kind])
    if (take <= 0) continue
    out.push({ lotId: l.lotId, kind: l.kind, centavos: take })
    kindLeft[l.kind] -= take
    left -= take
  }
  return out
}

/** Datas de um lote novo. A validade conta da LIBERAÇÃO: o cliente sempre tem o prazo cheio. */
export function lotDates(origin: LotOrigin, kind: LotKind, effectiveAt: Date, rules: LoyaltyRulesV1): { releaseAt: string; expiresAt: string } {
  const releaseDays = origin === "VENDA" ? rules.releaseDays.venda
    : origin === "OS" ? rules.releaseDays.osBonus
    : origin === "INDICACAO" ? rules.releaseDays.referral
    : 0
  const release = addDays(effectiveAt, releaseDays)
  const validity = kind === "CASHBACK" ? rules.validityDays.cashback : rules.validityDays.campaignBonus
  return { releaseAt: iso(release), expiresAt: iso(addDays(release, validity)) }
}

/**
 * Cashback usado numa venda devolvida volta à carteira: no lote original, ou em lote novo de
 * `restoredMin` dias se faltarem menos de `restoreThreshold` dias (ou se já venceu).
 */
export function restoredLotDates(originalExpiresAt: string, now: Date, rules: LoyaltyRulesV1): { reuseOriginal: boolean; releaseAt: string; expiresAt: string } {
  const msLeft = Date.parse(originalExpiresAt) - now.getTime()
  if (msLeft >= rules.validityDays.restoreThreshold * 86_400_000) return { reuseOriginal: true, releaseAt: iso(now), expiresAt: originalExpiresAt }
  return { reuseOriginal: false, releaseAt: iso(now), expiresAt: iso(addDays(now, rules.validityDays.restoredMin)) }
}
