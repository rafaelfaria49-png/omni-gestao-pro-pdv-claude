import { NextResponse } from "next/server"
import { auth } from "@/auth"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { recordConfigAuditFromSession } from "@/lib/config-audit/record"
import { gestorMoneyAtivo } from "@/lib/gastos/ativacao"
import { AcessoPerfilError } from "@/lib/gastos/membros"
import { liberacaoSchema, listarLiberacoes, salvarLiberacao } from "@/lib/gestor-money/liberacao/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const responder = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } })
const MENSAGENS: Record<string, string> = {
  modulo_desligado: "O Gestor Money está desligado neste servidor.",
  loja_inexistente: "Loja não encontrada.",
  loja_sem_administrador: "Esta loja não tem um administrador ativo. Crie o acesso da loja antes de liberar.",
  perfil_inativo: "O perfil financeiro desta loja está desativado. Nada foi mudado.",
}

async function plataforma() {
  const session = await auth()
  return session && isPlatformSession(session) && !session.user.mustChangePassword ? session : null
}

/** Estado do Gestor Money em cada loja. Só a plataforma. */
export async function GET() {
  if (!await plataforma()) return responder({ ok: false, error: "Somente a plataforma vê as liberações." }, 403)
  if (!gestorMoneyAtivo()) return responder({ ok: true, ligado: false, lojas: [] })
  try { return responder({ ok: true, ligado: true, lojas: await listarLiberacoes() }) } catch {
    return responder({ ok: false, error: "Não foi possível consultar as liberações agora." }, 503)
  }
}

export async function PUT(req: Request) {
  const session = await plataforma()
  if (!session) return responder({ ok: false, error: "Somente a plataforma libera o Gestor Money." }, 403)
  const parsed = liberacaoSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return responder({ ok: false, error: "Confira os dados da liberação." }, 422)
  try {
    const r = await salvarLiberacao(parsed.data, session.user.id)
    const mudou = (field: string, antes: unknown, depois: unknown) =>
      antes === depois ? [] : [{ field, oldValue: antes ?? null, newValue: depois ?? null, area: "modulos" as const }]
    try {
      await recordConfigAuditFromSession(req, session, { storeId: parsed.data.storeId, section: "geral", changes: [
        ...mudou("gestorMoney.liberado", r.antes?.ativo ?? false, r.depois.ativo),
        ...mudou("gestorMoney.whatsapp", r.antes?.whatsapp ?? false, r.depois.whatsapp),
        ...mudou("gestorMoney.leiturasIaMes", r.antes?.leiturasIaMes ?? null, r.depois.leiturasIaMes),
        ...(r.financeiroLiberado ? [{ field: "modulos.liberados", oldValue: null, newValue: "finance", area: "modulos" as const }] : []),
      ] })
    } catch { /* auditoria não bloqueia o save, como nas demais configurações */ }
    return responder({ ok: true, nome: r.nome, ativo: r.depois.ativo, financeiroLiberado: r.financeiroLiberado })
  } catch (e) {
    // Por `code`, não por `instanceof`: a classe pode vir de outro pacote do Next.
    const code = (e as Partial<AcessoPerfilError>)?.code ?? ""
    return MENSAGENS[code] ? responder({ ok: false, error: MENSAGENS[code] }, (e as AcessoPerfilError).status ?? 409)
      : responder({ ok: false, error: "Não foi possível salvar agora. Nada foi mudado. Tente de novo." }, 503)
  }
}
