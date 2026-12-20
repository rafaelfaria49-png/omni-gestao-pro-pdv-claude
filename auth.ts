import NextAuth from "next-auth"
import Credentials from "next-auth/providers/credentials"
import { z } from "zod"
import { authConfig } from "./auth.config"
import { prisma } from "@/lib/prisma"
import bcrypt from "bcryptjs"
import { isPlatformAuthority, resolveStoreModules } from "@/lib/auth/access-policy"
import { isSessionRevocationEnabled, prismaAdminSessionStore, resolveAdminSession } from "@/lib/auth/admin-session"
import { calcularEntitlementsSombra } from "@/lib/saas/entitlement-sombra"
import { modulosDoPlano } from "@/lib/saas/enforcement"
import { lerSaasFlags } from "@/lib/saas/flags"

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
})

const sessionStore = prismaAdminSessionStore(prisma)

/**
 * Lojas do token. Com enforcement efetivo traz também `organizationId` (recorte de módulos falha
 * fechado). Coluna ausente (migration do SaaS não aplicada, Prisma P2022) ⇒ não existe loja comercial:
 * cai na consulta de sempre. Flag desligada ⇒ consulta idêntica à anterior.
 */
async function lerLojasDoToken(ids: string[], enforceEfetivo: boolean): Promise<{ id: string; moduleAccess: unknown; organizationId?: string | null }[]> {
  if (enforceEfetivo) {
    try {
      return await prisma.store.findMany({ where: { id: { in: ids } }, select: { id: true, moduleAccess: true, organizationId: true } })
    } catch (e) {
      if ((e as { code?: string })?.code !== "P2022") throw e
    }
  }
  return prisma.store.findMany({ where: { id: { in: ids } }, select: { id: true, moduleAccess: true } })
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  events: {
    // Logout revoga SÓ esta sessão (outros dispositivos e usuários seguem ativos).
    async signOut(message) {
      if (!isSessionRevocationEnabled()) return
      const token = "token" in message ? message.token : undefined
      if (!token?.sub) return
      // Uma nova tentativa; se ainda falhar, registra falha genérica sem expor o sid.
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          let sid = token.sid
          if (sid == null) {
            // JWT legado sem sid: garante registro determinístico pelo jti antes de revogar.
            const legacy = await resolveAdminSession(sessionStore, {
              sid,
              jti: token.jti,
              userId: token.sub,
              isSignIn: false,
            })
            if (!legacy.ok) return
            sid = legacy.sid
          }
          if (typeof sid === "string") {
            await sessionStore.revoke(sid, "logout")
          }
          return
        } catch {
          if (attempt === 2) console.error("[auth] session_revoke_failed")
        }
      }
    },
  },
  logger: { error() { console.error("[auth] authentication_failed") } },
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user }) {
      if (user) token.sessionVersion = user.sessionVersion ?? 0
      if (!token.sub) return null
      // Nunca confiar no payload de update(). Relê autoridade e revogação por operação.
      const current = await prisma.adminUser.findUnique({
        where: { id: token.sub },
        include: { adminUserStores: { select: { storeId: true } } },
      })
      if (!current || !current.active || (token.sessionVersion ?? 0) !== current.sessionVersion) return null
      // Revogação por sessão no servidor: token de sessão encerrada (logout), expirada ou alheia
      // não vale mais, mesmo que o cookie volte por resposta atrasada ou cópia.
      if (isSessionRevocationEnabled()) {
        const session = await resolveAdminSession(sessionStore, { sid: token.sid, jti: token.jti, userId: current.id, isSignIn: Boolean(user) })
        if (!session.ok) return null
        token.sid = session.sid
      }
      // OMNI-SAAS-004B (D-12 / P0-1): relê `platform_operator_roles` no banco para impedir que
      // PLATFORM_SUPORTE ou operadores REVOGADOS herdem `platformAuthority=true` ou `storeAccess="all"`.
      let registroD12: { papel: string; revogadoEm: Date | null } | null = null
      if (current.accessScope !== "STORE") {
        try {
          const linhas = await prisma.$queryRaw<{ papel: string; revogadoEm: Date | null }[]>`
            SELECT "papel", "revogadoEm" FROM "platform_operator_roles" WHERE "adminUserId" = ${current.id} LIMIT 1`
          registroD12 = linhas[0] ?? null
        } catch (e) {
          const err = e as { code?: string; meta?: { code?: string }; message?: string } | null
          const tabelaAusente =
            err?.code === "P2021" ||
            err?.code === "P2022" ||
            err?.meta?.code === "42P01" ||
            /platform_operator_roles.*does not exist/i.test(String(err?.message ?? ""))
          if (!tabelaAusente) throw e
        }
      }
      const revogadoD12 = registroD12 !== null && registroD12.revogadoEm !== null
      const suporteD12 = !revogadoD12 && registroD12?.papel === "PLATFORM_SUPORTE" && current.accessScope !== "STORE"
      const platform =
        !revogadoD12 &&
        !suporteD12 &&
        isPlatformAuthority(current) &&
        (!registroD12 || registroD12.papel === "PLATFORM_ADMIN")
      const platformOperatorRole: "PLATFORM_ADMIN" | "PLATFORM_SUPORTE" | null =
        platform ? "PLATFORM_ADMIN" : suporteD12 ? "PLATFORM_SUPORTE" : null

      const memberships = current.adminUserStores.map((s) => s.storeId)
      const ids = memberships.length ? memberships : current.lojaId ? [current.lojaId] : []
      const enforceEfetivo = lerSaasFlags().entitlementEnforceEfetivo
      const semLojasPorPapel = platform || suporteD12 || (revogadoD12 && current.accessScope === "PLATFORM")
      const stores: { id: string; moduleAccess: unknown; organizationId?: string | null }[] = semLojasPorPapel ? [] : await lerLojasDoToken(ids, enforceEfetivo)
      token.name = current.name
      token.email = current.email
      token.role = current.role
      token.accessScope = current.accessScope
      token.platformAuthority = platform
      token.platformOperatorRole = platformOperatorRole
      token.billingAccess = Boolean(current.stripeCustomerId && current.stripeSubscriptionId)
      token.lojaId = current.lojaId
      token.storeAccess = platform ? "all" : "restricted"
      token.allowedStoreIdsJson = JSON.stringify(stores.map((s) => s.id))
      token.storeModules = Object.fromEntries(stores.map((s) => [s.id, resolveStoreModules(s.moduleAccess)]))
      token.mustChangePassword = current.mustChangePassword
      // OMNI-SAAS-001A/002 — entitlement comercial por loja, recalculado a cada resolução. Nunca
      // derruba o login (falha = claim ausente; os gates consultam o banco nesse caso).
      // SAAS-002 com `SAAS_ENTITLEMENT_ENFORCE=on`: o claim é APLICADO pelos gates e, nas lojas com
      // organização, os módulos ficam restritos aos do plano contratado (o plano nunca concede módulo
      // fora dele, mesmo que `Store.moduleAccess` tenha sido ampliado). Lojas legadas: inalteradas.
      const planos: Record<string, string | null> = {}
      const storeEntitlements = platform ? undefined : await calcularEntitlementsSombra(prisma, stores.map((s) => s.id), { planos })
      if (storeEntitlements) token.storeEntitlements = storeEntitlements
      else delete token.storeEntitlements
      if (enforceEfetivo && token.storeModules) {
        for (const s of stores) {
          const comercial = Boolean(s.organizationId) || s.id in planos
          if (!comercial || !token.storeModules[s.id]) continue
          // Falha fechada (P2-02): sem o claim calculado, loja comercial fica sem módulos neste token
          // (o próximo `auth()` recalcula); nunca herda `Store.moduleAccess` sem o recorte do plano.
          token.storeModules[s.id] = storeEntitlements && s.id in planos ? modulosDoPlano(planos[s.id], token.storeModules[s.id]) : []
        }
      }
      return token
    },
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Senha", type: "password" },
      },
      async authorize(credentials) {
        const parsed = loginSchema.safeParse(credentials)
        if (!parsed.success) return null

        const user = await prisma.adminUser.findUnique({
          where: { email: parsed.data.email.trim().toLowerCase() },
        })
        if (!user) return null
        if (user.active === false) return null

        const valid = await bcrypt.compare(parsed.data.password, user.password)
        if (!valid) return null

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role as string,
          lojaId: user.lojaId ?? null,
          storeAccess: "restricted" as const,
          sessionVersion: user.sessionVersion,
        }
      },
    }),
  ],
})
