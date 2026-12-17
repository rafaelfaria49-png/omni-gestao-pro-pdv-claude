/**
 * C3 — fila de acúmulo (outbox) com processamento idempotente, recuperação e reprocessamento.
 *
 * - Venda/OS gravam o pedido NA MESMA transação do documento (C4 liga os hooks); o processamento
 *   acontece depois, fora da transação da venda. Chave única (loja, documento): a OS que chega pelo
 *   PDV, pelo recebimento misto e pelo F9 vira UM pedido só (`os:{osId}`).
 * - Sem cron obrigatório: `processAccrualQueue` roda oportunisticamente (depois do commit da venda,
 *   no HUB, no reconciliador) e é seguro em paralelo (`FOR UPDATE SKIP LOCKED`).
 * - Cada pedido é aplicado na própria transação: lançamento, lote, evento e status juntos ou nada.
 *   Falha → ERRO com nova tentativa e espera crescente; PROCESSANDO parado → volta para a fila.
 */
import { Prisma } from "@/generated/prisma"
import type { LoyaltyProgramStatus, LoyaltyRulesV1 } from "../contracts/rules"
import { loyaltyRulesV1Schema } from "../contracts/rules"
import type { CampaignLineDiscount, QuoteInput } from "../contracts/quote"
import type { LotKind } from "../contracts/ledger"
import { loyaltyKeys } from "../contracts/ledger"
import type { CampaignParams } from "../contracts/campaigns"
import { LoyaltyError, isLoyaltyError } from "../contracts/errors"
import { programAllows } from "../engine/guards"
import { computeQuote } from "../engine/quote"
import { osAccrualEffectiveAt, proportionalReversal } from "../engine/reversal"
import { lotDates } from "../engine/wallet"
import { addMinutes, dayKey } from "../engine/time"
import { isLoyaltyEnabledForStore } from "../flags"
import { TX_OPTIONS, asJson, lockMember, payloadHash, prismaCode, utc, type Db, type Tx } from "./db"
import { audit, emitEvent, loyaltyLog, raiseAlert } from "./events"
import { loadActiveContext, versionInEffect } from "./program"
import { pointsOnDay, creditMember, reverseCredit, restoreRedeem } from "./wallet"
import { activeCampaigns, audienceAllows, bodyOf, grantCampaignBonus, reserveBudget, reverseBenefitUse, specialRatesFor } from "./campaigns"
import { promoteIfQualified, undoRecentPromotionIfUnqualified } from "./tiers"
import { accrualAmounts, buildAccrualPayload, type AccrualPayload } from "./accrual-snapshot"

export const MAX_ATTEMPTS = 8
const RETRY_BASE_MS = 30_000

export type AccrualKind = "VENDA" | "OS" | "CANCELAMENTO" | "DEVOLUCAO" | "INDICACAO"

export type ReversalPayload = {
  memberId: string
  originalSourceKey: string
  /** DEVOLUCAO: quantidade devolvida por linha do documento original. */
  lines?: { lineIndex: number; returnedQuantity: number }[]
  /** Resgate a devolver à carteira (idempotencyKey resgate:…) e quanto. */
  redeemKey?: string | null
  restoreRedeemCentavos?: number
  /** Usos de cupom/troca/benefício a estornar (cancelamento). */
  benefitKeys?: string[]
}

export type ReferralPayload = { referralId: string; refereeSourceKey: string }

/** Erro que só pede nova tentativa (ex.: o documento original ainda não foi processado). */
class RetryLater extends Error {
  readonly code: string
  constructor(code: string) { super(code); this.code = code; this.name = "RetryLater" }
}

// ─── Enfileirar ─────────────────────────────────────────────────────────────────────────────────

export type EnqueueResult = { requestId: string; created: boolean; divergent: boolean }

