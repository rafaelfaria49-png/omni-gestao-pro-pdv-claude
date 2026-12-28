import "server-only"
import type { Prisma } from "@/generated/prisma"
import { isSerializedDeviceProduct } from "@/lib/aparelhos/serialized-product"
import { productVariantIssue } from "@/lib/vestuario/guard-contract"
import { MeliFailure } from "../errors"
import type { ReadContext } from "./contracts"
import { fingerprint } from "./orders"
import { authorizedDeposits, eligibleStock, hasStockDrift, lockStockProducts } from "./stock"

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

export async function calculateShadow(tx: Prisma.TransactionClient, scope: ReadContext) {
  const { deposits, policy } = await authorizedDeposits(tx, scope)
  if (policy?.paused) return "shadow_paused"
  const links = await tx.marketplaceListingLink.findMany({
    where: {
      storeId: scope.storeId,
      externalListing: { sellerId: scope.sellerId, provider: "MERCADO_LIVRE", syncState: "active" },
    },
    orderBy: { id: "asc" },
    select: {
      id: true, produtoId: true, varianteId: true,
      externalListing: {
        select: { id: true, externalItemId: true, externalVariationId: true, status: true, userProductId: true, availableQuantity: true, version: true, lastSeenAt: true },
      },
    },
    take: 1001,
  })
  if (links.length > 1000) throw new MeliFailure("lifecycle_shadow_limit")
  if (scope.source !== "synthetic") return "activation_blocked"
  await lockStockProducts(tx, scope.storeId, links.map((link) => link.produtoId))
  const byProduct = new Map<string, typeof links>()
  const byUserProduct = new Map<string, Set<string>>()
  const channelKey = (listing: (typeof links)[number]["externalListing"]) => listing.userProductId
    ? `user-product:${listing.userProductId}` : `item:${listing.externalItemId}:${listing.externalVariationId}`
  for (const link of links) {
    const key = JSON.stringify([link.produtoId, link.varianteId])
    const group = byProduct.get(key) ?? []
    group.push(link)
    byProduct.set(key, group)
    const userProduct = link.externalListing.userProductId
    if (!userProduct) continue
    const owners = byUserProduct.get(userProduct) ?? new Set()
    owners.add(key)
    byUserProduct.set(userProduct, owners)
  }

  const safetyMargin = policy?.safetyMargin ?? 0
  const currentKeys = new Set<string>()
  const data: Prisma.MeliLifecycleProposalCreateManyInput[] = []
  for (const group of byProduct.values()) {
    const { produtoId, varianteId } = group[0]
    const rows = await eligibleStock(tx, scope.storeId, produtoId, deposits)
    const physical = rows.reduce((total, row) => total + row.physical, 0)
    const reserved = rows.reduce((total, row) => total + row.reserved, 0)
    const product = await tx.produto.findFirst({
      where: { id: produtoId, storeId: scope.storeId }, select: { stock: true, active: true, metadata: true, vestuarioGrade: { select: { id: true } } },
    })
    const variantBlocked = Boolean(varianteId || product?.vestuarioGrade || productVariantIssue(product?.metadata))
    const drift = product?.active && !variantBlocked && await hasStockDrift(tx, scope.storeId, produtoId, product.stock)
    const available = Math.max(0, Math.min(physical, product?.stock ?? 0) - reserved - safetyMargin)
    const candidates = group.filter(({ externalListing: listing }) =>
      listing.status === "active" && (!listing.userProductId || byUserProduct.get(listing.userProductId)?.size === 1))
    const shares = shareQuantity(available, candidates.map(({ externalListing }) => channelKey(externalListing)))
    for (const link of group) {
      const listing = link.externalListing
      const targetKey = `${listing.externalItemId}:${listing.externalVariationId}`
      currentKeys.add(targetKey)
      const key = channelKey(listing)
      // O orçamento de um User Product é mostrado uma única vez. Seus anúncios compartilham a mesma disponibilidade.
      const primary = candidates.find(({ externalListing }) => channelKey(externalListing) === key)?.id === link.id
      const conflict = Boolean(listing.userProductId && byUserProduct.get(listing.userProductId)?.size !== 1)
      const blocked = variantBlocked ? "variant_stock_blocked" : conflict ? "conflicting_user_product" :
        !product?.active ? "inactive_product" : isSerializedDeviceProduct(product.metadata) ? "serialized_stock_blocked" :
        drift ? "stock_drift_review" : !deposits.length ? "no_deposits" : null
      const quantity = blocked || !primary ? null : shares.get(key) ?? null
      const externalQty = listing.availableQuantity
      const state = blocked ?? (listing.status !== "active" ? "listing_paused" :
        listing.userProductId && !primary ? "shared_user_product" :
        listing.userProductId ? "user_product_contract_pending" :
        externalQty === null ? "external_quantity_missing" : quantity === externalQty ? "matched" : "different")
      const details = {
        productId: produtoId, variantId: varianteId, version: listing.version, deposits: rows,
                physical, reserved, safetyMargin, sharedTarget: key, contract: futureQuantityContract(listing, quantity),
        externalSnapshotAt: listing.lastSeenAt.toISOString(),
      }
      data.push({ ...scope, targetKey, quantity, externalQty, state, details, inputDigest: fingerprint({ quantity, externalQty, state, details }) })
    }
  }
  // Compare com a última proposta. A→B→A precisa deixar A corrente, preservando toda a trilha.
  const latest = await tx.meliLifecycleProposal.findMany({
    where: scope, orderBy: [{ targetKey: "asc" }, { createdAt: "desc" }, { id: "desc" }], distinct: ["targetKey"],
    select: { targetKey: true, inputDigest: true, state: true, id: true },
  })
  const previous = new Map(latest.map((row) => [row.targetKey, row]))
  const changes = data.filter((entry) => previous.get(entry.targetKey)?.inputDigest.split(":")[0] !== entry.inputDigest)
  for (const row of latest) {
    if (currentKeys.has(row.targetKey) || row.state === "unlinked") continue
    changes.push({
      ...scope, targetKey: row.targetKey, quantity: null, externalQty: null, state: "unlinked", details: {},
      inputDigest: fingerprint({ state: "unlinked" }),
    })
  }
  if (changes.length) await tx.meliLifecycleProposal.createMany({
    data: changes.map((entry) => ({
      ...entry, inputDigest: `${entry.inputDigest}:${previous.get(entry.targetKey)?.id ?? "initial"}`,
    })),
    skipDuplicates: true,
  })
  return undefined
}
