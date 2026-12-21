import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { LoyaltyError } from "@/lib/loyalty/contracts"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { campaignBodySchema, createCampaign } from "@/lib/loyalty/server/campaigns"
import { queryCampaigns } from "@/lib/loyalty/server/hub-queries"
import { getProgram } from "@/lib/loyalty/server/program"

const createCampaignBodySchema = z.object({
  label: z.string().trim().min(1).max(60),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable().optional(),
  budgetCentavos: z.number().int().nonnegative(),
  body: campaignBodySchema,
})

export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.manageCampaigns })
  if (!guard.ok) return guard.response
  try {
    const data = await queryCampaigns(prisma, guard.ctx.storeId, new Date())
    if (!data) return jsonOk({ status: "INDISPONIVEL" as const })
    if (!guard.ctx.permissions.viewMargins) {
      return jsonOk({
        status: "REAL" as const,
        data: {
          ...data,
          margin: data.margin.map((m) => ({
            ...m,
            avgCostCentavos: null,
            marginAfterBp: null,
          })),
        },
      })
    }
    return jsonOk({ status: "REAL" as const, data })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.manageCampaigns })
  if (!guard.ok) return guard.response
  try {
    const parsed = createCampaignBodySchema.parse(await req.json())
    const program = await getProgram(prisma, guard.ctx.storeId)
    if (!program || !program.enabled) return loyaltyErrorResponse(new LoyaltyError("LOYALTY_DISABLED"))
    const c = await createCampaign(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      label: parsed.label,
      startsAt: new Date(parsed.startsAt),
      endsAt: parsed.endsAt ? new Date(parsed.endsAt) : null,
      budgetCentavos: parsed.budgetCentavos,
      body: parsed.body,
      actorUserId: guard.ctx.userId,
    })
    return jsonOk({ id: c.id, status: c.status }, 201)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
