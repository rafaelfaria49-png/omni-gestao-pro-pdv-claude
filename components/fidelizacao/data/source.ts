/**
 * Camada de leitura do Clube para as telas (C6/C8/C9).
 *
 * FAIL-CLOSED E HONESTIDADE DEMO × REAL:
 * - Quando há sessão autenticada (HUB) ou sessão independente do Portal (`/clube`) em loja com o
 *   Clube habilitado (`LOYALTY_ENABLED_STORE_IDS`, sem kill switch), consulta o PostgreSQL real e
 *   devolve `{ status: "REAL", data }`. Nunca mistura fixture com dado real.
 * - Sem contexto REAL ativo, só entrega `{ status: "DEMO", data }` em `NODE_ENV=development` ou com
 *   opt-in explícito `LOYALTY_UI_DEMO=1` fora de produção e sem `LOYALTY_KILL_SWITCH=1`.
 * - Em produção (ou com kill switch), nunca há fallback DEMO: sem dado real, devolve
 *   `{ status: "INDISPONIVEL" }`.
 *
 * Só para Server Components (lê `process.env` e cookies no servidor).
 */
import type {
  AuditEntryDTO,
  CampaignListItemDTO,
  CampaignMarginRowDTO,
  FinancialSimulationDTO,
  HubDashboardDTO,
  IntegrationStatusDTO,
  LoyaltyRulesVersion,
  MemberDetailDTO,
  MemberListItemDTO,
  OsLoyaltyPanelDTO,
  PortalExtrasDTO,
  PortalHomeDTO,
  PublicClubRulesDTO,
  ReferralListItemDTO,
  ReportsDTO,
} from "@/lib/loyalty/contracts"
import { DEMO_MEMBERS, DEMO_RULES_V3, DEMO_VERSIONS } from "@/lib/loyalty/fixtures/demo"
import { resolveDeploymentIdentity } from "@/lib/deploy/deployment-runtime.mjs"
import { parseStoreAllowlist } from "@/lib/loyalty/flags"
import {
  DEMO_AUDIT,
  DEMO_CAMPAIGN_MARGIN,
  DEMO_CAMPAIGNS,
  DEMO_CLUB_NAME,
  DEMO_DASHBOARD_VIEW,
  DEMO_FINANCIAL_SIMULATION,
  DEMO_INTEGRATIONS,
  DEMO_MEMBERS_VIEW,
  DEMO_OS_DELIVERY,
  DEMO_OS_DELIVERY_VIP,
  DEMO_OS_RECEPTION_MEMBER,
  DEMO_OS_RECEPTION_NON_MEMBER,
  DEMO_PORTAL_EXTRAS,
  DEMO_PORTAL_HOME,
  DEMO_REFERRALS,
  DEMO_REPORTS,
  DEMO_STORE_NAME,
  DEMO_VERSION_LIST,
  demoMemberDetail,
} from "./demo-extra"

export type LoyaltyRead<T> =
  | { status: "REAL"; data: T }
  | { status: "DEMO"; data: T }
  | {
      status: "INDISPONIVEL"
      accessKind?: "negado" | "pin-bloqueado" | "carteira-bloqueada" | "indisponivel"
      canUnlockWithDevice?: boolean
      needsBootstrap?: boolean
      storeId?: string
    }

export function loyaltyUiDemoAllowed(env: Record<string, string | undefined> = process.env): boolean {
  if (env.LOYALTY_KILL_SWITCH === "1") return false
  const deployment = resolveDeploymentIdentity(env)
  if (deployment.platform === "conflict" || deployment.environment === "production") return false
  if (deployment.platform === "selfhost") {
    if (deployment.environment !== "preview" && deployment.environment !== "development") return false
    return env.LOYALTY_UI_DEMO === "1"
  }
  if (env.NODE_ENV === "development") return true
  return env.LOYALTY_UI_DEMO === "1"
}

