/**
 * Um motor para as 5 campanhas do piloto + indicação + benefícios do nível (GOAL 003 · C2).
 *
 * Orçamento: reserva por UPDATE condicional na linha da campanha (o PostgreSQL serializa as
 * reservas concorrentes e reavalia a condição) — nunca passa do orçamento nem do limite de usos
 * (CHECK no banco como segunda trava). Ao atingir o orçamento a campanha vira ESGOTADA sozinha e o
 * cashback do nível continua. Desconto de campanha é DESCONTO tipado na venda, nunca saldo.
 */
import { z } from "zod"
import { Prisma } from "@/generated/prisma"
import type { LoyaltyRulesV1 } from "../contracts/rules"
import type { CampaignKind, CampaignParams } from "../contracts/campaigns"
import { campaignDefSchema, campaignStatusSchema } from "../contracts/campaigns"
import type { CampaignRateOverride, QuoteLineInput } from "../contracts/quote"
import { loyaltyKeys } from "../contracts/ledger"
import { LoyaltyError } from "../contracts/errors"
import { assertNoSelfBenefit } from "../engine/guards"
import { lotDates } from "../engine/wallet"
import { addMonths, dayKey } from "../engine/time"
import { asJson, inTx, lockMember, utc, type Db, type LockedMember, type Tx } from "./db"
import { audit, emitEvent } from "./events"
import { creditMember } from "./wallet"

/** O que fica no JSON `def` (o resto vive em colunas). */
export const campaignBodySchema = campaignDefSchema.pick({ audience: true, combinableWith: true, customerText: true, params: true })
export type CampaignBody = z.infer<typeof campaignBodySchema>

export type CampaignRow = {
  id: string
  storeId: string
  programId: string
  kind: string
  label: string
  status: string
  def: unknown
  couponCode: string | null
  startsAt: Date
  endsAt: Date | null
  budgetCentavos: number
  grantedCentavos: number
  usedCentavos: number
  uses: number
  maxUses: number | null
}

export const bodyOf = (c: CampaignRow): CampaignBody => campaignBodySchema.parse(c.def)

function validateCampaignParamsBusinessBounds(p: CampaignParams): void {
  if (p.kind === "CASHBACK_ESPECIAL" && p.rateBp > 2000) {
    throw new LoyaltyError("RULES_INVALID", { reason: "TAXA_CAMPANHA_ACIMA_DO_TETO", maxCampaignRateBp: 2000 })
  }
  if (p.kind === "CUPOM") {
    const hasFixed = typeof p.discountCentavos === "number" && p.discountCentavos > 0
    const hasPct = typeof p.discountBp === "number" && p.discountBp > 0
    if (hasFixed === hasPct) {
      throw new LoyaltyError("RULES_INVALID", { reason: "CUPOM_DESCONTO_INVALIDO" })
    }
  }
}

export async function createCampaign(db: Db | Tx, a: { storeId: string; programId: string; label: string; startsAt: Date; endsAt: Date | null; budgetCentavos: number; body: unknown; actorUserId: string }) {
  const body = campaignBodySchema.parse(a.body)
  if (!Number.isSafeInteger(a.budgetCentavos) || a.budgetCentavos < 0) throw new LoyaltyError("RULES_INVALID", { reason: "ORCAMENTO_INVALIDO" })
  if (a.endsAt && a.endsAt.getTime() <= a.startsAt.getTime()) throw new LoyaltyError("RULES_INVALID", { reason: "PERIODO_INVALIDO" })
  const p = body.params
  validateCampaignParamsBusinessBounds(p)
  return inTx(db, async (tx) => {
    const program = await tx.loyaltyProgram.findFirst({ where: { id: a.programId, storeId: a.storeId }, select: { id: true } })
    if (!program) throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { reason: "PROGRAMA_INEXISTENTE" })
    const c = await tx.loyaltyCampaign.create({
      data: {
        storeId: a.storeId, programId: a.programId, kind: p.kind, label: a.label.trim(), status: "RASCUNHO", def: asJson(body),
        couponCode: p.kind === "CUPOM" ? p.code : null, maxUses: p.kind === "CUPOM" ? p.maxUses : null,
        startsAt: a.startsAt, endsAt: a.endsAt, budgetCentavos: a.budgetCentavos, createdById: a.actorUserId,
      },
    })
    await audit(tx, { storeId: a.storeId, programId: a.programId, action: "CAMPANHA_CRIADA", actorUserId: a.actorUserId, targetId: c.id, details: { kind: p.kind, budgetCentavos: a.budgetCentavos } })
    return c
  })
}

