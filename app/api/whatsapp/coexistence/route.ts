import { NextResponse } from "next/server"
import { requireModuleApi } from "@/lib/auth/module-access"
import { requireAdmin } from "@/lib/require-admin"
import { prisma } from "@/lib/prisma"
import { isClientStoreId } from "@/lib/store-defaults"
import { guardWhatsAppApiWrite } from "@/lib/whatsapp/whatsapp-api-guard"
import { concluirCoexistencia, desligarNumero, readCoexConfig } from "@/lib/whatsapp/coexistence-onboarding"
import { conferirConexao } from "@/lib/whatsapp/saude-conexao"
import { resolveCredentialsFromRow } from "@/lib/whatsapp/store-credentials"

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
    where: { storeId: guard.storeId, active: true },
    orderBy: { createdAt: "asc" },
    select: { phoneNumberId: true, displayPhone: true, wabaId: true, storeId: true, tokenEnvKey: true, tokenCifrado: true, tokenExpiraEm: true },
  })
  // Só vai ao navegador o que a tela mostra: nem a chave, nem o nome da variável do servidor.
  const situacoes = await Promise.all(numeros.map((n) => {
    const creds = resolveCredentialsFromRow(n)
    return creds ? conferirConexao(creds) : { estado: "vencida" as const, pendencias: [] }
  }))
  return NextResponse.json({
    ok: true,
    storeId: guard.storeId,
    configurado: !!cfg && (!!cfg.cofre || !isClientStoreId(guard.storeId)),
    appId: cfg?.appId ?? null,
    configId: cfg?.configId ?? null,
    numeros: numeros.map((n, i) => ({
      phoneNumberId: n.phoneNumberId, displayPhone: n.displayPhone, wabaId: n.wabaId,
      venceEm: n.tokenCifrado ? n.tokenExpiraEm : null, situacao: situacoes[i],
    })),
  })
}

/** Para de usar o número nesta loja e apaga a chave guardada. Só ADMIN. */
export async function DELETE(req: Request) {
  const denied = await requireModuleApi(req, "whatsapp")
  if (denied) return denied
  const admin = await requireAdmin()
  if (!admin.ok) return admin.res
  const guard = await guardWhatsAppApiWrite(req)
  if (!guard.ok) return guard.response
  const phoneNumberId = new URL(req.url).searchParams.get("numero")?.trim() ?? ""
  const ok = await desligarNumero({ storeId: guard.storeId, phoneNumberId, actor: admin.admin.name })
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: "Este número não está ligado a esta loja." }, { status: 404 })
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
  if (!cfg) return NextResponse.json({ ok: false, error: "A conexão com a Meta ainda não foi configurada neste sistema." }, { status: 503 })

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