function demoFallback<T>(make: () => T, env?: Record<string, string | undefined>): LoyaltyRead<T> {
  return loyaltyUiDemoAllowed(env) ? { status: "DEMO", data: make() } : { status: "INDISPONIVEL" }
}

function anyStoreEnabled(env: Record<string, string | undefined>): boolean {
  if (env.LOYALTY_KILL_SWITCH === "1") return false
  return parseStoreAllowlist(env.LOYALTY_ENABLED_STORE_IDS).size > 0
}

async function readHub<T>(
  loadReal: (
    deps: {
      prisma: (typeof import("@/lib/prisma"))["prisma"]
      queries: typeof import("@/lib/loyalty/server/hub-queries")
    },
    storeId: string,
    now: Date,
  ) => Promise<T | null>,
  makeDemo: () => T,
  env: Record<string, string | undefined> = process.env,
): Promise<LoyaltyRead<T>> {
  if (anyStoreEnabled(env)) {
    const [{ resolveLoyaltyServerContext }, { prisma }, queries] = await Promise.all([
      import("@/lib/loyalty/server/api-auth"),
      import("@/lib/prisma"),
      import("@/lib/loyalty/server/hub-queries"),
    ])
    const ctx = await resolveLoyaltyServerContext(env)
    if (ctx) {
      // Loja autenticada e habilitada: NUNCA faz fallback silencioso para DEMO.
      const real = await loadReal({ prisma, queries }, ctx.storeId, new Date())
      return real
        ? { status: "REAL", data: real }
        : { status: "INDISPONIVEL", needsBootstrap: true, storeId: ctx.storeId }
    }
  }
  return demoFallback(makeDemo, env)
}

/** Identificação do programa exibida no cabeçalho do HUB. */
export type ProgramHeaderView = {
  clubName: string
  storeName: string
  currentVersion: LoyaltyRulesVersion
  rulesTierCodes: string[]
}

export const loadProgramHeader = (env?: Record<string, string | undefined>) =>
  readHub<ProgramHeaderView>(
    ({ prisma, queries }, storeId, now) => queries.queryProgramHeader(prisma, storeId, now),
    () => ({
      clubName: DEMO_CLUB_NAME,
      storeName: DEMO_STORE_NAME,
      currentVersion: DEMO_VERSIONS.find((v) => v.status === "VIGENTE")!,
      rulesTierCodes: DEMO_RULES_V3.tiers.map((t) => t.code),
    }),
    env,
  )

export type OverviewView = {
  dashboard: HubDashboardDTO
  campaigns: CampaignListItemDTO[]
  referrals: ReferralListItemDTO[]
}

export const loadHubDashboard = (env?: Record<string, string | undefined>) =>
  readHub<OverviewView>(
    ({ prisma, queries }, storeId, now) => queries.queryHubDashboard(prisma, storeId, now),
    () => ({ dashboard: DEMO_DASHBOARD_VIEW, campaigns: DEMO_CAMPAIGNS, referrals: DEMO_REFERRALS }),
    env,
  )

export type MembersView = {
  members: MemberListItemDTO[]
  details: Record<string, MemberDetailDTO>
  totalMembers: number
  tierCodes: string[]
}

export const loadMembers = (env?: Record<string, string | undefined>) =>
  readHub<MembersView>(
    ({ prisma, queries }, storeId, now) => queries.queryMembers(prisma, storeId, {}, now),
    () => ({
      members: DEMO_MEMBERS_VIEW,
      details: Object.fromEntries(DEMO_MEMBERS_VIEW.map((m) => [m.memberId, demoMemberDetail(m.memberId)!])),
      totalMembers: DEMO_DASHBOARD_VIEW.kpis.activeMembers,
      tierCodes: DEMO_RULES_V3.tiers.map((t) => t.code),
    }),
    env,
  )

export type CampaignsView = {
  campaigns: CampaignListItemDTO[]
  referrals: ReferralListItemDTO[]
  margin: CampaignMarginRowDTO[]
  caps: typeof DEMO_RULES_V3.caps
  minMarginBp: number
}