export async function updateCampaign(
  db: Db | Tx,
  a: {
    storeId: string
    campaignId: string
    label: string
    startsAt: Date
    endsAt: Date | null
    budgetCentavos: number
    body: unknown
    actorUserId: string
    reason?: string
  },
) {
  const body = campaignBodySchema.parse(a.body)
  if (!Number.isSafeInteger(a.budgetCentavos) || a.budgetCentavos < 0) throw new LoyaltyError("RULES_INVALID", { reason: "ORCAMENTO_INVALIDO" })
  if (a.endsAt && a.endsAt.getTime() <= a.startsAt.getTime()) throw new LoyaltyError("RULES_INVALID", { reason: "PERIODO_INVALIDO" })
  const p = body.params
  validateCampaignParamsBusinessBounds(p)
  return inTx(db, async (tx) => {
    const c = await tx.loyaltyCampaign.findFirst({ where: { id: a.campaignId, storeId: a.storeId } })
    if (!c) throw new LoyaltyError("RULES_INVALID", { reason: "CAMPANHA_INEXISTENTE" })
    if (c.status === "ENCERRADA") throw new LoyaltyError("RULES_INVALID", { reason: "CAMPANHA_ENCERRADA" })
    if (a.budgetCentavos < c.grantedCentavos) throw new LoyaltyError("RULES_INVALID", { reason: "ORCAMENTO_MENOR_QUE_CONCEDIDO" })
    const updated = await tx.loyaltyCampaign.update({
      where: { id: c.id },
      data: {
        kind: p.kind,
        label: a.label.trim(),
        def: asJson(body),
        couponCode: p.kind === "CUPOM" ? p.code : null,
        maxUses: p.kind === "CUPOM" ? p.maxUses : null,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        budgetCentavos: a.budgetCentavos,
      },
    })
    await audit(tx, {
      storeId: c.storeId,
      programId: c.programId,
      action: "CAMPANHA_EDITADA",
      actorUserId: a.actorUserId,
      targetId: c.id,
      reason: a.reason ?? "Edição de campanha no HUB",
      details: { label: updated.label, budgetCentavos: updated.budgetCentavos },
    })
    return updated
  })
}

/** Ativar, pausar, encerrar. ESGOTADA só o servidor define (ao reservar o último centavo). */
export async function setCampaignStatus(db: Db | Tx, a: { storeId: string; campaignId: string; status: "AGENDADA" | "ATIVA" | "PAUSADA" | "ENCERRADA"; actorUserId: string; reason: string }) {
  campaignStatusSchema.parse(a.status)
  return inTx(db, async (tx) => {
    const c = await tx.loyaltyCampaign.findFirst({ where: { id: a.campaignId, storeId: a.storeId } })
    if (!c) throw new LoyaltyError("RULES_INVALID", { reason: "CAMPANHA_INEXISTENTE" })
    if (c.status === "ENCERRADA") throw new LoyaltyError("RULES_INVALID", { reason: "CAMPANHA_ENCERRADA" })
    if (a.status === "ATIVA" && c.grantedCentavos >= c.budgetCentavos) throw new LoyaltyError("CAMPAIGN_BUDGET_EXHAUSTED", { campaignId: c.id })
    await tx.loyaltyCampaign.update({ where: { id: c.id }, data: { status: a.status } })
    await audit(tx, { storeId: c.storeId, programId: c.programId, action: "CAMPANHA_STATUS", actorUserId: a.actorUserId, targetId: c.id, reason: a.reason, details: { from: c.status, to: a.status } })
  })
}

export async function activeCampaigns(db: Db | Tx, programId: string, at: Date, kind?: CampaignKind): Promise<CampaignRow[]> {
  return db.loyaltyCampaign.findMany({
    where: { programId, status: "ATIVA", startsAt: { lte: at }, OR: [{ endsAt: null }, { endsAt: { gt: at } }], ...(kind ? { kind } : {}) },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  })
}

