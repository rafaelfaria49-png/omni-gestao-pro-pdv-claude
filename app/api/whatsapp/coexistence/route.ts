import { NextResponse } from "next/server"
import { requireModuleApi } from "@/lib/auth/module-access"
import { requireAdmin } from "@/lib/require-admin"
import { prisma } from "@/lib/prisma"
import { guardWhatsAppApiWrite } from "@/lib/whatsapp/whatsapp-api-guard"
import { concluirCoexistencia, readCoexConfig } from "@/lib/whatsapp/coexistence-onboarding"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/** Configuração pública do Embedded Signup + número já vinculado à loja ativa. Só ADMIN. */
export async function GET(req: Request) {
  const denied = await requireModuleApi(req, "whatsapp")
  if (denied) return denied
  const admin = await requireAdmin()
  if (!admin.ok) return admin.res
  const guard = await guardWhatsAppApiWrite(req)
  if (!guard.ok) return guard.response
  const cfg = readCoexConfig(guard.storeId)
  const numeros = await prisma.whatsAppPhoneNumber.findMany({
    where: { storeId: guard.storeId },
    select: { phoneNumberId: true, displayPhone: true, active: true, tokenEnvKey: true },
  })
  return NextResponse.json({
    ok: true,
    storeId: guard.storeId,
    configurado: !!cfg,
    appId: cfg?.appId ?? null,
    configId: cfg?.configId ?? null,
    numeros: numeros.map((n) => ({ ...n, tokenPresente: !!(process.env[n.tokenEnvKey] ?? "").trim() })),
  })
}

/** Conclui o Coexistence (troca o code, valida o número, vincula à loja, webhooks e sync). Só ADMIN. */
export async function POST(req: Request) {
  const denied = await requireModuleApi(req, "whatsapp")
  if (denied) return denied
  const admin = await requireAdmin()
  if (!admin.ok) return admin.res
  const guard = await guardWhatsAppApiWrite(req)
  if (!guard.ok) return guard.response
  const cfg = readCoexConfig(guard.storeId)
  if (!cfg) return NextResponse.json({ ok: false, error: "Embedded Signup não configurado no servidor." }, { status: 503 })

  const body = (await req.json().catch(() => null)) as { code?: unknown; wabaId?: unknown; phoneNumberId?: unknown } | null
  const r = await concluirCoexistencia(
    {
      storeId: guard.storeId,
      code: String(body?.code ?? ""),
      wabaId: String(body?.wabaId ?? "").trim(),
      phoneNumberId: String(body?.phoneNumberId ?? "").trim(),
      actor: admin.admin.name,
    },
    cfg,
  )
  if (!r.ok) return NextResponse.json({ ok: false, error: r.message, code: r.code, steps: r.steps }, { status: r.status })
  return NextResponse.json(r)
}
