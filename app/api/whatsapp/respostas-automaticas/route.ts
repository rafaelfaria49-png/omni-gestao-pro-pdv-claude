import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/require-admin"
import { lerAjuste } from "@/lib/whatsapp/resposta-automatica/regra"
import { envioLiberado, lerAjusteDaLoja, salvarAjusteDaLoja, ultimosRegistros } from "@/lib/whatsapp/resposta-automatica/servico"
import { guardWhatsAppApiRead, guardWhatsAppApiWrite } from "@/lib/whatsapp/whatsapp-api-guard"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const recusa = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status })

export async function GET(req: Request) {
  const denied = await requireModuleApi(req, "whatsapp")
  if (denied) return denied
  const guard = await guardWhatsAppApiRead(req)
  if (!guard.ok) return guard.response
  try {
    const [ajuste, registros, admin] = await Promise.all([lerAjusteDaLoja(guard.storeId), ultimosRegistros(guard.storeId), requireAdmin()])
    return NextResponse.json({ ok: true, ajuste, registros, envioLiberado: envioLiberado(), podeEditar: admin.ok })
  } catch {
    return recusa("Não consegui abrir a resposta automática.", 500)
  }
}

/** Liga, desliga e escolhe os assuntos. Só ADMIN. */
export async function PUT(req: Request) {
  const denied = await requireModuleApi(req, "whatsapp")
  if (denied) return denied
  const admin = await requireAdmin()
  if (!admin.ok) return admin.res
  const guard = await guardWhatsAppApiWrite(req)
  if (!guard.ok) return guard.response
  const o = (await req.json().catch(() => null)) as { modo?: unknown; config?: unknown } | null
  if (!o) return recusa("Não entendi o pedido.", 400)
  try {
    const ajuste = lerAjuste(o.modo, o.config)
    const problema = await salvarAjusteDaLoja(guard.storeId, ajuste, { id: admin.admin.id, nome: admin.admin.name })
    return problema ? recusa(problema, 400) : NextResponse.json({ ok: true, ajuste })
  } catch {
    return recusa("Não consegui salvar. Tente de novo.", 500)
  }
}
