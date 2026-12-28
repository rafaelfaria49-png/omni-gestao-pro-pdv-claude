import { z } from "zod"
import type { Prisma } from "@/generated/prisma"
import { requireModuleApi } from "@/lib/auth/module-access"
import { requireMarketplaceApi } from "@/lib/marketplace/api-gate"
import { describeMercadoLivre, reservedMercadoLivreSeller } from "@/lib/marketplace/mercado-livre/connection-service"
import { MeliFailure } from "@/lib/marketplace/mercado-livre/errors"
import { meliError, meliJson, requireMeliConfig } from "@/lib/marketplace/mercado-livre/http"
import { identifier, numericId, orderSearch, state, timestamp, unsigned } from "@/lib/marketplace/mercado-livre/lifecycle/contracts"
import { fingerprint } from "@/lib/marketplace/mercado-livre/lifecycle/orders"
import { enqueue, replayLifecycleJob } from "@/lib/marketplace/mercado-livre/lifecycle/queue"
import { orderReadRuntime } from "@/lib/marketplace/mercado-livre/lifecycle/runtime"
import { receivePhysicalReturn } from "@/lib/marketplace/mercado-livre/lifecycle/stock"
import { workLifecycleJob } from "@/lib/marketplace/mercado-livre/lifecycle/worker"
import { prisma } from "@/lib/prisma"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("overview"), status: state.optional(), from: timestamp.optional(),
    to: timestamp.optional(), pending: z.boolean().optional(), page: unsigned.max(10_000).default(0) }).strict(),
  z.object({ action: z.literal("detail"), externalId: numericId }).strict(),
  z.object({ action: z.literal("import"), from: timestamp, to: timestamp, initial: z.boolean() }).strict(),
  z.object({ action: z.literal("refresh"), externalId: numericId }).strict(),
  z.object({ action: z.literal("process") }).strict(),
  z.object({ action: z.literal("replay"), id: identifier }).strict(),
  z.object({ action: z.literal("shadow") }).strict(),
  z.object({ action: z.literal("policy"), paused: z.boolean(), depositoIds: z.array(identifier).max(40), safetyMargin: unsigned }).strict(),
  z.object({
    action: z.literal("receipt"), externalId: numericId, lineKey: z.string().regex(/^MLB[1-9]\d{0,18}:(?:[1-9]\d{0,18})?$/),
    depositoId: identifier, returnId: numericId, evidenceId: identifier, quantity: unsigned.min(1),
    condition: z.enum(["resellable", "damaged", "ineligible"]), receivedPhysically: z.literal(true),
  }).strict(),
])

type Scope = { storeId: string; sellerId: string; appId: string; source: "synthetic" | "official" }
const pageSize = 20
// Com pedidos reais, só consulta. Uma ação nova nasce recusada até entrar aqui.
const orderReadActions = new Set(["overview", "detail", "import", "refresh", "process", "replay"])

function safePackProjection(value: Prisma.JsonValue): Prisma.JsonValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value
  const pack = value.pack
  if (!pack || typeof pack !== "object" || Array.isArray(pack)) return value
  return { ...value, pack: { id: pack.id ?? null, status: pack.status ?? null } }
}

async function overview(scope: Scope, input: Extract<z.output<typeof body>, { action: "overview" }>) {
  const ranges = { ...(input.from && { gte: new Date(input.from) }), ...(input.to && { lte: new Date(input.to) }) }
  const filter: Prisma.MeliLifecycleOrderWhereInput = {
    ...scope, ...(input.status && { status: input.status }), externalDate: ranges,
    ...(input.pending && { items: { some: { condition: { not: "removed" }, productId: null } } }),
  }
  const [orders, count, jobs, jobTotals, proposals, cases, policy, deposits] = await Promise.all([
    prisma.meliLifecycleOrder.findMany({
      where: filter, orderBy: [{ externalDate: "desc" }, { externalId: "desc" }],
      skip: input.page * pageSize, take: pageSize,
      select: { externalId: true, externalDate: true, status: true, summary: true, updatedAt: true,
        items: { select: { condition: true, productId: true }, where: { quantity: { gt: 0 } } } },
    }),
    prisma.meliLifecycleOrder.count({ where: filter }),
    prisma.meliLifecycleJob.findMany({
      where: { ...scope, status: { in: ["dead", "queued", "leased", "done"] } }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 20, select: { id: true, kind: true, status: true, attempts: true, replays: true, diagnostic: true,
        readyAt: true, updatedAt: true, payload: true },
    }),
    prisma.meliLifecycleJob.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
    prisma.meliLifecycleProposal.findMany({
      where: scope, orderBy: [{ createdAt: "desc" }, { id: "desc" }], distinct: ["targetKey"], take: 40,
      select: { id: true, targetKey: true, quantity: true, externalQty: true, state: true, details: true, createdAt: true },
    }),
    prisma.meliLifecycleAfterSale.findMany({
      where: scope, orderBy: [{ versionAt: "desc" }, { externalId: "desc" }], take: 30,
      select: { kind: true, externalId: true, status: true, summary: true, versionAt: true },
    }),
    prisma.meliLifecyclePolicy.findUnique({
      where: { meli_policy_key: scope }, select: { paused: true, depositoIds: true, safetyMargin: true },
    }),
    prisma.deposito.findMany({
      where: { storeId: scope.storeId, ativo: true }, select: { id: true, nome: true, principal: true }, orderBy: { nome: "asc" },
    }),
  ])
  const caseOrders = cases.flatMap((entry) => {
    const summary = entry.summary
    return summary && typeof summary === "object" && !Array.isArray(summary) && Array.isArray(summary.orders)
      ? summary.orders.flatMap((line) => line && typeof line === "object" && !Array.isArray(line) && typeof line.order_id === "string" ? [line.order_id] : [])
      : []
  })
  const ownedOrders = caseOrders.length > 0 ? await prisma.meliLifecycleOrder.findMany({
    where: { ...scope, externalId: { in: [...new Set(caseOrders)] } }, select: { externalId: true },
  }) : []
  const ownedIds = new Set(ownedOrders.map(({ externalId }) => externalId))
  const safeCases = cases.map((entry) => {
    const summary = entry.summary
    if (!summary || typeof summary !== "object" || Array.isArray(summary) || !Array.isArray(summary.orders)) return entry
    return { ...entry, summary: { ...summary, orders: summary.orders.filter((line) =>
      line && typeof line === "object" && !Array.isArray(line) && typeof line.order_id === "string" && ownedIds.has(line.order_id)) } }
  })
  return {
    orders: orders.map((order) => ({ ...order, summary: safePackProjection(order.summary) })), count, pageSize, jobs, jobTotals, proposals, cases: safeCases, deposits,
    policy: policy ?? { paused: false, safetyMargin: 0, depositoIds: deposits.filter(({ principal }) => principal).map(({ id }) => id) },
  }
}

