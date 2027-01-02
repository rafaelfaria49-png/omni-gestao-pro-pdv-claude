import "server-only"
import type { Prisma, PrismaClient } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { MeliFailure } from "../errors"
import { fingerprint } from "../lifecycle/orders"
import { isolatedLifecycleDatabase, parityStockScope } from "../lifecycle/runtime"
import { catalog, link, linkFields, scopedLinkWhere } from "./catalog"
import { listingInput, quoteInput, type EntryKind, type EntryState, type ListingInput, type Mutation, type QuoteInput, type SyntheticScope } from "./contracts"
import { categories, validateListing } from "./listing"
import { estimateFixture } from "./pricing"

const entryFields = { id: true, revision: true, kind: true, state: true, payload: true, createdAt: true, updatedAt: true } as const
const activityFields = { entryId: true, revision: true, action: true, state: true, diagnostic: true, createdAt: true } as const
const activeStates = ["queued", "checkpoint"]

function keys({ storeId, sellerId, appId }: SyntheticScope) {
  return { storeId, sellerId, appId }
}

export async function overview(tx: Prisma.TransactionClient, scope: SyntheticScope, q: string) {
  const where = keys(scope)
  const [products, heads, active, audit, orders] = await Promise.all([
    tx.produto.findMany({ where: { storeId: scope.storeId, active: true, ...(q && { OR: [
      { name: { contains: q, mode: "insensitive" } }, { sku: { contains: q, mode: "insensitive" } },
    ] }) }, take: 30, orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true, sku: true } }),
    tx.$queryRaw<Array<{ id: string; revision: number }>>`
      SELECT latest.id, latest.revision FROM (
        SELECT DISTINCT ON (id) id, revision, "updatedAt"
        FROM "meli_commercial_entries"
        WHERE "storeId" = ${scope.storeId} AND "sellerId" = ${scope.sellerId} AND "appId" = ${scope.appId}
        ORDER BY id, revision DESC
      ) latest ORDER BY latest."updatedAt" DESC, latest.id ASC LIMIT 40`,
    tx.meliCommercialEntry.findMany({ where: { ...where, state: { in: activeStates } }, select: entryFields,
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 30 }),
    tx.meliCommercialEvent.findMany({ where, select: activityFields, take: 30, orderBy: [{ createdAt: "desc" }, { mutationId: "desc" }] }),
    tx.meliLifecycleOrder.findMany({ where: scope, take: 25, select: { externalId: true, status: true, externalDate: true },
      orderBy: [{ externalDate: "desc" }, { externalId: "desc" }] }),
  ])
  const recent = heads.length ? await tx.meliCommercialEntry.findMany({ where: { ...where, OR: heads }, select: entryFields,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }] }) : []
  return { categories, products, entries: [...new Map([...active, ...recent].map((entry) => [entry.id, entry])).values()], audit, orders }
}

export async function catalogContext(tx: Prisma.TransactionClient, scope: SyntheticScope, productId: string) {
  const [product, links] = await Promise.all([
    catalog(tx, scope.storeId, productId),
    tx.marketplaceListingLink.findMany({ where: { ...scopedLinkWhere(scope), produtoId: productId }, select: linkFields,
      orderBy: { id: "asc" }, take: 251 }),
  ])
  if (links.length > 250) throw new MeliFailure("commercial_catalog_limit")
  const entryIds = [
    fingerprint({ kind: "publication", identity: productId }),
    ...links.flatMap(({ id }) => ["price", "edition"].map((kind) => fingerprint({ kind, identity: id }))),
  ]
  const entries = await tx.meliCommercialEntry.findMany({ where: { ...keys(scope), id: { in: entryIds } },
    orderBy: [{ id: "asc" }, { revision: "desc" }], distinct: ["id"], select: entryFields })
  return { product, links, entries }
}

