import { describe, expect, it } from "vitest"
import type { CatalogItem } from "./catalog"
import { commercialRequest, type ListingInput, type QuoteInput } from "./contracts"
import { validateListing } from "./listing"
import { catalogCost, estimateFixture, feeFromProvider, freightFromProvider } from "./pricing"
import { allocateFreight, applyFinancialEvents } from "./realized"

const quote: QuoteInput = {
  productId: "qa-product", variantId: null, category: "QA_VESTUARIO", listingType: "gold_special", logistics: "self_service",
  price: 10_000, sellerFreight: 500, otherVariable: 300, overhead: 200, minimumMargin: 2_500,
}
const product: CatalogItem = {
  id: quote.productId, name: "Camiseta QA", brand: "Marca QA", sku: "CAM-QA", gtin: null,
  price: 100, hasVariants: false, incompatible: false, cost: { amount: 4_000, source: "product" },
  variants: [], images: [{ id: "img-qa", url: "https://catalogo.example.invalid/item.jpg" }],
}
const draft: ListingInput = {
  productId: product.id, linkId: null, category: "QA_VESTUARIO", listingType: "gold_special", condition: "new",
  title: product.name, description: "Algodão", price: 10_000, quantity: 13, imageIds: ["img-qa"], variantIds: [],
  brand: product.brand, model: "Camiseta básica",
}
describe("Mercado Livre comercial sintético", () => {
  it("decompõe sem duplicar tarifa e sugere preço que atende a margem mínima", () => {
    const result = estimateFixture(quote, 4_000)
    expect(result).toMatchObject({ gross: 6_000, contribution: 3_860, profit: 3_660,
      fees: { saleFee: 1_340, fixedFee: 240 }, provenance: "synthetic_estimate" })
    const suggestion = estimateFixture({ ...quote, price: result.suggestedPrice! }, 4_000)
    expect(suggestion.contributionBps).toBeGreaterThanOrEqual(quote.minimumMargin)
    expect(estimateFixture({ ...quote, minimumMargin: 9_000 }, 4_000).suggestedPrice).toBeNull()
    expect(catalogCost(45, { custoMicros: BigInt(12_345_000) })).toEqual({ amount: 1235, source: "variant" })
    expect(catalogCost(45, { custoMicros: null })).toEqual({ amount: 4500, source: "product_reference" })
    expect(catalogCost(0, null)).toBeNull()
  })

  it("restringe moeda, tipo de anúncio e destinatário do frete e preserva centavos no rateio", () => {
    const freight = { gross_amount: 10, senders: [{ user_id: "80", cost: 9.9 }, { user_id: 81, cost: 0.1 }] }
    expect(freightFromProvider(freight, "81")).toBe(10)
    expect(freightFromProvider(freight, "82")).toBeNull()
    expect(allocateFreight(415, [1_500, 1_500, 3_000])).toEqual([103, 104, 208])
    expect(allocateFreight(415, [0, 0])).toBeNull()
    expect(feeFromProvider({
      currency_id: "BRL", listing_type_id: "gold_special", listing_fee_amount: 0, sale_fee_amount: 1.05,
      sale_fee_details: { fixed_fee: 0.4, gross_amount: 1.05, percentage_fee: 12.3 },
    }, "gold_special")).toMatchObject({ saleFee: 105, fixedFee: 40, commissionBps: 1230 })
    expect(() => feeFromProvider({ currency_id: "USD" }, "free")).toThrow()
  })

  it("deduplica estornos e recusa reembolso sem lastro", () => {
    const initial = { revenue: 2_000, productCost: 500, saleFee: 200, listingFee: 0, sellerFreight: 150, otherVariable: 0, overhead: 100 }
    const returned = { key: "r1", type: "return" as const, refund: 1_000, feeCredit: 100, costReversal: 250, expense: 40 }
    expect(applyFinancialEvents(initial, [returned, returned])).toMatchObject({
      revenue: 1_000, productCost: 250, saleFee: 100, sellerFreight: 150, contribution: 460, profit: 360,
    })
    expect(() => applyFinancialEvents(initial, [returned, { ...returned, refund: 1 }])).toThrow("financial_event_conflict")
    expect(() => applyFinancialEvents(initial, [{ ...returned, refund: 2_001 }])).toThrow("financial_adjustment_out_of_bounds")
  })

  it("reprova atributos ausentes e impede parâmetros oficiais e disponibilidade comercial", () => {
    const valid = validateListing(draft, product, null)
    expect(valid.errors).toEqual([])
    expect(valid.availability).toMatchObject({ requested: 13, effective: 0 })
    expect(valid.preview.available_quantity).toBe(0)
    const invalid = validateListing({ ...draft, category: "QA_ACESSORIOS", imageIds: ["other"], model: "" }, product, null)
    expect(invalid.errors).toEqual(expect.arrayContaining([
      "Preencha o atributo obrigatório Modelo.", "Selecione imagens HTTPS do produto dentro do limite da categoria.",
      "A categoria simulada exige GTIN válido no catálogo.",
    ]))
    expect(commercialRequest.safeParse({ action: "publish" }).success).toBe(false)
    expect(commercialRequest.safeParse({ action: "validate", draft: { ...draft, source: "official" } }).success).toBe(false)
    expect(commercialRequest.safeParse({ action: "reconcile", id: "a".repeat(64), version: 1, mutationId: crypto.randomUUID() }).success).toBe(false)
  })
})
