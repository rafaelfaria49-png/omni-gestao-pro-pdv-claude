import { prisma } from "@/lib/prisma"
import { LoyaltyError } from "@/lib/loyalty/contracts"
import { processAccrualQueue } from "@/lib/loyalty/server/accrual"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { getProgram } from "@/lib/loyalty/server/program"
import { reconcileProgram, runTierReviews } from "@/lib/loyalty/server/reconcile"

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.editRules || p.viewAudit })
  if (!guard.ok) return guard.response
  try {
    const program = await getProgram(prisma, guard.ctx.storeId)
    if (!program || !program.enabled) return loyaltyErrorResponse(new LoyaltyError("LOYALTY_DISABLED"))
    const now = new Date()
    const queue = await processAccrualQueue(prisma, {
      storeId: guard.ctx.storeId,
      workerId: `hub:${guard.ctx.userId}`,
      limit: 50,
      now,
    })
    const tierReviews = await runTierReviews(prisma, { storeId: guard.ctx.storeId, now, limit: 100 })
    const reconcile = await reconcileProgram(prisma, { storeId: guard.ctx.storeId, now })
    return jsonOk({ queue, tierReviews, reconcile })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
