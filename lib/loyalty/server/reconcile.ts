/**
 * C3 — reconciliação, alertas de inconsistência e manutenção por data (sem cron obrigatório).
 *
 * Confere, por programa: saldo de cada lote = soma dos movimentos do ledger; valor de cada lançamento
 * = soma dos seus movimentos; pedidos parados, com erro ou atrasados; crédito sem evento; níveis com
 * status vencido; orçamento mensal de campanhas. Cada problema vira um alerta único por impressão
 * digital (repetir só atualiza); o que sumiu é marcado como resolvido. Logs sem dados pessoais.
 */
import { Prisma } from "@/generated/prisma"
import { loyaltyRulesV1Schema } from "../contracts/rules"
import { dayKey } from "../engine/time"
import { TX_OPTIONS, asJson, lockMember, utc, type Db } from "./db"
import { loyaltyLog, raiseAlert, type AlertSeverity } from "./events"
import { MAX_ATTEMPTS } from "./accrual"
import { versionInEffect } from "./program"
import { reviewTierIfDue } from "./tiers"

/** Tipos de alerta que ESTE reconciliador calcula (e portanto pode marcar como resolvidos). */
export const RECONCILED_ALERT_KINDS = ["LOTE_DIVERGENTE", "LANCAMENTO_DIVERGENTE", "PEDIDO_TRAVADO", "PEDIDO_COM_ERRO", "PEDIDO_ATRASADO", "EVENTO_AUSENTE", "NIVEL_VENCIDO", "ORCAMENTO_MENSAL"] as const

type Issue = { kind: (typeof RECONCILED_ALERT_KINDS)[number]; severity: AlertSeverity; fingerprint: string; details: Record<string, unknown> }

export type ReconcileResult = { runId: string; status: "OK" | "COM_PROBLEMAS"; issues: Issue[]; checked: Record<string, number> }

