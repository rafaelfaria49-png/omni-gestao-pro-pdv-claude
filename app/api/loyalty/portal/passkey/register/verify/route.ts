import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import { PORTAL_SESSION_COOKIE, authenticatePortalSession, finishPasskeyRegistration } from "@/lib/loyalty/server/portal-auth"

const registerVerifySchema = z.object({
  challenge: z.string().min(16).max(256),
  credentialId: z.string().min(16).max(512).optional(),
  clientDataJSON: z.string().min(16).max(4096),
  attestationObject: z.string().min(32).max(16384),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
  transports: z.array(z.string().max(32)).max(8).optional(),
})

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
    const body = registerVerifySchema.parse(await req.json())
    const out = await finishPasskeyRegistration(prisma, {
      storeId: authRes.ctx.storeId,
      programId: authRes.ctx.programId,
      memberId: authRes.ctx.memberId,
      challenge: body.challenge,
      credentialId: body.credentialId,
      clientDataJSON: body.clientDataJSON,
      attestationObject: body.attestationObject,
      deviceLabel: body.deviceLabel,
      transports: body.transports,
      now: new Date(),
    })
    return jsonOk(out, 201)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
