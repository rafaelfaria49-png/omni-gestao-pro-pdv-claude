/**
 * Quote do servidor e commit do resgate (GOAL 003 · C2). O PDV só mostra prévia; a autoridade é este
 * cálculo, com saldo, nível, campanhas e versão lidos do banco e a hora do SERVIDOR.
 * Hooks do PDV/OS (C4) chamam `commitSaleRedeem` e `enqueueSaleAccrual` dentro da transação da venda.
 */
import type { LoyaltyProgramStatus } from "../contracts/rules"
import type { CampaignLineDiscount, QuoteInput, QuoteResult } from "../contracts/quote"
import { LoyaltyError } from "../contracts/errors"
import { loyaltyKeys } from "../contracts/ledger"
import { computeQuote } from "../engine/quote"
import { assertQuoteStillValid } from "../engine/guards"
import { dayKey } from "../engine/time"
import { lockMember, type Db, type LockedMember, type Tx } from "./db"
import { loadActiveContext, type ActiveContext } from "./program"
import { loadLots, pointsOnDay, redeemFromWallet } from "./wallet"
import { specialRatesFor } from "./campaigns"

export type ServerQuoteArgs = {
  storeId: string
  memberId: string | null
  lines: QuoteInput["lines"]
  campaignDiscounts?: CampaignLineDiscount[]
  redeemRequestCentavos: number
  payments: QuoteInput["payments"]
  actor: QuoteInput["actor"]
  online?: boolean
  now: Date
  env?: Record<string, string | undefined>
}

async function memberInput(db: Db | Tx, ctx: ActiveContext, m: LockedMember | null, now: Date) {
  if (!m) return { member: null, lots: [] }
  if (m.programId !== ctx.program.id) throw new LoyaltyError("MEMBER_NOT_FOUND")
  if (m.status === "ENCERRADO") throw new LoyaltyError("MEMBER_BLOCKED", { reason: "ENCERRADO" })
  const lots = await loadLots(db, m)
  const pointsTodayBefore = await pointsOnDay(db, m.id, dayKey(now, ctx.rules.timezone))
  return { member: { memberId: m.id, tierCode: m.tierCode, status: m.status as "ATIVO" | "BLOQUEADO", staffUserId: m.staffUserId, pointsTodayBefore }, lots }
}

/** Prévia autoritativa (não reserva saldo). Vale `rules.quote.ttlMinutes`. */
export async function serverQuote(db: Db | Tx, a: ServerQuoteArgs): Promise<QuoteResult & { programId: string }> {
  const ctx = await loadActiveContext(db, a.storeId, a.now, a.env)
  const m = a.memberId ? await db.loyaltyMember.findFirst({ where: { id: a.memberId, storeId: a.storeId } }) : null
  if (a.memberId && !m) throw new LoyaltyError("MEMBER_NOT_FOUND")
  const mi = await memberInput(db, ctx, m as LockedMember | null, a.now)
  const campaignRates = await specialRatesFor(db, ctx.program.id, m, a.lines, ctx.rules, a.now)
  const q = computeQuote({
    rules: ctx.rules, rulesVersionId: ctx.version.id, programStatus: ctx.program.status as LoyaltyProgramStatus, now: a.now, online: a.online ?? true,
    member: mi.member, actor: a.actor, lines: a.lines, lots: mi.lots, campaignDiscounts: a.campaignDiscounts, campaignRates, redeemRequestCentavos: a.redeemRequestCentavos, payments: a.payments,
  })
  return { ...q, programId: ctx.program.id }
}

/**
 * Commit do resgate na transação da venda (C4 chama). Recalcula com o membro TRAVADO: se o máximo
 * caiu abaixo do confirmado → QUOTE_STALE (nunca ajusta em silêncio); quote vencido → QUOTE_EXPIRED.
 */
export async function commitSaleRedeem(tx: Tx, a: Omit<ServerQuoteArgs, "redeemRequestCentavos" | "memberId"> & { memberId: string; clientSaleId: string; shown: { validUntil: string; appliedCentavos: number } }) {
  const ctx = await loadActiveContext(tx, a.storeId, a.now, a.env)
  const m = await lockMember(tx, a.storeId, a.memberId)
  const mi = await memberInput(tx, ctx, m, a.now)
  const campaignRates = await specialRatesFor(tx, ctx.program.id, m, a.lines, ctx.rules, a.now)
  const base = { rules: ctx.rules, rulesVersionId: ctx.version.id, programStatus: ctx.program.status as LoyaltyProgramStatus, now: a.now, online: a.online ?? true, member: mi.member, actor: a.actor, lines: a.lines, lots: mi.lots, campaignDiscounts: a.campaignDiscounts, campaignRates, payments: a.payments }
  const fresh = computeQuote({ ...base, redeemRequestCentavos: 0 })
  assertQuoteStillValid({ validUntil: a.shown.validUntil, redeem: { ...fresh.redeem, appliedCentavos: a.shown.appliedCentavos } }, fresh, a.now)
  if (a.shown.appliedCentavos <= 0) return { quote: fresh, redeemKey: null as string | null }
  const quote = computeQuote({ ...base, redeemRequestCentavos: a.shown.appliedCentavos })
  const redeemKey = loyaltyKeys.resgate(a.clientSaleId)
  await redeemFromWallet(tx, m, {
    idempotencyKey: redeemKey, sourceKey: `venda-cliente:${a.clientSaleId}`, amountCentavos: a.shown.appliedCentavos, baseCentavos: quote.redeem.baseCentavos,
    rules: ctx.rules, programStatus: ctx.program.status as LoyaltyProgramStatus, rulesVersionId: ctx.version.id, actorUserId: a.actor.userId, approverUserId: a.actor.approverUserId, now: a.now,
  })
  return { quote, redeemKey }
}
