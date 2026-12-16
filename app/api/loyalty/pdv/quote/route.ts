import { z } from "zod"
import { prisma } from "@/lib/prisma"
import {
  jsonOk,
  loyaltyErrorResponse,
  requireLoyaltyApi,
  resolveSecondSupervisorApprover,
} from "@/lib/loyalty/server/api-auth"
import { quoteSaleForPdv } from "@/lib/loyalty/server/pdv-adapter"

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

    const outcome = await quoteSaleForPdv(prisma, {
      storeId: guard.ctx.storeId,
      memberId: body.memberId,
      saleClienteId: body.saleClienteId ?? null,
      clientLines: body.lines,
      redeemRequestCentavos: body.redeemRequestCentavos,
      payments: body.payments,
      actor: { userId: guard.ctx.userId, approverUserId: approver?.id ?? null },
      online: body.online,
      now: new Date(),
    })
    return jsonOk(outcome)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
