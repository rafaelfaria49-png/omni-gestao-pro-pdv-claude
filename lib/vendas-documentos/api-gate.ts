import "server-only"
import { NextResponse } from "next/server"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { requireModuleApi } from "@/lib/auth/module-access"
import { canAccessStore, hasModule } from "@/lib/auth/enterprise-permissions"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator"
import { storeIdFromAssistecRequestForRead, storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"
import { resolveBusinessResource } from "@/lib/store-business-capabilities"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"
import type { DocsCtx, Falha } from "./service"

export const NO_STORE = { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } as const

/**
 * Gate da central de documentos (OMNI-PDV-DOCUMENTOS-WHATSAPP-001): sessão + módulo PDV ou
 * Vendas + loja autorizada pela sessão (escrita exige loja explícita). Os documentos de aparelho
 * só entram quando a loja contratou, ligou e instalou Aparelhos por IMEI (mesmas regras do gate
 * de aparelhos).
 */
export async function resolveDocumentosApi(req: Request, write: boolean): Promise<{ ok: true; ctx: DocsCtx; userId: string } | { ok: false; response: NextResponse }> {
  const pdv = await requireModuleApi(req, "pdv")
  if (pdv) {
    const sales = await requireModuleApi(req, "sales")
    if (sales) return { ok: false, response: sales }
  }
  const session = await auth()
  if (!session?.user?.id) return { ok: false, response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401, headers: NO_STORE }) }
  const storeId = (write ? storeIdFromAssistecRequestForWrite(req) : storeIdFromAssistecRequestForRead(req))?.trim()
  if (!storeId) return { ok: false, response: NextResponse.json({ ok: false, error: "Unidade obrigatória: envie o header x-assistec-loja-id." }, { status: 400, headers: NO_STORE }) }
  if (!canAccessStore(session, storeId)) return { ok: false, response: NextResponse.json({ ok: false, error: "Sem permissão para esta unidade" }, { status: 403, headers: NO_STORE }) }
  return {
    ok: true,
    userId: String(session.user.id),
    ctx: {
      storeId,
      actorId: String(session.user.id),
      actorLabel: getOperatorLabelFromSession(session),
      role: session.user.role,
      platform: isPlatformSession(session),
      aparelhos: hasModule(session, "deviceCatalog", storeId) && (await aparelhosAtivos(storeId)),
    },
  }
}

async function aparelhosAtivos(storeId: string): Promise<boolean> {
  const settings = await prisma.storeSettings.findUnique({ where: { storeId }, select: { printerConfig: true } })
  const blob = settings?.printerConfig as { capabilities?: StoreCapabilitiesV1 } | null
  if (!resolveBusinessResource(blob?.capabilities ?? null, "catalog.serializedDevices").requested) return false
  const r = await prisma.$queryRaw<Array<{ t: string | null }>>`SELECT to_regclass('public.aparelhos_fisicos')::text AS t`
  return !!r[0]?.t
}

export function falhaJson(f: Falha): NextResponse {
  return NextResponse.json({ ok: false, code: f.code, error: f.message }, { status: f.status, headers: NO_STORE })
}

export async function lerJson(req: Request, max = 20_000): Promise<Record<string, unknown> | null> {
  const txt = await req.text().catch(() => "")
  if (!txt || txt.length > max) return null
  try {
    const v = JSON.parse(txt)
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch { return null }
}

/** Segredo de assinatura dos links (o mesmo do NextAuth, nunca exposto). */
export function segredoLinks(): string {
  return (process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? "").trim()
}
