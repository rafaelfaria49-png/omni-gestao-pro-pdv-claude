import type { CatalogItem, CommercialLink } from "./catalog"
import type { ListingInput } from "./contracts"
import { fixtureVersion } from "./pricing"

export const categories = {
  QA_VESTUARIO: { label: "Vestuário (fixture)", titleMax: 60, maxPictures: 8, requiresGtin: false, allowsVariants: true },
  QA_ACESSORIOS: { label: "Acessórios (fixture)", titleMax: 60, maxPictures: 6, requiresGtin: true, allowsVariants: false },
}

export function validateListing(input: ListingInput, product: CatalogItem, target: CommercialLink | null) {
  const rule = categories[input.category]
  const errors: string[] = []
  const fail = (condition: boolean, message: string) => { if (condition) errors.push(message) }
  const variants = product.variants.filter((variant) => input.variantIds.includes(variant.id))
  const images = product.images.filter((image) => input.imageIds.includes(image.id))
  const sku = product.hasVariants ? null : product.sku
  const gtin = product.hasVariants ? null : product.gtin
  fail(input.title.length < 5 || [...input.title].length > rule.titleMax, "Informe um título com 5 a 60 caracteres.")
  fail(!input.description || /<\/?[a-z][^>]*>/i.test(input.description), "Informe a descrição em texto simples.")
  fail(target !== null && input.title !== target.externalListing.title, "Preserve o título importado até confirmar se o anúncio teve vendas.")
  fail(input.condition === "used" && input.category === "QA_VESTUARIO" && input.quantity > 1, "Informe até uma unidade para vestuário usado.")
  fail(input.price <= 0, "Informe um preço em reais maior que zero.")
  fail(!input.brand, "Preencha o atributo obrigatório Marca.")
  fail(!input.model, "Preencha o atributo obrigatório Modelo.")
  fail(images.length < 1 || images.length > rule.maxPictures || images.length !== input.imageIds.length, "Selecione imagens HTTPS do produto dentro do limite da categoria.")
  fail(product.incompatible || (product.hasVariants && !rule.allowsVariants), "A categoria ou a configuração do catálogo não suporta esta grade.")
  fail(product.hasVariants && !variants.length, "Selecione as variantes do catálogo incluídas no rascunho.")
  fail(variants.length !== input.variantIds.length, "Há variantes duplicadas, inativas ou de outro produto.")
  fail(product.variants.length > 50, "A grade excede 50 variantes neste laboratório.")
  fail(product.hasVariants ? variants.some((variant) => !variant.sku) : !sku, "Cada item proposto precisa de SKU no catálogo.")
  fail(rule.requiresGtin && (product.hasVariants ? variants.some((variant) => !variant.gtin) : !gtin), "A categoria simulada exige GTIN válido no catálogo.")
  fail(Boolean(target && (target.produtoId !== product.id || (target.varianteId
    ? variants.length !== 1 || variants[0]?.id !== target.varianteId
    : variants.length > 0))), "O anúncio vinculado não corresponde ao produto ou à variante selecionada.")
  fail(Boolean(target?.externalListing.userProductId || target?.externalListing.familyId), "Edição de User Products e famílias exige contrato próprio.")
  const attributes = [
    { id: "BRAND", value_name: input.brand },
    { id: "MODEL", value_name: input.model },
    ...(sku ? [{ id: "SELLER_SKU", value_name: sku }] : []),
    ...(gtin ? [{ id: "GTIN", value_name: gtin }] : []),
  ]
  return {
    fixtureVersion, mode: "shadow" as const, errors,
    availability: { requested: input.quantity, effective: 0, gate: "canonical_variant_depot_pending" as const },
    target: target ? {
      id: target.id, channelItem: target.externalListing.externalItemId,
      channelVariant: target.externalListing.externalVariationId || null, version: target.externalListing.version,
    } : null,
    preview: {
      title: input.title, description: input.description, category_id: input.category, listing_type_id: input.listingType,
      currency_id: "BRL", buying_mode: "buy_it_now", price: input.price / 100, available_quantity: 0, condition: input.condition, attributes,
      pictures: images.map(({ url }) => ({ source: url })),
      variations: variants.map(({ sku: code, gtin: identifier, color, size }) => ({
        ...(target?.externalListing.externalVariationId ? { id: target.externalListing.externalVariationId } : {}), price: input.price / 100, available_quantity: 0,
        attribute_combinations: [{ id: "COLOR", value_name: color }, { id: "SIZE", value_name: size }],
        attributes: [
          ...(code ? [{ id: "SELLER_SKU", value_name: code }] : []),
          ...(identifier ? [{ id: "GTIN", value_name: identifier }] : []),
        ],
      })),
    },
  }
}
