import { prisma } from "@/lib/prisma"
import { LoyaltyError } from "@/lib/loyalty/contracts"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { queryMemberDetail } from "@/lib/loyalty/server/hub-queries"

export async function GET(req: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.viewHub || p.useAtCounter })
  if (!guard.ok) return guard.response
  try {
    const { memberId } = await params
    const detail = await queryMemberDetail(prisma, guard.ctx.storeId, memberId, new Date())
    if (!detail) return loyaltyErrorResponse(new LoyaltyError("MEMBER_NOT_FOUND"))
    return jsonOk(detail)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
