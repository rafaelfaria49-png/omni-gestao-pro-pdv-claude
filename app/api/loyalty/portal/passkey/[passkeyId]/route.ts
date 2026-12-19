import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import { PORTAL_SESSION_COOKIE, authenticatePortalSession, revokePortalPasskey } from "@/lib/loyalty/server/portal-auth"

export async function DELETE(req: Request, context: { params: Promise<{ passkeyId: string }> }) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const { passkeyId } = await context.params
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    const authRes = await authenticatePortalSession(prisma, { rawToken: raw, now: new Date() })
    if (!authRes.ok) {
      return NextResponse.json({ ok: false, code: "PORTAL_ACCESS_DENIED", error: "Sessão inválida." }, { status: 401 })
    }
    const out = await revokePortalPasskey(prisma, {
      storeId: authRes.ctx.storeId,
      memberId: authRes.ctx.memberId,
      passkeyId,
      now: new Date(),
    })
    return jsonOk(out)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
