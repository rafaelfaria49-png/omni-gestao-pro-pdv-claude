import { z } from "zod"
import { prisma } from "@/lib/prisma"
import type { CampaignLineDiscount, CampaignParams } from "@/lib/loyalty/contracts"
import { LoyaltyError } from "@/lib/loyalty/contracts"
import {
  jsonOk,
  loyaltyErrorResponse,
  requireLoyaltyApi,
  resolveSecondSupervisorApprover,
} from "@/lib/loyalty/server/api-auth"
import { bodyOf } from "@/lib/loyalty/server/campaigns"
import {
  allocateCampaignDiscountsAcrossEligibleLines,
  quoteSaleForPdv,
  resolveAuthoritativePdvLines,
} from "@/lib/loyalty/server/pdv-adapter"
import { loadActiveContext } from "@/lib/loyalty/server/program"

/**
 * Rota endurecida de cotação do PDV:
 * - NÃO aceita `categoryCode`, `costCentavos` ou `approverUserId` enviados pelo cliente.
 * - Preço, custo, categoria e elegibilidade são resolvidos exclusivamente no servidor via `Produto`.
 * - Aprovação de supervisor (quando necessária) passa pela infraestrutura oficial por loja (`supervisorPin`).
 */
const pdvClientLineSchema = z
  .object({
    lineIndex: z.number().int().nonnegative(),
    produtoId: z.string().min(1).nullable(),
    quantity: z.number().positive(),
    netCentavos: z.number().int().nonnegative().optional(),
    manualDiscountCentavos: z.number().int().nonnegative().optional(),
    serviceCategoryCode: z.string().min(1).nullable().optional(),
    isOsServiceLine: z.boolean().optional(),
  })
  .strict()

const pdvQuoteBodySchema = z
  .object({
    memberId: z.string().min(1).nullable(),
    saleClienteId: z.string().min(1).nullable().optional(),
    lines: z.array(pdvClientLineSchema).max(200),
    redeemRequestCentavos: z.number().int().nonnegative().default(0),
    payments: z
      .object({
        paidNowCentavos: z.number().int().nonnegative(),
        deferredCentavos: z.number().int().nonnegative(),
      })
      .nullable()
      .default(null),
    online: z.boolean().default(true),
    couponCode: z.string().trim().min(1).max(64).nullable().optional(),
    tradeInCampaignId: z.string().trim().min(1).max(120).nullable().optional(),
    supervisorPin: z.string().trim().min(4).max(32).optional(),
    supervisorId: z.string().min(1).nullable().optional(),
  })
  .strict()

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, {
    mode: "read",
    check: (p) => p.useAtCounter || p.viewHub,
    requireStoreEnabled: false,
  })
  if (!guard.ok) return guard.response
  try {
    const body = pdvQuoteBodySchema.parse(await req.json())
    const approver = body.supervisorPin
      ? await resolveSecondSupervisorApprover(body.supervisorPin, guard.ctx.userId, {
          storeId: guard.ctx.storeId,
          supervisorId: body.supervisorId ?? null,
          acao: "loyalty_pdv_quote",
        })
      : null

    const now = new Date()
    const campaignDiscounts: CampaignLineDiscount[] = []
    if (body.couponCode || body.tradeInCampaignId) {
      const ctx = await loadActiveContext(prisma, guard.ctx.storeId, now)
      const { lines: resolvedLines } = await resolveAuthoritativePdvLines(
        prisma,
        guard.ctx.storeId,
        ctx.rules,
        body.lines,
      )
      if (body.couponCode) {
        const camp = await prisma.loyaltyCampaign.findFirst({
          where: {
            programId: ctx.program.id,
            storeId: guard.ctx.storeId,
            couponCode: body.couponCode.trim().toUpperCase(),
            status: "ATIVA",
          },
        })
        if (!camp || camp.kind !== "CUPOM") throw new LoyaltyError("COUPON_INVALID")
        const p = bodyOf(camp).params as Extract<CampaignParams, { kind: "CUPOM" }>
        const probe = allocateCampaignDiscountsAcrossEligibleLines(
          ctx.rules,
          resolvedLines,
          p.categoryCodes,
          1,
          "COUPON",
          camp.id,
          campaignDiscounts,
        )
        if (probe.eligibleTotalCentavos < p.minPurchaseCentavos) {
          throw new LoyaltyError("COUPON_INVALID", { reason: "COMPRA_MINIMA", minPurchaseCentavos: p.minPurchaseCentavos })
        }
        const rawDisc =
          p.discountCentavos != null
            ? p.discountCentavos
            : Math.floor((probe.eligibleTotalCentavos * (p.discountBp ?? 0)) / 10_000)
        const alloc = allocateCampaignDiscountsAcrossEligibleLines(
          ctx.rules,
          resolvedLines,
          p.categoryCodes,
          rawDisc,
          "COUPON",
          camp.id,
          campaignDiscounts,
        )
        campaignDiscounts.push(...alloc.discounts)
      }
      if (body.tradeInCampaignId) {
        const camp = await prisma.loyaltyCampaign.findFirst({
          where: {
            id: body.tradeInCampaignId,
            programId: ctx.program.id,
            storeId: guard.ctx.storeId,
            status: "ATIVA",
          },
        })
        if (!camp || camp.kind !== "TROCA_CAPINHA") throw new LoyaltyError("COUPON_INVALID")
        const p = bodyOf(camp).params as Extract<CampaignParams, { kind: "TROCA_CAPINHA" }>
        const probe = allocateCampaignDiscountsAcrossEligibleLines(
          ctx.rules,
          resolvedLines,
          p.categoryCodes,
          p.discountCentavos,
          "TRADE_IN",
          camp.id,
          campaignDiscounts,
        )
        const minReq = p.minPurchaseCentavos ?? 0
        if (probe.eligibleTotalCentavos < minReq) {
          throw new LoyaltyError("COUPON_INVALID", { reason: "COMPRA_MINIMA", minPurchaseCentavos: minReq })
        }
        campaignDiscounts.push(...probe.discounts)
      }
    }

    const outcome = await quoteSaleForPdv(prisma, {
      storeId: guard.ctx.storeId,
      memberId: body.memberId,
      saleClienteId: body.saleClienteId ?? null,
      clientLines: body.lines,
      campaignDiscounts,
      redeemRequestCentavos: body.redeemRequestCentavos,
      payments: body.payments,
      actor: { userId: guard.ctx.userId, approverUserId: approver?.id ?? null },
      online: body.online,
      now,
    })
    return jsonOk(outcome)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
