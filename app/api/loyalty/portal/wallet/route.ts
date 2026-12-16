import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import {
  PORTAL_SESSION_COOKIE,
  authenticatePortalSession,
  queryPortalWallet,
  updatePortalOfferPreference,
} from "@/lib/loyalty/server/portal-auth"

const patchPrefsSchema = z.object({
  offers: z.boolean(),
})

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie")
  if (!header) return null
  for (const part of header.split(";")) {
    const s = part.trim()
    if (s.startsWith(`${name}=`)) return decodeURIComponent(s.slice(name.length + 1))
  }
  return null
}

/** Carteira autenticada do membro (nunca por CPF, telefone ou recibo). */
export async function GET(req: Request) {
  try {
    const rawToken = readCookie(req, PORTAL_SESSION_COOKIE)
    const now = new Date()
    const auth = await authenticatePortalSession(prisma, { rawToken, now })
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, kind: auth.kind },
        { status: auth.kind === "indisponivel" ? 503 : 403, headers: { "Cache-Control": "private, no-store" } },
      )
    }
    const data = await queryPortalWallet(prisma, auth.ctx, now)
    if (!data) {
      return NextResponse.json(
        { ok: false, kind: "indisponivel" },
        { status: 503, headers: { "Cache-Control": "private, no-store" } },
      )
    }
    return NextResponse.json({ ok: true, status: "REAL", data }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

/** Atualiza preferências opcionais do próprio membro autenticado. */
export async function PATCH(req: Request) {
  try {
    const rawToken = readCookie(req, PORTAL_SESSION_COOKIE)
    const now = new Date()
    const auth = await authenticatePortalSession(prisma, { rawToken, now })
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, kind: auth.kind },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      )
    }
    const body = patchPrefsSchema.parse(await req.json())
    const consent = await updatePortalOfferPreference(prisma, auth.ctx, body.offers, now)
    return NextResponse.json(
      { ok: true, data: { offers: consent.granted, at: consent.at.toISOString() } },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
