import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/require-admin"
import { WhatsAppCloudApiError } from "@/lib/whatsapp"
import { listarModelos, ModeloError, pedirModelo } from "@/lib/whatsapp/modelos-servico"
import { guardWhatsAppApiRead, guardWhatsAppApiWrite } from "@/lib/whatsapp/whatsapp-api-guard"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const recusa = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status })
const daMeta = (e: unknown, padrao: string) =>
  e instanceof ModeloError ? recusa(e.message, 409) : e instanceof WhatsAppCloudApiError && e.status < 500 ? recusa(`${padrao} ${e.message.replace(/^WhatsApp Cloud API: /, "A Meta respondeu: ")}`, 502) : recusa(padrao, 502)

/** Modelos da conta da loja na Meta. */
export async function GET(req: Request) {
  const denied = await requireModuleApi(req, "whatsapp")
  if (denied) return denied
  const guard = await guardWhatsAppApiRead(req)
  if (!guard.ok) return guard.response
  try {
    return NextResponse.json({ ok: true, modelos: await listarModelos(guard.storeId) })
  } catch (e) {
    return daMeta(e, "Não consegui buscar os modelos na Meta.")
  }
}

/** Pede à Meta a aprovação de um modelo sugerido. Só ADMIN. */
export async function POST(req: Request) {
  const denied = await requireModuleApi(req, "whatsapp")
  if (denied) return denied
  const admin = await requireAdmin()
  if (!admin.ok) return admin.res
  const guard = await guardWhatsAppApiWrite(req)
  if (!guard.ok) return guard.response
  const nome = ((await req.json().catch(() => null)) as { nome?: unknown } | null)?.nome
  try {
    await pedirModelo(guard.storeId, typeof nome === "string" ? nome : "")
    return NextResponse.json({ ok: true })
  } catch (e) {
    return daMeta(e, "A Meta não aceitou o pedido.")
  }
}
