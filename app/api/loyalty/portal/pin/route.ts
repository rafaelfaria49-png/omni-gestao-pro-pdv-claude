import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { LoyaltyError, portalPinVerifyRequestSchema } from "@/lib/loyalty/contracts"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_DEVICE_COOKIE,
  PORTAL_SESSION_COOKIE,
  PORTAL_SESSION_TTL_DAYS,
  authenticatePortalSession,
  extractPortalRateClientKey,
  portalCookieOptions,
  registerPortalPin,
  verifyPortalDeviceCookie,
  verifyPortalPinAndCreateSession,
} from "@/lib/loyalty/server/portal-auth"

/** POST: registra/atualiza PIN de 6 dígitos na sessão autenticada do Portal. */
export async function POST(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    const authRes = await authenticatePortalSession(prisma, { rawToken: raw, now: new Date() })
    if (!authRes.ok) {
      return NextResponse.json({ ok: false, code: "PORTAL_ACCESS_DENIED", error: "Sessão do portal inválida." }, { status: 401 })
    }
    const body = portalPinVerifyRequestSchema.parse(await req.json())
    const out = await registerPortalPin(prisma, {
      storeId: authRes.ctx.storeId,
      programId: authRes.ctx.programId,
      memberId: authRes.ctx.memberId,
      pin: body.pin,
      now: new Date(),
    })
    return jsonOk(out)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

/** PUT: reautentica dispositivo previamente ativado (via cookie HMAC) usando PIN de 6 dígitos. */
export async function PUT(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const device = verifyPortalDeviceCookie(cookieStore.get(PORTAL_DEVICE_COOKIE)?.value)
    if (!device) {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "DISPOSITIVO_NAO_ATIVADO" })
    }
    const body = portalPinVerifyRequestSchema.parse(await req.json())
    const result = await verifyPortalPinAndCreateSession(prisma, {
      storeId: device.storeId,
      programId: device.programId,
      memberId: device.memberId,
      pin: body.pin,
      deviceLabel: body.deviceLabel || device.deviceLabel,
      clientKey: extractPortalRateClientKey(req),
      now: new Date(),
    })
    const res = jsonOk({ session: result.session })
    res.cookies.set(PORTAL_SESSION_COOKIE, result.rawToken, portalCookieOptions(PORTAL_SESSION_TTL_DAYS * 86_400))
    return res
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
