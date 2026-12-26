import { cookies } from "next/headers"
import { prisma } from "@/lib/prisma"
import { portalActivationRequestSchema } from "@/lib/loyalty/contracts"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_DEVICE_COOKIE,
  PORTAL_DEVICE_TTL_DAYS,
  PORTAL_SESSION_COOKIE,
  PORTAL_SESSION_TTL_DAYS,
  authenticatePortalSession,
  extractPortalRateClientKey,
  portalCookieOptions,
  redeemPortalActivationCode,
  revokeAllPortalSessions,
  revokePortalSession,
} from "@/lib/loyalty/server/portal-auth"

export async function POST(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const body = portalActivationRequestSchema.parse(await req.json())
    const result = await redeemPortalActivationCode(prisma, {
      code: body.code,
      deviceLabel: body.deviceLabel,
      pin: body.pin,
      clientKey: extractPortalRateClientKey(req),
      now: new Date(),
    })
    const res = jsonOk({ session: result.session, pinConfigured: result.pinConfigured }, 201)
    res.cookies.set(PORTAL_SESSION_COOKIE, result.rawToken, portalCookieOptions(PORTAL_SESSION_TTL_DAYS * 86_400))
    res.cookies.set(PORTAL_DEVICE_COOKIE, result.deviceCookie, portalCookieOptions(PORTAL_DEVICE_TTL_DAYS * 86_400))
    return res
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

export async function DELETE(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    const url = new URL(req.url)
    const all = url.searchParams.get("all") === "1"
    if (raw) {
      const authRes = await authenticatePortalSession(prisma, { rawToken: raw, now: new Date() })
      if (authRes.ok) {
        if (all) {
          await revokeAllPortalSessions(prisma, {
            storeId: authRes.ctx.storeId,
            memberId: authRes.ctx.memberId,
            actorUserId: null,
            reason: "Saída de todos os dispositivos pelo titular no portal",
            now: new Date(),
          })
        } else {
          await revokePortalSession(prisma, {
            storeId: authRes.ctx.storeId,
            memberId: authRes.ctx.memberId,
            sessionId: authRes.ctx.sessionId,
            actorUserId: null,
            now: new Date(),
          })
        }
      }
    }
    const res = jsonOk({ signedOut: true, all })
    res.cookies.delete(PORTAL_SESSION_COOKIE)
    if (all) res.cookies.delete(PORTAL_DEVICE_COOKIE)
    return res
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
