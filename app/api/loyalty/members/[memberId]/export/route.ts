import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { exportMemberPersonalData } from "@/lib/loyalty/server/members"

export async function GET(req: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.editRules || p.adjustBalance })
  if (!guard.ok) return guard.response
  try {
    const { memberId } = await params
    const data = await exportMemberPersonalData(prisma, guard.ctx.storeId, memberId, new Date(), guard.ctx.userId)
    return jsonOk(data)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
