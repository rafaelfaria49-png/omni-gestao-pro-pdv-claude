import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { setCampaignStatus } from "@/lib/loyalty/server/campaigns"

const patchStatusSchema = z.object({
  status: z.enum(["AGENDADA", "ATIVA", "PAUSADA", "ENCERRADA"]),
  reason: z.string().trim().min(3).max(200).default("Alteração de status no HUB"),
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
