import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { queryAuditAndIntegrations } from "@/lib/loyalty/server/hub-queries"

export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.editRules && p.viewAudit })
  if (!guard.ok) return guard.response
  try {
    const data = await queryAuditAndIntegrations(prisma, guard.ctx.storeId, new Date())
    if (!data) return jsonOk({ status: "INDISPONIVEL" as const })
    return jsonOk({ status: "REAL" as const, data })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
