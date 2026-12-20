import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import { exportMemberPersonalData } from "@/lib/loyalty/server/members"
import { PORTAL_SESSION_COOKIE, authenticatePortalSession } from "@/lib/loyalty/server/portal-auth"

export async function GET() {
  try {
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    const authRes = await authenticatePortalSession(prisma, { rawToken: raw, now: new Date() })
    if (!authRes.ok) {
      return NextResponse.json({ ok: false, code: "PORTAL_ACCESS_DENIED" }, { status: 401 })
    }
    const data = await exportMemberPersonalData(prisma, authRes.ctx.storeId, authRes.ctx.memberId, new Date())
    return jsonOk(data)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
