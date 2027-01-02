import { z } from "zod"
import { identifier, numericId } from "../lifecycle/contracts"

export const money = z.number().int().min(0).max(100_000_000)
export const rate = z.number().int().min(0).max(9_999)
export const listingType = z.enum(["free", "gold_special", "gold_pro"])
export const category = z.enum(["QA_VESTUARIO", "QA_ACESSORIOS"])
export const logistics = z.enum(["drop_off", "self_service", "custom"])
export const condition = z.enum(["new", "used"])
const title = z.string().trim().max(120)
const version = z.number().int().min(0).max(1_000_000)
const entryId = z.string().regex(/^[a-f0-9]{64}$/)
const mutationId = z.string().uuid()

export const quoteInput = z.object({
  productId: identifier,
  variantId: identifier.nullable(),
  category, listingType, logistics,
  price: money.min(1),
  sellerFreight: money,
  otherVariable: money,
  overhead: money,
  minimumMargin: rate,
}).strict()

export const listingInput = z.object({
  productId: identifier,
  linkId: identifier.nullable(),
  category, listingType, condition,
  title,
  description: z.string().trim().max(20_000),
  price: money,
  quantity: z.number().int().min(0).max(100_000),
  imageIds: z.array(identifier).max(12),
  brand: z.string().trim().max(255),
  model: z.string().trim().max(255),
  variantIds: z.array(identifier).max(50),
}).strict()

export const commercialRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("overview"), q: z.string().trim().max(80).default("") }).strict(),
  z.object({ action: z.literal("quote"), quote: quoteInput }).strict(),
  z.object({ action: z.literal("validate"), draft: listingInput }).strict(),
  z.object({ action: z.literal("realized"), orderId: numericId }).strict(),
  z.object({ action: z.literal("history"), id: entryId }).strict(),
  z.object({ action: z.literal("propose_price"), linkId: identifier, quote: quoteInput, version, mutationId }).strict(),
  z.object({ action: z.literal("save_listing"), draft: listingInput, version, mutationId }).strict(),
  z.object({ action: z.literal("reconcile"), id: entryId, version: version.min(1), expectedState: z.enum(["queued", "checkpoint"]), mutationId }).strict(),
  z.object({ action: z.enum(["approve", "reject"]), id: entryId, version: version.min(1), mutationId }).strict(),
])

export type QuoteInput = z.output<typeof quoteInput>
export type ListingInput = z.output<typeof listingInput>
export type CommercialRequest = z.output<typeof commercialRequest>
export type Mutation = Extract<CommercialRequest, { mutationId: string }>
export type SyntheticScope = { storeId: string; sellerId: string; appId: string; source: "synthetic" }
export type EntryState = "draft" | "queued" | "checkpoint" | "simulated" | "needs_review" | "rejected"
export type EntryKind = "price" | "publication" | "edition"
