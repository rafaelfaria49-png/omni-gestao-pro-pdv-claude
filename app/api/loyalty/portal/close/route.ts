import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import { closeMemberParticipation } from "@/lib/loyalty/server/members"
import { PORTAL_DEVICE_COOKIE, PORTAL_SESSION_COOKIE, authenticatePortalSession } from "@/lib/loyalty/server/portal-auth"

const closeSchema = z.object({
  reason: z.string().trim().min(5).max(300).default("Encerramento solicitado pelo titular no portal"),
})

export async function POST(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    const authRes = await authenticatePortalSession(prisma, { rawToken: raw, now: new Date() })
    if (!authRes.ok) {
      return NextResponse.json({ ok: false, code: "PORTAL_ACCESS_DENIED" }, { status: 401 })
    }
    const rawBody = await req.json().catch(() => ({}))
    const body = closeSchema.parse(rawBody)
    const out = await closeMemberParticipation(prisma, {
      storeId: authRes.ctx.storeId,
      memberId: authRes.ctx.memberId,
      reason: body.reason,
      actorUserId: null,
      approverUserId: null,
      selfInitiated: true,
      now: new Date(),
    })
    const res = jsonOk(out)
    res.cookies.delete(PORTAL_SESSION_COOKIE)
    res.cookies.delete(PORTAL_DEVICE_COOKIE)
    return res
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