export async function history(tx: Prisma.TransactionClient, scope: SyntheticScope, id: string) {
  const where = keys(scope)
  const [versions, events] = await Promise.all([
    tx.meliCommercialEntry.findMany({ where: { ...where, id }, select: entryFields, take: 30, orderBy: { revision: "desc" } }),
    tx.meliCommercialEvent.findMany({ where: { ...where, entryId: id }, select: activityFields, take: 60, orderBy: [{ createdAt: "desc" }, { mutationId: "desc" }] }),
  ])
  if (!versions.length) throw new MeliFailure("commercial_missing")
  return { versions, events }
}

export async function quote(tx: Prisma.TransactionClient, scope: SyntheticScope, input: QuoteInput) {
  const product = await catalog(tx, scope.storeId, input.productId)
  if (product.incompatible || product.hasVariants !== Boolean(input.variantId)) throw new MeliFailure("variant_required")
  const variant = product.variants.find((item) => item.id === input.variantId)
  if (input.variantId && !variant) throw new MeliFailure("variant_invalid")
  const cost = variant ? variant.cost : product.cost
  if (!cost) throw new MeliFailure("commercial_cost_missing")
  return { ...estimateFixture(input, cost.amount), costSource: cost.source }
}

export async function draft(tx: Prisma.TransactionClient, scope: SyntheticScope, input: ListingInput) {
  const [product, target] = await Promise.all([
    catalog(tx, scope.storeId, input.productId),
    input.linkId ? link(tx, scope, input.linkId) : null,
  ])
  if (target && target.produtoId !== product.id) throw new MeliFailure("listing_not_found")
  return validateListing(input, product, target)
}

async function draftPrice(tx: Prisma.TransactionClient, scope: SyntheticScope, linkId: string, input: QuoteInput) {
  const [target, estimate] = await Promise.all([link(tx, scope, linkId), quote(tx, scope, input)])
  if (target.produtoId !== input.productId || target.varianteId !== input.variantId) throw new MeliFailure("listing_not_found")
  const listing = target.externalListing
  if (listing.userProductId || listing.familyId || listing.currency !== "BRL") throw new MeliFailure("commercial_target_unsupported")
  return { input, estimate, target: { id: linkId, channelItem: listing.externalItemId, channelVariant: listing.externalVariationId || null,
    baselinePrice: listing.price, version: listing.version }, mode: "shadow" as const }
}

async function latest(tx: Prisma.TransactionClient, scope: SyntheticScope, id: string) {
  return tx.meliCommercialEntry.findFirst({ where: { ...keys(scope), id }, orderBy: { revision: "desc" } })
}

function blocked(payload: Prisma.JsonValue) {
  if (!payload || Array.isArray(payload) || typeof payload !== "object") return true
  if (Array.isArray(payload.errors) && payload.errors.length) return true
  if (payload.estimate && payload.input) {
    const input = quoteInput.safeParse(payload.input)
    const estimate = payload.estimate as Partial<Awaited<ReturnType<typeof quote>>>
    return !input.success || typeof estimate.contribution !== "number" || estimate.contribution * 10_000 < input.data.price * input.data.minimumMargin
  }
  return false
}

async function freshPayload(tx: Prisma.TransactionClient, scope: SyntheticScope, kind: string, data: Prisma.JsonValue) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null
  try {
    if (kind === "price") {
      const input = quoteInput.safeParse(data.input)
      const target = data.target as { id?: unknown } | null
      return input.success && typeof target?.id === "string" ? await draftPrice(tx, scope, target.id, input.data) : null
    }
    const input = listingInput.safeParse(data.input)
    return input.success ? { input: input.data, ...await draft(tx, scope, input.data) } : null
  } catch (error) {
    if (error instanceof MeliFailure) return null
    throw error
  }
}

function result(event: { entryId: string; revision: number; state: string; diagnostic: string | null }) {
  return { id: event.entryId, revision: event.revision, state: event.state, diagnostic: event.diagnostic }
}