export async function reconcileProgram(db: Db, a: { storeId: string; now: Date; staleMs?: number }): Promise<ReconcileResult> {
  const program = await db.loyaltyProgram.findUnique({ where: { storeId: a.storeId } })
  if (!program) throw new Error("SEM_PROGRAMA")
  const pid = program.id
  const stale = utc(new Date(a.now.getTime() - (a.staleMs ?? 15 * 60_000)))
  const run = await db.loyaltyReconciliationRun.create({ data: { storeId: a.storeId, programId: pid, startedAt: a.now, checked: asJson({}), status: "EM_ANDAMENTO" } })
  try {
    const issues: Issue[] = []
    const lotMismatch = await db.$queryRaw<{ id: string; remaining: number; ledger: number }[]>(Prisma.sql`
      SELECT l."id", l."remainingCentavos" AS remaining, COALESCE(x.s, 0)::int AS ledger
        FROM "loyalty_lots" l
        LEFT JOIN (SELECT a->>'lotId' AS lot, SUM((a->>'centavos')::int) AS s
                     FROM "loyalty_ledger_entries" e, jsonb_array_elements(e."lotAllocations") a
                    WHERE e."programId" = ${pid} GROUP BY 1) x ON x.lot = l."id"
       WHERE l."programId" = ${pid} AND l."remainingCentavos" <> COALESCE(x.s, 0)`)
    for (const r of lotMismatch) issues.push({ kind: "LOTE_DIVERGENTE", severity: "CRITICO", fingerprint: `lote:${r.id}`, details: { lotId: r.id, remainingCentavos: r.remaining, ledgerCentavos: r.ledger } })

    const entryMismatch = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT e."id" FROM "loyalty_ledger_entries" e
       WHERE e."programId" = ${pid} AND e."kind" <> 'PERDA_ABSORVIDA'
         AND e."centavos" <> COALESCE((SELECT SUM((a->>'centavos')::int) FROM jsonb_array_elements(e."lotAllocations") a), 0)`)
    for (const r of entryMismatch) issues.push({ kind: "LANCAMENTO_DIVERGENTE", severity: "CRITICO", fingerprint: `lancamento:${r.id}`, details: { entryId: r.id } })

    const stuck = await db.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT "id" FROM "loyalty_accrual_requests" WHERE "programId" = ${pid} AND "status" = 'PROCESSANDO' AND "lockedAt" < ${stale}`)
    for (const r of stuck) issues.push({ kind: "PEDIDO_TRAVADO", severity: "AVISO", fingerprint: `travado:${r.id}`, details: { requestId: r.id } })
    const errors = await db.loyaltyAccrualRequest.findMany({ where: { programId: pid, status: "ERRO" }, select: { id: true, attempts: true, lastError: true } })
    for (const r of errors) issues.push({ kind: "PEDIDO_COM_ERRO", severity: r.attempts >= MAX_ATTEMPTS ? "CRITICO" : "AVISO", fingerprint: `erro:${r.id}`, details: { requestId: r.id, attempts: r.attempts, lastError: r.lastError } })
    const late = await db.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT "id" FROM "loyalty_accrual_requests" WHERE "programId" = ${pid} AND "status" = 'PENDENTE' AND "availableAt" < ${stale}`)
    for (const r of late) issues.push({ kind: "PEDIDO_ATRASADO", severity: "AVISO", fingerprint: `atrasado:${r.id}`, details: { requestId: r.id } })

    const noEvent = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT e."id" FROM "loyalty_ledger_entries" e
       WHERE e."programId" = ${pid} AND e."kind" = 'CREDITO'
         AND NOT EXISTS (SELECT 1 FROM "loyalty_events" v WHERE v."storeId" = e."storeId" AND v."eventKey" IN ('fidelidade_cashback_creditado:' || e."idempotencyKey", 'fidelidade_campanha_concedida:' || e."idempotencyKey"))`)
    for (const r of noEvent) issues.push({ kind: "EVENTO_AUSENTE", severity: "AVISO", fingerprint: `evento:${r.id}`, details: { entryId: r.id } })

    const dueTiers = await db.loyaltyMember.count({ where: { programId: pid, tierExpiresAt: { lte: a.now } } })
    if (dueTiers > 0) issues.push({ kind: "NIVEL_VENCIDO", severity: "INFO", fingerprint: "niveis-vencidos", details: { members: dueTiers } })

    const current = await versionInEffect(db, pid, a.now)
    let monthSpend = 0
    if (current) {
      const rules = loyaltyRulesV1Schema.parse(current.rules)
      const month = dayKey(a.now, rules.timezone).slice(0, 7)
      const bonus = await db.loyaltyLedgerEntry.aggregate({ where: { programId: pid, kind: "CREDITO", dayKey: { startsWith: month }, idempotencyKey: { startsWith: "campanha:" } }, _sum: { centavos: true } })
      const discounts = await db.$queryRaw<{ s: number | null }[]>(Prisma.sql`SELECT SUM("centavos")::int AS s FROM "loyalty_benefit_uses" WHERE "programId" = ${pid} AND "reversedAt" IS NULL AND "campaignId" IS NOT NULL AND to_char("at" AT TIME ZONE 'UTC' AT TIME ZONE ${rules.timezone}, 'YYYY-MM') = ${month}`)
      monthSpend = (bonus._sum.centavos ?? 0) + (discounts[0]?.s ?? 0)
      const limit = rules.budget.monthlyCentavos
      if (limit > 0 && monthSpend * 10_000 >= limit * rules.budget.warnAtBp) {
        issues.push({ kind: "ORCAMENTO_MENSAL", severity: monthSpend >= limit ? "CRITICO" : "AVISO", fingerprint: `orcamento:${month}`, details: { month, spentCentavos: monthSpend, limitCentavos: limit } })
      }
    }

    const checked = { lots: await db.loyaltyLot.count({ where: { programId: pid } }), entries: await db.loyaltyLedgerEntry.count({ where: { programId: pid } }), requests: await db.loyaltyAccrualRequest.count({ where: { programId: pid } }), monthSpendCentavos: monthSpend }
    const status: ReconcileResult["status"] = issues.some((i) => i.severity !== "INFO") ? "COM_PROBLEMAS" : "OK"
    await db.$transaction(async (tx) => {
      for (const i of issues) await raiseAlert(tx, { storeId: a.storeId, programId: pid, kind: i.kind, severity: i.severity, fingerprint: i.fingerprint, details: i.details, now: a.now })
      await tx.loyaltyAlert.updateMany({ where: { programId: pid, resolvedAt: null, kind: { in: [...RECONCILED_ALERT_KINDS] }, fingerprint: { notIn: issues.map((i) => i.fingerprint) } }, data: { resolvedAt: a.now } })
      await tx.loyaltyReconciliationRun.update({ where: { id: run.id }, data: { finishedAt: a.now, checked: asJson(checked), issues: issues.filter((i) => i.severity !== "INFO").length, status } })
    }, TX_OPTIONS)
    loyaltyLog(status === "OK" ? "info" : "warn", "loyalty_reconcile", { programId: pid, status, issues: issues.length, lots: checked.lots, entries: checked.entries })
    return { runId: run.id, status, issues, checked }
  } catch (e) {
    await db.loyaltyReconciliationRun.update({ where: { id: run.id }, data: { finishedAt: a.now, status: "FALHOU" } })
    throw e
  }
}

/** Revisão de níveis com status vencido (por data). Um membro por transação, com trava. */
export async function runTierReviews(db: Db, a: { storeId: string; now: Date; limit?: number }): Promise<{ reviewed: number }> {
  const program = await db.loyaltyProgram.findUnique({ where: { storeId: a.storeId }, select: { id: true } })
  if (!program) return { reviewed: 0 }
  const current = await versionInEffect(db, program.id, a.now)
  if (!current) return { reviewed: 0 }
  const due = await db.loyaltyMember.findMany({ where: { programId: program.id, tierExpiresAt: { lte: a.now } }, select: { id: true }, take: a.limit ?? 100 })
  let reviewed = 0
  for (const d of due) {
    const changed = await db.$transaction(async (tx) => {
      const m = await lockMember(tx, a.storeId, d.id)
      return reviewTierIfDue(tx, m, current.rules, a.now, current.id)
    }, TX_OPTIONS)
    if (changed) reviewed++
  }
  return { reviewed }
}
