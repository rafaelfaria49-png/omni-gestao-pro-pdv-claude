/**
 * Omni Loyalty — DTOs de LEITURA para o HUB, Configurações, painel da OS e portal (consumidos pelo
 * Codex · C6/C8/C9). Todos os valores chegam prontos do servidor (C2/C3); a UI não recalcula regra,
 * só formata. Dinheiro em centavos, taxas em bp, datas ISO.
 */
import type { Centavos, LoyaltyProgramStatus, LoyaltyRulesV1, LoyaltyRulesVersion, RulesVersionStatus } from "./rules"
import type { LedgerEntryKind, LotKind, LotOrigin, LotState } from "./ledger"
import type { CampaignDef, CampaignUsage, ReferralRecord } from "./campaigns"
import type { MemberStatus } from "./member"
import type { PerkView } from "../engine/perks"
import type { RulesChange } from "../engine/versions"

/** Toda resposta de leitura diz se é dado real ou demonstração; a UI mostra faixa quando `demo`. */
export type DataOrigin = "REAL" | "DEMO"

export type HubDashboardDTO = {
  origin: DataOrigin
  programStatus: LoyaltyProgramStatus
  periodLabel: string
  kpis: {
    activeMembers: number
    newMembersInPeriod: number
    issuedCentavos: Centavos
    usedCentavos: Centavos
    outstandingCentavos: Centavos
    pendingCentavos: Centavos
    expiring30dCentavos: Centavos
    /** Participação das vendas de membros no faturamento elegível (bp). */
    memberRevenueShareBp: number
    budgetUsedBp: number
  }
  /** Barras mensais: séries por papel fixo (emitido = --chart-1 / usado = --purple). */
  monthly: { month: string; issuedCentavos: Centavos; usedCentavos: Centavos }[]
  /** Saldo por vencimento (sequencial de uma cor só). */
  outstandingByExpiry: { bucket: "0_30" | "31_60" | "61_90" | "90_MAIS"; centavos: Centavos }[]
  tierDistribution: { tierCode: string; tierLabel: string; members: number }[]
  alerts: { kind: "ORCAMENTO" | "MARGEM" | "VENCIMENTO" | "FRAUDE" | "REVISAO"; text: string; href: string | null }[]
}

export type MemberListItemDTO = {
  memberId: string
  clienteId: string
  name: string
  /** Sempre mascarado na lista: "(11) 9••••-4321". */
  phoneMasked: string | null
  tierCode: string
  tierLabel: string
  status: MemberStatus
  availableCentavos: Centavos
  pendingCentavos: Centavos
  points12m: number
  lastPurchaseAt: string | null
  whatsappOptIn: boolean
  /** Próximo lote a vencer (opcional para retrocompatibilidade com C0). */
  nextExpiryAt?: string | null
  nextExpiryCentavos?: Centavos
  /** Membro também é usuário/funcionário da loja (antifraude de autobenefício). */
  isStaff?: boolean
}

export type MemberListQuery = { search?: string; tierCode?: string; status?: MemberStatus; cursor?: string; limit?: number }

export type LotDTO = {
  lotId: string
  kind: LotKind
  origin: LotOrigin
  state: LotState
  amountCentavos: Centavos
  remainingCentavos: Centavos
  releaseAt: string
  expiresAt: string
  sourceLabel: string
}

export type LedgerLineDTO = {
  entryId: string
  kind: LedgerEntryKind
  centavos: Centavos
  points: number
  label: string
  sourceKey: string
  at: string
  actorName: string | null
  reason: string | null
}

export type MemberDetailDTO = MemberListItemDTO & {
  enrolledAt: string
  tierProgress: { nextTierLabel: string | null; missingPoints: number; missingPurchaseDays: number; progressBp: number; tierExpiresAt: string | null }
  lots: LotDTO[]
  ledger: LedgerLineDTO[]
  perks: PerkView[]
  referralCode: string
  consents: {
    regulamentoVersion: string | null
    whatsappPromocional: boolean
    balanceAlerts?: boolean
    supportsBalanceAlertsConsent?: boolean
    updatedAt: string | null
  }
}

export type CampaignListItemDTO = { def: CampaignDef; usage: CampaignUsage; budgetUsedBp: number; returnRatioBp: number | null }

export type ReferralListItemDTO = ReferralRecord & { referrerName: string; refereeName: string | null }

export type RulesVersionListItemDTO = Pick<LoyaltyRulesVersion, "id" | "number" | "status" | "effectiveFrom" | "publishedAt" | "checksum"> & { publishedByName: string | null }

/** Rascunho em edição nas Configurações (modo Essencial/Completo é só de exibição). */
export type RulesDraftDTO = {
  draft: LoyaltyRulesVersion & { status: Extract<RulesVersionStatus, "RASCUNHO"> }
  current: LoyaltyRulesVersion | null
  changes: RulesChange[]
  /** Erros de validação por caminho (zod), prontos para destacar campos. */
  issues: { path: string; message: string }[]
}

