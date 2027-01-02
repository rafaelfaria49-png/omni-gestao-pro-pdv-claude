import "server-only"
import type { Prisma } from "@/generated/prisma"
import type { AtomicScope } from "@/lib/estoque/position/atomic-stock"
import type { ReadContext } from "./contracts"
import { fingerprint } from "./orders"
import { bindingEligibility, readCanonicalAvailability, readPhysicalBindings, splitPhysicalQuantity } from "./physical-binding"
import { parityStockScope } from "./runtime"
import { legacyStockDebt, stockReconciliationPending } from "./stock"

export function shareQuantity(available: number, targets: string[]) {
  const keys = [...new Set(targets)].sort()
  const share = Math.floor(available / keys.length)
  const remainder = available % keys.length
  return new Map(keys.map((key, index) => [key, share + Number(index < remainder)]))
}

/** Representação de proposta. O worker persiste esta decisão e nunca dispõe de transporte de escrita. */
export function futureQuantityContract(listing: { externalItemId: string; externalVariationId: string; userProductId: string | null }, quantity: number | null) {
  if (quantity === null) return null
  if (listing.userProductId) return { type: "user_product", id: listing.userProductId, needsLocationContract: true }
  return {
    type: "item", id: listing.externalItemId, variationId: listing.externalVariationId || null, available_quantity: quantity,
  }
}

type Change = Prisma.MeliLifecycleProposalCreateManyInput
const zero = BigInt(0)
const limit = BigInt(2_147_483_647)

export async function calculateShadow(tx: Prisma.TransactionClient, scope: ReadContext, opened?: AtomicScope) {
  const core = opened ?? await parityStockScope(tx, scope)
  if (!core) return "activation_blocked"
  await projectMappedAccounts(core, scope)
  return undefined
}

async function projectShadow(core: AtomicScope, scope: ReadContext) {
  const { tx } = core
  const mappings = await readPhysicalBindings(core)
  if (mappings.length > 1000) return "binding_limit_review"
  const policies = await tx.meliLifecyclePolicy.findMany({ where: { storeId: scope.storeId, source: "synthetic" } })
  const rows = await readCanonicalAvailability(core, mappings)
  const debts = new Set<string>()
  const pendingReconciliation = new Set<string>()
  for (const productId of new Set(mappings.map((mapping) => mapping.productId))) {
    if (await legacyStockDebt(tx, scope.storeId, productId)) debts.add(productId)
    if (await stockReconciliationPending(tx, scope.storeId, productId)) pendingReconciliation.add(productId)
  }
  const groups = new Map<string, typeof mappings>()
  const eligible = new Map<string, typeof mappings>()
  const stateByBinding = new Map<(typeof mappings)[number], string | null>()
  const listingKey = (row: (typeof mappings)[number]) => JSON.stringify([row.sellerId, row.appId, row.listingId])
  for (const mapping of mappings) {
    const policy = policies.find((record) => record.sellerId === mapping.sellerId && record.appId === mapping.appId)
    const row = rows.get(mapping.positionId)
    const blocked = bindingEligibility(mapping, row) ?? (debts.has(mapping.productId) ? "legacy_stock_reconciliation" :
      pendingReconciliation.has(mapping.productId) ? "stock_reconciliation_pending" :
      policy?.paused ? "shadow_paused" : policy?.safetyMargin ? "legacy_margin_review" :
      row && (policy ? !policy.depositoIds.includes(row.position.warehouseId) : !row.position.warehouse.principal) ? "warehouse_binding_review" : null)
    stateByBinding.set(mapping, blocked)
    const key = listingKey(mapping)
    const listing = groups.get(key) ?? []
    listing.push(mapping)
    groups.set(key, listing)
  }
  // One budget for each position across all mapped sellers, applications and listings in this store.
  for (const group of groups.values()) {
    if (new Set(group.map((part) => part.unitsPerPack)).size > 1) {
      for (const mapping of group) stateByBinding.set(mapping, "pack_measure_conflict")
    }
    if (group.some((mapping) => stateByBinding.get(mapping))) continue
    for (const mapping of group) {
      const bucket = eligible.get(mapping.positionId) ?? []
      bucket.push(mapping)
      eligible.set(mapping.positionId, bucket)
    }
  }
  const data: Change[] = []
  for (const group of groups.values()) {
    const first = group[0]
    if (first.sellerId !== scope.sellerId || first.appId !== scope.appId) continue
    const { listing, unitsPerPack } = first
    const allocation = group.map((binding) => {
      const position = rows.get(binding.positionId)
      const sharing = eligible.get(binding.positionId) ?? []
      const index = sharing.indexOf(binding)
      const proposedBase = index < 0 || !position ? zero : splitPhysicalQuantity(position.availableBase, sharing.length, index)
      return {
        positionId: binding.positionId, productId: binding.productId, warehouseId: position?.position.warehouseId ?? null,
        variantId: position?.position.variantId ?? null, unit: position?.position.unit ?? null, revision: position?.revision ?? null,
        physicalBase: position?.physicalBase.toString() ?? null, reservedBase: position?.reservedBase.toString() ?? null,
        marginBase: position?.marginBase.toString() ?? null, availableBase: position?.availableBase.toString() ?? null,
        proposedBase: proposedBase.toString(), proposedPacks: proposedBase / unitsPerPack,
      }
    })
    const proposed = allocation.reduce((sum, row) => sum + row.proposedPacks, zero)
    const blocked = group.map((mapping) => stateByBinding.get(mapping)).find(Boolean) ?? (proposed > limit ? "quantity_limit_review" : null)
    const quantity = blocked ? null : Number(proposed)
    const externalQty = listing.availableQuantity
    const state = blocked ?? (externalQty === null ? "external_quantity_missing" : quantity === externalQty ? "matched" : "different")
    const details = {
      effectiveCommercialQuantity: 0, unitPerPackBase: unitsPerPack.toString(),
      positions: allocation.map(({ proposedPacks: _proposedPacks, ...row }) => row),
      externalSnapshotAt: listing.lastSeenAt.toISOString(), snapshotVersion: listing.version,
      contract: futureQuantityContract(listing, quantity),
    }
    data.push({ ...scope, targetKey: listing.externalItemId + ":" + listing.externalVariationId,
      quantity, externalQty, state, details, inputDigest: fingerprint({ quantity, externalQty, state, details }) })
  }
  const mappedIds = mappings.filter((mapping) => mapping.sellerId === scope.sellerId && mapping.appId === scope.appId)
    .map((mapping) => mapping.listingId)
  const unmapped = await tx.marketplaceExternalListing.findMany({
    where: { storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE", syncState: "active",
      link: { isNot: null }, id: { notIn: mappedIds } },
    select: { externalItemId: true, externalVariationId: true, availableQuantity: true, version: true, lastSeenAt: true },
    orderBy: { id: "asc" }, take: 1001,
  })
  if (unmapped.length > 1000) return "binding_limit_review"
  for (const item of unmapped) {
    const state = "physical_binding_review"
    const details = { effectiveCommercialQuantity: 0, snapshotVersion: item.version, externalSnapshotAt: item.lastSeenAt.toISOString() }
    data.push({ ...scope, targetKey: item.externalItemId + ":" + item.externalVariationId, quantity: null,
      externalQty: item.availableQuantity, state, details, inputDigest: fingerprint({ state, details, externalQty: item.availableQuantity }) })
  }
  await persistShadow(tx, scope, data)
  return undefined
}

