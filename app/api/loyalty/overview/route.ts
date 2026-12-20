import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { queryHubDashboard } from "@/lib/loyalty/server/hub-queries"

export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.viewHub })
  if (!guard.ok) return guard.response
  try {
    const data = await queryHubDashboard(prisma, guard.ctx.storeId, new Date())
    if (!data) return jsonOk({ status: "INDISPONIVEL" as const })
    return jsonOk({ status: "REAL" as const, data })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