export type AuditEntryDTO = {
  id: string
  at: string
  actorName: string | null
  approverName: string | null
  action: "AJUSTE_MANUAL" | "PUBLICAR_REGRAS" | "BLOQUEIO" | "DESBLOQUEIO" | "CAMPANHA" | "ESTORNO" | "PERDA_ABSORVIDA" | "AUTO_BENEFICIO_NEGADO"
  memberName: string | null
  centavos: Centavos | null
  reason: string | null
}

/** Painel da OS (recepção e entrega) — Codex · C8. */
export type OsLoyaltyPanelDTO = {
  memberId: string | null
  tierLabel: string | null
  availableCentavos: Centavos
  expectedPoints: number
  /** Bônus pós-assistência que será liberado na entrega, se a campanha estiver ativa. */
  welcomeBonusCentavos: Centavos | null
  perks: PerkView[]
  canInvite: boolean
}

/** Portal do cliente — Codex · C9 (telas). Só leitura; sem dado de outro cliente. */
export type PortalHomeDTO = {
  storeName: string
  memberFirstName: string
  tierLabel: string
  availableCentavos: Centavos
  pendingCentavos: Centavos
  nextExpiry: { at: string; centavos: Centavos } | null
  tierProgress: MemberDetailDTO["tierProgress"]
  perks: PerkView[]
  nextTierTeaser: { tierLabel: string; perkLabels: string[] } | null
  referralCode: string
}

/** Relatórios do HUB (movimento mensal, custo por categoria×nível e ranking operacional). */
export type ReportsDTO = {
  periodLabel: string
  movement: {
    month: string
    issuedCentavos: Centavos
    usedCentavos: Centavos
    expiredCentavos: Centavos
    reversedCentavos: Centavos
  }[]
  costByCategory: {
    categoryLabel: string
    byTier: Record<string, Centavos | null>
    revenueShareBp: number | null
  }[]
  operators: {
    name: string
    enrollments: number
    usedCentavos: Centavos
    coupons: number
    tradeIns: number
    signal: string | null
  }[]
}

/** Estado das integrações exibido na aba Auditoria e Integrações. */
export type IntegrationStatusDTO = {
  key: string
  title: string
  status: string
  tone: "success" | "warning" | "info" | "muted"
  lines: string[]
  action: string | null
}

/** Simulação financeira comparativa entre versão vigente e rascunho. */
export type FinancialSimulationDTO = {
  baseLabel: string
  monthlyCost: { currentCentavos: Centavos; draftCentavos: Centavos }
  costRevenueBp: { current: number; draft: number; ceiling: number }
  marginCappedSkus: number
  newOutstandingCentavos: Centavos
  byTier: {
    tierCode: string
    tierLabel: string
    membersCurrent: number
    membersDraft: number
    cashbackCurrentCentavos: Centavos
    cashbackDraftCentavos: Centavos
  }[]
}

/** Margin Guard por categoria na avaliação de campanhas. */
export type CampaignMarginRowDTO = {
  categoryLabel: string
  avgPriceCentavos: Centavos | null
  avgCostCentavos: Centavos | null
  marginAfterBp: number | null
  note: string
  ok: boolean | null
}

export type PortalDeviceDTO = {
  sessionId?: string
  label: string
  activatedAt: string
  lastSeenAt?: string | null
  current: boolean
}

export type PortalReferralItemDTO = {
  name: string
  status: "LIBERADA" | "PENDENTE" | "AGUARDANDO"
  detail: string
  statusText: string
}

export type PortalPreferencesDTO = {
  balanceAlerts: boolean
  balanceAlertsSince: string | null
  offers: boolean
  supportsBalanceAlertsConsent?: boolean
}

/** Complemento autenticado do Portal do Cliente (carteira, extrato, indicações, dispositivos, preferências). */
export type PublicClubRulesDTO = Omit<
  LoyaltyRulesV1,
  "marginGuard" | "budget" | "productOverrides" | "categoryMapping" | "osEligibility" | "staff" | "quote"
>

export type PortalReferralOfferDTO = {
  bonusCentavos: Centavos
  refereeDiscountCentavos: Centavos
  minPurchaseCentavos: Centavos
  customerText: string
}

export type PortalExtrasDTO = {
  storeId?: string
  memberFullName: string
  memberSince: string
  points: number
  nextTierMinPoints: number | null
  nextRelease: { at: string; centavos: Centavos } | null
  ledger: LedgerLineDTO[]
  referrals: PortalReferralItemDTO[]
  referralsThisMonth: number
  referralMonthlyCap: number
  referralOffer?: PortalReferralOfferDTO | null
  preferences: PortalPreferencesDTO
  devices: PortalDeviceDTO[]
  regulamento: { version: string; acceptedAt: string }
}
