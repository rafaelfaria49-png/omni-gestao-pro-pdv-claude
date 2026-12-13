import { z } from "zod"
import { decimalToUnits, PRICE_SCALE } from "@/lib/vestuario/money"
import type { QuoteInput } from "./contracts"

const providerAmount = z.number().finite().min(0).max(1_000_000)
const providerFee = z.object({
  currency_id: z.literal("BRL"),
  listing_type_id: z.enum(["free", "gold_special", "gold_pro"]),
  listing_fee_amount: providerAmount,
  sale_fee_amount: providerAmount,
  sale_fee_details: z.object({
    fixed_fee: providerAmount,
    percentage_fee: z.number().min(0).max(100),
    gross_amount: providerAmount,
    financing_add_on_fee: z.number().min(0).max(100).optional(),
  }),
})
const providerFreight = z.object({
  gross_amount: providerAmount,
  senders: z.array(z.object({
    user_id: z.union([z.string().regex(/^\d+$/), z.number().int().safe()]),
    cost: providerAmount,
  })).max(50),
})

export const fixtureVersion = "meli-commercial-fixture-v1"

export function cents(amount: number) {
  return decimalToUnits(amount.toFixed(8), PRICE_SCALE)
}

export function catalogCost(cost: number, variant: { custoMicros: bigint | null } | null) {
  if (variant?.custoMicros != null) {
    const converted = Number((variant.custoMicros + BigInt(5_000)) / BigInt(10_000))
    return variant.custoMicros >= BigInt(0) && Number.isSafeInteger(converted) && converted >= 0 && converted <= 100_000_000
      ? { amount: converted, source: "variant" as const } : null
  }
  // O zero padrão da coluna não comprova custo do produto.
  if (!Number.isFinite(cost) || cost <= 0 || cost > 1_000_000) return null
  return { amount: cents(cost), source: variant ? "product_reference" as const : "product" as const }
}

export function feeFromProvider(payload: unknown, requested: QuoteInput["listingType"]) {
  const result = providerFee.parse(payload)
  if (result.listing_type_id !== requested) throw new Error("listing_type_mismatch")
  return {
    saleFee: cents(result.sale_fee_amount),
    listingFee: cents(result.listing_fee_amount),
    fixedFee: cents(result.sale_fee_details.fixed_fee),
    commissionBps: cents(result.sale_fee_details.percentage_fee),
    grossFee: cents(result.sale_fee_details.gross_amount),
  }
}

export function freightFromProvider(payload: unknown, sellerId: string) {
  const result = providerFreight.parse(payload)
  const sender = result.senders.filter((entry) => String(entry.user_id) === sellerId)
  return sender.length === 1 ? cents(sender[0].cost) : null
}

export function estimateFixture(input: QuoteInput, unitCost: number) {
  // Fixture com valores deliberadamente sintéticos. O total retornado pelo contrato já inclui os componentes.
  const commissionBps = (input.listingType === "free" ? 0 : input.listingType === "gold_special" ? 1_100 : 1_700) +
    (input.category === "QA_ACESSORIOS" && input.listingType !== "free" ? 150 : 0)
  const fixedFee = input.listingType !== "free" && input.logistics === "self_service" ? 240 : 0
  const totalFeeAt = (price: number) => Math.round(price * commissionBps / 10_000) + fixedFee
  const fees = feeFromProvider({
    currency_id: "BRL", listing_type_id: input.listingType, listing_fee_amount: 0,
    sale_fee_amount: totalFeeAt(input.price) / 100,
    sale_fee_details: { fixed_fee: fixedFee / 100, percentage_fee: commissionBps / 100, gross_amount: totalFeeAt(input.price) / 100 },
  }, input.listingType)
  const estimate = margin({
    revenue: input.price, productCost: unitCost, saleFee: fees.saleFee, listingFee: fees.listingFee,
    sellerFreight: input.sellerFreight, otherVariable: input.otherVariable, overhead: input.overhead,
  })
  return {
    ...estimate, fees, fixtureVersion, provenance: "synthetic_estimate" as const,
    suggestedPrice: minimumPrice(input.minimumMargin, commissionBps,
      unitCost + input.sellerFreight + input.otherVariable + fixedFee + fees.listingFee),
  }
}

function minimumPrice(target: number, commission: number, fixed: number) {
  const available = 10_000 - target - commission
  if (available <= 0) return null
  // Piso conservador. O meio centavo cobre o arredondamento da comissão no cenário sintético linear.
  const proposed = Math.max(1, Math.ceil((fixed * 10_000 + (commission ? 5_000 : 0)) / available))
  return proposed <= 100_000_000 ? proposed : null
}

export function margin(input: {
  revenue: number; productCost: number; saleFee: number; listingFee: number; sellerFreight: number; otherVariable: number; overhead: number
}) {
  const gross = input.revenue - input.productCost
  const contribution = gross - input.saleFee - input.listingFee - input.sellerFreight - input.otherVariable
  const bps = (value: number) => input.revenue > 0 ? Math.round(value * 10_000 / input.revenue) : null
  return { ...input, gross, grossBps: bps(gross), contribution, contributionBps: bps(contribution), profit: contribution - input.overhead }
}
