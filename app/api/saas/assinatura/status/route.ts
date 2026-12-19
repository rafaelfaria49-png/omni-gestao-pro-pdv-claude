import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { auth } from "@/auth"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { canAccessStore } from "@/lib/auth/enterprise-permissions"
import { prisma } from "@/lib/prisma"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"
import { entitlementDaLojaNaTx } from "@/lib/saas/escrita-permitida"
import { lerSaasFlags } from "@/lib/saas/flags"
import { montarStatusAssinatura } from "@/lib/saas/status-assinatura"
import { contarUsuariosDaLoja } from "@/lib/saas/vagas"

/**
 * GET /api/saas/assinatura/status — situação comercial da loja ativa para a faixa do topo (SAAS-002).
 *
 * Leitura pura (permitida em qualquer modo). Loja: `?storeId=`, senão o cookie da loja ativa, senão
 * a loja principal da sessão — sempre conferida contra as lojas da sessão. Sem enforcement efetivo,
 * loja legada ou sessão da plataforma: `{ comercial: false }` (nenhuma faixa).
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
const NO_STORE = { "Cache-Control": "no-store" }

export async function GET(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401, headers: NO_STORE })
  if (isPlatformSession(session) || !lerSaasFlags().entitlementEnforceEfetivo) {
    return NextResponse.json({ ok: true, status: { comercial: false } }, { headers: NO_STORE })
  }
  const pedido = new URL(req.url).searchParams.get("storeId")?.trim()
  const doCookie = (await cookies()).get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value?.trim()
  const storeId = pedido || doCookie || session.user.lojaId || session.user.allowedStoreIds?.[0] || ""
  if (!canAccessStore(session, storeId)) return NextResponse.json({ ok: false, error: "Unidade não permitida." }, { status: 403, headers: NO_STORE })
  try {
    const lido = await entitlementDaLojaNaTx(prisma, storeId)
    if (!lido) return NextResponse.json({ ok: true, status: { comercial: false } }, { headers: NO_STORE })
    const usados = await contarUsuariosDaLoja(prisma, storeId, null)
    return NextResponse.json({ ok: true, storeId, status: montarStatusAssinatura(lido.entitlement, lido.agora, usados) }, { headers: NO_STORE })
  } catch {
    return NextResponse.json({ ok: false, error: "Situação da assinatura indisponível agora." }, { status: 503, headers: NO_STORE })
  }
}
