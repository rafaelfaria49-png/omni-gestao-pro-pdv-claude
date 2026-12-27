import type { MarketplaceReadListing } from "../read-only-types"

/** Linha local por anúncio sem variações ou por variação de anúncio clássico. */
export type ExternalListingRow = {
  externalItemId: string
  externalVariationId: string
  title: string
  status: string
  price: number | null
  currency: string | null
  availableQuantity: number | null
  sku: string | null
  sellerCustomField: string | null
  gtin: string | null
  color: string | null
  size: string | null
  categoryId: string | null
  userProductId: string | null
  familyId: string | null
  imageUrl: string | null
}

export const COMPARED_FIELDS = [
  "title", "status", "price", "currency", "availableQuantity", "sku", "sellerCustomField", "gtin",
  "color", "size", "categoryId", "userProductId", "familyId", "imageUrl",
] as const satisfies readonly (keyof ExternalListingRow)[]

function text(value: string | null | undefined, max: number) {
  const trimmed = value?.replace(/\s+/g, " ").trim()
  return trimmed ? trimmed.slice(0, max) : null
}

/** SKU comparável: espaços colapsados e caixa alta. Vazio ou longo demais não sugere vínculo. */
export function normalizeSku(value: string | null | undefined): string | null {
  const sku = text(value, 200)?.toUpperCase()
  return sku && sku.length <= 120 ? sku : null
}

/** GTIN-8/12/13/14 com dígito verificador GS1 válido. Outros formatos não sugerem vínculo. */
export function normalizeGtin(value: string | null | undefined): string | null {
  const digits = value?.replace(/[\s-]/g, "")
  if (!digits || !/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length) || /^0+$/.test(digits)) return null
  const body = digits.slice(0, -1)
  let sum = 0
  for (let index = 0; index < body.length; index++) {
    const digit = Number(body[body.length - 1 - index])
    sum += index % 2 === 0 ? digit * 3 : digit
  }
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1)) ? digits.padStart(14, "0") : null
}

/** O canal junta no mesmo campo, com vírgula, os vários GTINs do anúncio (ex.: unidade e caixa). */
function listingGtins(value: string | null | undefined): string[] {
  return Array.from(new Set((value ?? "").split(",").flatMap((code) => normalizeGtin(code) ?? [])))
}

/** Grafias equivalentes de cada GTIN do anúncio (zeros à esquerda) para consultar códigos gravados como texto. */
export function gtinForms(value: string | null | undefined): string[] {
  return listingGtins(value).flatMap((gtin) => {
    const stripped = gtin.replace(/^0+/, "")
    return [8, 12, 13, 14].filter((length) => stripped.length <= length).map((length) => stripped.padStart(length, "0"))
  })
}

/** O código de barras do produto é um dos GTINs do anúncio. */
export function sharesGtin(listing: string | null, barcode: string | null): boolean {
  const code = normalizeGtin(barcode)
  return code !== null && listingGtins(listing).includes(code)
}

export function flattenListing(listing: MarketplaceReadListing): ExternalListingRow[] {
  const base = {
    externalItemId: listing.id,
    status: text(listing.status, 60) ?? "unknown",
    currency: listing.currency,
    categoryId: text(listing.categoryId, 60),
    userProductId: text(listing.userProductId, 60),
    familyId: text(listing.familyId, 60),
  }
  const title = text(listing.title, 300) ?? listing.id
  if (!listing.variations.length) {
    return [{
      ...base, externalVariationId: "", title, price: listing.price, availableQuantity: listing.availableQuantity,
      sku: text(listing.sku, 200), sellerCustomField: text(listing.sellerCustomField, 200), gtin: text(listing.gtin, 500),
      color: text(listing.color, 120), size: text(listing.size, 120), imageUrl: listing.images[0] ?? null,
    }]
  }
  // Cada variação usa os próprios códigos; só o GTIN do anúncio-pai serve, e apenas à variação única.
  const inheritedGtin = listing.variations.length === 1 ? listing.gtin : null
  return listing.variations.map((variation) => {
    const label = [variation.color, variation.size].filter(Boolean).join(" · ")
    return {
      ...base, externalVariationId: variation.id, title: text(label ? `${title} · ${label}` : title, 300) ?? title,
      price: variation.price ?? listing.price, availableQuantity: variation.availableQuantity,
      sku: text(variation.sku, 200), sellerCustomField: text(variation.sellerCustomField, 200), gtin: text(variation.gtin ?? inheritedGtin, 500),
      color: text(variation.color, 120), size: text(variation.size, 120),
      imageUrl: variation.images[0] ?? listing.images[0] ?? null,
    }
  })
}

export function rowChanged(previous: Pick<ExternalListingRow, (typeof COMPARED_FIELDS)[number]>, next: ExternalListingRow) {
  return COMPARED_FIELDS.some((field) => previous[field] !== next[field])
}

export type MatchSource = "sku" | "gtin"

export type LinkCandidate = {
  produtoId: string
  varianteId: string | null
  produtoNome: string
  varianteLabel: string | null
  /** Produto com grade exige escolher a variante antes de confirmar. */
  requiresVariant: boolean
  matchedBy: MatchSource[]
}

export type SuggestionState = "linked" | "suggested" | "ambiguous" | "no_match"

export function classifySuggestions(linked: boolean, candidates: LinkCandidate[]): SuggestionState {
  if (linked) return "linked"
  if (!candidates.length) return "no_match"
  return candidates.length === 1 && !candidates[0].requiresVariant ? "suggested" : "ambiguous"
}

/** Junta candidatos do mesmo alvo vindos de SKU e GTIN. */
export function mergeCandidates(candidates: LinkCandidate[]): LinkCandidate[] {
  const merged = new Map<string, LinkCandidate>()
  for (const candidate of candidates) {
    const key = `${candidate.produtoId}:${candidate.varianteId ?? ""}`
    const existing = merged.get(key)
    if (existing) existing.matchedBy = Array.from(new Set([...existing.matchedBy, ...candidate.matchedBy])).sort() as MatchSource[]
    else merged.set(key, { ...candidate, matchedBy: [...candidate.matchedBy] })
  }
  return Array.from(merged.values()).sort((a, b) =>
    a.produtoNome.localeCompare(b.produtoNome, "pt-BR") || (a.varianteLabel ?? "").localeCompare(b.varianteLabel ?? "", "pt-BR"))
}

/** Origem registrada no vínculo: calculada no servidor, nunca aceita do cliente. */
export function matchedByFor(
  row: { sku: string | null; gtin: string | null },
  target: { skus: (string | null)[]; gtins: (string | null)[] },
): "sku" | "gtin" | "manual" {
  const sku = normalizeSku(row.sku)
  if (sku && target.skus.some((value) => normalizeSku(value) === sku)) return "sku"
  if (target.gtins.some((value) => sharesGtin(row.gtin, value))) return "gtin"
  return "manual"
}
