import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { quoteSaleForPdv } from "@/lib/loyalty/server/pdv-adapter"

const quoteLineSchema = z.object({
  lineIndex: z.number().int().nonnegative(),
  produtoId: z.string().min(1).nullable(),
  categoryCode: z.string().min(1).nullable(),
  quantity: z.number().positive(),
  netCentavos: z.number().int().nonnegative(),
  costCentavos: z.number().int().nonnegative().nullable(),
  manualDiscountCentavos: z.number().int().nonnegative().optional(),
})

const pdvQuoteBodySchema = z.object({
  memberId: z.string().min(1).nullable(),
  lines: z.array(quoteLineSchema).max(200),
  redeemRequestCentavos: z.number().int().nonnegative().default(0),
  payments: z
    .object({
      paidNowCentavos: z.number().int().nonnegative(),
      deferredCentavos: z.number().int().nonnegative(),
    })
    .nullable()
    .default(null),
  online: z.boolean().default(true),
  approverUserId: z.string().min(1).nullable().optional(),
})

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, {
    mode: "read",
    check: (p) => p.useAtCounter || p.viewHub,
    requireStoreEnabled: false,
  })
  if (!guard.ok) return guard.response
  try {
    const body = pdvQuoteBodySchema.parse(await req.json())
    const outcome = await quoteSaleForPdv(prisma, {
      storeId: guard.ctx.storeId,
      memberId: body.memberId,
      lines: body.lines,
      redeemRequestCentavos: body.redeemRequestCentavos,
      payments: body.payments,
      actor: { userId: guard.ctx.userId, approverUserId: body.approverUserId ?? null },
      online: body.online,
      now: new Date(),
    })
    return jsonOk(outcome)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
