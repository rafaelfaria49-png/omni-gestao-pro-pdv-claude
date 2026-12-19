import type { DefaultSession } from "next-auth"
import type {} from "next-auth/jwt"

declare module "next-auth" {
  interface Session {
    user: {
      id: string
      role: string
      lojaId: string | null
      /** "all" = qualquer loja; "restricted" = apenas `allowedStoreIds`. */
      storeAccess: "all" | "restricted"
      allowedStoreIds?: string[]
      platformAuthority?: boolean
      /** OMNI-SAAS-004B (D-12): papel operacional da plataforma resolvido do banco. */
      platformOperatorRole?: "PLATFORM_ADMIN" | "PLATFORM_SUPORTE" | null
      billingAccess?: boolean
      accessScope?: string | null
      mustChangePassword?: boolean
      sessionVersion?: number
      storeModules?: Record<string, import("@/lib/auth/access-policy").AccessModule[]>
      /**
       * OMNI-SAAS-002 — modo de acesso comercial por loja (recalculado pelo callback `jwt` a cada
       * `auth()`). Ausente = não calculado; mapa presente + loja ausente = legado (pleno).
       */
      storeEntitlements?: Record<string, import("@/lib/saas/entitlement").StoreEntitlementClaim>
    } & DefaultSession["user"]
  }

  interface User {
    role: string
    lojaId: string | null
    storeAccess: "all" | "restricted"
    allowedStoreIds?: string[]
    sessionVersion?: number
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    role?: string
    lojaId?: string | null
    storeAccess?: "all" | "restricted"
    /** JSON array de storeIds quando `storeAccess` === "restricted". */
    allowedStoreIdsJson?: string
    platformAuthority?: boolean
    platformOperatorRole?: "PLATFORM_ADMIN" | "PLATFORM_SUPORTE" | null
    billingAccess?: boolean
    accessScope?: string | null
    mustChangePassword?: boolean
    sessionVersion?: number
    /** Id opaco da sessão em `admin_sessions` (revogação no servidor). */
    sid?: string
    storeModules?: Record<string, import("@/lib/auth/access-policy").AccessModule[]>
    /**
     * OMNI-SAAS-001A/002 — entitlement comercial por loja. Aplicado nos gates quando
     * `SAAS_ENTITLEMENT_ENFORCE=on` (SAAS-002); sombra caso contrário. Ausente = não calculado.
     * Exposto na Session como `user.storeEntitlements`.
     */
    storeEntitlements?: Record<string, import("@/lib/saas/entitlement").StoreEntitlementClaim>
  }
}
