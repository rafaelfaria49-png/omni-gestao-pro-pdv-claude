import "server-only"
import { z } from "zod"
import type { MeliLifecycleJob, Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { MercadoLivreAdapter } from "../adapter"
import type { MercadoLivreConfig } from "../config"
import { withMercadoLivreLifecycleRead } from "../connection-service"
import { MeliFailure } from "../errors"
import {
  notificationJob, numericId, orderSearch, ORDER_SEARCH_LIMIT, ORDER_SEARCH_MAX_OFFSET,
  type ReadContext,
} from "./contracts"
import { fingerprint, persistOrder, saveAfterSale } from "./orders"
import { LifecycleProvider } from "./provider"
import { completeLifecycleJob, enqueue, failLifecycleJob, leaseLifecycleJob } from "./queue"
import { calculateShadow } from "./shadow"

const orderJob = z.object({ externalId: numericId })
const afterSaleJob = z.object({ kind: z.enum(["order", "pack", "shipment"]), resourceId: numericId })
type Projection = (tx: Prisma.TransactionClient) => Promise<string | undefined>

async function readOrder(provider: LifecycleProvider, scope: ReadContext, externalId: string, jobId: string): Promise<Projection> {
  const snapshot = await provider.order(externalId)
  return async (tx) => {
    const outcome = await persistOrder(tx, scope, snapshot)
    // A consulta de pedidos reais não inclui pós-venda.
    if (!outcome && scope.source === "synthetic") {
      await enqueue(tx, scope, "after_sale", jobId, { kind: "order", resourceId: externalId })
      if (snapshot.pack) await enqueue(tx, scope, "after_sale", `${jobId}:pack`, { kind: "pack", resourceId: snapshot.pack.id })
      if (snapshot.shipment) await enqueue(tx, scope, "after_sale", `${jobId}:shipment`, { kind: "shipment", resourceId: snapshot.shipment.id })
    }
    return outcome
  }
}

async function loadProjection(provider: LifecycleProvider, scope: ReadContext, job: MeliLifecycleJob): Promise<Projection> {
  const { payload } = job
  switch (job.kind) {
    case "search": {
      const search = orderSearch.parse(payload)
      const page = await provider.search(search)
      return async (tx) => {
        if (page.paging.total > ORDER_SEARCH_MAX_OFFSET + ORDER_SEARCH_LIMIT) {
          const midpoint = Math.floor((Date.parse(search.from) + Date.parse(search.to)) / (2 * 3_600_000)) * 3_600_000
          if (search.offset || midpoint <= Date.parse(search.from) || midpoint >= Date.parse(search.to)) return "window_limit_review"
          const boundary = new Date(midpoint).toISOString()
          for (const slice of [{ ...search, to: boundary }, { ...search, from: boundary }]) {
            await enqueue(tx, scope, "search", `${job.id}:${fingerprint(slice)}`, slice)
          }
          return "window_split"
        }
        for (const { id } of page.results) await enqueue(tx, scope, "order", `${job.id}:${id}`, { externalId: id })
        const offset = search.offset + page.results.length
        if (offset < page.paging.total) await enqueue(tx, scope, "search", `${job.id}:next`, { ...search, offset })
        return undefined
      }
    }
    case "order":
      return readOrder(provider, scope, orderJob.parse(payload).externalId, job.id)
    case "after_sale": {
      const { kind, resourceId } = afterSaleJob.parse(payload)
      const records = await provider.claims(kind, resourceId)
      return async (tx) => {
        await saveAfterSale(tx, scope, records)
        return undefined
      }
    }
    case "notification": {
      const { topic, resourceId } = notificationJob.parse(payload)
      if (topic === "orders_v2") return readOrder(provider, scope, resourceId, job.id)
      const resource = topic === "items" ? await provider.item(resourceId) :
        topic === "questions" ? await provider.question(resourceId) : await provider.userProduct(resourceId)
      return async (tx) => {
        if (!resource) return "resource_unavailable"
        if (topic !== "questions") await enqueue(tx, scope, "shadow", job.id, {})
        return "resource_verified"
      }
    }
    default:
      throw new MeliFailure("invalid_request")
  }
}

export async function workLifecycleJob(config: MercadoLivreConfig, scope: ReadContext) {
  const job = await leaseLifecycleJob(scope)
  if (!job) return { processed: false }
  try {
    if (job.kind === "shadow") {
      // Serializa todas as propostas da mesma loja, inclusive quando dois anúncios compartilham saldo.
      await prisma.$transaction(async (tx) => {
        const key = `marketplace:mercado-livre:store:${scope.storeId}`
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text AS lock`
        await completeLifecycleJob(tx, job, () => calculateShadow(tx, scope))
      }, { timeout: 25_000 })
    } else {
      await withMercadoLivreLifecycleRead(config, new MercadoLivreAdapter(config), scope.storeId, scope.sellerId,
        (token) => loadProjection(new LifecycleProvider(token, scope.sellerId), scope, job),
        (tx, apply) => completeLifecycleJob(tx, job, () => apply(tx)))
    }
  } catch (error) {
    await failLifecycleJob(job, error instanceof z.ZodError ? new MeliFailure("invalid_request") : error)
  }
  return { processed: true }
}