export async function enqueueAccrual(tx: Tx, a: { storeId: string; programId: string; kind: AccrualKind; sourceKey: string; payload: unknown; availableAt: Date; now: Date }): Promise<EnqueueResult> {
  const hash = payloadHash(a.payload)
  const r = await tx.loyaltyAccrualRequest.createMany({
    data: [{ storeId: a.storeId, programId: a.programId, kind: a.kind, sourceKey: a.sourceKey, payload: asJson(a.payload), payloadHash: hash, status: "PENDENTE", availableAt: a.availableAt, createdAt: a.now }],
    skipDuplicates: true,
  })
  const row = await tx.loyaltyAccrualRequest.findUniqueOrThrow({ where: { storeId_sourceKey: { storeId: a.storeId, sourceKey: a.sourceKey } }, select: { id: true, payloadHash: true, kind: true } })
  const divergent = r.count === 0 && (row.payloadHash !== hash || row.kind !== a.kind)
  if (divergent) {
    // Mesmo documento por outro caminho com dados diferentes: vale o PRIMEIRO; registra para conferência.
    await raiseAlert(tx, { storeId: a.storeId, programId: a.programId, kind: "PEDIDO_DIVERGENTE", severity: "AVISO", fingerprint: `divergente:${a.sourceKey}`, details: { sourceKey: a.sourceKey, requestId: row.id }, now: a.now })
    loyaltyLog("warn", "accrual_divergente", { requestId: row.id })
  }
  return { requestId: row.id, created: r.count === 1, divergent }
}

type CommonDocInput = {
  storeId: string
  memberId: string
  lines: QuoteInput["lines"]
  campaignDiscounts?: CampaignLineDiscount[]
  payments: QuoteInput["payments"]
  actor: QuoteInput["actor"]
  env?: Record<string, string | undefined>
}

async function buildDocPayload(tx: Tx, a: CommonDocInput & { kind: "VENDA" | "OS"; sourceKey: string; effectiveAt: Date; redeem: { redeemKey: string; allocation: { lotId: string; kind: LotKind; centavos: number }[] } | null; documentTotalCentavos: number }) {
  const ctx = await loadActiveContext(tx, a.storeId, a.effectiveAt, a.env)
  const m = await tx.loyaltyMember.findFirst({ where: { id: a.memberId, storeId: a.storeId, programId: ctx.program.id } })
  if (!m) throw new LoyaltyError("MEMBER_NOT_FOUND")
  if (m.status !== "ATIVO") return { ctx, payload: null, reason: `MEMBRO_${m.status}` }
  const campaignRates = await specialRatesFor(tx, ctx.program.id, m, a.lines, ctx.rules, a.effectiveAt)
  const ref = a.effectiveAt.getTime()
  // O resgate já saiu da carteira no commit: lotes sintéticos com a mesma alocação reproduzem o rateio.
  const lots = (a.redeem?.allocation ?? []).map((x, i) => ({ lotId: `aplicado-${i}`, kind: x.kind, remainingCentavos: x.centavos, releaseAt: new Date(ref - 60_000).toISOString(), expiresAt: new Date(ref + 86_400_000).toISOString() }))
  const redeemRequestCentavos = lots.reduce((s, l) => s + l.remainingCentavos, 0)
  const base = {
    rules: ctx.rules, rulesVersionId: ctx.version.id, programStatus: ctx.program.status as LoyaltyProgramStatus, now: a.effectiveAt, online: true,
    member: { memberId: m.id, tierCode: m.tierCode, status: "ATIVO" as const, staffUserId: m.staffUserId, pointsTodayBefore: 0 },
    actor: a.actor, lines: a.lines, lots, campaignDiscounts: a.campaignDiscounts, redeemRequestCentavos, payments: a.payments,
  }
  const withCampaign = computeQuote({ ...base, campaignRates })
  const withoutCampaign = computeQuote({ ...base, campaignRates: [] })
  const payload = buildAccrualPayload({
    kind: a.kind, sourceKey: a.sourceKey, storeId: a.storeId, programId: ctx.program.id, memberId: m.id, rules: ctx.rules, rulesVersionId: ctx.version.id,
    programStatus: ctx.program.status as LoyaltyProgramStatus, tierCodeAtStart: m.tierCode, input: { lines: a.lines, payments: a.payments }, withCampaign, withoutCampaign,
    campaignRates, effectiveAt: a.effectiveAt, documentTotalCentavos: a.documentTotalCentavos, redeemKey: a.redeem?.redeemKey ?? null,
  })
  return { ctx, payload, reason: null, quote: withCampaign }
}

/**
 * Hook da VENDA (C4 chama dentro da transação da venda, depois do commit do resgate). Versão e nível
 * resolvidos no commit pelo servidor. Clube desligado = a venda segue sem acúmulo.
 */
