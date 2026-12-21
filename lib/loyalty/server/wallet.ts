/**
 * Carteira promocional em lotes + ledger append-only (GOAL 003 · C2).
 *
 * Invariantes (o reconciliador confere):
 * - `lotAllocations` de cada lançamento lista o movimento ASSINADO em cada lote (+ entra, − sai);
 *   para todo lote, `remainingCentavos` = soma dos movimentos dele em todos os lançamentos;
 * - para todo lançamento (exceto PERDA_ABSORVIDA), `centavos` = soma dos seus movimentos;
 * - saldo nunca negativo (CHECK no lote); nada é apagado nem editado (gatilhos).
 * Toda função recebe o membro JÁ TRAVADO (`lockMember`) na transação do chamador.
 * Saldo do Clube NÃO é dinheiro: nunca entra em caixa, ClienteCredito ou contas a receber.
 */
import type { LoyaltyProgramStatus, LoyaltyRulesV1 } from "../contracts/rules"
import type { LedgerEntryKind, LotKind, LotOrigin, LoyaltyEventName } from "../contracts/ledger"
import type { LotSnapshot } from "../contracts/quote"
import { LoyaltyError } from "../contracts/errors"
import { allocateRedeem, fefoOrder, lotTiming, redeemCaps, restoredLotDates, walletSummary, type WalletSummary } from "../engine/wallet"
import { planCreditReversal } from "../engine/reversal"
import { assertNoSelfBenefit, programAllows } from "../engine/guards"
import { addDays, dayKey } from "../engine/time"
import { asJson, payloadHash, type Db, type LockedMember, type Tx } from "./db"
import { audit, emitEvent } from "./events"

export type Allocation = { lotId: string; centavos: number; fromLotId?: string }

export type DbLot = LotSnapshot & { origin: string; sourceKey: string; amountCentavos: number; reversedAt: string | null }

type LotRow = { id: string; kind: string; origin: string; sourceKey: string; amountCentavos: number; remainingCentavos: number; releaseAt: Date; expiresAt: Date; reversedAt: Date | null }

function toLot(r: LotRow): DbLot {
  return { lotId: r.id, kind: r.kind as LotKind, origin: r.origin, sourceKey: r.sourceKey, amountCentavos: r.amountCentavos, remainingCentavos: r.remainingCentavos, releaseAt: r.releaseAt.toISOString(), expiresAt: r.expiresAt.toISOString(), reversedAt: r.reversedAt?.toISOString() ?? null }
}

/** Lotes com saldo do membro (escopo loja + programa). */
export async function loadLots(db: Db | Tx, m: Pick<LockedMember, "id" | "storeId" | "programId">): Promise<DbLot[]> {
  const rows = await db.loyaltyLot.findMany({ where: { memberId: m.id, storeId: m.storeId, programId: m.programId, remainingCentavos: { gt: 0 } }, orderBy: [{ expiresAt: "asc" }, { id: "asc" }] })
  return rows.map(toLot)
}

export async function findEntry(db: Db | Tx, m: Pick<LockedMember, "storeId" | "programId">, idempotencyKey: string) {
  return db.loyaltyLedgerEntry.findUnique({ where: { storeId_programId_idempotencyKey: { storeId: m.storeId, programId: m.programId, idempotencyKey } } })
}

/** Mesma chave + mesmo conteúdo = devolve o que já existe; mesma chave + conteúdo diferente = conflito. */
async function replay(tx: Tx, m: LockedMember, key: string, hash: string) {
  const e = await findEntry(tx, m, key)
  if (!e) return null
  if (e.payloadHash !== hash || e.memberId !== m.id) throw new LoyaltyError("IDEMPOTENCY_CONFLICT", { idempotencyKey: key })
  return e
}

type EntryInput = {
  kind: LedgerEntryKind
  centavos: number
  points?: number
  lossCentavos?: number
  dayKey: string
  idempotencyKey: string
  payloadHash: string
  sourceKey: string
  rulesVersionId?: string | null
  allocations: Allocation[]
  actorUserId?: string | null
  approverUserId?: string | null
  reason?: string | null
  at: Date
}

