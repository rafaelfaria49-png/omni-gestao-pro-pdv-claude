/** Níveis do Omni Loyalty — quantidade livre (N níveis), ordem = progressão. Puro. */
import type { TierDef } from "../contracts/rules"

/**
 * Maior nível cujas metas estão cumpridas na janela (`statusMonths`): pontos E dias distintos de compra.
 * Dividir a compra em várias vendas no mesmo dia não cria dias extras (o dia é civil, no fuso do programa).
 */
export function evaluateTier(tiers: readonly TierDef[], pointsInWindow: number, purchaseDaysInWindow: number): TierDef {
  for (let i = tiers.length - 1; i >= 0; i--) {
    const t = tiers[i]
    if (pointsInWindow >= t.minPoints && purchaseDaysInWindow >= t.minPurchaseDays) return t
  }
  return tiers[0]
}

export type TierProgress = {
  current: TierDef
  next: TierDef | null
  missingPoints: number
  missingPurchaseDays: number
  /** 0–10000 para a barra de progresso (rótulo acessível vem da UI). */
  progressBp: number
}

export function tierProgress(tiers: readonly TierDef[], currentCode: string, pointsInWindow: number, purchaseDaysInWindow: number): TierProgress {
  const idx = Math.max(0, tiers.findIndex((t) => t.code === currentCode))
  const current = tiers[idx]
  const next = tiers[idx + 1] ?? null
  if (!next) return { current, next: null, missingPoints: 0, missingPurchaseDays: 0, progressBp: 10_000 }
  const missingPoints = Math.max(0, next.minPoints - pointsInWindow)
  const missingPurchaseDays = Math.max(0, next.minPurchaseDays - purchaseDaysInWindow)
  const span = next.minPoints - current.minPoints
  const done = Math.min(span, Math.max(0, pointsInWindow - current.minPoints))
  return { current, next, missingPoints, missingPurchaseDays, progressBp: span > 0 ? Math.floor((done * 10_000) / span) : 10_000 }
}

/**
 * Revisão no vencimento do status: renova se ainda qualifica; se não, cai no máximo `maxDrop` níveis
 * por revisão (nunca abaixo do nível que qualifica).
 */
export function reviewTierAtExpiry(tiers: readonly TierDef[], currentCode: string, qualifiedCode: string, maxDrop: number): TierDef {
  const cur = Math.max(0, tiers.findIndex((t) => t.code === currentCode))
  const qual = Math.max(0, tiers.findIndex((t) => t.code === qualifiedCode))
  if (qual >= cur) return tiers[qual]
  return tiers[Math.max(qual, cur - maxDrop)]
}
