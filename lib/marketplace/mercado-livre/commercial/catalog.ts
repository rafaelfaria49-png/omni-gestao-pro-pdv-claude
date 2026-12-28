import "server-only"
import type { Prisma } from "@/generated/prisma"
import { productVariantIssue } from "@/lib/vestuario/guard-contract"
import { MeliFailure } from "../errors"
import { normalizeGtin } from "../import-core"
import type { SyntheticScope } from "./contracts"
import { catalogCost } from "./pricing"

const productFields = {
  id: true, name: true, sku: true, barcode: true, brand: true, price: true, precoCusto: true, metadata: true,
  media: { where: { type: "image" }, select: { id: true, storeId: true, url: true }, orderBy: [{ isPrimary: "desc" }, { id: "asc" }], take: 24 },
  identificadores: { where: { ativo: true, tipo: "GTIN" }, select: { storeId: true, varianteId: true, valor: true }, orderBy: { id: "asc" }, take: 250 },
  vestuarioGrade: {
    select: { variantes: { where: { ativo: true, cor: { ativo: true }, tamanho: { ativo: true } }, take: 51, orderBy: { id: "asc" }, select: {
      id: true, sku: true, precoCentavos: true, custoMicros: true, cor: { select: { nome: true } }, tamanho: { select: { rotulo: true } },
    } } },
  },
} as const satisfies Prisma.ProdutoSelect

function httpsImage(url: string) {
  if (url.length > 1_024) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.hash && !parsed.search && parsed.port === "" &&
      !/^\[|^[\d.]+$|^(?:localhost|[^.]+)$|\.(?:local|internal|localhost)$/i.test(parsed.hostname)
  } catch {
    return false
  }
}

export async function catalog(tx: Prisma.TransactionClient, storeId: string, productId: string) {
  const product = await tx.produto.findFirst({ where: { storeId, id: productId, active: true }, select: productFields })
  if (!product) throw new MeliFailure("product_not_found")
  const gtin = (variantId: string | null) => product.identificadores.filter((row) => row.storeId === storeId && row.varianteId === variantId)
    .map((row) => normalizeGtin(row.valor)).find((value) => value !== null) ?? null
  return {
    id: product.id, name: product.name, brand: product.brand, sku: product.sku, price: product.price,
    gtin: gtin(null) ?? normalizeGtin(product.barcode),
    hasVariants: Boolean(product.vestuarioGrade), incompatible: Boolean(productVariantIssue(product.metadata) && !product.vestuarioGrade),
    cost: catalogCost(product.precoCusto, null),
    variants: (product.vestuarioGrade?.variantes ?? []).map((variant) => ({
      id: variant.id, sku: variant.sku, gtin: gtin(variant.id), price: variant.precoCentavos,
      color: variant.cor.nome, size: variant.tamanho.rotulo, cost: catalogCost(product.precoCusto, variant),
    })),
    images: product.media.filter((row) => row.storeId === storeId && httpsImage(row.url)).map(({ id, url }) => ({ id, url })),
  }
}

export type CatalogItem = Awaited<ReturnType<typeof catalog>>

export function scopedLinkWhere(scope: SyntheticScope): Prisma.MarketplaceListingLinkWhereInput {
  return {
    storeId: scope.storeId,
    externalListing: { storeId: scope.storeId, sellerId: scope.sellerId, provider: "MERCADO_LIVRE", syncState: "active" },
    produto: { active: true },
  }
}

export const linkFields = {
  id: true, produtoId: true, varianteId: true,
  externalListing: { select: {
    externalItemId: true, externalVariationId: true, title: true, price: true, currency: true,
    categoryId: true, version: true, userProductId: true, familyId: true, status: true,
  } },
} as const satisfies Prisma.MarketplaceListingLinkSelect

export type CommercialLink = Prisma.MarketplaceListingLinkGetPayload<{ select: typeof linkFields }>

export async function link(tx: Prisma.TransactionClient, scope: SyntheticScope, id: string) {
  const row = await tx.marketplaceListingLink.findFirst({ where: { ...scopedLinkWhere(scope), id }, select: linkFields })
  if (!row) throw new MeliFailure("listing_not_found")
  return row
}
