import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertSameOriginRequest, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_SESSION_COOKIE,
  authenticatePortalSession,
  revokePortalSession,
} from "@/lib/loyalty/server/portal-auth"

/** Revoga um dispositivo da própria carteira autenticada. */
export async function DELETE(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const rawToken = cookieStore.get(PORTAL_SESSION_COOKIE)?.value ?? null
    const now = new Date()
    const auth = await authenticatePortalSession(prisma, { rawToken, now })
    if (!auth.ok) {
      return NextResponse.json({ ok: false, kind: auth.kind }, { status: 403, headers: { "Cache-Control": "private, no-store" } })
    }
    const { sessionId } = await params
    const res = await revokePortalSession(prisma, {
      storeId: auth.ctx.storeId,
      memberId: auth.ctx.memberId,
      sessionId,
      actorUserId: null,
      now,
    })
    const out = NextResponse.json({ ok: true, data: res }, { headers: { "Cache-Control": "private, no-store" } })
    if (sessionId === auth.ctx.sessionId) {
      out.cookies.set(PORTAL_SESSION_COOKIE, "", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 0,
      })
    }
    return out
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
