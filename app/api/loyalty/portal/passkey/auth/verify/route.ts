import { cookies } from "next/headers"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { LoyaltyError } from "@/lib/loyalty/contracts"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_DEVICE_COOKIE,
  PORTAL_SESSION_COOKIE,
  PORTAL_SESSION_TTL_DAYS,
  extractPortalRateClientKey,
  finishPasskeyAuthentication,
  portalCookieOptions,
  verifyPortalDeviceCookie,
} from "@/lib/loyalty/server/portal-auth"

const authVerifySchema = z.object({
  challenge: z.string().min(16).max(256),
  credentialId: z.string().min(16).max(512),
  clientDataJSON: z.string().min(16).max(4096),
  authenticatorData: z.string().min(16).max(4096),
  signature: z.string().min(16).max(2048),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
})

export async function POST(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const device = verifyPortalDeviceCookie(cookieStore.get(PORTAL_DEVICE_COOKIE)?.value)
    if (!device) {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "DISPOSITIVO_NAO_ATIVADO" })
    }
    const body = authVerifySchema.parse(await req.json())
    const result = await finishPasskeyAuthentication(prisma, {
      storeId: device.storeId,
      programId: device.programId,
      memberId: device.memberId,
      challenge: body.challenge,
      credentialId: body.credentialId,
      clientDataJSON: body.clientDataJSON,
      authenticatorData: body.authenticatorData,
      signature: body.signature,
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