async function persistShadow(tx: Prisma.TransactionClient, scope: ReadContext, data: Change[]) {
  const latest = await tx.meliLifecycleProposal.findMany({
    where: scope, orderBy: [{ targetKey: "asc" }, { createdAt: "desc" }, { id: "desc" }], distinct: ["targetKey"],
    select: { targetKey: true, inputDigest: true, state: true, id: true },
  })
  const previous = new Map(latest.map((row) => [row.targetKey, row]))
  const keys = new Set(data.map((entry) => entry.targetKey))
  for (const row of latest) {
    if (keys.has(row.targetKey) || row.state === "unlinked") continue
    data.push({ ...scope, targetKey: row.targetKey, quantity: null, externalQty: null, state: "unlinked", details: {},
      inputDigest: fingerprint({ state: "unlinked" }) })
  }
  for (const entry of data) {
    const before = previous.get(entry.targetKey)
    if (before?.inputDigest.split(":")[0] === entry.inputDigest) continue
    await tx.meliLifecycleProposal.create({ data: { ...entry, inputDigest: entry.inputDigest + ":" + (before?.id ?? "initial") } })
  }
}

async function projectAndCheckpoint(core: AtomicScope, scope: ReadContext) {
  const problem = await projectShadow(core, scope)
  if (problem) return problem
  const { sellerId, appId } = scope
  const latest = await core.tx.meliLifecycleProposal.findMany({
    where: scope, orderBy: [{ targetKey: "asc" }, { createdAt: "desc" }, { id: "desc" }], distinct: ["targetKey"],
    select: { targetKey: true, inputDigest: true, quantity: true, details: true },
  })
  for (const proposal of latest) {
    const key = { sellerId, appId, storeId: core.storeId, targetKey: proposal.targetKey }
    const where = { meli_shadow_checkpoint_key: key }
    const current = await core.tx.meliShadowCheckpoint.findUnique({ where })
    const digest = proposal.inputDigest.split(":")[0]
    const checkpoint = proposal.details && typeof proposal.details === "object" && !Array.isArray(proposal.details)
      ? { ...proposal.details, digest } : { digest }
    if (current?.revisions && typeof current.revisions === "object" && !Array.isArray(current.revisions) &&
      current.revisions.digest === digest) continue
    await core.tx.meliShadowCheckpoint.upsert({
      where, create: { ...key, sequence: 1, quantity: proposal.quantity, revisions: checkpoint },
      update: { sequence: { increment: 1 }, quantity: proposal.quantity, revisions: checkpoint, acceptedAt: new Date() },
    })
  }
  return undefined
}

export async function projectMappedAccounts(core: AtomicScope, requested?: ReadContext) {
  const accounts = await core.tx.meliStockPositionBinding.findMany({
    where: { storeId: core.storeId }, distinct: ["sellerId", "appId"],
    select: { sellerId: true, appId: true }, take: 1001,
  })
  if (accounts.length > 1000) throw new Error("shadow_account_limit")
  if (requested && !accounts.some((account) => account.appId === requested.appId && account.sellerId === requested.sellerId)) {
    accounts.push({ appId: requested.appId, sellerId: requested.sellerId })
  }
  for (const account of accounts) {
    const problem = await projectAndCheckpoint(core, { ...account, storeId: core.storeId, source: "synthetic" })
    if (problem) throw new Error(problem)
  }
}