async function insertEntry(tx: Tx, m: LockedMember, e: EntryInput) {
  return tx.loyaltyLedgerEntry.create({
    data: {
      storeId: m.storeId, programId: m.programId, memberId: m.id, kind: e.kind, centavos: e.centavos, points: e.points ?? 0, lossCentavos: e.lossCentavos ?? 0,
      dayKey: e.dayKey, idempotencyKey: e.idempotencyKey, payloadHash: e.payloadHash, sourceKey: e.sourceKey, rulesVersionId: e.rulesVersionId ?? null,
      lotAllocations: asJson(e.allocations), actorUserId: e.actorUserId ?? null, approverUserId: e.approverUserId ?? null, reason: e.reason ?? null, createdAt: e.at,
    },
  })
}

/** Baixa condicional: nunca deixa o lote negativo, mesmo se alguém furar a trava do membro. */
async function debitLot(tx: Tx, lotId: string, centavos: number): Promise<void> {
  if (centavos <= 0) return
  const r = await tx.loyaltyLot.updateMany({ where: { id: lotId, remainingCentavos: { gte: centavos } }, data: { remainingCentavos: { decrement: centavos } } })
  if (r.count !== 1) throw new LoyaltyError("INSUFFICIENT_BALANCE", { lotId })
}

/** Pontos já creditados no dia civil (fuso do programa) — base do teto diário. */
export async function pointsOnDay(db: Db | Tx, memberId: string, day: string): Promise<number> {
  const r = await db.loyaltyLedgerEntry.aggregate({ where: { memberId, dayKey: day, kind: "CREDITO" }, _sum: { points: true } })
  return r._sum.points ?? 0
}

export type CreditInput = {
  /** Chave idempotente do lançamento; é também a `sourceKey` do lote criado. */
  idempotencyKey: string
  /** Documento de origem (venda:…, os:…, campanha:…). */
  sourceKey: string
  kind: LotKind
  origin: LotOrigin
  centavos: number
  points: number
  dayKey: string
  dates: { releaseAt: string; expiresAt: string }
  rulesVersionId: string | null
  actorUserId?: string | null
  approverUserId?: string | null
  reason?: string | null
  event?: LoyaltyEventName
  eventData?: Record<string, unknown>
  now: Date
}

/** Crédito: lote (se houver centavos) + lançamento CREDITO + evento. Idempotente. */
export async function creditMember(tx: Tx, m: LockedMember, c: CreditInput): Promise<{ entryId: string | null; lotId: string | null; replay: boolean }> {
  if (!Number.isSafeInteger(c.centavos) || c.centavos < 0 || !Number.isSafeInteger(c.points) || c.points < 0) throw new RangeError("crédito inválido")
  const hash = payloadHash({ k: "CREDITO", s: c.sourceKey, kind: c.kind, origin: c.origin, c: c.centavos, p: c.points, d: c.dayKey, r: c.dates.releaseAt, e: c.dates.expiresAt, v: c.rulesVersionId })
  const prev = await replay(tx, m, c.idempotencyKey, hash)
  if (prev) {
    const lot = await tx.loyaltyLot.findUnique({ where: { programId_sourceKey: { programId: m.programId, sourceKey: c.idempotencyKey } }, select: { id: true } })
    return { entryId: prev.id, lotId: lot?.id ?? null, replay: true }
  }
  if (c.centavos === 0 && c.points === 0) return { entryId: null, lotId: null, replay: false }
  let lotId: string | null = null
  if (c.centavos > 0) {
    const lot = await tx.loyaltyLot.create({
      data: { storeId: m.storeId, programId: m.programId, memberId: m.id, kind: c.kind, origin: c.origin, sourceKey: c.idempotencyKey, amountCentavos: c.centavos, remainingCentavos: c.centavos, releaseAt: new Date(c.dates.releaseAt), expiresAt: new Date(c.dates.expiresAt), rulesVersionId: c.rulesVersionId, createdAt: c.now },
    })
    lotId = lot.id
  }
  const entry = await insertEntry(tx, m, {
    kind: "CREDITO", centavos: c.centavos, points: c.points, dayKey: c.dayKey, idempotencyKey: c.idempotencyKey, payloadHash: hash, sourceKey: c.sourceKey,
    rulesVersionId: c.rulesVersionId, allocations: lotId ? [{ lotId, centavos: c.centavos }] : [], actorUserId: c.actorUserId, approverUserId: c.approverUserId, reason: c.reason, at: c.now,
  })
  await emitEvent(tx, {
    storeId: m.storeId, programId: m.programId, memberId: m.id, event: c.event ?? "fidelidade_cashback_creditado", key: c.idempotencyKey, sourceKey: c.sourceKey, occurredAt: c.now,
    data: { centavos: c.centavos, points: c.points, kind: c.kind, origin: c.origin, releaseAt: c.dates.releaseAt, expiresAt: c.dates.expiresAt, ...(c.eventData ?? {}) },
  })
  return { entryId: entry.id, lotId, replay: false }
}