/** Público da campanha: níveis (vazio = todos) e "só novos" (aderiu depois do início). */
export function audienceAllows(c: CampaignRow, m: Pick<LockedMember, "tierCode" | "enrolledAt"> | null): boolean {
  const aud = bodyOf(c).audience
  if (!m) return aud.tierCodes.length === 0 && !aud.newMembersOnly
  if (aud.tierCodes.length > 0 && !aud.tierCodes.includes(m.tierCode)) return false
  if (aud.newMembersOnly && m.enrolledAt.getTime() < c.startsAt.getTime()) return false
  return true
}

/**
 * Reserva atômica de orçamento (e de 1 uso, se `countUse`). Concorrência: o UPDATE trava a linha e o
 * PostgreSQL reavalia a condição depois de cada reserva concorrente. Sem linha = sem orçamento/usos.
 */
export async function reserveBudget(tx: Tx, a: { campaignId: string; centavos: number; countUse: boolean; markUsed: boolean; at: Date }): Promise<void> {
  if (!Number.isSafeInteger(a.centavos) || a.centavos < 0) throw new RangeError("reserva inválida")
  const u = a.countUse ? 1 : 0
  const used = a.markUsed ? a.centavos : 0
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE "loyalty_campaigns"
       SET "grantedCentavos" = "grantedCentavos" + ${a.centavos},
           "usedCentavos" = "usedCentavos" + ${used},
           "uses" = "uses" + ${u},
           "status" = CASE WHEN "grantedCentavos" + ${a.centavos} >= "budgetCentavos" OR ("maxUses" IS NOT NULL AND "uses" + ${u} >= "maxUses") THEN 'ESGOTADA' ELSE "status" END,
           "updatedAt" = ${utc(a.at)}
     WHERE "id" = ${a.campaignId} AND "status" = 'ATIVA'
       AND "grantedCentavos" + ${a.centavos} <= "budgetCentavos"
       AND ("maxUses" IS NULL OR "uses" + ${u} <= "maxUses")
     RETURNING "id"`)
  if (rows.length === 1) return
  const c = await tx.loyaltyCampaign.findUnique({ where: { id: a.campaignId }, select: { maxUses: true, uses: true } })
  if (c?.maxUses != null && c.uses + u > c.maxUses) throw new LoyaltyError("COUPON_EXHAUSTED", { campaignId: a.campaignId })
  throw new LoyaltyError("CAMPAIGN_BUDGET_EXHAUSTED", { campaignId: a.campaignId })
}

/** Bônus em lote de CAMPANHA (boas-vindas pós-OS, indicação, campanha manual). Idempotente. */
export async function grantCampaignBonus(tx: Tx, m: LockedMember, a: { campaign: CampaignRow; centavos: number; points?: number; periodKey: string; effectiveAt: Date; origin: "CAMPANHA" | "INDICACAO" | "OS"; rules: LoyaltyRulesV1; rulesVersionId: string | null; now: Date }) {
  const key = loyaltyKeys.campanha(a.campaign.id, m.id, a.periodKey)
  const existing = await tx.loyaltyLedgerEntry.findUnique({ where: { storeId_programId_idempotencyKey: { storeId: m.storeId, programId: m.programId, idempotencyKey: key } }, select: { id: true } })
  if (existing) return { granted: false, key, replay: true }
  if (a.centavos > 0) await reserveBudget(tx, { campaignId: a.campaign.id, centavos: a.centavos, countUse: true, markUsed: false, at: a.now })
  const dates = lotDates(a.origin, "CAMPANHA", a.effectiveAt, a.rules)
  await creditMember(tx, m, {
    idempotencyKey: key, sourceKey: key, kind: "CAMPANHA", origin: a.origin === "OS" ? "CAMPANHA" : a.origin, centavos: a.centavos, points: a.points ?? 0,
    dayKey: dayKey(a.effectiveAt, a.rules.timezone), dates, rulesVersionId: a.rulesVersionId, event: "fidelidade_campanha_concedida", eventData: { campaignId: a.campaign.id, campaignKind: a.campaign.kind }, now: a.now,
  })
  return { granted: true, key, replay: false }
}

/** Taxas especiais (CASHBACK_ESPECIAL) por linha; o motor aplica só se MAIOR que a do nível e ≤ teto. */
export async function specialRatesFor(db: Db | Tx, programId: string, member: Pick<LockedMember, "tierCode" | "enrolledAt"> | null, lines: Pick<QuoteLineInput, "lineIndex" | "categoryCode" | "produtoId">[], rules: LoyaltyRulesV1, at: Date): Promise<CampaignRateOverride[]> {
  const out: CampaignRateOverride[] = []
  for (const c of await activeCampaigns(db, programId, at, "CASHBACK_ESPECIAL")) {
    if (!audienceAllows(c, member)) continue
    const p = bodyOf(c).params as Extract<CampaignParams, { kind: "CASHBACK_ESPECIAL" }>
    for (const l of lines) {
      const override = l.produtoId ? rules.productOverrides.find((o) => o.produtoId === l.produtoId) : undefined
      const code = override?.categoryCode ?? l.categoryCode
      if (code && p.categoryCodes.includes(code)) out.push({ lineIndex: l.lineIndex, rateBp: p.rateBp, campaignId: c.id })
    }
  }
  return out
}

async function usesInWindow(tx: Tx, a: { campaignId?: string; memberId: string; kind: string; perkCode?: string; months: number; now: Date }) {
  return tx.loyaltyBenefitUse.count({ where: { memberId: a.memberId, kind: a.kind, ...(a.campaignId ? { campaignId: a.campaignId } : {}), ...(a.perkCode ? { perkCode: a.perkCode } : {}), reversedAt: null, at: { gt: addMonths(a.now, -a.months) } } })
}

/** Uso anterior com a mesma chave (replay) — conflito se os dados divergirem. */
async function findPreviousUse(tx: Tx, a: { storeId: string; programId: string; memberId: string | null; campaignId: string | null; kind: "COUPON" | "TRADE_IN" | "PERK"; perkCode?: string | null; centavos: number; sourceKey: string; idempotencyKey: string; actorUserId: string; now: Date }) {
  const prev = await tx.loyaltyBenefitUse.findUnique({ where: { storeId_programId_idempotencyKey: { storeId: a.storeId, programId: a.programId, idempotencyKey: a.idempotencyKey } } })
  if (prev) {
    if (prev.memberId !== a.memberId || prev.campaignId !== a.campaignId || prev.centavos !== a.centavos || prev.kind !== a.kind) throw new LoyaltyError("IDEMPOTENCY_CONFLICT", { idempotencyKey: a.idempotencyKey })
    return { use: prev, replay: true }
  }
  return { use: null, replay: false }
}

export type DiscountUse = { useId: string; campaignId: string | null; kind: "COUPON" | "TRADE_IN" | "PERK"; centavos: number; replay: boolean }

/** Cupom (código público). Membro opcional; com membro, vale o limite por membro. */
export async function useCoupon(db: Db | Tx, a: { storeId: string; programId: string; code: string; memberId: string | null; purchaseCentavos: number; saleKey: string; actorUserId: string; approverUserId?: string | null; now: Date }): Promise<DiscountUse> {
  return inTx(db, async (tx) => {
    const key = `cupom:${a.saleKey}`
    const m = a.memberId ? await lockMember(tx, a.storeId, a.memberId) : null
    const program = await tx.loyaltyProgram.findFirst({ where: { id: a.programId, storeId: a.storeId }, select: { status: true } })
    if (!program || program.status !== "ATIVO") throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { action: "EARN" })
    if (m && m.status !== "ATIVO") throw new LoyaltyError("MEMBER_BLOCKED")
    const c = await tx.loyaltyCampaign.findFirst({ where: { programId: a.programId, storeId: a.storeId, couponCode: a.code.trim().toUpperCase() } })
    if (!c || c.kind !== "CUPOM") throw new LoyaltyError("COUPON_INVALID")
    const p = bodyOf(c).params as Extract<CampaignParams, { kind: "CUPOM" }>
    const rawDiscount = p.discountCentavos ?? Math.floor((a.purchaseCentavos * (p.discountBp ?? 0)) / 10_000)
    const discount = Math.min(rawDiscount, Math.max(0, a.purchaseCentavos))
    const prev = await findPreviousUse(tx, { ...a, memberId: m?.id ?? null, campaignId: c.id, kind: "COUPON", centavos: discount, sourceKey: a.saleKey, idempotencyKey: key })
    if (prev.use) return { useId: prev.use.id, campaignId: c.id, kind: "COUPON", centavos: prev.use.centavos, replay: true }
    if (c.status === "ESGOTADA") throw new LoyaltyError("COUPON_EXHAUSTED", { campaignId: c.id })
    if (c.status !== "ATIVA" || c.startsAt > a.now || (c.endsAt && c.endsAt <= a.now)) throw new LoyaltyError("COUPON_INVALID")
    if (a.purchaseCentavos < p.minPurchaseCentavos) throw new LoyaltyError("COUPON_INVALID", { minPurchaseCentavos: p.minPurchaseCentavos })
    if (!audienceAllows(c, m)) throw new LoyaltyError("COUPON_INVALID", { reason: "PUBLICO" })
    if (m) {
      assertNoSelfBenefit({ memberStaffUserId: m.staffUserId, actorUserId: a.actorUserId, approverUserId: a.approverUserId, grantsBenefit: true })
      if ((await usesInWindow(tx, { campaignId: c.id, memberId: m.id, kind: "COUPON", months: p.perMember.periodMonths, now: a.now })) >= p.perMember.uses) throw new LoyaltyError("ALREADY_CLAIMED")
    }
    if (discount <= 0) throw new LoyaltyError("COUPON_INVALID", { reason: "SEM_DESCONTO" })
    await reserveBudget(tx, { campaignId: c.id, centavos: discount, countUse: true, markUsed: true, at: a.now })
    const use = await tx.loyaltyBenefitUse.create({ data: { storeId: a.storeId, programId: a.programId, memberId: m?.id ?? null, campaignId: c.id, kind: "COUPON", centavos: discount, sourceKey: a.saleKey, idempotencyKey: key, actorUserId: a.actorUserId, at: a.now } })
    await emitEvent(tx, { storeId: a.storeId, programId: a.programId, memberId: m?.id ?? null, event: "fidelidade_beneficio_usado", key, sourceKey: a.saleKey, occurredAt: a.now, data: { kind: "COUPON", campaignId: c.id, centavos: discount } })
    return { useId: use.id, campaignId: c.id, kind: "COUPON", centavos: discount, replay: false }
  })
}

/** Troca de capinha: membro obrigatório (pode aderir na mesma visita), limite por membro e compra mínima. */
export async function useTradeIn(db: Db | Tx, a: { storeId: string; campaignId: string; memberId: string; saleKey: string; purchaseCentavos?: number; actorUserId: string; approverUserId?: string | null; now: Date }): Promise<DiscountUse> {
  return inTx(db, async (tx) => {
    const m = await lockMember(tx, a.storeId, a.memberId)
    const program = await tx.loyaltyProgram.findFirst({ where: { id: m.programId, storeId: a.storeId }, select: { status: true } })
    if (!program || program.status !== "ATIVO") throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { action: "EARN" })
    const c = await tx.loyaltyCampaign.findFirst({ where: { id: a.campaignId, storeId: a.storeId, programId: m.programId } })
    if (!c || c.kind !== "TROCA_CAPINHA") throw new LoyaltyError("COUPON_INVALID")
    const p = bodyOf(c).params as Extract<CampaignParams, { kind: "TROCA_CAPINHA" }>
    const discount = a.purchaseCentavos != null && a.purchaseCentavos > 0 ? Math.min(p.discountCentavos, a.purchaseCentavos) : p.discountCentavos
    const key = `troca:${a.saleKey}`
    const prev = await findPreviousUse(tx, { storeId: a.storeId, programId: m.programId, memberId: m.id, campaignId: c.id, kind: "TRADE_IN", centavos: discount, sourceKey: a.saleKey, idempotencyKey: key, actorUserId: a.actorUserId, now: a.now })
    if (prev.use) return { useId: prev.use.id, campaignId: c.id, kind: "TRADE_IN", centavos: prev.use.centavos, replay: true }
    if (m.status !== "ATIVO") throw new LoyaltyError("MEMBER_BLOCKED")
    if (c.status !== "ATIVA" || c.startsAt > a.now || (c.endsAt && c.endsAt <= a.now)) throw new LoyaltyError(c.status === "ESGOTADA" ? "CAMPAIGN_BUDGET_EXHAUSTED" : "COUPON_INVALID")
    if (p.minPurchaseCentavos && p.minPurchaseCentavos > 0 && (a.purchaseCentavos ?? 0) < p.minPurchaseCentavos) {
      throw new LoyaltyError("COUPON_INVALID", { reason: "COMPRA_MINIMA_TROCA_CAPINHA", minPurchaseCentavos: p.minPurchaseCentavos })
    }
    if (!audienceAllows(c, m)) throw new LoyaltyError("COUPON_INVALID", { reason: "PUBLICO" })
    assertNoSelfBenefit({ memberStaffUserId: m.staffUserId, actorUserId: a.actorUserId, approverUserId: a.approverUserId, grantsBenefit: true })
    if ((await usesInWindow(tx, { campaignId: c.id, memberId: m.id, kind: "TRADE_IN", months: p.perMember.periodMonths, now: a.now })) >= p.perMember.uses) throw new LoyaltyError("ALREADY_CLAIMED")
    await reserveBudget(tx, { campaignId: c.id, centavos: discount, countUse: true, markUsed: true, at: a.now })
    const use = await tx.loyaltyBenefitUse.create({ data: { storeId: a.storeId, programId: m.programId, memberId: m.id, campaignId: c.id, kind: "TRADE_IN", centavos: discount, sourceKey: a.saleKey, idempotencyKey: key, actorUserId: a.actorUserId, at: a.now } })
    await emitEvent(tx, { storeId: a.storeId, programId: m.programId, memberId: m.id, event: "fidelidade_beneficio_usado", key, sourceKey: a.saleKey, occurredAt: a.now, data: { kind: "TRADE_IN", campaignId: c.id, centavos: discount } })
    return { useId: use.id, campaignId: c.id, kind: "TRADE_IN", centavos: discount, replay: false }
  })
}

/** Benefício fixo do nível (película, check-up…): só registra o uso dentro do limite do período. */
export async function usePerk(db: Db | Tx, a: { storeId: string; memberId: string; perkCode: string; usoId: string; centavos: number; rules: LoyaltyRulesV1; actorUserId: string; approverUserId?: string | null; now: Date }): Promise<DiscountUse> {
  return inTx(db, async (tx) => {
    const m = await lockMember(tx, a.storeId, a.memberId)
    const program = await tx.loyaltyProgram.findFirst({ where: { id: m.programId, storeId: a.storeId }, select: { status: true } })
    if (!program || program.status !== "ATIVO") throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { action: "EARN" })
    const key = loyaltyKeys.perk(a.perkCode, m.id, a.usoId)
    const prev = await findPreviousUse(tx, { storeId: a.storeId, programId: m.programId, memberId: m.id, campaignId: null, kind: "PERK", perkCode: a.perkCode, centavos: a.centavos, sourceKey: key, idempotencyKey: key, actorUserId: a.actorUserId, now: a.now })
    if (prev.use) return { useId: prev.use.id, campaignId: null, kind: "PERK", centavos: prev.use.centavos, replay: true }
    if (m.status !== "ATIVO") throw new LoyaltyError("MEMBER_BLOCKED")
    const perk = a.rules.perks.find((p) => p.code === a.perkCode)
    const tv = perk?.byTier[m.tierCode]
    if (!perk || !tv?.enabled) throw new LoyaltyError("COUPON_INVALID", { reason: "BENEFICIO_FORA_DO_NIVEL" })
    assertNoSelfBenefit({ memberStaffUserId: m.staffUserId, actorUserId: a.actorUserId, approverUserId: a.approverUserId, grantsBenefit: true })
    if (tv.allowance && (await usesInWindow(tx, { memberId: m.id, kind: "PERK", perkCode: a.perkCode, months: tv.allowance.periodMonths, now: a.now })) >= tv.allowance.uses) throw new LoyaltyError("ALREADY_CLAIMED")
    const use = await tx.loyaltyBenefitUse.create({ data: { storeId: a.storeId, programId: m.programId, memberId: m.id, campaignId: null, kind: "PERK", perkCode: a.perkCode, centavos: a.centavos, sourceKey: key, idempotencyKey: key, actorUserId: a.actorUserId, at: a.now } })
    await emitEvent(tx, { storeId: a.storeId, programId: m.programId, memberId: m.id, event: "fidelidade_beneficio_usado", key, sourceKey: key, occurredAt: a.now, data: { kind: "PERK", perkCode: a.perkCode, centavos: a.centavos } })
    return { useId: use.id, campaignId: null, kind: "PERK", centavos: a.centavos, replay: false }
  })
}

/** Usos de benefício do membro no período de cada um (para `perksForTier`). */
export async function perkUsage(db: Db | Tx, memberId: string, rules: LoyaltyRulesV1, tierCode: string, now: Date): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const p of rules.perks) {
    const al = p.byTier[tierCode]?.allowance
    if (!al) continue
    out[p.code] = await db.loyaltyBenefitUse.count({ where: { memberId, kind: "PERK", perkCode: p.code, reversedAt: null, at: { gt: addMonths(now, -al.periodMonths) } } })
  }
  return out
}

/** Estorno de desconto (venda cancelada): devolve orçamento/uso e libera o limite do membro. */
export async function reverseBenefitUse(tx: Tx, a: { storeId: string; programId: string; idempotencyKey: string; now: Date; actorUserId: string | null; reason: string }) {
  const use = await tx.loyaltyBenefitUse.findUnique({ where: { storeId_programId_idempotencyKey: { storeId: a.storeId, programId: a.programId, idempotencyKey: a.idempotencyKey } } })
  if (!use || use.reversedAt) return false
  await tx.loyaltyBenefitUse.update({ where: { id: use.id }, data: { reversedAt: a.now } })
  if (use.campaignId) {
    await tx.$executeRaw(Prisma.sql`UPDATE "loyalty_campaigns" SET "grantedCentavos" = GREATEST(0, "grantedCentavos" - ${use.centavos}), "usedCentavos" = GREATEST(0, "usedCentavos" - ${use.centavos}), "uses" = GREATEST(0, "uses" - 1), "updatedAt" = ${utc(a.now)} WHERE "id" = ${use.campaignId}`)
  }
  await audit(tx, { storeId: a.storeId, programId: a.programId, action: "ESTORNO_BENEFICIO", actorUserId: a.actorUserId, targetId: use.id, reason: a.reason, details: { kind: use.kind, centavos: use.centavos } })
  return true
}

// ─── Indicação ──────────────────────────────────────────────────────────────────────────────────

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "")

/**
 * Vincula a indicação na adesão do indicado. Antifraude V1: não indica a si mesmo, mesmo telefone
 * ou documento do indicador, funcionário não indica, indicador bloqueado não indica. Código
 * inexistente é ignorado (a adesão segue).
 */
export async function linkReferralOnEnroll(tx: Tx, a: { storeId: string; programId: string; refereeMemberId: string; code: string; now: Date }) {
  const code = a.code.trim().toUpperCase()
  const referrer = await tx.loyaltyMember.findFirst({ where: { storeId: a.storeId, programId: a.programId, referralCode: code } })
  if (!referrer) return null
  const referee = await tx.loyaltyMember.findUniqueOrThrow({ where: { id: a.refereeMemberId } })
  const [cr, ce] = await Promise.all([
    tx.cliente.findUnique({ where: { id: referrer.clienteId }, select: { phone: true, documentKey: true } }),
    tx.cliente.findUnique({ where: { id: referee.clienteId }, select: { phone: true, documentKey: true } }),
  ])
  let blocked: string | null = null
  if (referrer.id === referee.id || referrer.clienteId === referee.clienteId) blocked = "MESMO_CLIENTE"
  else if (referrer.staffUserId) blocked = "FUNCIONARIO"
  else if (referrer.status !== "ATIVO") blocked = "INDICADOR_BLOQUEADO"
  else if (digits(cr?.phone).length >= 8 && digits(cr?.phone).slice(-8) === digits(ce?.phone).slice(-8)) blocked = "MESMO_TELEFONE"
  else if (cr?.documentKey && cr.documentKey === ce?.documentKey) blocked = "MESMO_DOCUMENTO"
  const ref = await tx.loyaltyReferral.create({
    data: { storeId: a.storeId, programId: a.programId, referrerMemberId: referrer.id, refereeMemberId: referee.id, code, status: blocked ? "BLOQUEADA_FRAUDE" : "ADERIU", blockedReason: blocked, createdAt: a.now },
  })
  if (!blocked) await tx.loyaltyMember.update({ where: { id: referee.id }, data: { referredByMemberId: referrer.id } })
  return { referralId: ref.id, status: ref.status, blockedReason: blocked }
}