export async function enqueueSaleAccrual(tx: Tx, a: CommonDocInput & { vendaId: string; committedAt: Date; redeem?: { redeemKey: string; allocation: { lotId: string; kind: LotKind; centavos: number }[] } | null }) {
  const sourceKey = loyaltyKeys.venda(a.vendaId)
  const docTotal = a.lines.reduce((s, l) => s + l.netCentavos, 0)
  const built = await buildDocPayload(tx, { ...a, kind: "VENDA", sourceKey, effectiveAt: a.committedAt, redeem: a.redeem ?? null, documentTotalCentavos: docTotal })
  if (!built.payload) return { status: "IGNORADO" as const, reason: built.reason }
  if (built.quote && built.quote.expectedCashbackCentavos === 0 && built.quote.expectedPointsBeforeCap === 0) return { status: "SEM_ACUMULO" as const, reason: "NADA_A_ACUMULAR" }
  const r = await enqueueAccrual(tx, { storeId: a.storeId, programId: built.ctx.program.id, kind: "VENDA", sourceKey, payload: built.payload, availableAt: a.committedAt, now: a.committedAt })
  return { status: "ENFILEIRADO" as const, ...r }
}

/**
 * Hook da OS (qualquer caminho: PDV, recebimento misto, F9). Só quando quitada E entregue e não
 * cancelada; data efetiva = a maior das duas, que também escolhe a versão das regras.
 */
export async function enqueueOsAccrual(tx: Tx, a: CommonDocInput & { osId: string; quitadaAt: string | null; entregueAt: string | null; canceladaAt?: string | null; osTotalCentavos: number }) {
  const eff = osAccrualEffectiveAt({ quitadaAt: a.quitadaAt, entregueAt: a.entregueAt, canceladaAt: a.canceladaAt ?? null })
  if (!eff) return { status: "NAO_ELEGIVEL" as const, reason: "OS_NAO_QUITADA_E_ENTREGUE" }
  const effectiveAt = new Date(eff)
  const sourceKey = loyaltyKeys.os(a.osId)
  const built = await buildDocPayload(tx, { ...a, kind: "OS", sourceKey, effectiveAt, redeem: null, documentTotalCentavos: a.osTotalCentavos })
  if (!built.payload) return { status: "IGNORADO" as const, reason: built.reason }
  if (!programAllows(built.ctx.program.status as LoyaltyProgramStatus, "EARN")) {
    return { status: "IGNORADO" as const, reason: "ACUMULO_PAUSADO" }
  }
  const r = await enqueueAccrual(tx, { storeId: a.storeId, programId: built.ctx.program.id, kind: "OS", sourceKey, payload: built.payload, availableAt: effectiveAt, now: effectiveAt })
  return { status: "ENFILEIRADO" as const, ...r }
}

/** Hook de cancelamento/devolução (C4). Sem pedido original = sem acúmulo a estornar. */
export async function enqueueReversal(tx: Tx, a: { storeId: string; kind: "CANCELAMENTO" | "DEVOLUCAO"; reversalSourceKey: string; payload: ReversalPayload; now: Date }) {
  const program = await tx.loyaltyProgram.findUnique({ where: { storeId: a.storeId }, select: { id: true } })
  if (!program) return { status: "IGNORADO" as const, reason: "SEM_PROGRAMA" }
  const r = await enqueueAccrual(tx, { storeId: a.storeId, programId: program.id, kind: a.kind, sourceKey: a.reversalSourceKey, payload: a.payload, availableAt: a.now, now: a.now })
  return { status: "ENFILEIRADO" as const, ...r }
}

// ─── Processar ──────────────────────────────────────────────────────────────────────────────────

type ReqRow = { id: string; storeId: string; programId: string; kind: string; sourceKey: string; payload: unknown; attempts: number }
type Outcome = { status: "PROCESSADO" | "IGNORADO"; result: Record<string, unknown> }

const ignored = (reason: string, extra: Record<string, unknown> = {}): Outcome => ({ status: "IGNORADO", result: { reason, ...extra } })

async function rulesOf(tx: Tx, programId: string, versionId: string): Promise<{ id: string; rules: LoyaltyRulesV1 }> {
  const v = await tx.loyaltyRulesVersion.findFirst({ where: { id: versionId, programId } })
  if (!v) throw new LoyaltyError("RULES_INVALID", { reason: "VERSAO_DO_PEDIDO_INEXISTENTE" })
  return { id: v.id, rules: loyaltyRulesV1Schema.parse(v.rules) }
}