export const loadCampaigns = (env?: Record<string, string | undefined>) =>
  readHub<CampaignsView>(
    ({ prisma, queries }, storeId, now) => queries.queryCampaigns(prisma, storeId, now),
    () => ({
      campaigns: DEMO_CAMPAIGNS,
      referrals: DEMO_REFERRALS,
      margin: DEMO_CAMPAIGN_MARGIN,
      caps: DEMO_RULES_V3.caps,
      minMarginBp: DEMO_RULES_V3.marginGuard.minMarginBp,
    }),
    env,
  )

export const loadReports = (env?: Record<string, string | undefined>) =>
  readHub<ReportsDTO & { tiers: { code: string; label: string }[] }>(
    ({ prisma, queries }, storeId, now) => queries.queryReports(prisma, storeId, now),
    () => ({ ...DEMO_REPORTS, tiers: DEMO_RULES_V3.tiers.map((t) => ({ code: t.code, label: t.label })) }),
    env,
  )

export type AuditView = { audit: AuditEntryDTO[]; integrations: IntegrationStatusDTO[] }

export const loadAudit = (env?: Record<string, string | undefined>) =>
  readHub<AuditView>(
    ({ prisma, queries }, storeId, now) => queries.queryAuditAndIntegrations(prisma, storeId, now),
    () => ({ audit: DEMO_AUDIT, integrations: DEMO_INTEGRATIONS }),
    env,
  )

export type ConfigView = {
  versions: LoyaltyRulesVersion[]
  versionList: typeof DEMO_VERSION_LIST
  financial: FinancialSimulationDTO
  campaigns: CampaignListItemDTO[]
  clubName: string
  programStatus?: "ATIVO" | "ACUMULO_PAUSADO" | "ENCERRANDO" | "ENCERRADO"
}

export const loadConfig = (env?: Record<string, string | undefined>) =>
  readHub<ConfigView>(
    ({ prisma, queries }, storeId, now) => queries.queryConfig(prisma, storeId, now),
    () => ({
      versions: DEMO_VERSIONS,
      versionList: DEMO_VERSION_LIST,
      financial: DEMO_FINANCIAL_SIMULATION,
      campaigns: DEMO_CAMPAIGNS,
      clubName: DEMO_CLUB_NAME,
    }),
    env,
  )

export type OsPreviewView = {
  receptionNonMember: OsLoyaltyPanelDTO
  receptionMember: OsLoyaltyPanelDTO
  delivery: OsLoyaltyPanelDTO
  deliveryVip: OsLoyaltyPanelDTO
  clubName: string
  marina: MemberListItemDTO
  carlos: MemberListItemDTO
}

/** Prévia isolada de componentes C8 (exclusivamente DEMO; em produção real a OS chama `/api/loyalty/os`). */
export const loadOsPreview = (env?: Record<string, string | undefined>): LoyaltyRead<OsPreviewView> =>
  demoFallback<OsPreviewView>(
    () => ({
      receptionNonMember: DEMO_OS_RECEPTION_NON_MEMBER,
      receptionMember: DEMO_OS_RECEPTION_MEMBER,
      delivery: DEMO_OS_DELIVERY,
      deliveryVip: DEMO_OS_DELIVERY_VIP,
      clubName: DEMO_CLUB_NAME,
      marina: DEMO_MEMBERS[0],
      carlos: DEMO_MEMBERS[1],
    }),
    env,
  )

export type PortalView = {
  clubName: string
  home: PortalHomeDTO
  extras: PortalExtrasDTO
  rules: PublicClubRulesDTO
}

/**
 * Portal do cliente: lê primeiro pela sessão independente (`PORTAL_SESSION_COOKIE`).
 * Sem sessão válida, nunca devolve dado de membro real; só entrega DEMO em dev autorizado.
 */
