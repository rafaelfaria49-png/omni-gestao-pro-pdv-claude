import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_SESSION_COOKIE,
  PORTAL_SESSION_TTL_DAYS,
  portalCookieOptions,
  renewPortalSession,
} from "@/lib/loyalty/server/portal-auth"

export async function POST(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    if (!raw) {
      return NextResponse.json({ ok: false, code: "PORTAL_ACCESS_DENIED", error: "Sessão ausente." }, { status: 401 })
    }
    const result = await renewPortalSession(prisma, { rawToken: raw, now: new Date() })
    const res = jsonOk({ session: result.session })
    res.cookies.set(PORTAL_SESSION_COOKIE, result.rawToken, portalCookieOptions(PORTAL_SESSION_TTL_DAYS * 86_400))
    return res
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
