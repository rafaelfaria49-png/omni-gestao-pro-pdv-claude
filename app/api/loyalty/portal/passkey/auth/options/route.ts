import { cookies } from "next/headers"
import { prisma } from "@/lib/prisma"
import { LoyaltyError } from "@/lib/loyalty/contracts"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_DEVICE_COOKIE,
  beginPasskeyAuthentication,
  extractPortalRateClientKey,
  verifyPortalDeviceCookie,
} from "@/lib/loyalty/server/portal-auth"
import { resolveWebAuthnRp } from "@/lib/loyalty/server/portal-webauthn"

export async function POST(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const device = verifyPortalDeviceCookie(cookieStore.get(PORTAL_DEVICE_COOKIE)?.value)
    if (!device) {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "DISPOSITIVO_NAO_ATIVADO" })
    }
    const { rpId, origin } = resolveWebAuthnRp(req)
    const options = await beginPasskeyAuthentication(prisma, {
      storeId: device.storeId,
      programId: device.programId,
      memberId: device.memberId,
      rpId,
      origin,
      clientKey: extractPortalRateClientKey(req),
      now: new Date(),
    })
    return jsonOk(options)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