export type RedeemInput = {
  idempotencyKey: string
  sourceKey: string
  amountCentavos: number
  /** Base resgatável calculada pelo motor (linhas de mercadoria elegíveis). */
  baseCentavos: number
  rules: LoyaltyRulesV1
  programStatus: LoyaltyProgramStatus
  rulesVersionId: string | null
  actorUserId: string
  approverUserId?: string | null
  now: Date
}

/** Resgate: FEFO, tetos por tipo e combinado, nunca negativo. Idempotente. */
export async function redeemFromWallet(tx: Tx, m: LockedMember, r: RedeemInput): Promise<{ entryId: string; allocation: { lotId: string; kind: LotKind; centavos: number }[]; replay: boolean }> {
  if (!Number.isSafeInteger(r.amountCentavos) || r.amountCentavos <= 0) throw new RangeError("valor de resgate inválido")
  const hash = payloadHash({ k: "RESGATE", s: r.sourceKey, a: r.amountCentavos, b: r.baseCentavos })
  const prev = await replay(tx, m, r.idempotencyKey, hash)
  if (prev) {
    const alloc = (prev.lotAllocations as Allocation[]).map((a) => ({ lotId: a.lotId, kind: "CASHBACK" as LotKind, centavos: -a.centavos }))
    return { entryId: prev.id, allocation: alloc, replay: true }
  }
  if (m.status !== "ATIVO") throw new LoyaltyError("MEMBER_BLOCKED")
  if (!programAllows(r.programStatus, "REDEEM")) throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { action: "REDEEM" })
  assertNoSelfBenefit({ memberStaffUserId: m.staffUserId, actorUserId: r.actorUserId, approverUserId: r.approverUserId, grantsBenefit: true })
  const lots = await loadLots(tx, m)
  const wallet = walletSummary(lots, r.now, r.rules.timezone)
  if (r.amountCentavos > wallet.availableCentavos) throw new LoyaltyError("INSUFFICIENT_BALANCE", { availableCentavos: wallet.availableCentavos })
  const caps = redeemCaps(r.baseCentavos, wallet, r.rules.caps)
  if (r.amountCentavos > caps.maxCentavos) throw new LoyaltyError("REDEEM_CAP_EXCEEDED", { maxCentavos: caps.maxCentavos })
  const allocation = allocateRedeem(lots, r.now, r.amountCentavos, caps)
  if (allocation.reduce((s, a) => s + a.centavos, 0) !== r.amountCentavos) throw new LoyaltyError("REDEEM_CAP_EXCEEDED", { maxCentavos: caps.maxCentavos })
  for (const a of allocation) await debitLot(tx, a.lotId, a.centavos)
  const entry = await insertEntry(tx, m, {
    kind: "RESGATE", centavos: -r.amountCentavos, dayKey: dayKey(r.now, r.rules.timezone), idempotencyKey: r.idempotencyKey, payloadHash: hash, sourceKey: r.sourceKey,
    rulesVersionId: r.rulesVersionId, allocations: allocation.map((a) => ({ lotId: a.lotId, centavos: -a.centavos })), actorUserId: r.actorUserId, approverUserId: r.approverUserId, at: r.now,
  })
  await emitEvent(tx, { storeId: m.storeId, programId: m.programId, memberId: m.id, event: "fidelidade_cashback_resgatado", key: r.idempotencyKey, sourceKey: r.sourceKey, occurredAt: r.now, data: { centavos: r.amountCentavos } })
  return { entryId: entry.id, allocation, replay: false }
}

