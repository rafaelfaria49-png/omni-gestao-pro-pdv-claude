import "server-only"
import { AtomicStockError, atomicAvailability, type AtomicScope } from "@/lib/estoque/position/atomic-stock"
import { quantityLimit } from "@/lib/estoque/position/contracts"
import { MeliFailure } from "../errors"
import type { ReadContext } from "./contracts"
import { parityStockScope } from "./runtime"

const zero = BigInt(0)
const one = BigInt(1)

export type CanonicalPosition = Awaited<ReturnType<typeof atomicAvailability>>[number]
type BindingIdentity = { listingId: string; positionId: string; unitsPerPack: bigint; evidenceRef: string }
type Tx = AtomicScope["tx"]

/** A matrícula exige o vínculo M02 confirmado e uma posição explícita e comprovada. */
export async function bindPhysicalListing(tx: Tx, scope: ReadContext, input: BindingIdentity) {
  const core = await parityStockScope(tx, scope)
  if (!core || input.unitsPerPack < one || input.unitsPerPack > quantityLimit || !input.evidenceRef.trim()) {
    throw new MeliFailure("invalid_request")
  }
  const listing = await tx.marketplaceExternalListing.findFirst({
    where: { id: input.listingId, storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE", syncState: "active" },
    include: { link: true },
  })
  if (!listing?.link) throw new MeliFailure("invalid_request")
  const position = (await atomicAvailability(core, listing.link.produtoId)).find((row) => row.positionId === input.positionId)
  if (!position?.eligible || position.position.variantId !== listing.link.varianteId ||
    (position.position.unit === "UNIT" && input.unitsPerPack !== one)) throw new MeliFailure("invalid_request")
  const { source: _source, ...account } = scope
  const key = { ...account, listingId: listing.id, positionId: position.positionId }
  const data = {
    ...key, productId: listing.link.produtoId, linkId: listing.link.id, sku: listing.sku, gtin: listing.gtin,
    userProductId: listing.userProductId, unitsPerPack: input.unitsPerPack, evidenceRef: input.evidenceRef,
  }
  const record = await tx.meliStockPositionBinding.findUnique({ where: { meli_stock_position_binding_key: key } })
  if (record) {
    if (record.linkId === data.linkId && record.sku === data.sku && record.gtin === data.gtin &&
      record.userProductId === data.userProductId && record.unitsPerPack === data.unitsPerPack &&
      record.evidenceRef === data.evidenceRef) return record
    throw new MeliFailure("invalid_request")
  }
  return tx.meliStockPositionBinding.create({ data })
}

export async function readPhysicalBindings(core: AtomicScope) {
  return core.tx.meliStockPositionBinding.findMany({
    where: { storeId: core.storeId },
    include: { listing: { include: { link: true } } },
    orderBy: [{ sellerId: "asc" }, { appId: "asc" }, { listingId: "asc" }, { positionId: "asc" }],
    take: 1001,
  })
}

export type PhysicalBinding = Awaited<ReturnType<typeof readPhysicalBindings>>[number]

export function bindingEligibility(binding: PhysicalBinding, row: CanonicalPosition | undefined) {
  const { listing } = binding
  if (listing.sellerId !== binding.sellerId || listing.provider !== "MERCADO_LIVRE" || listing.syncState !== "active" ||
    listing.link?.id !== binding.linkId || listing.link.produtoId !== binding.productId ||
    listing.sku !== binding.sku || listing.gtin !== binding.gtin || listing.userProductId !== binding.userProductId) return "binding_review"
  // A API pode agrupar aliases User Products em localizações cujo contrato ainda exige homologação.
  if (binding.userProductId) return "user_product_contract_pending"
  if (!row?.eligible || row.position.variantId !== listing.link.varianteId) return "physical_position_unproven"
  if (row.position.kind === "SERIALIZED") return "serialized_custody_pending"
  if (listing.status !== "active") return "listing_paused"
  return null
}

export async function readCanonicalAvailability(core: AtomicScope, bindings: { productId: string }[]) {
  const rows = new Map<string, CanonicalPosition>()
  for (const productId of new Set(bindings.map((binding) => binding.productId))) {
    try {
      for (const row of await atomicAvailability(core, productId)) rows.set(row.positionId, row)
    } catch (error) {
      if (!(error instanceof AtomicStockError) || error.reason !== "ATOMIC_POSITION_UNPROVEN") throw error
    }
  }
  return rows
}

export function splitPhysicalQuantity(available: bigint, targetCount: number, index: number) {
  if (targetCount < 1) return zero
  const count = BigInt(targetCount)
  return available / count + (BigInt(index) < available % count ? one : zero)
}
