/**
 * Camada de leitura do Clube para as telas (C6/C8/C9). Ponto ÚNICO a trocar quando
 * `app/api/loyalty/**` existir (Claude Code, após o C4): as telas recebem `LoyaltyRead<T>` e não sabem
 * de onde veio o dado.
 *
 * FAIL-CLOSED:
 * - não há fonte real ainda → fora da demonstração, tudo responde `INDISPONIVEL` (tela "desligado");
 * - a demonstração NUNCA roda em produção da Vercel, nem com `LOYALTY_KILL_SWITCH=1`;
 * - em build de produção local (`next start`) só com `LOYALTY_UI_DEMO=1` explícito;
 * - em `next dev` fica ligada para o desenvolvimento das telas, sempre com a faixa "Dados de demonstração".
 *
 * Só para Server Components (lê `process.env` sem `NEXT_PUBLIC_`).
 */
import type {
  AuditEntryDTO,
  CampaignListItemDTO,
  HubDashboardDTO,
  MemberDetailDTO,
  MemberListItemDTO,
  OsLoyaltyPanelDTO,
  PortalHomeDTO,
  ReferralListItemDTO,
  LoyaltyRulesVersion,
} from "@/lib/loyalty/contracts"
import { DEMO_MEMBERS, DEMO_RULES_V3, DEMO_VERSIONS } from "@/lib/loyalty/fixtures/demo"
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
  type CampaignMarginRowView,
  type FinancialSimulationView,
  type IntegrationView,
  type PortalExtrasView,
  type ReportsView,
} from "./demo-extra"

export type LoyaltyRead<T> = { status: "DEMO"; data: T } | { status: "INDISPONIVEL" }

export function loyaltyUiDemoAllowed(env: Record<string, string | undefined> = process.env): boolean {
  if (env.LOYALTY_KILL_SWITCH === "1") return false
  if (env.VERCEL_ENV === "production") return false
  if (env.NODE_ENV === "development") return true
  return env.LOYALTY_UI_DEMO === "1"
}

function read<T>(make: () => T, env?: Record<string, string | undefined>): LoyaltyRead<T> {
  return loyaltyUiDemoAllowed(env) ? { status: "DEMO", data: make() } : { status: "INDISPONIVEL" }
}

/** Identificação do programa exibida no cabeçalho do HUB. */
export type ProgramHeaderView = { clubName: string; storeName: string; currentVersion: LoyaltyRulesVersion; rulesTierCodes: string[] }

export const loadProgramHeader = () =>
  read<ProgramHeaderView>(() => ({
    clubName: DEMO_CLUB_NAME,
    storeName: DEMO_STORE_NAME,
    currentVersion: DEMO_VERSIONS.find((v) => v.status === "VIGENTE")!,
    rulesTierCodes: DEMO_RULES_V3.tiers.map((t) => t.code),
  }))

export type OverviewView = { dashboard: HubDashboardDTO; campaigns: CampaignListItemDTO[]; referrals: ReferralListItemDTO[] }
export const loadHubDashboard = () => read<OverviewView>(() => ({ dashboard: DEMO_DASHBOARD_VIEW, campaigns: DEMO_CAMPAIGNS, referrals: DEMO_REFERRALS }))

export type MembersView = { members: MemberListItemDTO[]; details: Record<string, MemberDetailDTO>; totalMembers: number; tierCodes: string[] }
export const loadMembers = () =>
  read<MembersView>(() => ({
    members: DEMO_MEMBERS_VIEW,
    details: Object.fromEntries(DEMO_MEMBERS_VIEW.map((m) => [m.memberId, demoMemberDetail(m.memberId)!])),
    totalMembers: DEMO_DASHBOARD_VIEW.kpis.activeMembers,
    tierCodes: DEMO_RULES_V3.tiers.map((t) => t.code),
  }))

export type CampaignsView = { campaigns: CampaignListItemDTO[]; referrals: ReferralListItemDTO[]; margin: CampaignMarginRowView[]; caps: typeof DEMO_RULES_V3.caps; minMarginBp: number }
export const loadCampaigns = () =>
  read<CampaignsView>(() => ({ campaigns: DEMO_CAMPAIGNS, referrals: DEMO_REFERRALS, margin: DEMO_CAMPAIGN_MARGIN, caps: DEMO_RULES_V3.caps, minMarginBp: DEMO_RULES_V3.marginGuard.minMarginBp }))

export const loadReports = () => read<ReportsView & { tiers: { code: string; label: string }[] }>(() => ({ ...DEMO_REPORTS, tiers: DEMO_RULES_V3.tiers.map((t) => ({ code: t.code, label: t.label })) }))

export type AuditView = { audit: AuditEntryDTO[]; integrations: IntegrationView[] }
export const loadAudit = () => read<AuditView>(() => ({ audit: DEMO_AUDIT, integrations: DEMO_INTEGRATIONS }))

export type ConfigView = {
  versions: LoyaltyRulesVersion[]
  versionList: typeof DEMO_VERSION_LIST
  financial: FinancialSimulationView
  campaigns: CampaignListItemDTO[]
  clubName: string
}
export const loadConfig = () =>
  read<ConfigView>(() => ({ versions: DEMO_VERSIONS, versionList: DEMO_VERSION_LIST, financial: DEMO_FINANCIAL_SIMULATION, campaigns: DEMO_CAMPAIGNS, clubName: DEMO_CLUB_NAME }))

export type OsPreviewView = {
  receptionNonMember: OsLoyaltyPanelDTO
  receptionMember: OsLoyaltyPanelDTO
  delivery: OsLoyaltyPanelDTO
  deliveryVip: OsLoyaltyPanelDTO
  clubName: string
  marina: MemberListItemDTO
  carlos: MemberListItemDTO
}
export const loadOsPreview = () =>
  read<OsPreviewView>(() => ({
    receptionNonMember: DEMO_OS_RECEPTION_NON_MEMBER,
    receptionMember: DEMO_OS_RECEPTION_MEMBER,
    delivery: DEMO_OS_DELIVERY,
    deliveryVip: DEMO_OS_DELIVERY_VIP,
    clubName: DEMO_CLUB_NAME,
    marina: DEMO_MEMBERS[0],
    carlos: DEMO_MEMBERS[1],
  }))

export type PortalView = { clubName: string; home: PortalHomeDTO; extras: PortalExtrasView; rules: typeof DEMO_RULES_V3 }
/**
 * Portal: só demonstração. A carteira REAL depende da sessão do portal (Claude Code); sem ela esta
 * função nunca devolve dado de membro.
 */
export const loadPortal = () => read<PortalView>(() => ({ clubName: DEMO_CLUB_NAME, home: DEMO_PORTAL_HOME, extras: DEMO_PORTAL_EXTRAS, rules: DEMO_RULES_V3 }))

/** Página pública: só regras do programa (sem dado de membro). */
export const loadPublicProgram = () => read(() => ({ clubName: DEMO_CLUB_NAME, storeName: DEMO_STORE_NAME, rules: DEMO_RULES_V3 }))