export async function POST(req: Request) {
  try {
    const denied = await requireModuleApi(req, "marketplace")
    if (denied) return denied
    const gate = await requireMarketplaceApi(req)
    if (!gate.ok) return gate.response
    const parsed = body.safeParse(await req.json().catch(() => null))
    if (!parsed.success || new URL(req.url).search) throw new MeliFailure("invalid_request")
    const input = parsed.data
    const runtime = orderReadRuntime()
    if (!runtime && input.action === "overview") return meliJson({ enabled: false })
    if (!runtime || (runtime.source !== "synthetic" && !orderReadActions.has(input.action))) throw new MeliFailure("not_configured")
    const config = requireMeliConfig(req, gate.storeId)
    const [sellerId, connection] = await Promise.all([
      reservedMercadoLivreSeller(prisma, gate.storeId, config),
      describeMercadoLivre(gate.storeId, config),
    ])
    if (!sellerId) return meliJson({ enabled: true, source: runtime.source, connection: connection.state })
    const scope: Scope = { storeId: gate.storeId, sellerId, appId: config.clientId, source: runtime.source }

    if (input.action === "overview") return meliJson({
      enabled: true, source: runtime.source, connection: connection.state, canRead: connection.canRead,
      ...await overview(scope, input),
    })
    if (input.action === "detail") {
      const order = await prisma.meliLifecycleOrder.findUnique({
        where: { meli_order_key: { ...scope, externalId: input.externalId } },
        include: {
          items: { include: { allocations: { include: { receipts: true } } }, orderBy: { lineKey: "asc" } },
          history: { orderBy: [{ recordedAt: "desc" }, { id: "desc" }], take: 60 },
        },
      })
      if (!order) return meliJson({ code: "order_not_found" }, 404)
      return meliJson({ order: {
        ...order, summary: safePackProjection(order.summary),
        history: order.history.map((event) => ({ ...event, detail: safePackProjection(event.detail) })),
      } })
    }
    if (input.action === "process") return meliJson(await workLifecycleJob(config, scope))
    if (input.action === "replay") {
      await replayLifecycleJob(scope, input.id, gate.userId)
      return meliJson({ ok: true })
    }
    return await prisma.$transaction(async (tx) => {
      const lock = `marketplace:mercado-livre:store:${scope.storeId}`
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text AS lock`
      if (input.action === "policy") {
        const ids = [...new Set(input.depositoIds)].sort()
        const matched = await tx.deposito.count({ where: { id: { in: ids }, storeId: scope.storeId, ativo: true } })
        if (matched !== ids.length) throw new MeliFailure("invalid_request")
        const value = { depositoIds: ids, safetyMargin: input.safetyMargin, paused: input.paused }
        await tx.meliLifecyclePolicy.upsert({ where: { meli_policy_key: scope }, create: { ...scope, ...value }, update: value })
        await tx.logsAuditoria.create({
          data: { action: "marketplace.mercado_livre.shadow_policy", source: "marketplace", userLabel: gate.userId,
            detail: "Política de disponibilidade em modo sombra alterada.", metadata: JSON.stringify({ storeId: scope.storeId, ...value }) },
        })
        return meliJson({ ok: true })
      }
      if (input.action === "receipt") {
        await receivePhysicalReturn(tx, scope, gate.userId, input)
        return meliJson({ ok: true })
      }
      const interval = Math.floor(Date.now() / 60_000)
      if (input.action === "shadow") {
        await enqueue(tx, scope, "shadow", String(interval), {})
        return meliJson({ queued: true })
      }
      if (!connection.canRead) throw new MeliFailure("reconnect_required")
      const queued = await tx.meliLifecycleJob.count({ where: { ...scope, status: { in: ["queued", "leased"] } }, take: 2_000 })
      if (queued >= 2_000) throw new MeliFailure("rate_limited", 60)
      if (input.action === "refresh") {
        await enqueue(tx, scope, "order", `manual:${input.externalId}:${interval}`, { externalId: input.externalId })
      } else {
        const search = orderSearch.safeParse({ initial: input.initial, from: input.from, to: input.to, offset: 0 })
        if (!search.success || Date.parse(input.to) > Date.now() + 60_000) throw new MeliFailure("invalid_request")
        await enqueue(tx, scope, "search", `${fingerprint(search.data)}:${interval}`, search.data)
      }
      return meliJson({ queued: true })
    })
  } catch (error) {
    return meliError(error)
  }
}
