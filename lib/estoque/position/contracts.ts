import { z } from "zod"

export const positionId = z.string().trim().min(1).max(128)
const proofRef = z.string().trim().min(1).max(256)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
export const physicalIdentity = z.object({
  productId: positionId,
  warehouseId: positionId,
  variantId: positionId.nullable(),
  apparatusId: positionId.nullable(),
}).strict().refine(({ variantId, apparatusId }) => !(variantId && apparatusId), { message: "Use uma única identidade física." })

const evidence = z.object({ ref: proofRef, digest: sha256 }).strict()
const commandKey = z.string().trim().min(1).max(128)

export const observationInput = z.object({
  identity: physicalIdentity,
  measure: z.enum(["UN", "KG", "G"]),
  quantity: z.string().max(24),
  observedAt: z.string().datetime({ offset: true }),
  expectedRevision: z.number().int().nonnegative().max(2_147_483_646),
  evidence: evidence.extend({ observedBy: positionId }).strict(),
  idempotencyKey: commandKey,
}).strict()

export const ledgerPositionInput = z.object({
  positionId,
  movementId: positionId,
  originalId: positionId.nullable(),
  sourceMeasure: z.literal("UN"),
  deltaBase: z.string().max(21),
  evidence,
  idempotencyKey: commandKey,
}).strict()

export type PhysicalIdentity = z.output<typeof physicalIdentity>
export type ObservationInput = z.output<typeof observationInput>
export type LedgerPositionInput = z.output<typeof ledgerPositionInput>
export type Measure = ObservationInput["measure"]

export type PositionIssue =
  | "FIXTURE_REQUIRED" | "INVALID_QUANTITY" | "INVALID_EVIDENCE" | "PRODUCT_NOT_FOUND"
  | "PROFILE_REVIEW" | "POSITION_NOT_FOUND" | "WAREHOUSE_NOT_ACTIVE" | "IDENTITY_MISMATCH"
  | "IDEMPOTENCY_CONFLICT" | "REVISION_CONFLICT" | "EVIDENCE_ALREADY_RECORDED"
  | "LEGACY_MASS_UNIT_UNPROVEN" | "LEDGER_MOVEMENT_NOT_FOUND" | "LEDGER_ALLOCATION_CONFLICT" | "REVERSAL_CONFLICT"

export class StockPositionError extends Error {
  constructor(readonly code: PositionIssue) { super(code) }
}

export const quantityLimit = BigInt("9223372036854775807")
const thousand = BigInt(1000)
const zero = BigInt(0)

export function parseQuantityBase(quantity: string, measure: Measure): bigint {
  const pattern = measure === "KG" ? /^(0|[1-9][0-9]*)(?:\.([0-9]{1,3}))?$/ : /^(0|[1-9][0-9]*)$/
  const match = pattern.exec(quantity)
  if (quantity.length > 24 || !match || match[0] !== quantity) throw new StockPositionError("INVALID_QUANTITY")
  const full = BigInt(match[1])
  const result = measure === "KG" ? full * thousand + BigInt((match[2] ?? "").padEnd(3, "0")) : full
  if (result > quantityLimit) throw new StockPositionError("INVALID_QUANTITY")
  return result
}

export function parseDeltaBase(delta: string) {
  if (delta.length > 21 || !/^-?[1-9][0-9]*$/.test(delta) || /\s/.test(delta)) throw new StockPositionError("INVALID_QUANTITY")
  const result = BigInt(delta)
  if (result < -quantityLimit || result > quantityLimit) throw new StockPositionError("INVALID_QUANTITY")
  return result
}

export function legacyDeltaBase(quantity: number | string, measure: Measure) {
  const text = String(quantity)
  const negative = text.startsWith("-")
  const result = parseQuantityBase(negative ? text.slice(1) : text, measure)
  if (result === zero) throw new StockPositionError("LEDGER_ALLOCATION_CONFLICT")
  return negative ? -result : result
}

export function unitFor(measure: Measure) {
  return measure === "UN" ? "UNIT" as const : "GRAM" as const
}

export function stockUnitKey({ variantId, apparatusId }: PhysicalIdentity) {
  if (variantId) return "variant:" + variantId
  if (apparatusId) return "apparatus:" + apparatusId
  return "simple"
}

export function abs(quantity: bigint) { return quantity < zero ? -quantity : quantity }
