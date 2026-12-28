import "server-only"
import { randomUUID } from "node:crypto"
import type { MeliLifecycleJob, Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { MeliFailure } from "../errors"
import type { Notification, ReadContext } from "./contracts"
import { eventKey } from "./ingress"

const MAX_ATTEMPTS = 6
const LEASE_MS = 90_000
const MAX_REPLAYS = 2
const INGRESS_BUDGET = 180

export type JobKind = "notification" | "search" | "order" | "after_sale" | "shadow"

export async function enqueue(
  tx: Prisma.TransactionClient, scope: ReadContext, kind: JobKind, identity: string, payload: Prisma.InputJsonObject,
) {
  const { count } = await tx.meliLifecycleJob.createMany({ data: { ...scope, kind, identity, payload }, skipDuplicates: true })
  return count > 0
}

/** O chamador detém a trava M01 por loja. O teto considera tamanhos de filas e taxa recente. */
export async function acceptNotification(tx: Prisma.TransactionClient, scope: ReadContext, event: Notification) {
  const identity = eventKey(event)
  const kind = "notification"
  const existing = await tx.meliLifecycleJob.findUnique({
    where: { meli_job_identity: { ...scope, kind, identity } }, select: { id: true },
  })
  if (existing) return "duplicate"
  const recent = await tx.meliLifecycleJob.count({
    where: { ...scope, kind, createdAt: { gte: new Date(Date.now() - 5 * 60_000) } }, take: INGRESS_BUDGET,
  })
  const outstanding = await tx.meliLifecycleJob.count({
    where: { ...scope, status: { in: ["queued", "leased"] } }, take: 2_000,
  })
  if (recent >= INGRESS_BUDGET || outstanding >= 2_000) return "limited"
  await enqueue(tx, scope, kind, identity, { topic: event.topic, resourceId: event.resourceId })
  return "accepted"
}

/** Um descarte por aplicação/origem e janela. O registro omite vendedor, corpo e recurso. */
export async function auditUnroutable(appId: string, source: ReadContext["source"]) {
  const minute = Math.floor(Date.now() / 60_000)
  await prisma.logsAuditoria.createMany({
    data: {
      id: `meli-notification-discard-${appId}-${source}-${minute}`,
      action: "marketplace.mercado_livre.notification_discard",
      detail: "Notificação sem vendedor autorizado; amostra por minuto.",
      source: "marketplace",
      userLabel: "marketplace-worker",
    },
    skipDuplicates: true,
  })
}

export async function leaseLifecycleJob(scope: ReadContext): Promise<MeliLifecycleJob | null> {
  const leaseId = randomUUID()
  return prisma.$transaction(async (tx) => {
    // Um lease vencido na última tentativa vai para dead-letter, inclusive após queda do processo.
    await tx.meliLifecycleJob.updateMany({
      where: { ...scope, status: "leased", attempts: { gte: MAX_ATTEMPTS }, leaseUntil: { lte: new Date() } },
      data: { status: "dead", diagnostic: "lease_expired", leaseId: null, leaseUntil: null },
    })
    const [job] = await tx.$queryRaw<MeliLifecycleJob[]>`
      WITH candidate AS (
        SELECT id FROM meli_lifecycle_jobs
        WHERE "storeId" = ${scope.storeId} AND "sellerId" = ${scope.sellerId}
          AND "appId" = ${scope.appId} AND source = ${scope.source}
          AND attempts < ${MAX_ATTEMPTS}
          AND ((status = 'queued' AND "readyAt" <= timezone('UTC', statement_timestamp()))
            OR (status = 'leased' AND "leaseUntil" <= timezone('UTC', statement_timestamp())))
        ORDER BY "readyAt", id
        LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE meli_lifecycle_jobs job
      SET status = 'leased', attempts = job.attempts + 1, "leaseId" = ${leaseId},
          "leaseUntil" = timezone('UTC', statement_timestamp()) + ${LEASE_MS} * interval '1 millisecond',
          "updatedAt" = timezone('UTC', statement_timestamp())
      FROM candidate WHERE job.id = candidate.id RETURNING job.*
    `
    return job ?? null
  })
}

function fence(job: MeliLifecycleJob) {
  return { id: job.id, status: "leased", leaseId: job.leaseId, leaseUntil: { gt: new Date() } }
}

export async function completeLifecycleJob(
  tx: Prisma.TransactionClient, job: MeliLifecycleJob, apply: () => Promise<string | undefined>,
): Promise<boolean> {
  // O UPDATE bloqueia a linha até o commit. A projeção e o aceite compartilham a transação.
  const locked = await tx.meliLifecycleJob.updateMany({
    where: fence(job), data: { status: "done", leaseId: null, leaseUntil: null, diagnostic: null },
  })
  if (locked.count !== 1) return false
  const diagnostic = await apply()
  if (diagnostic) await tx.meliLifecycleJob.update({ where: { id: job.id }, data: { diagnostic } })
  return true
}

export async function failLifecycleJob(job: MeliLifecycleJob, error: unknown) {
  const failure = error instanceof MeliFailure ? error : new MeliFailure("communication_error")
  const retryable = ["communication_error", "operation_in_progress", "rate_limited"].includes(failure.code)
  const dead = !retryable || job.attempts >= MAX_ATTEMPTS
  const backoff = Math.min(600, 5 * 2 ** (job.attempts - 1))
  const delay = Math.max(backoff, failure.retryAfter ?? 0)
  await prisma.meliLifecycleJob.updateMany({
    where: fence(job),
    data: {
      status: dead ? "dead" : "queued", diagnostic: failure.code,
      readyAt: new Date(Date.now() + delay * 1000), leaseId: null, leaseUntil: null,
    },
  })
}

export async function replayLifecycleJob(scope: ReadContext, id: string, actor: string) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.meliLifecycleJob.updateMany({
      where: { ...scope, id, status: "dead", replays: { lt: MAX_REPLAYS } },
      data: { status: "queued", attempts: 0, replays: { increment: 1 }, readyAt: new Date(), diagnostic: null },
    })
    if (result.count !== 1) throw new MeliFailure("invalid_request")
    await tx.logsAuditoria.create({
      data: {
        action: "marketplace.mercado_livre.lifecycle_replay", detail: "Processamento reenfileirado.",
        metadata: JSON.stringify({ storeId: scope.storeId, jobId: id }), source: "marketplace", userLabel: actor,
      },
    })
  })
}