async function applyEarn(tx: Tx, req: ReqRow, now: Date): Promise<Outcome> {
  const p = req.payload as AccrualPayload
  const program = await tx.loyaltyProgram.findUniqueOrThrow({ where: { id: req.programId }, select: { status: true, timezone: true } })
  if (program.status === "ENCERRADO") return ignored("PROGRAMA_ENCERRADO")
  const { id: versionId, rules } = await rulesOf(tx, req.programId, p.rulesVersionId)
  const m = await lockMember(tx, req.storeId, p.memberId)
  if (m.programId !== req.programId) throw new LoyaltyError("MEMBER_NOT_FOUND")
  if (m.status !== "ATIVO") return ignored(`MEMBRO_${m.status}`)
  const effectiveAt = new Date(p.effectiveAt)
  const room = rules.caps.pointsPerDay - (await pointsOnDay(tx, m.id, p.dayKey))
  const fallback = new Set<string>()
  let amounts = accrualAmounts(p, room, fallback)
  // Cashback especial consome o orçamento da campanha em ordem determinística por campaignId (evita deadlocks);
  // sem orçamento, a linha volta à taxa do nível.
  const sortedDeltas = [...amounts.campaignDeltas].sort((a, b) => a.campaignId.localeCompare(b.campaignId))
  for (const d of sortedDeltas) {
    if (d.centavos <= 0) continue
    try { await reserveBudget(tx, { campaignId: d.campaignId, centavos: d.centavos, countUse: true, markUsed: false, at: now }) }
    catch (e) { if (isLoyaltyError(e) && (e.code === "CAMPAIGN_BUDGET_EXHAUSTED" || e.code === "COUPON_EXHAUSTED")) fallback.add(d.campaignId); else throw e }
  }
  if (fallback.size) amounts = accrualAmounts(p, room, fallback)
  const origin = p.kind === "OS" ? "OS" : "VENDA"
  const dates = lotDates(origin, "CASHBACK", effectiveAt, rules)
  const credit = await creditMember(tx, m, {
    idempotencyKey: req.sourceKey, sourceKey: req.sourceKey, kind: "CASHBACK", origin, centavos: amounts.cashbackCentavos, points: amounts.points, dayKey: p.dayKey, dates, rulesVersionId: versionId, now,
    eventData: { pointsBeforeCap: amounts.pointsBeforeCap },
  })
  const promotedTo = await promoteIfQualified(tx, m, rules, now, req.sourceKey, versionId)

  // Indicação: 1ª compra do indicado agenda o bônus do indicador para quando o crédito liberar.
  let referral: string | null = null
  if (amounts.cashbackCentavos > 0 || amounts.points > 0) {
    const ref = await tx.loyaltyReferral.findFirst({ where: { refereeMemberId: m.id, storeId: req.storeId, status: "ADERIU" } })
    if (ref) {
      await tx.loyaltyReferral.update({ where: { id: ref.id }, data: { status: "COMPRA_PENDENTE" } })
      const payload: ReferralPayload = { referralId: ref.id, refereeSourceKey: req.sourceKey }
      await enqueueAccrual(tx, { storeId: req.storeId, programId: req.programId, kind: "INDICACAO", sourceKey: loyaltyKeys.indicacao(ref.id), payload, availableAt: new Date(dates.releaseAt), now })
      referral = ref.id
    }
  }

  // Bônus pós-assistência (BOAS_VINDAS_OS): lote de campanha na entrega da OS quitada (somente com acúmulo ativo).
  const welcome: { campaignId: string; centavos: number; status: string; sourceKey?: string }[] = []
  if (p.kind === "OS" && programAllows(program.status as LoyaltyProgramStatus, "EARN")) {
    for (const c of await activeCampaigns(tx, req.programId, effectiveAt, "BOAS_VINDAS_OS")) {
      const prm = bodyOf(c).params as Extract<CampaignParams, { kind: "BOAS_VINDAS_OS" }>
      if (!audienceAllows(c, m) || p.documentTotalCentavos < prm.minOsCentavos || prm.bonusCentavos <= 0) continue
      const prefix = `campanha:${c.id}:${m.id}:`
      if (prm.firstOsOnly && (await tx.loyaltyLot.count({ where: { programId: req.programId, memberId: m.id, sourceKey: { startsWith: prefix } } })) > 0) continue
      try {
        const g = await grantCampaignBonus(tx, m, { campaign: c, centavos: prm.bonusCentavos, periodKey: prm.firstOsOnly ? "primeira-os" : req.sourceKey, effectiveAt, origin: "OS", rules, rulesVersionId: versionId, now })
        welcome.push({ campaignId: c.id, centavos: prm.bonusCentavos, status: g.granted ? "CONCEDIDO" : "JA_CONCEDIDO", sourceKey: g.key })
      } catch (e) {
        if (isLoyaltyError(e) && (e.code === "CAMPAIGN_BUDGET_EXHAUSTED" || e.code === "COUPON_EXHAUSTED")) welcome.push({ campaignId: c.id, centavos: 0, status: "SEM_ORCAMENTO" })
        else throw e
      }
    }
  }
  return {
    status: "PROCESSADO",
    result: { cashbackCentavos: amounts.cashbackCentavos, points: amounts.points, pointsBeforeCap: amounts.pointsBeforeCap, lotId: credit.lotId, entryId: credit.entryId, lines: amounts.lines.map((l) => ({ lineIndex: l.lineIndex, quantity: l.quantity, cashbackCentavos: l.cashbackCentavos, points: l.points })), fallbackCampaigns: [...fallback], promotedTo, referral, welcome },
  }
}

