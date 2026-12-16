import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { campaignBodySchema, setCampaignStatus, updateCampaign } from "@/lib/loyalty/server/campaigns"

const patchStatusSchema = z.object({
  status: z.enum(["AGENDADA", "ATIVA", "PAUSADA", "ENCERRADA"]),
  reason: z.string().trim().min(3).max(200).default("Alteração de status no HUB"),
})

const putCampaignSchema = z.object({
  label: z.string().trim().min(2).max(120),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable().optional(),
  budgetCentavos: z.number().int().nonnegative(),
  body: campaignBodySchema,
  reason: z.string().trim().min(3).max(200).optional(),
})

export async function PATCH(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.manageCampaigns })
  if (!guard.ok) return guard.response
  try {
    const { campaignId } = await params
    const body = patchStatusSchema.parse(await req.json())
    await setCampaignStatus(prisma, {
      storeId: guard.ctx.storeId,
      campaignId,
      status: body.status,
      actorUserId: guard.ctx.userId,
      reason: body.reason,
    })
    return jsonOk({ campaignId, status: body.status })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

export async function PUT(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.manageCampaigns })
  if (!guard.ok) return guard.response
  try {
    const { campaignId } = await params
    const body = putCampaignSchema.parse(await req.json())
    const updated = await updateCampaign(prisma, {
      storeId: guard.ctx.storeId,
      campaignId,
      label: body.label,
      startsAt: new Date(body.startsAt),
      endsAt: body.endsAt ? new Date(body.endsAt) : null,
      budgetCentavos: body.budgetCentavos,
      body: body.body,
      actorUserId: guard.ctx.userId,
      reason: body.reason,
    })
    return jsonOk({ campaignId: updated.id, label: updated.label, budgetCentavos: updated.budgetCentavos })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
