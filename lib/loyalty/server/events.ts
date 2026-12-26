/**
 * Eventos (outbox) e auditoria do Clube (GOAL 003 · C2). Sempre na MESMA transação do lançamento.
 * Sem consumidor na V1: WhatsApp automático só depois da homologação. Payload sem dado pessoal.
 */
import type { LoyaltyEventName } from "../contracts/ledger"
import { asJson, type Tx } from "./db"

export async function emitEvent(tx: Tx, e: {
  storeId: string
  programId: string
  memberId: string | null
  event: LoyaltyEventName
  /** Chave única do fato (ex.: a idempotencyKey do lançamento). Repetir = ignorado. */
  key: string
  sourceKey: string
  data?: Record<string, unknown>
  occurredAt: Date
}): Promise<void> {
  await tx.loyaltyEvent.createMany({
    data: [{ storeId: e.storeId, programId: e.programId, memberId: e.memberId, event: e.event, eventKey: `${e.event}:${e.key}`, sourceKey: e.sourceKey, payload: asJson(e.data ?? {}), occurredAt: e.occurredAt }],
    skipDuplicates: true,
  })
}

export async function audit(tx: Tx, a: {
  storeId: string
  programId: string
  action: string
  actorUserId: string | null
  approverUserId?: string | null
  targetId?: string | null
  reason?: string | null
  details?: Record<string, unknown>
}): Promise<void> {
  await tx.loyaltyAuditLog.create({
    data: { storeId: a.storeId, programId: a.programId, action: a.action, actorUserId: a.actorUserId, approverUserId: a.approverUserId ?? null, targetId: a.targetId ?? null, reason: a.reason ?? null, ...(a.details ? { details: asJson(a.details) } : {}) },
  })
}

export type AlertSeverity = "INFO" | "AVISO" | "CRITICO"

/** Alerta de inconsistência, único por (programa, impressão digital); repetir só atualiza `lastSeenAt`. */
export async function raiseAlert(tx: Tx, a: { storeId: string; programId: string; kind: string; severity: AlertSeverity; fingerprint: string; details: Record<string, unknown>; now: Date }): Promise<void> {
  const r = await tx.loyaltyAlert.createMany({
    data: [{ storeId: a.storeId, programId: a.programId, kind: a.kind, severity: a.severity, fingerprint: a.fingerprint, details: asJson(a.details), detectedAt: a.now, lastSeenAt: a.now }],
    skipDuplicates: true,
  })
  if (r.count === 0) {
    await tx.loyaltyAlert.update({ where: { programId_fingerprint: { programId: a.programId, fingerprint: a.fingerprint } }, data: { lastSeenAt: a.now, resolvedAt: null, severity: a.severity, details: asJson(a.details) } })
  }
}

/** Log estruturado SEM dados pessoais (só ids técnicos, códigos e contagens). */
export function loyaltyLog(level: "info" | "warn" | "error", msg: string, fields: Record<string, string | number | boolean | null> = {}): void {
  const line = JSON.stringify({ scope: "loyalty", level, msg, ...fields })
  if (level === "error") console.error(line)
  else if (level === "warn") console.warn(line)
  else console.info(line)
}
