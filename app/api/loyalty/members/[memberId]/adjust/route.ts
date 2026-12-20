import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { loyaltyKeys } from "@/lib/loyalty/contracts"
import {
  jsonOk,
  loyaltyErrorResponse,
  requireLoyaltyApi,
  resolveSecondSupervisorApprover,
} from "@/lib/loyalty/server/api-auth"
import { inTx, lockMember } from "@/lib/loyalty/server/db"
import { loadActiveContext } from "@/lib/loyalty/server/program"
import { adjustWallet } from "@/lib/loyalty/server/wallet"

const adjustBodySchema = z.object({
  centavos: z.number().int().min(-1_000_000).max(1_000_000).default(0),
  points: z.number().int().min(-50_000).max(50_000).default(0),
  reason: z.string().trim().min(5, "Motivo precisa ter ao menos 5 caracteres").max(200),
  supervisorPin: z.string().trim().min(1, "PIN do supervisor é obrigatório"),
  adjustmentId: z.string().trim().min(1).max(80).optional(),
})

export async function POST(req: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.adjustBalance })
  if (!guard.ok) return guard.response
  try {
    const { memberId } = await params
    const body = adjustBodySchema.parse(await req.json())
    const approver = await resolveSecondSupervisorApprover(body.supervisorPin, guard.ctx.userId, {
      storeId: guard.ctx.storeId,
      acao: "loyalty_adjust",
    })
    const now = new Date()
    const adjId = body.adjustmentId ?? `${memberId}:${now.getTime()}`

    const res = await inTx(prisma, async (tx) => {
      const ctx = await loadActiveContext(tx, guard.ctx.storeId, now)
      const m = await lockMember(tx, guard.ctx.storeId, memberId)
      return adjustWallet(tx, m, {
        adjustKey: loyaltyKeys.ajuste(adjId),
        centavos: body.centavos,
        points: body.points,
        rules: ctx.rules,
        rulesVersionId: ctx.version.id,
        actorUserId: guard.ctx.userId,
        approverUserId: approver.id,
        reason: body.reason,
        now,
      })
    })
    return jsonOk({ entryId: res.entryId, replay: res.replay, approverName: approver.name })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