/** Quanto do crédito `originalKey` já foi estornado (carteira + perda) e quantos pontos. */
async function reversedSoFar(tx: Tx, m: LockedMember, originalKey: string) {
  const rows = await tx.loyaltyLedgerEntry.findMany({ where: { storeId: m.storeId, programId: m.programId, sourceKey: originalKey, kind: { in: ["ESTORNO_CREDITO", "PERDA_ABSORVIDA"] } }, select: { centavos: true, points: true, lossCentavos: true } })
  return { centavos: rows.reduce((s, r) => s - r.centavos + r.lossCentavos, 0), points: rows.reduce((s, r) => s - r.points, 0) }
}

export type ReverseInput = {
  /** idempotencyKey do CREDITO original (venda:…, os:…). */
  originalKey: string
  /** cancelamento:… ou devolucao:… */
  reversalKey: string
  amountCentavos: number
  points: number
  timezone: string
  actorUserId?: string | null
  reason?: string | null
  now: Date
}

/**
 * Estorno de crédito (total ou proporcional): primeiro do lote que o documento gerou, depois do saldo
 * disponível (FEFO); o que faltar vira PERDA_ABSORVIDA registrada. Nunca estorna mais que o creditado.
 */
export async function reverseCredit(tx: Tx, m: LockedMember, r: ReverseInput): Promise<{ reversedCentavos: number; lossCentavos: number; points: number; replay: boolean; noop: boolean }> {
  const hash = payloadHash({ k: "ESTORNO_CREDITO", o: r.originalKey, a: r.amountCentavos, p: r.points })
  const prev = await replay(tx, m, r.reversalKey, hash)
  if (prev) {
    const loss = await findEntry(tx, m, `${r.reversalKey}:perda`)
    return { reversedCentavos: -prev.centavos, lossCentavos: loss?.lossCentavos ?? 0, points: -prev.points, replay: true, noop: false }
  }
  const original = await findEntry(tx, m, r.originalKey)
  if (!original || original.kind !== "CREDITO" || original.memberId !== m.id) return { reversedCentavos: 0, lossCentavos: 0, points: 0, replay: false, noop: true }
  const done = await reversedSoFar(tx, m, r.originalKey)
  const amount = Math.max(0, Math.min(r.amountCentavos, original.centavos - done.centavos))
  const points = Math.max(0, Math.min(r.points, original.points - done.points))
  if (amount === 0 && points === 0) return { reversedCentavos: 0, lossCentavos: 0, points: 0, replay: false, noop: true }

  const sourceRow = await tx.loyaltyLot.findUnique({ where: { programId_sourceKey: { programId: m.programId, sourceKey: r.originalKey } } })
  const sourceLot = sourceRow && sourceRow.memberId === m.id ? toLot(sourceRow) : null
  const others = await loadLots(tx, m)
  const plan = planCreditReversal({ amountCentavos: amount, sourceLot, otherLots: others, now: r.now })
  const allocations: Allocation[] = []
  if (sourceLot && plan.fromSourceLot > 0) { await debitLot(tx, sourceLot.lotId, plan.fromSourceLot); allocations.push({ lotId: sourceLot.lotId, centavos: -plan.fromSourceLot }) }
  for (const o of plan.fromOtherLots) { await debitLot(tx, o.lotId, o.centavos); allocations.push({ lotId: o.lotId, centavos: -o.centavos }) }
  const taken = plan.fromSourceLot + plan.fromOtherLots.reduce((s, o) => s + o.centavos, 0)
  const day = dayKey(r.now, r.timezone)
  await insertEntry(tx, m, { kind: "ESTORNO_CREDITO", centavos: -taken, points: -points, dayKey: day, idempotencyKey: r.reversalKey, payloadHash: hash, sourceKey: r.originalKey, rulesVersionId: original.rulesVersionId, allocations, actorUserId: r.actorUserId, reason: r.reason, at: r.now })
  if (plan.lossCentavos > 0) {
    await insertEntry(tx, m, { kind: "PERDA_ABSORVIDA", centavos: 0, lossCentavos: plan.lossCentavos, dayKey: day, idempotencyKey: `${r.reversalKey}:perda`, payloadHash: hash, sourceKey: r.originalKey, rulesVersionId: original.rulesVersionId, allocations: [], actorUserId: r.actorUserId, reason: r.reason, at: r.now })
  }
  if (sourceRow && done.centavos + amount >= original.centavos) await tx.loyaltyLot.update({ where: { id: sourceRow.id }, data: { reversedAt: r.now } })
  await emitEvent(tx, { storeId: m.storeId, programId: m.programId, memberId: m.id, event: "fidelidade_cashback_estornado", key: r.reversalKey, sourceKey: r.originalKey, occurredAt: r.now, data: { centavos: taken, lossCentavos: plan.lossCentavos, points } })
  return { reversedCentavos: taken, lossCentavos: plan.lossCentavos, points, replay: false, noop: false }
}

