import { z } from "zod"
import { prisma } from "@/lib/prisma"
import {
  jsonOk,
  loyaltyErrorResponse,
  requireLoyaltyApi,
  resolveSecondSupervisorApprover,
} from "@/lib/loyalty/server/api-auth"
import { closeMemberParticipation } from "@/lib/loyalty/server/members"

const closeMemberBodySchema = z.object({
  reason: z.string().trim().min(5, "Informe o motivo (mín. 5 caracteres)").max(300),
  supervisorPin: z.string().trim().min(4, "PIN do supervisor obrigatório"),
})

export async function POST(req: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.adjustBalance })
  if (!guard.ok) return guard.response
  try {
    const { memberId } = await params
    const body = closeMemberBodySchema.parse(await req.json())
    const approver = await resolveSecondSupervisorApprover(body.supervisorPin, guard.ctx.userId, {
      storeId: guard.ctx.storeId,
      acao: "loyalty_close",
    })
    const out = await closeMemberParticipation(prisma, {
      storeId: guard.ctx.storeId,
      memberId,
      reason: body.reason,
      actorUserId: guard.ctx.userId,
      approverUserId: approver.id,
      now: new Date(),
    })
    return jsonOk({ ...out, approverName: approver.name })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
