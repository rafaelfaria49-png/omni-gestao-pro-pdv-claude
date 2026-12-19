import { NextResponse } from "next/server"
import { z } from "zod"
import bcrypt from "bcryptjs"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { actorMayManageUser, assertActorMayAssignRole, canAccessAdminUsersApi, normalizeAllowedStoreIdsForActor } from "@/lib/auth/admin-users-policy"
import { isPlatformAuthority, isPlatformSession } from "@/lib/auth/access-policy"
import { newPasswordSchema } from "@/lib/auth/password-policy"
import { adminUserSelect as userSelect } from "@/lib/auth/admin-user-select"
import { canUseModule } from "@/lib/auth/enterprise-permissions"
import { buildAdminUserPatchChanges, resolveAuditStoreIdForUser } from "@/lib/config-audit/admin-user"
import { recordConfigAuditFromSession } from "@/lib/config-audit/record"
import { ehRecusaPorAssinatura } from "@/lib/saas/escrita-permitida"
import { resolverOperadorPlataforma } from "@/lib/saas/plataforma/rbac-core"
import { assertVagaUsuario } from "@/lib/saas/vagas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
const schema = z.object({ name: z.string().trim().min(1).max(200).optional(),
  role: z.enum(["SUPER_ADMIN", "ADMIN", "GERENTE", "OPERADOR", "CAIXA", "TECNICO", "VENDEDOR"]).optional(),
  active: z.boolean().optional(), lojaId: z.string().trim().min(1).nullable().optional(),
  allowedStoreIds: z.array(z.string().trim().min(1)).optional(), password: newPasswordSchema.optional(),
  accessScope: z.enum(["STORE", "PLATFORM"]).optional(),
}).strict()
const error = (message: string, status: number) => NextResponse.json({ ok: false, error: message }, { status })

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session || !canAccessAdminUsersApi(session)) return error("Não autorizado a alterar usuários.", 403)
  const { id } = await ctx.params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success || !Object.keys(parsed.data).length) return error("Dados inválidos.", 400)
  const b = parsed.data
  try {
    const existing = await prisma.adminUser.findUnique({ where: { id }, include: { adminUserStores: true } })
    if (!existing || !actorMayManageUser(session, existing)) return error("Usuário indisponível para este ator.", 403)
    const targetStores = [...existing.adminUserStores.map((s) => s.storeId), ...(existing.lojaId ? [existing.lojaId] : [])]
    if (targetStores.some((sid) => !canUseModule(session, "settings", sid))) return error("Gestão de equipe não liberada nesta unidade.", 403)
    if (b.role) assertActorMayAssignRole(session, b.role)
    if (b.accessScope !== undefined || b.role === "SUPER_ADMIN") {
      if (!isPlatformSession(session)) return error("Somente a plataforma altera autoridade.", 403)
      const op = await resolverOperadorPlataforma(prisma, session, { falharSeTabelaAusente: false })
      if (!op.ok || op.operador.papel !== "PLATFORM_ADMIN") return error("Autoridade PLATFORM_ADMIN obrigatória.", 403)
    }
    // O responsável não pode ser desativado, rebaixado ou ter credenciais trocadas pela gestão de equipe.
    if (isPlatformAuthority(existing) && (b.active === false || b.role || b.accessScope || b.password)) return error("Conta da plataforma protegida. Use segurança da própria conta para senha.", 403)
    if (id === session.user.id && (b.role || b.active === false || b.accessScope)) return error("Não é possível alterar o próprio acesso por aqui.", 403)
    const role = b.role ?? existing.role
    const accessScope = b.accessScope ?? existing.accessScope
    if (role === "SUPER_ADMIN" && accessScope !== "PLATFORM") return error("SUPER_ADMIN exige autoridade explícita.", 400)
    const ids = normalizeAllowedStoreIdsForActor(session, b.allowedStoreIds ?? existing.adminUserStores.map((s) => s.storeId))
    if (ids.some((sid) => !canUseModule(session, "settings", sid))) return error("Gestão de equipe não liberada nesta unidade.", 403)
    const lojaId = b.lojaId !== undefined ? b.lojaId : existing.lojaId
    normalizeAllowedStoreIdsForActor(session, lojaId ? [lojaId] : [])
    if (accessScope === "STORE" && !ids.length) return error("Informe ao menos uma unidade.", 400)
    if (lojaId && !ids.includes(lojaId)) return error("A loja principal deve pertencer às unidades permitidas.", 400)
    if (await prisma.store.count({ where: { id: { in: ids } } }) !== ids.length) return error("Unidade inválida.", 400)
    const password = b.password ? await bcrypt.hash(b.password, 12) : undefined
    const { user, ids: idsGravados, antes } = await prisma.$transaction(async (tx) => {
      // A revalidação do supervisor segura conta → pertenças na mesma ordem.
      await tx.$queryRaw`SELECT "id" FROM "admin_users" WHERE "id" = ${id} FOR UPDATE`
      // SAAS-002: só o que passa a OCUPAR vaga é conferido (reativar, voltar de plataforma, nova loja).
      // Renomear, trocar senha, desativar ou remover loja nunca é barrado pelo limite.
      // O estado é RELIDO aqui, depois do FOR UPDATE, e TUDO o que decide a gravação sai dele — o
      // "antes" e o "depois" (ativo, papel, escopo, lojas, loja principal, toAdd/toRemove). A leitura
      // de fora da transação pode estar velha: outra requisição reativou o usuário ou mudou as lojas
      // durante o bcrypt (P1-01 / R-01). As validações que dependem do estado são refeitas sobre ele.
      const atual = await tx.adminUser.findUnique({ where: { id }, select: { id: true, active: true, role: true, accessScope: true, lojaId: true, adminUserStores: { select: { storeId: true } } } })
      if (!atual || !actorMayManageUser(session, atual)) throw new RecusaPatch("Usuário indisponível para este ator.", 403)
      const atuais = atual.adminUserStores.map((s) => s.storeId)
      if ([...atuais, ...(atual.lojaId ? [atual.lojaId] : [])].some((sid) => !canUseModule(session, "settings", sid))) throw new RecusaPatch("Gestão de equipe não liberada nesta unidade.", 403)
      if (isPlatformAuthority(atual) && (b.active === false || b.role || b.accessScope || b.password)) throw new RecusaPatch("Conta da plataforma protegida. Use segurança da própria conta para senha.", 403)
      const roleTx = b.role ?? atual.role
      const scopeTx = b.accessScope ?? atual.accessScope
      if (roleTx === "SUPER_ADMIN" && scopeTx !== "PLATFORM") throw new RecusaPatch("SUPER_ADMIN exige autoridade explícita.", 400)
      const idsTx = b.allowedStoreIds ? ids : normalizeAllowedStoreIdsForActor(session, atuais)
      if (idsTx.some((sid) => !canUseModule(session, "settings", sid))) throw new RecusaPatch("Gestão de equipe não liberada nesta unidade.", 403)
      const lojaTx = b.lojaId !== undefined ? b.lojaId : atual.lojaId
      if (scopeTx === "STORE" && !idsTx.length) throw new RecusaPatch("Informe ao menos uma unidade.", 400)
      if (lojaTx && !idsTx.includes(lojaTx)) throw new RecusaPatch("A loja principal deve pertencer às unidades permitidas.", 400)
      const prevIds = new Set(atuais)
      const nextIds = new Set(idsTx)
      const toRemove = [...prevIds].filter((sid) => !nextIds.has(sid))
      const toAdd = idsTx.filter((sid) => !prevIds.has(sid))
      const novas = lojasQuePassamAOcupar(
        { active: atual.active, plataforma: isPlatformAuthority(atual), lojas: atuais, lojaId: atual.lojaId },
        { active: b.active ?? atual.active, plataforma: isPlatformAuthority({ role: roleTx, accessScope: scopeTx }), lojas: idsTx, lojaId: lojaTx },
      )
      if (novas.length) await assertVagaUsuario(tx, novas, { adminUserId: id })
      if (toRemove.length) {
        await tx.adminUserStore.deleteMany({ where: { adminUserId: id, storeId: { in: toRemove } } })
      }
      const gravado = await tx.adminUser.update({ where: { id }, data: {
        name: b.name, role: roleTx, active: b.active, accessScope: scopeTx, lojaId: lojaTx,
        ...(password ? { password, mustChangePassword: true } : {}), sessionVersion: { increment: 1 },
        ...(toAdd.length ? { adminUserStores: { create: toAdd.map((storeId) => ({ storeId })) } } : {}),
      }, select: userSelect })
      return { user: gravado, ids: idsTx, antes: atual }
    })
    try {
      await recordConfigAuditFromSession(req, session, {
        storeId: resolveAuditStoreIdForUser(user.lojaId, idsGravados), section: "usuarios",
        changes: buildAdminUserPatchChanges(
          // "Antes" da auditoria = linha relida na transação (N-01), não a leitura de fora.
          { ...existing, ...antes, storeIds: antes.adminUserStores.map((s) => s.storeId) },
          { ...user, storeIds: idsGravados }, b,
        ),
      })
    } catch { /* auditoria não bloqueia o save; senha é somente o marcador "alterada" */ }
    return NextResponse.json({ ok: true, user: { ...user, storeIds: idsGravados } })
  } catch (e) {
    if (e instanceof RecusaPatch) return error(e.message, e.status)
    if (ehRecusaPorAssinatura(e)) return NextResponse.json({ ok: false, error: e.message, code: e.codigo }, { status: 403, headers: { "Cache-Control": "no-store" } })
    if (e instanceof Error && /permissão|Unidade/.test(e.message)) return error(e.message, 403)
    return error("Não foi possível alterar o usuário.", 400)
  }
}

type OcupacaoUsuario = { active: boolean; plataforma: boolean; lojas: string[]; lojaId: string | null }
/** Recusa decidida DENTRO da transação (estado relido): nada foi gravado. */
class RecusaPatch extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "RecusaPatch" }
}

/** Lojas em que o usuário passa a ocupar vaga (vínculos explícitos; sem vínculo, a loja principal). */

function lojasQuePassamAOcupar(antes: OcupacaoUsuario, depois: OcupacaoUsuario): string[] {
  const efetivas = (u: OcupacaoUsuario) => (u.lojas.length ? u.lojas : u.lojaId ? [u.lojaId] : [])
  if (!depois.active || depois.plataforma) return []
  const ocupavaAntes = antes.active && !antes.plataforma ? new Set(efetivas(antes)) : new Set<string>()
  return efetivas(depois).filter((sid) => !ocupavaAntes.has(sid))
}