type EarnResult = {
  cashbackCentavos: number
  points: number
  lines: { lineIndex: number; quantity: number; cashbackCentavos: number; points: number }[]
  welcome?: { campaignId: string; centavos: number; status: string; sourceKey?: string }[]
}

async function applyReversal(tx: Tx, req: ReqRow, now: Date, workerId: string): Promise<Outcome> {
  const p = req.payload as ReversalPayload
  const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT "id" FROM "loyalty_accrual_requests" WHERE "storeId" = ${req.storeId} AND "sourceKey" = ${p.originalSourceKey} FOR UPDATE`)
  const orig = locked[0] ? await tx.loyaltyAccrualRequest.findUniqueOrThrow({ where: { id: locked[0].id } }) : null
  const result: Record<string, unknown> = {}
  // Original reivindicado NESTE lote (mesmo worker, ainda não aplicado) conta como pendente.
  const pending = orig && (orig.status === "PENDENTE" || orig.status === "ERRO" || (orig.status === "PROCESSANDO" && orig.lockedBy === workerId))
  if (orig?.status === "PROCESSANDO" && !pending) throw new RetryLater("ORIGINAL_EM_PROCESSAMENTO")
  if (orig && pending) {
    if (req.kind !== "CANCELAMENTO") throw new RetryLater("ORIGINAL_PENDENTE")
    // Cancelada antes de acumular: o acúmulo nunca acontece (nada a estornar).
    await tx.loyaltyAccrualRequest.update({ where: { id: orig.id }, data: { status: "IGNORADO", processedAt: now, lockedAt: null, lockedBy: null, result: asJson({ reason: "CANCELADA_ANTES_DO_PROCESSAMENTO", by: req.sourceKey }) } })
    result.original = "IGNORADO_ANTES_DE_ACUMULAR"
  }
  const m = await lockMember(tx, req.storeId, p.memberId)
  if (m.programId !== req.programId) throw new LoyaltyError("MEMBER_NOT_FOUND")
  const current = await versionInEffect(tx, req.programId, now)
  if (orig?.status === "PROCESSADO") {
    const earn = orig.result as EarnResult
    const op = orig.payload as AccrualPayload
    const { id: versionId, rules } = await rulesOf(tx, req.programId, op.rulesVersionId)
    let amount = earn.cashbackCentavos, points = earn.points
    if (req.kind === "DEVOLUCAO") {
      amount = 0; points = 0
      for (const r of p.lines ?? []) {
        const l = earn.lines.find((x) => x.lineIndex === r.lineIndex)
        if (!l) continue
        amount += proportionalReversal(l.cashbackCentavos, l.quantity, r.returnedQuantity)
        points += proportionalReversal(l.points, l.quantity, r.returnedQuantity)
      }
    }
    const rev = await reverseCredit(tx, m, { originalKey: p.originalSourceKey, reversalKey: req.sourceKey, amountCentavos: amount, points, timezone: rules.timezone, reason: req.kind, now })
    result.reversal = rev
    // Reverte também eventuais bônus BOAS_VINDAS_OS concedidos junto à OS cancelada/reaberta/estornada (P1-4)
    if (req.kind === "CANCELAMENTO" && Array.isArray(earn.welcome)) {
      const welcomeReversed: string[] = []
      for (const w of earn.welcome) {
        if (w.status !== "CONCEDIDO" || !w.sourceKey || w.centavos <= 0) continue
        await reverseCredit(tx, m, {
          originalKey: w.sourceKey,
          reversalKey: `${req.sourceKey}:welcome:${w.campaignId}`,
          amountCentavos: w.centavos,
          points: 0,
          timezone: rules.timezone,
          reason: `${req.kind}_BOAS_VINDAS_OS`,
          now,
        })
        await tx.$executeRaw(Prisma.sql`
          UPDATE "loyalty_campaigns"
          SET "grantedCentavos" = GREATEST(0, "grantedCentavos" - ${w.centavos}),
              "uses" = GREATEST(0, "uses" - 1),
              "updatedAt" = ${utc(now)}
          WHERE "id" = ${w.campaignId}
        `)
        welcomeReversed.push(w.sourceKey)
      }
      if (welcomeReversed.length) result.welcomeReversed = welcomeReversed
    }
    result.tierUndo = await undoRecentPromotionIfUnqualified(tx, m, current?.rules ?? rules, now, req.sourceKey, current?.id ?? versionId)
  }
  if (p.redeemKey && (p.restoreRedeemCentavos ?? 0) > 0) {
    if (!current) throw new RetryLater("SEM_VERSAO_VIGENTE")
    result.restore = await restoreRedeem(tx, m, { redeemKey: p.redeemKey, restoreKey: `${req.sourceKey}:restaura`, amountCentavos: p.restoreRedeemCentavos ?? 0, rules: current.rules, reason: req.kind, now })
  }
  const reversedUses: string[] = []
  for (const k of p.benefitKeys ?? []) if (await reverseBenefitUse(tx, { storeId: req.storeId, programId: req.programId, idempotencyKey: k, now, actorUserId: null, reason: req.kind })) reversedUses.push(k)
  if (reversedUses.length) result.benefitUses = reversedUses
  if (!orig && !result.restore && !reversedUses.length) return ignored("SEM_ACUMULO_ORIGINAL")
  return { status: "PROCESSADO", result }
}

async function applyReferral(tx: Tx, req: ReqRow, now: Date): Promise<Outcome> {
  const p = req.payload as ReferralPayload
  const program = await tx.loyaltyProgram.findUniqueOrThrow({ where: { id: req.programId }, select: { status: true } })
  if (program.status === "ENCERRADO") return ignored("PROGRAMA_ENCERRADO")
  const ref = await tx.loyaltyReferral.findFirst({ where: { id: p.referralId, storeId: req.storeId, programId: req.programId } })
  if (!ref || ref.status !== "COMPRA_PENDENTE") return ignored("INDICACAO_FORA_DE_ESTADO", { status: ref?.status ?? null })
  const refereeLot = await tx.loyaltyLot.findUnique({ where: { programId_sourceKey: { programId: req.programId, sourceKey: p.refereeSourceKey } } })
  const refereeCredit = await tx.loyaltyLedgerEntry.findUnique({ where: { storeId_programId_idempotencyKey: { storeId: req.storeId, programId: req.programId, idempotencyKey: p.refereeSourceKey } } })
  const reversed = await tx.loyaltyLedgerEntry.count({ where: { storeId: req.storeId, programId: req.programId, sourceKey: p.refereeSourceKey, kind: "ESTORNO_CREDITO" } })
  if (!refereeCredit || refereeLot?.reversedAt || reversed > 0) {
    await tx.loyaltyReferral.update({ where: { id: ref.id }, data: { status: "CANCELADA" } })
    return ignored("COMPRA_DO_INDICADO_ESTORNADA")
  }
  const current = await versionInEffect(tx, req.programId, now)
  if (!current) throw new RetryLater("SEM_VERSAO_VIGENTE")
  const referrer = await lockMember(tx, req.storeId, ref.referrerMemberId)
  if (referrer.status !== "ATIVO") {
    await tx.loyaltyReferral.update({ where: { id: ref.id }, data: { status: "BLOQUEADA_FRAUDE", blockedReason: "INDICADOR_BLOQUEADO" } })
    return ignored("INDICADOR_BLOQUEADO")
  }
  const campaign = (await activeCampaigns(tx, req.programId, now, "INDICACAO"))[0] ?? null
  let bonus = 0, points = 0
  if (campaign) {
    const prm = bodyOf(campaign).params as Extract<CampaignParams, { kind: "INDICACAO" }>
    const month = dayKey(now, current.rules.timezone).slice(0, 7)
    const recent = await tx.loyaltyReferral.findMany({ where: { referrerMemberId: referrer.id, status: "CONVERTIDA", convertedAt: { gt: addMinutes(now, -32 * 24 * 60) } }, select: { convertedAt: true } })
    if (recent.filter((r) => r.convertedAt && dayKey(r.convertedAt, current.rules.timezone).slice(0, 7) === month).length >= prm.maxPerReferrerPerMonth) {
      await tx.loyaltyReferral.update({ where: { id: ref.id }, data: { status: "BLOQUEADA_FRAUDE", blockedReason: "LIMITE_MENSAL" } })
      return ignored("LIMITE_MENSAL_DO_INDICADOR")
    }
    const room = Math.max(0, current.rules.caps.pointsPerDay - (await pointsOnDay(tx, referrer.id, dayKey(now, current.rules.timezone))))
    try {
      await grantCampaignBonus(tx, referrer, { campaign, centavos: prm.referrerBonusCentavos, points: Math.min(prm.referrerPoints, room), periodKey: ref.id, effectiveAt: now, origin: "INDICACAO", rules: current.rules, rulesVersionId: current.id, now })
      bonus = prm.referrerBonusCentavos
      points = Math.min(prm.referrerPoints, room)
      if (points > 0) {
        await promoteIfQualified(tx, referrer, current.rules, now, `indicacao:${ref.id}`, current.id)
      }
    } catch (e) {
      if (!(isLoyaltyError(e) && (e.code === "CAMPAIGN_BUDGET_EXHAUSTED" || e.code === "COUPON_EXHAUSTED"))) throw e
    }
  }
  await tx.loyaltyReferral.update({ where: { id: ref.id }, data: { status: "CONVERTIDA", convertedAt: now } })
  await emitEvent(tx, { storeId: req.storeId, programId: req.programId, memberId: referrer.id, event: "fidelidade_indicacao_convertida", key: ref.id, sourceKey: req.sourceKey, occurredAt: now, data: { bonusCentavos: bonus, points } })
  return { status: "PROCESSADO", result: { referralId: ref.id, bonusCentavos: bonus, points, campaignId: campaign?.id ?? null } }
}

async function applyRequest(tx: Tx, req: ReqRow, now: Date, workerId: string): Promise<Outcome> {
  switch (req.kind) {
    case "VENDA":
    case "OS": return applyEarn(tx, req, now)
    case "CANCELAMENTO":
    case "DEVOLUCAO": return applyReversal(tx, req, now, workerId)
    case "INDICACAO": return applyReferral(tx, req, now)
    default: return ignored("TIPO_DESCONHECIDO")
  }
}

/** PROCESSANDO parado (worker caiu) volta para a fila. Seguro: o processamento é idempotente. */
export async function recoverStuck(db: Db | Tx, now: Date, staleMs = 5 * 60_000, storeId?: string): Promise<number> {
  const storeClause = storeId ? Prisma.sql`AND "storeId" = ${storeId}` : Prisma.empty
  return db.$executeRaw(Prisma.sql`UPDATE "loyalty_accrual_requests" SET "status" = 'PENDENTE', "lockedAt" = NULL, "lockedBy" = NULL, "updatedAt" = ${utc(now)} WHERE "status" = 'PROCESSANDO' AND "lockedAt" < ${utc(new Date(now.getTime() - staleMs))} ${storeClause}`)
}

export type ProcessSummary = { recovered: number; claimed: number; processed: number; ignored: number; failed: number; deferred: number }

/**
 * Processa a fila (todas as lojas ou uma). Seguro em paralelo: cada worker reivindica linhas
 * diferentes (`SKIP LOCKED`). Loja com o Clube desligado (flag/kill switch) fica para depois, sem
 * gastar tentativa.
 */
export async function processAccrualQueue(db: Db, opts: { workerId: string; now?: Date; limit?: number; storeId?: string; staleMs?: number; env?: Record<string, string | undefined> }): Promise<ProcessSummary> {
  const now = opts.now ?? new Date()
  const env = opts.env ?? process.env
  const summary: ProcessSummary = { recovered: await recoverStuck(db, now, opts.staleMs, opts.storeId), claimed: 0, processed: 0, ignored: 0, failed: 0, deferred: 0 }
  const storeFilter = opts.storeId ? Prisma.sql`AND "storeId" = ${opts.storeId}` : Prisma.empty
  const claimedRows = await db.$queryRaw<{ id: string; storeId: string; availableAt: Date }[]>(Prisma.sql`
    UPDATE "loyalty_accrual_requests" SET "status" = 'PROCESSANDO', "lockedAt" = ${utc(now)}, "lockedBy" = ${opts.workerId}, "attempts" = "attempts" + 1, "updatedAt" = ${utc(now)}
     WHERE "id" IN (
       SELECT "id" FROM "loyalty_accrual_requests"
        WHERE "status" IN ('PENDENTE','ERRO') AND "attempts" < ${MAX_ATTEMPTS} AND "availableAt" <= ${utc(now)} ${storeFilter}
        ORDER BY "availableAt", "id" LIMIT ${opts.limit ?? 25} FOR UPDATE SKIP LOCKED)
     RETURNING "id", "storeId", "availableAt"`)
  // RETURNING não preserva a ordem da subconsulta: processa na ordem da fila (mais antigo primeiro).
  const claimed = claimedRows.sort((x, y) => x.availableAt.getTime() - y.availableAt.getTime() || x.id.localeCompare(y.id))
  summary.claimed = claimed.length
  for (const c of claimed) {
    if (!isLoyaltyEnabledForStore(c.storeId, env)) {
      await db.$executeRaw(Prisma.sql`UPDATE "loyalty_accrual_requests" SET "status" = 'PENDENTE', "attempts" = GREATEST(0, "attempts" - 1), "lockedAt" = NULL, "lockedBy" = NULL, "availableAt" = ${utc(addMinutes(now, 15))}, "updatedAt" = ${utc(now)} WHERE "id" = ${c.id} AND "lockedBy" = ${opts.workerId}`)
      summary.deferred++
      continue
    }
    const r = await processOne(db, c.id, opts.workerId, now)
    summary[r]++
  }
  if (summary.claimed) loyaltyLog("info", "accrual_queue", { worker: opts.workerId, ...summary })
  return summary
}

async function processOne(db: Db, id: string, workerId: string, now: Date): Promise<"processed" | "ignored" | "failed"> {
  try {
    const status = await db.$transaction(async (tx) => {
      const own = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT "id" FROM "loyalty_accrual_requests" WHERE "id" = ${id} AND "status" = 'PROCESSANDO' AND "lockedBy" = ${workerId} FOR UPDATE`)
      if (!own[0]) return "IGNORADO" as const
      const req = await tx.loyaltyAccrualRequest.findUniqueOrThrow({ where: { id } })
      const out = await applyRequest(tx, req, now, workerId)
      await tx.loyaltyAccrualRequest.update({ where: { id }, data: { status: out.status, result: asJson(out.result), processedAt: now, lockedAt: null, lockedBy: null, lastError: null } })
      return out.status
    }, TX_OPTIONS)
    return status === "PROCESSADO" ? "processed" : "ignored"
  } catch (e) {
    const code = isLoyaltyError(e) ? e.code : e instanceof RetryLater ? e.code : prismaCode(e) ?? "ERRO_INTERNO"
    const row = await db.loyaltyAccrualRequest.findUnique({ where: { id }, select: { attempts: true, storeId: true, programId: true, sourceKey: true } })
    const attempts = row?.attempts ?? 1
    const wait = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1), 6 * 3600_000)
    await db.$executeRaw(Prisma.sql`UPDATE "loyalty_accrual_requests" SET "status" = 'ERRO', "lastError" = ${code}, "lockedAt" = NULL, "lockedBy" = NULL, "availableAt" = ${utc(new Date(now.getTime() + wait))}, "updatedAt" = ${utc(now)} WHERE "id" = ${id} AND "lockedBy" = ${workerId}`)
    loyaltyLog(attempts >= MAX_ATTEMPTS ? "error" : "warn", "accrual_erro", { requestId: id, code, attempts })
    return "failed"
  }
}

