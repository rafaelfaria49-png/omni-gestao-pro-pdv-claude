import { z } from "zod"
import { prisma } from "@/lib/prisma"
import {
  jsonOk,
  loyaltyErrorResponse,
  requireLoyaltyApi,
  resolveSecondSupervisorApprover,
} from "@/lib/loyalty/server/api-auth"
import { setMemberBlocked } from "@/lib/loyalty/server/members"

const blockBodySchema = z.object({
  blocked: z.boolean(),
  reason: z.string().trim().min(5, "Motivo precisa ter ao menos 5 caracteres").max(200),
  supervisorPin: z.string().trim().min(1, "PIN do supervisor é obrigatório"),
})

export async function POST(req: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.adjustBalance })
  if (!guard.ok) return guard.response
  try {
    const { memberId } = await params
    const body = blockBodySchema.parse(await req.json())
    const approver = await resolveSecondSupervisorApprover(body.supervisorPin, guard.ctx.userId, {
      storeId: guard.ctx.storeId,
      acao: "loyalty_block",
    })
    await setMemberBlocked(prisma, {
      storeId: guard.ctx.storeId,
      memberId,
      blocked: body.blocked,
      reason: body.reason,
      actorUserId: guard.ctx.userId,
      approverUserId: approver.id,
      now: new Date(),
    })
    return jsonOk({ memberId, blocked: body.blocked, approverName: approver.name })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