export type RestoreInput = {
  /** idempotencyKey do RESGATE (resgate:…). */
  redeemKey: string
  restoreKey: string
  amountCentavos: number
  rules: LoyaltyRulesV1
  actorUserId?: string | null
  reason?: string | null
  now: Date
}

/**
 * Venda devolvida que usou cashback: o valor volta à carteira. No lote original se ainda faltar
 * `restoreThreshold` dias; senão em lote novo de `restoredMin` dias. Nunca devolve mais que o usado.
 */
export async function restoreRedeem(tx: Tx, m: LockedMember, r: RestoreInput): Promise<{ restoredCentavos: number; replay: boolean; noop: boolean }> {
  const hash = payloadHash({ k: "ESTORNO_RESGATE", o: r.redeemKey, a: r.amountCentavos })
  const prev = await replay(tx, m, r.restoreKey, hash)
  if (prev) return { restoredCentavos: prev.centavos, replay: true, noop: false }
  const red = await findEntry(tx, m, r.redeemKey)
  if (!red || red.kind !== "RESGATE" || red.memberId !== m.id) return { restoredCentavos: 0, replay: false, noop: true }
  const previous = await tx.loyaltyLedgerEntry.findMany({ where: { storeId: m.storeId, programId: m.programId, sourceKey: r.redeemKey, kind: "ESTORNO_RESGATE" }, select: { lotAllocations: true } })
  const restoredFrom = new Map<string, number>()
  for (const p of previous) for (const a of p.lotAllocations as Allocation[]) restoredFrom.set(a.fromLotId ?? a.lotId, (restoredFrom.get(a.fromLotId ?? a.lotId) ?? 0) + a.centavos)
  let left = Math.max(0, Math.min(r.amountCentavos, -red.centavos - [...restoredFrom.values()].reduce((s, v) => s + v, 0)))
  if (left === 0) return { restoredCentavos: 0, replay: false, noop: true }
  const allocations: Allocation[] = []
  for (const a of red.lotAllocations as Allocation[]) {
    if (left <= 0) break
    const take = Math.min(left, -a.centavos - (restoredFrom.get(a.lotId) ?? 0))
    if (take <= 0) continue
    const orig = await tx.loyaltyLot.findUniqueOrThrow({ where: { id: a.lotId } })
    // Proteção anti-ressurreição (P1-5): lote cuja venda de origem já foi estornada/absorvida nunca pode ser restaurado.
    if (orig.reversedAt !== null) continue
    const dates = restoredLotDates(orig.expiresAt.toISOString(), r.now, r.rules)
    if (dates.reuseOriginal) {
      await tx.loyaltyLot.update({ where: { id: orig.id }, data: { remainingCentavos: { increment: take } } })
      allocations.push({ lotId: orig.id, centavos: take, fromLotId: orig.id })
    } else {
      const lot = await tx.loyaltyLot.create({
        data: { storeId: m.storeId, programId: m.programId, memberId: m.id, kind: orig.kind, origin: "RESTAURACAO", sourceKey: `restauracao:${r.restoreKey}:${orig.id}`, amountCentavos: take, remainingCentavos: take, releaseAt: new Date(dates.releaseAt), expiresAt: new Date(dates.expiresAt), rulesVersionId: orig.rulesVersionId, createdAt: r.now },
      })
      allocations.push({ lotId: lot.id, centavos: take, fromLotId: orig.id })
    }
    left -= take
  }
  const total = allocations.reduce((s, a) => s + a.centavos, 0)
  if (total === 0) return { restoredCentavos: 0, replay: false, noop: true }
  await insertEntry(tx, m, { kind: "ESTORNO_RESGATE", centavos: total, dayKey: dayKey(r.now, r.rules.timezone), idempotencyKey: r.restoreKey, payloadHash: hash, sourceKey: r.redeemKey, rulesVersionId: red.rulesVersionId, allocations, actorUserId: r.actorUserId, reason: r.reason, at: r.now })
  await emitEvent(tx, { storeId: m.storeId, programId: m.programId, memberId: m.id, event: "fidelidade_cashback_estornado", key: r.restoreKey, sourceKey: r.redeemKey, occurredAt: r.now, data: { restoredCentavos: total } })
  return { restoredCentavos: total, replay: false, noop: false }
}

