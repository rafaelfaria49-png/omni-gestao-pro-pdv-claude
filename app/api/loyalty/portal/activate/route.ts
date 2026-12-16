import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { portalActivationRequestSchema } from "@/lib/loyalty/contracts"
import { loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_SESSION_COOKIE,
  PORTAL_SESSION_TTL_DAYS,
  authenticatePortalSession,
  redeemPortalActivationCode,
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

/** Ativa sessão independente do Portal usando código presencial de uso único. */
export async function POST(req: Request) {
  try {
    const body = portalActivationRequestSchema.parse(await req.json())
    const { rawToken, session } = await redeemPortalActivationCode(prisma, {
      code: body.code,
      deviceLabel: body.deviceLabel ?? req.headers.get("user-agent")?.slice(0, 60) ?? "Navegador",
      pin: body.pin ?? null,
      now: new Date(),
    })

    const res = NextResponse.json(
      { ok: true, data: { session } },
      { status: 201, headers: { "Cache-Control": "private, no-store" } },
    )
    res.cookies.set(PORTAL_SESSION_COOKIE, rawToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: PORTAL_SESSION_TTL_DAYS * 86_400,
    })
    return res
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

/** Encerra e revoga a sessão atual do Portal. */
export async function DELETE(req: Request) {
  try {
    const rawToken = readCookie(req, PORTAL_SESSION_COOKIE)
    const now = new Date()
    if (rawToken) {
      const auth = await authenticatePortalSession(prisma, { rawToken, now })
      if (auth.ok) {
        await revokePortalSession(prisma, {
          storeId: auth.ctx.storeId,
          memberId: auth.ctx.memberId,
          sessionId: auth.ctx.sessionId,
          actorUserId: null,
          now,
        })
      }
    }
    const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } })
    res.cookies.set(PORTAL_SESSION_COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    })
    return res
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