/** Reprocessamento controlado (HUB): só ERRO ou IGNORADO, com motivo, auditado. */
export async function requeueAccrual(db: Db, a: { storeId: string; requestId: string; actorUserId: string; reason: string; now: Date }) {
  if (a.reason.trim().length < 5) throw new LoyaltyError("SUPERVISOR_REQUIRED")
  return db.$transaction(async (tx) => {
    const req = await tx.loyaltyAccrualRequest.findFirst({ where: { id: a.requestId, storeId: a.storeId } })
    if (!req) throw new LoyaltyError("RULES_INVALID", { reason: "PEDIDO_INEXISTENTE" })
    const r = await tx.loyaltyAccrualRequest.updateMany({ where: { id: req.id, status: { in: ["ERRO", "IGNORADO"] } }, data: { status: "PENDENTE", attempts: 0, availableAt: a.now, lastError: null } })
    if (r.count !== 1) throw new LoyaltyError("RULES_INVALID", { reason: "SO_ERRO_OU_IGNORADO" })
    await audit(tx, { storeId: req.storeId, programId: req.programId, action: "REPROCESSAR_PEDIDO", actorUserId: a.actorUserId, targetId: req.id, reason: a.reason.trim(), details: { from: req.status, sourceKey: req.sourceKey } })
  }, TX_OPTIONS)
}