export type AdjustInput = {
  adjustKey: string
  /** + crédito (lote AJUSTE) ou − débito FEFO do disponível. */
  centavos: number
  points?: number
  reason: string
  actorUserId: string
  /** PIN individual de OUTRO supervisor (obrigatório). */
  approverUserId: string | null
  rules: LoyaltyRulesV1
  rulesVersionId: string | null
  now: Date
}

/** Ajuste manual auditado: motivo + aprovador diferente de quem lança; funcionário nunca para si. */
export async function adjustWallet(tx: Tx, m: LockedMember, a: AdjustInput): Promise<{ entryId: string; replay: boolean }> {
  if (m.status === "ENCERRADO") throw new LoyaltyError("MEMBER_BLOCKED", { reason: "MEMBRO_ENCERRADO" })
  const points = a.points ?? 0
  if (!a.approverUserId || a.approverUserId === a.actorUserId || a.reason.trim().length < 5) throw new LoyaltyError("SUPERVISOR_REQUIRED")
  if (!Number.isSafeInteger(a.centavos) || !Number.isSafeInteger(points) || (a.centavos === 0 && points === 0)) throw new RangeError("ajuste inválido")
  assertNoSelfBenefit({ memberStaffUserId: m.staffUserId, actorUserId: a.actorUserId, approverUserId: a.approverUserId, grantsBenefit: a.centavos > 0 || points > 0 })
  const hash = payloadHash({ k: "AJUSTE", c: a.centavos, p: points, r: a.reason.trim(), ap: a.approverUserId })
  const prev = await replay(tx, m, a.adjustKey, hash)
  if (prev) return { entryId: prev.id, replay: true }
  const allocations: Allocation[] = []
  if (a.centavos > 0) {
    const lot = await tx.loyaltyLot.create({
      data: { storeId: m.storeId, programId: m.programId, memberId: m.id, kind: "CASHBACK", origin: "AJUSTE", sourceKey: a.adjustKey, amountCentavos: a.centavos, remainingCentavos: a.centavos, releaseAt: a.now, expiresAt: addDays(a.now, a.rules.validityDays.cashback), rulesVersionId: a.rulesVersionId, createdAt: a.now },
    })
    allocations.push({ lotId: lot.id, centavos: a.centavos })
  } else if (a.centavos < 0) {
    let left = -a.centavos
    for (const l of fefoOrder((await loadLots(tx, m)).filter((x) => lotTiming(x, a.now) === "DISPONIVEL"))) {
      if (left <= 0) break
      const take = Math.min(left, l.remainingCentavos)
      await debitLot(tx, l.lotId, take)
      allocations.push({ lotId: l.lotId, centavos: -take })
      left -= take
    }
    if (left > 0) throw new LoyaltyError("INSUFFICIENT_BALANCE", { missingCentavos: left })
  }
  const entry = await insertEntry(tx, m, { kind: "AJUSTE", centavos: a.centavos, points, dayKey: dayKey(a.now, a.rules.timezone), idempotencyKey: a.adjustKey, payloadHash: hash, sourceKey: a.adjustKey, rulesVersionId: a.rulesVersionId, allocations, actorUserId: a.actorUserId, approverUserId: a.approverUserId, reason: a.reason.trim(), at: a.now })
  await audit(tx, { storeId: m.storeId, programId: m.programId, action: "AJUSTE_MANUAL", actorUserId: a.actorUserId, approverUserId: a.approverUserId, targetId: m.id, reason: a.reason.trim(), details: { centavos: a.centavos, points } })
  await emitEvent(tx, { storeId: m.storeId, programId: m.programId, memberId: m.id, event: "fidelidade_ajuste_manual", key: a.adjustKey, sourceKey: a.adjustKey, occurredAt: a.now, data: { centavos: a.centavos, points } })
  return { entryId: entry.id, replay: false }
}