export async function loadPortal(env: Record<string, string | undefined> = process.env): Promise<LoyaltyRead<PortalView>> {
  let rawToken: string | null = null
  if (anyStoreEnabled(env)) {
    try {
      const [{ cookies }, portalAuth, { prisma }] = await Promise.all([
        import("next/headers"),
        import("@/lib/loyalty/server/portal-auth"),
        import("@/lib/prisma"),
      ])
      const jar = await cookies()
      rawToken = jar.get(portalAuth.PORTAL_SESSION_COOKIE)?.value ?? null
      if (rawToken) {
        const now = new Date()
        const auth = await portalAuth.authenticatePortalSession(prisma, { rawToken, now, env })
        if (!auth.ok) {
          const device = portalAuth.verifyPortalDeviceCookie(jar.get(portalAuth.PORTAL_DEVICE_COOKIE)?.value, env)
          return { status: "INDISPONIVEL", accessKind: auth.kind, canUnlockWithDevice: Boolean(device) }
        }
        const wallet = await portalAuth.queryPortalWallet(prisma, {
          storeId: auth.ctx.storeId,
          memberId: auth.ctx.memberId,
          currentSessionId: auth.ctx.sessionId,
          now,
        })
        if (!wallet) return { status: "INDISPONIVEL", accessKind: "indisponivel" }
        return { status: "REAL", data: wallet }
      }
      const device = portalAuth.verifyPortalDeviceCookie(jar.get(portalAuth.PORTAL_DEVICE_COOKIE)?.value, env)
      if (device) {
        const sec = await portalAuth.getPortalSecuritySummary(prisma, device.storeId, device.memberId)
        return {
          status: "INDISPONIVEL",
          accessKind: sec.pinLocked ? "pin-bloqueado" : "negado",
          canUnlockWithDevice: !sec.pinLocked,
        }
      }
      if (env.LOYALTY_UI_DEMO !== "1") {
        return { status: "INDISPONIVEL", accessKind: "negado", canUnlockWithDevice: false }
      }
    } catch {
      rawToken = null
    }
  }

  return demoFallback<PortalView>(
    () => ({
      clubName: DEMO_CLUB_NAME,
      home: DEMO_PORTAL_HOME,
      extras: DEMO_PORTAL_EXTRAS,
      rules: DEMO_RULES_V3,
    }),
    env,
  )
}

/** Página pública: só regras do programa (sem dado de membro). Também resolve loja via sessão do portal quando `?loja=` não veio na URL. */
export async function loadPublicProgram(
  storeId?: string | null,
  env: Record<string, string | undefined> = process.env,
) {
  let effectiveStoreId = storeId?.trim() || ""
  if (!effectiveStoreId && anyStoreEnabled(env)) {
    try {
      const { cookies } = await import("next/headers")
      const { PORTAL_SESSION_COOKIE, authenticatePortalSession } = await import("@/lib/loyalty/server/portal-auth")
      const { prisma } = await import("@/lib/prisma")
      const cookieStore = await cookies()
      const rawToken = cookieStore.get(PORTAL_SESSION_COOKIE)?.value
      if (rawToken) {
        const authRes = await authenticatePortalSession(prisma, { rawToken, now: new Date(), env })
        if (authRes.ok) effectiveStoreId = authRes.ctx.storeId
      }
    } catch {
      // ignora em ambiente sem request cookies
    }
  }
  if (effectiveStoreId && anyStoreEnabled(env)) {
    const [{ prisma }, { queryPortalPublicProgram }] = await Promise.all([
      import("@/lib/prisma"),
      import("@/lib/loyalty/server/portal-auth"),
    ])
    const real = await queryPortalPublicProgram(prisma, effectiveStoreId, new Date(), env)
    if (real) return { status: "REAL" as const, data: { ...real, storeId: effectiveStoreId } }
    return { status: "INDISPONIVEL" as const }
  }
  if (effectiveStoreId) return { status: "INDISPONIVEL" as const }
  return demoFallback(
    () => ({
      clubName: DEMO_CLUB_NAME,
      storeName: DEMO_STORE_NAME,
      storeId: null as string | null,
      regulamentoVersion: "v2",
      rules: DEMO_RULES_V3 as PublicClubRulesDTO,
    }),
    env,
  )
}
