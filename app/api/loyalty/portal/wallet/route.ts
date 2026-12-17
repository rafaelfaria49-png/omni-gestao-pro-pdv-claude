import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { assertSameOriginRequest, jsonOk, loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_SESSION_COOKIE,
  authenticatePortalSession,
  queryPortalWallet,
  updatePortalPreferences,
} from "@/lib/loyalty/server/portal-auth"

const patchPrefsSchema = z
  .object({
    offers: z.boolean().optional(),
    balanceAlerts: z.boolean().optional(),
  })
  .refine((v) => v.offers !== undefined || v.balanceAlerts !== undefined, "Informe ao menos uma preferência.")

export async function GET() {
  try {
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    const authRes = await authenticatePortalSession(prisma, { rawToken: raw, now: new Date() })
    if (!authRes.ok) {
      return NextResponse.json(
        { ok: false, code: "PORTAL_ACCESS_DENIED", accessKind: authRes.kind },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      )
    }
    const wallet = await queryPortalWallet(prisma, {
      storeId: authRes.ctx.storeId,
      memberId: authRes.ctx.memberId,
      currentSessionId: authRes.ctx.sessionId,
      now: new Date(),
    })
    if (!wallet) {
      return NextResponse.json(
        { ok: false, code: "LOYALTY_DISABLED" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      )
    }
    return jsonOk(wallet)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

export async function PATCH(req: Request) {
  const csrf = assertSameOriginRequest(req)
  if (csrf) return csrf
  try {
    const cookieStore = await cookies()
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
    const authRes = await authenticatePortalSession(prisma, { rawToken: raw, now: new Date() })
    if (!authRes.ok) {
      return NextResponse.json({ ok: false, code: "PORTAL_ACCESS_DENIED", accessKind: authRes.kind }, { status: 401 })
    }
    const body = patchPrefsSchema.parse(await req.json())
    const updated = await updatePortalPreferences(prisma, {
      storeId: authRes.ctx.storeId,
      memberId: authRes.ctx.memberId,
      offers: body.offers,
      balanceAlerts: body.balanceAlerts,
      now: new Date(),
    })
    return jsonOk({ updated })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