export type Statement = {
  wallet: WalletSummary
  /** Vencido por data com saldo não usado (informativo; não há job de expiração). */
  expiredCentavos: number
  lots: (DbLot & { state: "PENDENTE" | "DISPONIVEL" | "VENCIDO" | "CONSUMIDO" | "ESTORNADO" })[]
  entries: { id: string; kind: string; centavos: number; points: number; lossCentavos: number; sourceKey: string; at: string; reason: string | null }[]
}

/** Extrato do membro (escopo da loja). Vencimento derivado da data, sem job. */
export async function memberStatement(db: Db | Tx, storeId: string, memberId: string, now: Date, opts: { take?: number; timezone?: string } = {}): Promise<Statement> {
  const member = await db.loyaltyMember.findFirst({ where: { id: memberId, storeId }, select: { id: true, storeId: true, programId: true } })
  if (!member) throw new LoyaltyError("MEMBER_NOT_FOUND", { memberId })
  const program = await db.loyaltyProgram.findUniqueOrThrow({ where: { id: member.programId }, select: { timezone: true } })
  const lotRows = await db.loyaltyLot.findMany({ where: { memberId, storeId }, orderBy: [{ expiresAt: "asc" }, { id: "asc" }] })
  const lots = lotRows.map(toLot)
  const entries = await db.loyaltyLedgerEntry.findMany({ where: { memberId, storeId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: opts.take ?? 50 })
  const wallet = walletSummary(lots, now, opts.timezone ?? program.timezone)
  return {
    wallet,
    expiredCentavos: lots.filter((l) => l.remainingCentavos > 0 && lotTiming(l, now) === "VENCIDO").reduce((s, l) => s + l.remainingCentavos, 0),
    lots: lots.map((l) => ({ ...l, state: l.remainingCentavos === 0 ? (l.reversedAt ? "ESTORNADO" : "CONSUMIDO") : lotTiming(l, now) })),
    entries: entries.map((e) => ({ id: e.id, kind: e.kind, centavos: e.centavos, points: e.points, lossCentavos: e.lossCentavos, sourceKey: e.sourceKey, at: e.createdAt.toISOString(), reason: e.reason })),
  }
}
