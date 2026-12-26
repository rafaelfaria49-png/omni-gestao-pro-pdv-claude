/**
 * Níveis (GOAL 003 · C2): promoção logo após o crédito que qualificou, renovação ou rebaixamento
 * quando o status vence (por data, sem job), desfazer promoção recente quando um estorno tira a
 * qualificação. Histórico append-only. Sempre com o membro travado.
 */
import { Prisma } from "@/generated/prisma"
import type { LoyaltyRulesV1, TierDef } from "../contracts/rules"
import type { LoyaltyEventName } from "../contracts/ledger"
import { evaluateTier, reviewTierAtExpiry } from "../engine/tiers"
import { addDays, addMonths, dayKey } from "../engine/time"
import type { Db, LockedMember, Tx } from "./db"
import { emitEvent } from "./events"

/** Pontos líquidos e dias distintos de compra pontuada líquida (> 0 após estornos) na janela de `statusMonths` meses. */
export async function tierWindowStats(db: Db | Tx, memberId: string, rules: LoyaltyRulesV1, now: Date): Promise<{ points: number; purchaseDays: number }> {
  const fromDay = dayKey(addMonths(now, -rules.tierPolicy.statusMonths), rules.timezone)
  const toDay = dayKey(now, rules.timezone)
  const sum = await db.loyaltyLedgerEntry.aggregate({ where: { memberId, dayKey: { gte: fromDay, lte: toDay } }, _sum: { points: true } })
  const netDays = await db.$queryRaw<Array<{ dayKey: string }>>(Prisma.sql`
    SELECT "dayKey"
    FROM "loyalty_ledger_entries"
    WHERE "memberId" = ${memberId}
      AND "dayKey" >= ${fromDay}
      AND "dayKey" <= ${toDay}
      AND "kind" IN ('CREDITO', 'ESTORNO_CREDITO')
    GROUP BY "dayKey"
    HAVING SUM("points") > 0
  `)
  return { points: Math.max(0, sum._sum.points ?? 0), purchaseDays: netDays.length }
}

const idx = (tiers: readonly TierDef[], code: string) => Math.max(0, tiers.findIndex((t) => t.code === code))

type Change = { from: string; to: string; reason: "PROMOCAO" | "RENOVACAO" | "REBAIXAMENTO"; expiresAt: Date | null }

async function applyChange(tx: Tx, m: LockedMember, rules: LoyaltyRulesV1, c: Change, stats: { points: number; purchaseDays: number }, key: string, versionId: string | null, now: Date, actorUserId: string | null): Promise<boolean> {
  const exists = await tx.loyaltyTierHistory.findUnique({ where: { programId_idempotencyKey: { programId: m.programId, idempotencyKey: key } }, select: { id: true } })
  if (exists) return false
  await tx.loyaltyMember.update({ where: { id: m.id }, data: { tierCode: c.to, ...(c.from !== c.to ? { tierSince: now } : {}), tierExpiresAt: c.expiresAt } })
  await tx.loyaltyTierHistory.create({ data: { storeId: m.storeId, programId: m.programId, memberId: m.id, fromTier: c.from, toTier: c.to, reason: c.reason, pointsInWindow: stats.points, purchaseDays: stats.purchaseDays, idempotencyKey: key, rulesVersionId: versionId, actorUserId, at: now } })
  const event: LoyaltyEventName = c.reason === "PROMOCAO" ? "fidelidade_nivel_promovido" : c.reason === "RENOVACAO" ? "fidelidade_nivel_renovado" : "fidelidade_nivel_rebaixado"
  await emitEvent(tx, { storeId: m.storeId, programId: m.programId, memberId: m.id, event, key, sourceKey: key, occurredAt: now, data: { from: c.from, to: c.to, expiresAt: c.expiresAt?.toISOString() ?? null } })
  m.tierCode = c.to
  m.tierExpiresAt = c.expiresAt
  if (c.from !== c.to) m.tierSince = now
  return true
}

/** Promoção imediata quando a janela qualifica para um nível acima. Vale a partir da compra seguinte. */
export async function promoteIfQualified(tx: Tx, m: LockedMember, rules: LoyaltyRulesV1, now: Date, key: string, versionId: string | null): Promise<string | null> {
  const stats = await tierWindowStats(tx, m.id, rules, now)
  const qualified = evaluateTier(rules.tiers, stats.points, stats.purchaseDays)
  if (idx(rules.tiers, qualified.code) <= idx(rules.tiers, m.tierCode)) return null
  const ok = await applyChange(tx, m, rules, { from: m.tierCode, to: qualified.code, reason: "PROMOCAO", expiresAt: addMonths(now, rules.tierPolicy.statusMonths) }, stats, `promocao:${key}`, versionId, now, null)
  return ok ? qualified.code : null
}

/** Revisão no vencimento do status (lida por data): renova, promove ou cai até `maxDropPerReview`. */
export async function reviewTierIfDue(tx: Tx, m: LockedMember, rules: LoyaltyRulesV1, now: Date, versionId: string | null): Promise<Change | null> {
  if (!m.tierExpiresAt || m.tierExpiresAt.getTime() > now.getTime()) return null
  const stats = await tierWindowStats(tx, m.id, rules, now)
  const qualified = evaluateTier(rules.tiers, stats.points, stats.purchaseDays)
  const next = reviewTierAtExpiry(rules.tiers, m.tierCode, qualified.code, rules.tierPolicy.maxDropPerReview)
  const ni = idx(rules.tiers, next.code), ci = idx(rules.tiers, m.tierCode)
  const reason: Change["reason"] = ni > ci ? "PROMOCAO" : ni === ci ? "RENOVACAO" : "REBAIXAMENTO"
  const change: Change = { from: m.tierCode, to: next.code, reason, expiresAt: ni === 0 ? null : addMonths(now, rules.tierPolicy.statusMonths) }
  const ok = await applyChange(tx, m, rules, change, stats, `revisao:${m.id}:${m.tierExpiresAt.toISOString()}`, versionId, now, null)
  return ok ? change : null
}

/**
 * Estorno logo depois de uma promoção (dentro de `undoPromotionWithinDays`): se a janela não
 * qualifica mais, volta ao nível que qualifica (nunca abaixo do anterior à promoção).
 */
export async function undoRecentPromotionIfUnqualified(tx: Tx, m: LockedMember, rules: LoyaltyRulesV1, now: Date, key: string, versionId: string | null): Promise<string | null> {
  const last = await tx.loyaltyTierHistory.findFirst({ where: { memberId: m.id }, orderBy: [{ at: "desc" }, { id: "desc" }] })
  if (!last || last.reason !== "PROMOCAO" || last.toTier !== m.tierCode || !last.fromTier) return null
  if (now.getTime() - last.at.getTime() > rules.tierPolicy.undoPromotionWithinDays * 86_400_000) return null
  const stats = await tierWindowStats(tx, m.id, rules, now)
  const qualified = evaluateTier(rules.tiers, stats.points, stats.purchaseDays)
  if (idx(rules.tiers, qualified.code) >= idx(rules.tiers, m.tierCode)) return null
  const target = rules.tiers[Math.max(idx(rules.tiers, qualified.code), idx(rules.tiers, last.fromTier))]
  const expiresAt = idx(rules.tiers, target.code) === 0 ? null : (m.tierExpiresAt ?? addDays(now, 1))
  const ok = await applyChange(tx, m, rules, { from: m.tierCode, to: target.code, reason: "REBAIXAMENTO", expiresAt }, stats, `desfaz-promocao:${key}`, versionId, now, null)
  return ok ? target.code : null
}
