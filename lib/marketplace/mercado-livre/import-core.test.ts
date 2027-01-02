import { describe, expect, it } from "vitest"
import type { MarketplaceReadListing } from "../read-only-types"
import {
  classifySuggestions, flattenListing, gtinForms, matchedByFor, mergeCandidates, normalizeGtin, normalizeSku, rowChanged, sharesGtin,
  type LinkCandidate,
} from "./import-core"

const listing: MarketplaceReadListing = {
  id: "MLB7401", title: "  Camiseta   clássica ", status: "active", currency: "BRL", price: 69.9, availableQuantity: 7,
  categoryId: "MLB42", images: ["https://http2.mlstatic.com/a.webp"], sku: "SKU-PAI", sellerCustomField: null,
  color: "Azul", size: null, gtin: "7891234567895", userProductId: null, familyId: null, familyName: null, variations: [],
}

function candidate(partial: Partial<LinkCandidate>): LinkCandidate {
  return { produtoId: "p1", varianteId: null, produtoNome: "Produto", varianteLabel: null, requiresVariant: false, matchedBy: ["sku"], ...partial }
}

describe("normalização de códigos", () => {
  it("compara SKU sem caixa e espaços repetidos e recusa vazio", () => {
    expect(normalizeSku("  sku-azul   m ")).toBe("SKU-AZUL M")
    expect(normalizeSku("   ")).toBeNull()
    expect(normalizeSku(null)).toBeNull()
    expect(normalizeSku("x".repeat(121))).toBeNull()
  })

  it("aceita GTIN só com dígito verificador GS1 válido e canoniza em 14 dígitos", () => {
    expect(normalizeGtin("7891234567895")).toBe("07891234567895")
    expect(normalizeGtin("789-1234 567895")).toBe("07891234567895")
    expect(normalizeGtin("7891234567890")).toBeNull()
    expect(normalizeGtin("036000291452")).toBe("00036000291452")
    expect(normalizeGtin("96385074")).toBe("00000096385074")
    expect(normalizeGtin("0000000000000")).toBeNull()
    expect(normalizeGtin("ABC")).toBeNull()
    expect(normalizeGtin("12345")).toBeNull()
  })

  it("gera as grafias equivalentes do mesmo GTIN para a consulta", () => {
    expect(gtinForms("036000291452")).toEqual(["036000291452", "0036000291452", "00036000291452"])
    expect(gtinForms("inválido")).toEqual([])
  })

  it("usa cada GTIN válido quando o canal manda vários no mesmo campo", () => {
    expect(gtinForms("7896965256049, 27896965256043,7896965256049,123")).toEqual(["7896965256049", "07896965256049", "27896965256043"])
    expect(sharesGtin("7896965256049,27896965256043", "27896965256043")).toBe(true)
    expect(sharesGtin("7896965256049,27896965256043", "7891234567895")).toBe(false)
    expect(sharesGtin("123,", "123")).toBe(false)
  })
})

describe("projeção local", () => {
  it("cria uma linha para anúncio sem variações", () => {
    const [row] = flattenListing(listing)
    expect(row).toMatchObject({
      externalItemId: "MLB7401", externalVariationId: "", title: "Camiseta clássica", sku: "SKU-PAI", gtin: "7891234567895",
      imageUrl: "https://http2.mlstatic.com/a.webp",
    })
  })

  it("cria uma linha por variação sem herdar o SKU do anúncio-pai", () => {
    const rows = flattenListing({ ...listing, variations: [
      { id: "401", price: null, availableQuantity: 3, sku: "SKU-AZUL-M", sellerCustomField: null, color: "Azul", size: "M", gtin: null, images: [] },
      { id: "402", price: 79.9, availableQuantity: 0, sku: null, sellerCustomField: "LOCAL-1", color: "Azul", size: "G", gtin: "96385074", images: [] },
    ] })
    expect(rows.map((row) => [row.externalVariationId, row.title, row.sku, row.price, row.gtin])).toEqual([
      ["401", "Camiseta clássica · Azul · M", "SKU-AZUL-M", 69.9, null],
      ["402", "Camiseta clássica · Azul · G", null, 79.9, "96385074"],
    ])
  })

  it("herda o GTIN do anúncio-pai só quando a variação é única e não tem o próprio", () => {
    const variation = { id: "401", price: null, availableQuantity: 1, sku: null, sellerCustomField: null, color: null, size: null, gtin: null, images: [] }
    const codes = (variations: typeof listing.variations) => flattenListing({ ...listing, variations }).map((row) => [row.sku, row.gtin])
    expect(codes([variation])).toEqual([[null, "7891234567895"]])
    expect(codes([{ ...variation, gtin: "96385074" }])).toEqual([[null, "96385074"]])
    expect(codes([variation, { ...variation, id: "402" }])).toEqual([[null, null], [null, null]])
  })

  it("não corta a lista de GTINs do anúncio", () => {
    const gtin = Array(4).fill("7891234567895").join(",")
    expect(flattenListing({ ...listing, gtin })[0].gtin).toBe(gtin)
  })

  it("detecta mudança em qualquer campo comparado", () => {
    const [row] = flattenListing(listing)
    expect(rowChanged(row, row)).toBe(false)
    expect(rowChanged(row, { ...row, availableQuantity: 6 })).toBe(true)
    expect(rowChanged(row, { ...row, sku: "OUTRO" })).toBe(true)
  })
})

describe("sugestões", () => {
  it("só sugere com um único alvo que não exige variante", () => {
    expect(classifySuggestions(true, [])).toBe("linked")
    expect(classifySuggestions(false, [])).toBe("no_match")
    expect(classifySuggestions(false, [candidate({})])).toBe("suggested")
    expect(classifySuggestions(false, [candidate({ requiresVariant: true })])).toBe("ambiguous")
    expect(classifySuggestions(false, [candidate({}), candidate({ produtoId: "p2" })])).toBe("ambiguous")
  })

  it("une SKU e GTIN do mesmo alvo", () => {
    const merged = mergeCandidates([candidate({ matchedBy: ["sku"] }), candidate({ matchedBy: ["gtin"] })])
    expect(merged).toHaveLength(1)
    expect(merged[0].matchedBy).toEqual(["gtin", "sku"])
  })

  it("registra a origem do vínculo calculada no servidor", () => {
    expect(matchedByFor({ sku: "sku-qa", gtin: null }, { skus: ["SKU-QA"], gtins: [] })).toBe("sku")
    expect(matchedByFor({ sku: null, gtin: "036000291452" }, { skus: [null], gtins: ["0036000291452"] })).toBe("gtin")
    expect(matchedByFor({ sku: null, gtin: "27896965256043,7896965256049" }, { skus: [null], gtins: ["7896965256049"] })).toBe("gtin")
    expect(matchedByFor({ sku: "A", gtin: null }, { skus: ["B"], gtins: [null] })).toBe("manual")
  })
})
