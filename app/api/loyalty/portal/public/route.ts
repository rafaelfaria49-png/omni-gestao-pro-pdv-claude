import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { loyaltyErrorResponse } from "@/lib/loyalty/server/api-auth"
import { queryPortalPublicProgram } from "@/lib/loyalty/server/portal-auth"

/** Página pública do programa: somente regras e benefícios públicos, sem nenhum dado de cliente. */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const storeId = url.searchParams.get("storeId")?.trim() || ""
    if (!storeId) {
      return NextResponse.json({ ok: false, status: "INDISPONIVEL" }, { status: 404 })
    }
    const data = await queryPortalPublicProgram(prisma, storeId, new Date())
    if (!data) {
      return NextResponse.json({ ok: false, status: "INDISPONIVEL" }, { status: 404 })
    }
    return NextResponse.json({ ok: true, status: "REAL", data }, { headers: { "Cache-Control": "no-store" } })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
