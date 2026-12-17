import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import { PORTAL_SESSION_COOKIE, authenticatePortalSession, beginPasskeyRegistration } from "@/lib/loyalty/server/portal-auth"
import { resolveWebAuthnRp } from "@/lib/loyalty/server/portal-webauthn"

export async function POST(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    const authRes = await authenticatePortalSession(prisma, { rawToken: raw, now: new Date() })
    if (!authRes.ok) {
      return NextResponse.json({ ok: false, code: "PORTAL_ACCESS_DENIED", error: "Sessão inválida." }, { status: 401 })
    }
    const { rpId, origin } = resolveWebAuthnRp(req)
    const options = await beginPasskeyRegistration(prisma, {
      storeId: authRes.ctx.storeId,
      programId: authRes.ctx.programId,
      memberId: authRes.ctx.memberId,
      rpId,
      origin,
      now: new Date(),
    })
    return jsonOk(options)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
