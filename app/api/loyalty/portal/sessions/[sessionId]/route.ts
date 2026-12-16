import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_SESSION_COOKIE,
  authenticatePortalSession,
  revokePortalSession,
} from "@/lib/loyalty/server/portal-auth"

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie")
  if (!header) return null
  for (const part of header.split(";")) {
    const s = part.trim()
    if (s.startsWith(`${name}=`)) return decodeURIComponent(s.slice(name.length + 1))
  }
  return null
}

/** Revoga um dispositivo da própria carteira autenticada. */
export async function DELETE(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  try {
    const rawToken = readCookie(req, PORTAL_SESSION_COOKIE)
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