export async function mutate(scope: SyntheticScope, actor: string, command: Mutation, db: PrismaClient = prisma) {
  if (scope.source !== "synthetic" || scope.appId !== "99990001") throw new MeliFailure("not_configured")
  const where = keys(scope)
  const mutationKey = { ...where, mutationId: command.mutationId }
  const digest = fingerprint({ actor, command })
  return db.$transaction(async (tx) => {
    if (!isolatedLifecycleDatabase() && !await parityStockScope(tx, scope)) throw new MeliFailure("not_configured")
    const lock = "marketplace:mercado-livre:commercial:" + scope.storeId
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text AS lock`
    const previous = await tx.meliCommercialEvent.findUnique({ where: { meli_commercial_mutation: mutationKey } })
    if (previous) {
      if (previous.digest !== digest) throw new MeliFailure("commercial_conflict")
      return result(previous)
    }

    let entryId: string
    let revision: number
    let state: EntryState
    let diagnostic: string | null = null
    if (command.action === "propose_price" || command.action === "save_listing") {
      const isPrice = command.action === "propose_price"
      const kind: EntryKind = isPrice ? "price" : command.draft.linkId ? "edition" : "publication"
      const identity = isPrice ? command.linkId : command.draft.linkId ?? command.draft.productId
      entryId = fingerprint({ kind, identity })
      const current = await latest(tx, scope, entryId)
      if ((current?.revision ?? 0) !== command.version || (current && activeStates.includes(current.state))) throw new MeliFailure("commercial_conflict")
      const payload = isPrice ? await draftPrice(tx, scope, command.linkId, command.quote) :
        { input: command.draft, ...await draft(tx, scope, command.draft) }
      if (await tx.meliCommercialEntry.count({ where, take: 2_000 }) >= 2_000) throw new MeliFailure("commercial_revision_limit")
      revision = command.version + 1
      state = "draft"
      await tx.meliCommercialEntry.create({ data: { ...where, id: entryId, revision, kind, state, payload, createdBy: actor } })
    } else {
      entryId = command.id
      revision = command.version
      const current = await latest(tx, scope, entryId)
      if (!current) throw new MeliFailure("commercial_missing")
      if (current.revision !== revision) throw new MeliFailure("commercial_conflict")
      if (command.action === "reconcile") {
        if (current.state !== command.expectedState) throw new MeliFailure("commercial_conflict")
      } else if (current.state !== "draft") {
        throw new MeliFailure("commercial_conflict")
      }
      if (command.action === "reject") {
        state = "rejected"
      } else {
        if (blocked(current.payload)) throw new MeliFailure("commercial_validation")
        const fresh = await freshPayload(tx, scope, current.kind, current.payload)
        if (!fresh || !current.payload || typeof current.payload !== "object" ||
          !sameSnapshot(fresh, current.payload)) {
          state = "needs_review"
          diagnostic = "snapshot_changed"
        } else if (command.action === "approve") {
          state = "queued"
        } else if (current.state === "queued") {
          // Checkpoint persistido. Uma interrupção entre etapas retoma desta revisão exata.
          state = "checkpoint"
          diagnostic = current.kind === "price" ? "quote_validated" : "listing_validated"
        } else {
          state = "simulated"
          diagnostic = current.kind === "price" ? "price_shadow_complete" : "description_shadow_complete"
        }
      }
      await tx.meliCommercialEntry.update({ where: { meli_commercial_revision: { ...where, id: entryId, revision } }, data: { state } })
    }
    return result(await tx.meliCommercialEvent.create({
      data: { ...mutationKey, entryId, revision, actor, action: command.action, digest, state, diagnostic },
    }))
  }, { isolationLevel: "ReadCommitted" })
}

// JSONB reordena chaves. A comparação preserva arrays e compara objetos por campos ordenados.
function sameSnapshot(left: object, right: object) {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) :
    value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, canonical(entry)])) : value
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
}
