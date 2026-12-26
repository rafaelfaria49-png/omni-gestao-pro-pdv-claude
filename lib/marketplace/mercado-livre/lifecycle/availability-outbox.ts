import "server-only"
import type { PrismaClient } from "@/generated/prisma"
import type { ReadContext } from "./contracts"
import { parityFixtureConfigured, parityStockScope } from "./runtime"
import { projectMappedAccounts } from "./shadow"

const leaseSeconds = 30
const maxAttempts = 8
type EventLease = { positionId: string; revision: number; attempts: number; acceptedAt: Date | null }
type Database = Pick<PrismaClient, "$transaction">

/** Simulador local e durável. A aceitação e o ACK da fila usam transações distintas. */
export async function processAvailabilityEvent(
  db: Database, scope: ReadContext,
  fixture?: { beforeAccept?: () => void | Promise<void>; afterAccept?: () => void | Promise<void> },
) {
  if (scope.source !== "synthetic" || !parityFixtureConfigured()) return { processed: false }
  const event = await db.$transaction(async (tx) => {
    if (!await parityStockScope(tx, scope)) return undefined
    const [lease] = await tx.$queryRaw<EventLease[]>`
      WITH candidate AS (
        SELECT "positionId", revision FROM stock_availability_events
         WHERE "storeId" = ${scope.storeId} AND "completedAt" IS NULL AND (attempts < ${maxAttempts} OR "acceptedAt" IS NOT NULL)
           AND ("leaseUntil" IS NULL OR "leaseUntil" <= clock_timestamp())
         ORDER BY "createdAt", "positionId", revision DESC LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE stock_availability_events e
      SET attempts = attempts + 1, "leaseUntil" = clock_timestamp() + ${leaseSeconds} * INTERVAL '1 second'
      FROM candidate c WHERE e."positionId" = c."positionId" AND e.revision = c.revision
      RETURNING e."positionId", e.revision, e.attempts, e."acceptedAt"
    `
    return lease
  })
  if (!event) return { processed: false }

  try {
    // A simulação pode falhar ou perder a resposta fora da transação do estoque.
    if (!event.acceptedAt) await fixture?.beforeAccept?.()
    const accepted = await db.$transaction(async (tx) => {
      const core = await parityStockScope(tx, scope)
      if (!core) return false
      const [leased] = await tx.$queryRaw<{ isCurrent: boolean; acceptedAt: Date | null }[]>`
        SELECT b.revision = e.revision AS "isCurrent", e."acceptedAt"
          FROM stock_availability_events e JOIN stock_atomic_balances b ON b."positionId" = e."positionId"
         WHERE e."storeId" = ${scope.storeId} AND e."positionId" = ${event.positionId} AND e.revision = ${event.revision}
           AND e.attempts = ${event.attempts} AND e."completedAt" IS NULL AND e."leaseUntil" > clock_timestamp()
      `
      if (!leased) return false
      if (leased.acceptedAt) return "reconciled"
      if (leased.isCurrent) await projectMappedAccounts(core)
      const updated = await tx.$executeRaw`
        UPDATE stock_availability_events SET "acceptedAt" = clock_timestamp()
        WHERE "storeId" = ${scope.storeId} AND "positionId" = ${event.positionId} AND revision = ${event.revision}
          AND attempts = ${event.attempts} AND "leaseUntil" > clock_timestamp()
      `
      if (updated !== 1) throw new Error("shadow_lease_expired")
      return leased.isCurrent ? "accepted" : "superseded"
    }, { timeout: 25_000 })
    if (!accepted) return { processed: true, staleLease: true }
    if (accepted === "accepted") await fixture?.afterAccept?.()
    await db.$transaction(async (tx) => {
      if (!await parityStockScope(tx, scope)) return
      await tx.$executeRaw`
        UPDATE stock_availability_events SET "completedAt" = clock_timestamp(), "leaseUntil" = NULL, "lastError" = NULL
        WHERE "storeId" = ${scope.storeId} AND "positionId" = ${event.positionId} AND revision = ${event.revision}
          AND attempts = ${event.attempts} AND "leaseUntil" > clock_timestamp()
      `
    })
  } catch {
    const retry = Math.min(60, 2 ** event.attempts)
    await db.$transaction(async (tx) => {
      if (!await parityStockScope(tx, scope)) return
      await tx.$executeRaw`
        UPDATE stock_availability_events SET "leaseUntil" = clock_timestamp() + ${retry} * INTERVAL '1 second',
          "lastError" = 'resultado_desconhecido'
        WHERE "storeId" = ${scope.storeId} AND "positionId" = ${event.positionId} AND revision = ${event.revision}
          AND attempts = ${event.attempts} AND "completedAt" IS NULL AND "leaseUntil" > clock_timestamp()
      `
    })
    return { processed: true, reconciliationPending: true }
  }
  return { processed: true }
}
