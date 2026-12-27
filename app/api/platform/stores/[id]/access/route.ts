import { NextResponse } from "next/server"
import { auth } from "@/auth"
import { isPlatformSession, parseModuleAccess, resolveStoreModules } from "@/lib/auth/access-policy"
import { recordConfigAuditFromSession } from "@/lib/config-audit/record"
import { prisma } from "@/lib/prisma"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session || !isPlatformSession(session) || session.user.mustChangePassword) return NextResponse.json({ ok: false, error: "Somente a plataforma altera módulos." }, { status: 403 })
  const raw = await req.json().catch(() => null)
  const policy = parseModuleAccess(raw)
  if (!policy || Object.keys(raw).some((k) => !["version", "modules"].includes(k))) return NextResponse.json({ ok: false, error: "Política inválida." }, { status: 400 })
  const { id } = await ctx.params
  try {
    const before = await prisma.store.findUnique({ where: { id }, select: { moduleAccess: true } })
    const store = await prisma.store.update({ where: { id }, data: { moduleAccess: policy }, select: { id: true, moduleAccess: true, updatedAt: true } })
    const antes = resolveStoreModules(before?.moduleAccess ?? null)
    const liberados = policy.modules.filter((m) => !antes.includes(m))
    const retirados = antes.filter((m) => !policy.modules.includes(m))
    try {
      await recordConfigAuditFromSession(req, session, {
        storeId: id, section: "geral",
        changes: [
          ...(liberados.length ? [{ field: "modulos.liberados", oldValue: null, newValue: liberados.join(", "), area: "modulos" as const }] : []),
          ...(retirados.length ? [{ field: "modulos.retirados", oldValue: retirados.join(", "), newValue: null, area: "modulos" as const }] : []),
        ],
      })
    } catch { /* auditoria não bloqueia o save, como nas demais configurações */ }
    return NextResponse.json({ ok: true, store }, { headers: { "Cache-Control": "no-store" } })
  } catch { return NextResponse.json({ ok: false, error: "Unidade indisponível." }, { status: 404 }) }
}
