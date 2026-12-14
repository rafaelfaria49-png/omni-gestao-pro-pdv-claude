/**
 * ⚠️ DADOS DE DEMONSTRAÇÃO — NÃO SÃO PERSISTÊNCIA REAL.
 *
 * Complemento das fixtures do Claude Code (`lib/loyalty/fixtures/demo.ts`) para as telas do Codex
 * (C6/C8/C9) enquanto `app/api/loyalty/**` não existe. Regras:
 * - tudo tipado pelos contratos de `@/lib/loyalty/contracts`; ids começam com `demo-`; nomes fictícios;
 * - só é lido por `data/source.ts`, que o bloqueia em produção (fail-closed);
 * - nunca gravar, nunca misturar com dado real; toda tela mostra a faixa "Dados de demonstração".
 *
 * Os tipos `*View` locais (relatórios, integrações, simulação financeira, OS, portal) descrevem o que a
 * tela precisa e AINDA NÃO tem DTO no contrato: viram pedido de campo para o Claude Code.
 */
import {
  perksForTier,
  nextTierPerkTeaser,
  type AuditEntryDTO,
  type CampaignListItemDTO,
  type HubDashboardDTO,
  type LedgerLineDTO,
  type LotDTO,
  type MemberDetailDTO,
  type MemberListItemDTO,
  type OsLoyaltyPanelDTO,
  type PortalHomeDTO,
  type ReferralListItemDTO,
  type RulesVersionListItemDTO,
} from "@/lib/loyalty/contracts"
import { DEMO_HUB_DASHBOARD, DEMO_MEMBERS, DEMO_RULES_V3, DEMO_VERSIONS } from "@/lib/loyalty/fixtures/demo"

export const DEMO_STORE_NAME = "Loja Demonstração"
export const DEMO_CLUB_NAME = "Clube Demonstração"

/* ------------------------------------------------------------------ Visão geral */

export const DEMO_DASHBOARD_VIEW: HubDashboardDTO = {
  ...DEMO_HUB_DASHBOARD,
  alerts: [
    { kind: "MARGEM", text: "38 produtos sem custo não geram cashback e aparecem como inelegíveis no PDV.", href: "/dashboard/fidelizacao/configuracoes/beneficios" },
    { kind: "REVISAO", text: "2 pontuações aguardam processamento há mais de 24 h.", href: "/dashboard/fidelizacao/auditoria" },
    { kind: "ORCAMENTO", text: "Cupom INSTA10 usou 82% do orçamento do mês.", href: "/dashboard/fidelizacao/campanhas" },
    ...DEMO_HUB_DASHBOARD.alerts,
    { kind: "FRAUDE", text: "Operador Caixa 2 fez 9 adesões em 1 hora.", href: "/dashboard/fidelizacao/relatorios#operadores" },
  ],
}

/* ------------------------------------------------------------------ Membros */

export const DEMO_MEMBERS_VIEW: MemberListItemDTO[] = [
  ...DEMO_MEMBERS,
  { memberId: "demo-membro-beatriz", clienteId: "demo-cliente-beatriz", name: "Beatriz Nogueira", phoneMasked: "(11) 9••••-1102", tierCode: "T2", tierLabel: "Silver", status: "ATIVO", availableCentavos: 1240, pendingCentavos: 0, points12m: 360, lastPurchaseAt: "2026-12-02T18:20:00.000Z", whatsappOptIn: true },
  { memberId: "demo-membro-luiza", clienteId: "demo-cliente-luiza", name: "Luíza Campos", phoneMasked: "(11) 9••••-6687", tierCode: "T2", tierLabel: "Silver", status: "ATIVO", availableCentavos: 2110, pendingCentavos: 360, points12m: 410, lastPurchaseAt: "2026-12-11T14:05:00.000Z", whatsappOptIn: false },
  { memberId: "demo-membro-joaop", clienteId: "demo-cliente-joaop", name: "João Pedro Sales", phoneMasked: "(11) 9••••-9023", tierCode: "T0", tierLabel: "Member", status: "ATIVO", availableCentavos: 90, pendingCentavos: 125, points12m: 40, lastPurchaseAt: "2026-12-08T16:40:00.000Z", whatsappOptIn: false },
  { memberId: "demo-membro-pedro", clienteId: "demo-cliente-pedro", name: "Pedro Augusto Viana", phoneMasked: "(11) 9••••-3410", tierCode: "T1", tierLabel: "Bronze", status: "BLOQUEADO", availableCentavos: 500, pendingCentavos: 0, points12m: 150, lastPurchaseAt: "2026-12-12T13:15:00.000Z", whatsappOptIn: false },
  { memberId: "demo-membro-rafael", clienteId: "demo-cliente-rafael", name: "Rafael Monteiro", phoneMasked: "(11) 9••••-0457", tierCode: "T0", tierLabel: "Member", status: "ATIVO", availableCentavos: 0, pendingCentavos: 0, points12m: 20, lastPurchaseAt: "2026-08-12T15:00:00.000Z", whatsappOptIn: false },
]

const MARINA_LOTS: LotDTO[] = [
  { lotId: "demo-lote-m1", kind: "CASHBACK", origin: "VENDA", state: "DISPONIVEL", amountCentavos: 225, remainingCentavos: 225, releaseAt: "2026-11-20T15:00:00.000Z", expiresAt: "2027-02-18T15:00:00.000Z", sourceLabel: "Venda VDA-2026-0702" },
  { lotId: "demo-lote-m2", kind: "CASHBACK", origin: "VENDA", state: "PENDENTE", amountCentavos: 450, remainingCentavos: 450, releaseAt: "2026-12-17T15:00:00.000Z", expiresAt: "2027-03-17T15:00:00.000Z", sourceLabel: "Venda VDA-2026-0841" },
  { lotId: "demo-lote-m0", kind: "CAMPANHA", origin: "OS", state: "CONSUMIDO", amountCentavos: 1500, remainingCentavos: 0, releaseAt: "2026-12-02T15:00:00.000Z", expiresAt: "2027-01-16T15:00:00.000Z", sourceLabel: "Bônus boas-vindas · OS-0312" },
]

const MARINA_LEDGER: LedgerLineDTO[] = [
  { entryId: "demo-l4", kind: "CREDITO", centavos: 450, points: 45, label: "Compra · película hidrogel", sourceKey: "venda:VDA-2026-0841", at: "2026-12-10T19:12:00.000Z", actorName: "Caixa 1", reason: null },
  { entryId: "demo-l3", kind: "RESGATE", centavos: -1500, points: 0, label: "Usado na compra · bônus de boas-vindas", sourceKey: "resgate:VDA-2026-0841", at: "2026-12-10T19:12:00.000Z", actorName: "Caixa 1", reason: null },
  { entryId: "demo-l2", kind: "CREDITO", centavos: 1500, points: 150, label: "Bônus de boas-vindas · OS-0312", sourceKey: "os:OS-0312", at: "2026-12-02T15:00:00.000Z", actorName: "Balcão OS", reason: null },
  { entryId: "demo-l1", kind: "CREDITO", centavos: 225, points: 45, label: "Compra · capinha", sourceKey: "venda:VDA-2026-0702", at: "2026-11-13T15:00:00.000Z", actorName: "Caixa 2", reason: null },
]

const CARLOS_LOTS: LotDTO[] = [
  { lotId: "demo-lote-c1", kind: "CASHBACK", origin: "VENDA", state: "DISPONIVEL", amountCentavos: 1200, remainingCentavos: 1200, releaseAt: "2026-10-01T15:00:00.000Z", expiresAt: "2026-12-30T15:00:00.000Z", sourceLabel: "Venda VDA-2026-0611" },
  { lotId: "demo-lote-c2", kind: "CASHBACK", origin: "VENDA", state: "DISPONIVEL", amountCentavos: 1430, remainingCentavos: 1430, releaseAt: "2026-10-20T15:00:00.000Z", expiresAt: "2027-01-18T15:00:00.000Z", sourceLabel: "Venda VDA-2026-0655" },
  { lotId: "demo-lote-c3", kind: "CASHBACK", origin: "VENDA", state: "DISPONIVEL", amountCentavos: 1240, remainingCentavos: 1240, releaseAt: "2026-11-15T15:00:00.000Z", expiresAt: "2027-02-13T15:00:00.000Z", sourceLabel: "Venda VDA-2026-0730" },
]

const CARLOS_LEDGER: LedgerLineDTO[] = [
  { entryId: "demo-c3", kind: "CREDITO", centavos: 1240, points: 124, label: "Compra · carregador", sourceKey: "venda:VDA-2026-0730", at: "2026-11-08T15:00:00.000Z", actorName: "Caixa 1", reason: null },
  { entryId: "demo-c2", kind: "CREDITO", centavos: 1430, points: 143, label: "Compra · capinha e película", sourceKey: "venda:VDA-2026-0655", at: "2026-10-13T15:00:00.000Z", actorName: "Caixa 2", reason: null },
  { entryId: "demo-c1", kind: "CREDITO", centavos: 1200, points: 120, label: "Compra · fone", sourceKey: "venda:VDA-2026-0611", at: "2026-09-24T15:00:00.000Z", actorName: "Caixa 1", reason: null },
]

const tierCodes = DEMO_RULES_V3.tiers.map((t) => t.code)

function genericDetail(m: MemberListItemDTO): MemberDetailDTO {
  const idx = Math.max(0, tierCodes.indexOf(m.tierCode))
  const next = DEMO_RULES_V3.tiers[idx + 1] ?? null
  const cur = DEMO_RULES_V3.tiers[idx]
  const span = next ? next.minPoints - cur.minPoints : 0
  const done = next ? Math.min(span, Math.max(0, m.points12m - cur.minPoints)) : 0
  return {
    ...m,
    enrolledAt: "2026-10-05T15:00:00.000Z",
    tierProgress: {
      nextTierLabel: next?.label ?? null,
      missingPoints: next ? Math.max(0, next.minPoints - m.points12m) : 0,
      missingPurchaseDays: 0,
      progressBp: next && span > 0 ? Math.floor((done * 10_000) / span) : 10_000,
      tierExpiresAt: "2027-10-05T15:00:00.000Z",
    },
    lots: [],
    ledger: [],
    perks: perksForTier(DEMO_RULES_V3, m.tierCode, "OS"),
    referralCode: `${m.name.split(" ")[0]!.toUpperCase().normalize("NFD").replace(/[^A-Z]/g, "")}-DEMO`,
    consents: { regulamentoVersion: "v2", whatsappPromocional: m.whatsappOptIn, updatedAt: "2026-10-05T15:00:00.000Z" },
  }
}

export function demoMemberDetail(memberId: string): MemberDetailDTO | null {
  const m = DEMO_MEMBERS_VIEW.find((x) => x.memberId === memberId)
  if (!m) return null
  if (memberId === "demo-membro-marina") {
    return {
      ...m,
      enrolledAt: "2026-11-05T15:00:00.000Z",
      tierProgress: { nextTierLabel: "Silver", missingPoints: 60, missingPurchaseDays: 0, progressBp: 7000, tierExpiresAt: "2027-12-02T15:00:00.000Z" },
      lots: MARINA_LOTS,
      ledger: MARINA_LEDGER,
      perks: perksForTier(DEMO_RULES_V3, "T1", "OS"),
      referralCode: "MARINA-7Q2K",
      consents: { regulamentoVersion: "v2", whatsappPromocional: true, updatedAt: "2026-11-05T15:00:00.000Z" },
    }
  }
  if (memberId === "demo-membro-carlos") {
    return {
      ...m,
      enrolledAt: "2026-06-10T15:00:00.000Z",
      tierProgress: { nextTierLabel: null, missingPoints: 0, missingPurchaseDays: 0, progressBp: 10_000, tierExpiresAt: "2027-09-10T15:00:00.000Z" },
      lots: CARLOS_LOTS,
      ledger: CARLOS_LEDGER,
      perks: perksForTier(DEMO_RULES_V3, "T3", "OS"),
      referralCode: "CARLOS-4M8P",
      consents: { regulamentoVersion: "v2", whatsappPromocional: false, updatedAt: "2026-06-10T15:00:00.000Z" },
    }
  }
  return genericDetail(m)
}

/* ------------------------------------------------------------------ Campanhas e indicações */

export const DEMO_CAMPAIGNS: CampaignListItemDTO[] = [
  {
    def: { id: "demo-camp-capinha", label: "Sua capinha velha vale R$ 10", status: "ATIVA", startsAt: "2026-11-01T03:00:00.000Z", endsAt: "2027-01-31T03:00:00.000Z", budgetCentavos: 100_000,
      audience: { tierCodes: [], newMembersOnly: false }, combinableWith: ["CASHBACK"], customerText: "Traga a capinha velha e ganhe R$ 10 na nova.",
      params: { kind: "TROCA_CAPINHA", discountCentavos: 1000, categoryCodes: ["capinhas_peliculas"], perMember: { uses: 1, periodMonths: 3 } } },
    usage: { campaignId: "demo-camp-capinha", grantedCentavos: 41_000, usedCentavos: 41_000, grants: 41, attributedRevenueCentavos: 246_000 },
    budgetUsedBp: 4100, returnRatioBp: 60_000,
  },
  {
    def: { id: "demo-camp-boasvindas", label: "Boas-vindas pós-assistência", status: "ATIVA", startsAt: "2026-10-01T03:00:00.000Z", endsAt: null, budgetCentavos: 50_000,
      audience: { tierCodes: [], newMembersOnly: true }, combinableWith: ["CASHBACK"], customerText: "R$ 15 de boas-vindas na entrega da sua OS.",
      params: { kind: "BOAS_VINDAS_OS", bonusCentavos: 1500, minOsCentavos: 15_000, firstOsOnly: true } },
    usage: { campaignId: "demo-camp-boasvindas", grantedCentavos: 27_000, usedCentavos: 16_500, grants: 18, attributedRevenueCentavos: 98_000 },
    budgetUsedBp: 5400, returnRatioBp: 36_300,
  },
  {
    def: { id: "demo-camp-insta10", label: "Cupom INSTA10", status: "ATIVA", startsAt: "2026-12-01T03:00:00.000Z", endsAt: "2026-12-31T03:00:00.000Z", budgetCentavos: 100_000,
      audience: { tierCodes: [], newMembersOnly: false }, combinableWith: ["CASHBACK"], customerText: "10% em acessórios com o cupom INSTA10.",
      params: { kind: "CUPOM", code: "INSTA10", discountBp: 1000, minPurchaseCentavos: 3000, maxUses: 200, perMember: { uses: 1, periodMonths: 1 }, categoryCodes: ["capinhas_peliculas", "cabos", "carregadores_fones"] } },
    usage: { campaignId: "demo-camp-insta10", grantedCentavos: 82_000, usedCentavos: 82_000, grants: 46, attributedRevenueCentavos: 410_000 },
    budgetUsedBp: 8200, returnRatioBp: 50_000,
  },
  {
    def: { id: "demo-camp-natal", label: "Cashback especial de Natal", status: "AGENDADA", startsAt: "2026-12-15T03:00:00.000Z", endsAt: "2026-12-25T03:00:00.000Z", budgetCentavos: 60_000,
      audience: { tierCodes: [], newMembersOnly: false }, combinableWith: ["CASHBACK"], customerText: "20% de volta em capinhas e películas até o Natal.",
      params: { kind: "CASHBACK_ESPECIAL", rateBp: 2000, categoryCodes: ["capinhas_peliculas"] } },
    usage: { campaignId: "demo-camp-natal", grantedCentavos: 0, usedCentavos: 0, grants: 0, attributedRevenueCentavos: 0 },
    budgetUsedBp: 0, returnRatioBp: null,
  },
  {
    def: { id: "demo-camp-indique", label: "Indique um amigo", status: "ATIVA", startsAt: "2026-10-01T03:00:00.000Z", endsAt: null, budgetCentavos: 40_000,
      audience: { tierCodes: [], newMembersOnly: false }, combinableWith: ["CASHBACK", "COUPON", "TRADE_IN"], customerText: "Você e seu amigo ganham R$ 10 cada.",
      params: { kind: "INDICACAO", referrerBonusCentavos: 1000, referrerPoints: 50, refereeDiscountCentavos: 1000, maxPerReferrerPerMonth: 10 } },
    usage: { campaignId: "demo-camp-indique", grantedCentavos: 24_000, usedCentavos: 18_000, grants: 12, attributedRevenueCentavos: 132_000 },
    budgetUsedBp: 6000, returnRatioBp: 55_000,
  },
  {
    def: { id: "demo-camp-cabos", label: "Semana dos cabos", status: "ENCERRADA", startsAt: "2026-11-03T03:00:00.000Z", endsAt: "2026-11-10T03:00:00.000Z", budgetCentavos: 30_000,
      audience: { tierCodes: [], newMembersOnly: false }, combinableWith: [], customerText: "7% de volta em cabos.",
      params: { kind: "CASHBACK_ESPECIAL", rateBp: 700, categoryCodes: ["cabos"] } },
    usage: { campaignId: "demo-camp-cabos", grantedCentavos: 18_800, usedCentavos: 9_100, grants: 64, attributedRevenueCentavos: 268_000 },
    budgetUsedBp: 6266, returnRatioBp: 14_200,
  },
]

export const DEMO_REFERRALS: ReferralListItemDTO[] = [
  { referralId: "demo-ind-1", referrerMemberId: "demo-membro-marina", refereeMemberId: "demo-membro-helena", code: "MARINA-7Q2K", status: "COMPRA_PENDENTE", createdAt: "2026-12-09T15:00:00.000Z", convertedAt: null, blockedReason: null, referrerName: "Marina A.", refereeName: "Helena S." },
  { referralId: "demo-ind-2", referrerMemberId: "demo-membro-carlos", refereeMemberId: "demo-membro-otavio", code: "CARLOS-4M8P", status: "CONVERTIDA", createdAt: "2026-11-20T15:00:00.000Z", convertedAt: "2026-12-04T15:00:00.000Z", blockedReason: null, referrerName: "Carlos M.", refereeName: "Otávio R." },
  { referralId: "demo-ind-3", referrerMemberId: "demo-membro-beatriz", refereeMemberId: null, code: "BEATRIZ-2H6T", status: "BLOQUEADA_FRAUDE", createdAt: "2026-12-01T15:00:00.000Z", convertedAt: null, blockedReason: "Indicado já comprou na loja em 2026", referrerName: "Beatriz N.", refereeName: "Sílvia M." },
]

/** Margin Guard por categoria no assistente de campanha (simulação do servidor — sem DTO ainda). */
export type CampaignMarginRowView = { categoryLabel: string; avgPriceCentavos: number | null; avgCostCentavos: number | null; marginAfterBp: number | null; note: string; ok: boolean | null }
export const DEMO_CAMPAIGN_MARGIN: CampaignMarginRowView[] = [
  { categoryLabel: "Capinhas", avgPriceCentavos: 4000, avgCostCentavos: 800, marginAfterBp: 6000, note: "Dentro do mínimo (35%)", ok: true },
  { categoryLabel: "Películas", avgPriceCentavos: 3000, avgCostCentavos: 650, marginAfterBp: 5800, note: "Dentro do mínimo", ok: true },
  { categoryLabel: "Hidrogel", avgPriceCentavos: 6000, avgCostCentavos: 3100, marginAfterBp: 2800, note: "Abaixo de 35%: taxa limitada a 13%", ok: false },
  { categoryLabel: "Sem custo", avgPriceCentavos: null, avgCostCentavos: null, marginAfterBp: null, note: "12 produtos excluídos", ok: null },
]

/* ------------------------------------------------------------------ Relatórios (sem DTO ainda) */

export type ReportsView = {
  periodLabel: string
  movement: { month: string; issuedCentavos: number; usedCentavos: number; expiredCentavos: number; reversedCentavos: number }[]
  costByCategory: { categoryLabel: string; byTier: Record<string, number | null>; revenueShareBp: number | null }[]
  operators: { name: string; enrollments: number; usedCentavos: number; coupons: number; tradeIns: number; signal: string | null }[]
}

export const DEMO_REPORTS: ReportsView = {
  periodLabel: "01/07/2026 – 13/12/2026",
  movement: DEMO_HUB_DASHBOARD.monthly.map((m, i) => ({
    month: m.month,
    issuedCentavos: m.issuedCentavos,
    usedCentavos: m.usedCentavos,
    expiredCentavos: [0, 0, 0, 2250, 3120, 3800][i] ?? 0,
    reversedCentavos: [1240, 810, 1500, 980, 1130, 450][i] ?? 0,
  })),
  costByCategory: [
    { categoryLabel: "Capinhas e películas", byTier: { T0: 11_820, T1: 31_240, T2: 14_600, T3: 8_850 }, revenueShareBp: 890 },
    { categoryLabel: "Cabos", byTier: { T0: 1_410, T1: 2_280, T2: 1_160, T3: 910 }, revenueShareBp: 380 },
    { categoryLabel: "Carregadores e fones", byTier: { T0: 930, T1: 1_820, T2: 1_040, T3: 790 }, revenueShareBp: 290 },
    { categoryLabel: "Caixas de som", byTier: { T0: 120, T1: 460, T2: 300, T3: 240 }, revenueShareBp: 210 },
    { categoryLabel: "Bônus fixos (OS, indicação, troca)", byTier: { T0: 27_000, T1: 15_000, T2: 6_000, T3: 2_000 }, revenueShareBp: null },
  ],
  operators: [
    { name: "Caixa 1 · Lívia", enrollments: 48, usedCentavos: 31_240, coupons: 19, tradeIns: 17, signal: null },
    { name: "Caixa 2 · Diego", enrollments: 31, usedCentavos: 20_110, coupons: 22, tradeIns: 14, signal: "9 adesões em 1 h (12/12, 16h)" },
    { name: "Balcão OS · Ana Clara", enrollments: 22, usedCentavos: 12_860, coupons: 5, tradeIns: 10, signal: "Membro funcionário · venda própria bloqueada 1×" },
  ],
}

/* ------------------------------------------------------------------ Auditoria e integrações */

export const DEMO_AUDIT: AuditEntryDTO[] = [
  { id: "demo-a5", at: "2026-12-13T19:02:00.000Z", actorName: "Diego · Caixa 2", approverName: "Lívia · supervisora", action: "AJUSTE_MANUAL", memberName: "Pedro A. Viana", centavos: 500, reason: "Cashback não aplicado por queda de conexão na venda VDA-2026-0830" },
  { id: "demo-a4", at: "2026-12-12T13:15:00.000Z", actorName: "Lívia", approverName: null, action: "BLOQUEIO", memberName: "Pedro A. Viana", centavos: null, reason: "Suspeita de uso por terceiro; cliente avisado no balcão" },
  { id: "demo-a3", at: "2026-12-10T21:22:00.000Z", actorName: "Ana Clara", approverName: null, action: "AUTO_BENEFICIO_NEGADO", memberName: "Ana Clara Ribeiro", centavos: null, reason: "Beneficiário não pode conceder nem aprovar benefício da própria carteira" },
  { id: "demo-a2", at: "2026-12-04T15:10:00.000Z", actorName: "Sistema", approverName: null, action: "PERDA_ABSORVIDA", memberName: "Rafael Monteiro", centavos: 320, reason: "Devolução depois do uso do cashback; diferença absorvida pela loja" },
  { id: "demo-a1", at: "2026-10-30T14:05:00.000Z", actorName: "Admin · Matriz", approverName: null, action: "PUBLICAR_REGRAS", memberName: null, centavos: null, reason: "Regras v3 vigentes a partir de 01/11 00:00 · matriz de cabos ajustada" },
]

export type IntegrationView = { key: string; title: string; status: string; tone: "success" | "warning" | "info" | "muted"; lines: string[]; action: string | null }
export const DEMO_INTEGRATIONS: IntegrationView[] = [
  { key: "pontuacao", title: "Pontuação automática", status: "2 pendentes", tone: "warning", lines: ["Mais antiga: 26 h (venda VDA-2026-0799, sincronizada offline).", "Última execução: hoje 15:58."], action: "Reprocessar agora" },
  { key: "whatsapp", title: "WhatsApp", status: "Envio automático desligado", tone: "muted", lines: ["Aguardando homologação da integração oficial. Eventos continuam gravados.", "O atendente copia a mensagem pronta e envia manualmente.", "1.204 eventos gravados · 0 enviados"], action: null },
  { key: "fiscal", title: "Fiscal", status: "Sem parecer registrado", tone: "warning", lines: ["Resgate no documento fiscal depende do parecer do contador.", "Sem parecer registrado, o resgate fica desligado e só o acúmulo funciona."], action: null },
  { key: "pdvs", title: "PDVs", status: "Piloto", tone: "info", lines: ["PDV Assistência · piloto · pontua e resgata", "PDV Clássico · só pontua", "PDV Supermercado · só pontua"], action: null },
  { key: "portal", title: "Portal do cliente", status: "No ar", tone: "success", lines: ["37 dispositivos ativos · 4 ativações hoje · 0 bloqueios por PIN errado"], action: "Revogar sessões de um membro" },
  { key: "eventos", title: "Eventos de fidelidade", status: "Gravando", tone: "info", lines: ["membro_aderiu 412 · cashback_creditado 1.318 · cashback_resgatado 402 · nivel_promovido 96 · indicacao_convertida 12 · ajuste_manual 7", "Prontos para o envio automático quando o WhatsApp for homologado."], action: null },
]

/* ------------------------------------------------------------------ Versões e simulação financeira */

export const DEMO_VERSION_LIST: (RulesVersionListItemDTO & { summary: string; effectiveTo: string | null })[] = [
  ...DEMO_VERSIONS.slice().reverse().map((v) => ({
    id: v.id, number: v.number, status: v.status, effectiveFrom: v.effectiveFrom, publishedAt: v.publishedAt, checksum: v.checksum,
    publishedByName: v.publishedByUserId ? "Admin · Matriz" : null,
    summary: v.number === 4 ? "Cabos Gold VIP 6% → 7%" : "Matriz de cabos e bônus pós-assistência",
    effectiveTo: null,
  })),
  { id: "demo-regras-v2", number: 2, status: "SUPERADA", effectiveFrom: "2026-10-05T03:00:00.000Z", publishedAt: "2026-10-04T15:00:00.000Z", checksum: "demo", publishedByName: "Admin · Matriz", summary: "Regulamento v2, campanha capinha velha", effectiveTo: "2026-11-01T03:00:00.000Z" },
  { id: "demo-regras-v1", number: 1, status: "SUPERADA", effectiveFrom: "2026-09-01T03:00:00.000Z", publishedAt: "2026-08-30T15:00:00.000Z", checksum: "demo", publishedByName: "Admin · Matriz", summary: "Modelo sugerido", effectiveTo: "2026-10-05T03:00:00.000Z" },
]

export type FinancialSimulationView = {
  baseLabel: string
  monthlyCost: { currentCentavos: number; draftCentavos: number }
  costRevenueBp: { current: number; draft: number; ceiling: number }
  marginCappedSkus: number
  newOutstandingCentavos: number
  byTier: { tierCode: string; tierLabel: string; membersCurrent: number; membersDraft: number; cashbackCurrentCentavos: number; cashbackDraftCentavos: number }[]
}
export const DEMO_FINANCIAL_SIMULATION: FinancialSimulationView = {
  baseLabel: "vendas da loja nos últimos 90 dias",
  monthlyCost: { currentCentavos: 131_000, draftCentavos: 134_200 },
  costRevenueBp: { current: 310, draft: 320, ceiling: 600 },
  marginCappedSkus: 4,
  newOutstandingCentavos: 9_600,
  byTier: [
    { tierCode: "T0", tierLabel: "Member", membersCurrent: 168, membersDraft: 168, cashbackCurrentCentavos: 14_200, cashbackDraftCentavos: 14_200 },
    { tierCode: "T1", tierLabel: "Bronze", membersCurrent: 92, membersDraft: 92, cashbackCurrentCentavos: 50_800, cashbackDraftCentavos: 50_800 },
    { tierCode: "T2", tierLabel: "Silver", membersCurrent: 37, membersDraft: 37, cashbackCurrentCentavos: 27_100, cashbackDraftCentavos: 27_100 },
    { tierCode: "T3", tierLabel: "Gold VIP", membersCurrent: 15, membersDraft: 15, cashbackCurrentCentavos: 38_900, cashbackDraftCentavos: 42_100 },
  ],
}

/* ------------------------------------------------------------------ OS (C8) */

export const DEMO_OS_RECEPTION_NON_MEMBER: OsLoyaltyPanelDTO = {
  memberId: null, tierLabel: null, availableCentavos: 0, expectedPoints: 150, welcomeBonusCentavos: 1500, perks: [], canInvite: true,
}
export const DEMO_OS_RECEPTION_MEMBER: OsLoyaltyPanelDTO = {
  memberId: "demo-membro-marina", tierLabel: "Bronze", availableCentavos: 225, expectedPoints: 150, welcomeBonusCentavos: null, perks: perksForTier(DEMO_RULES_V3, "T1", "OS"), canInvite: false,
}
export const DEMO_OS_DELIVERY: OsLoyaltyPanelDTO = {
  memberId: "demo-membro-marina", tierLabel: "Bronze", availableCentavos: 225, expectedPoints: 150, welcomeBonusCentavos: 1500, perks: perksForTier(DEMO_RULES_V3, "T1", "OS"), canInvite: false,
}
export const DEMO_OS_DELIVERY_VIP: OsLoyaltyPanelDTO = {
  memberId: "demo-membro-carlos", tierLabel: "Gold VIP", availableCentavos: 3870, expectedPoints: 150, welcomeBonusCentavos: null, perks: perksForTier(DEMO_RULES_V3, "T3", "OS"), canInvite: false,
}

/* ------------------------------------------------------------------ Portal (C9) */

export const DEMO_PORTAL_HOME: PortalHomeDTO = {
  storeName: DEMO_STORE_NAME,
  memberFirstName: "Marina",
  tierLabel: "Bronze",
  availableCentavos: 225,
  pendingCentavos: 450,
  nextExpiry: { at: "2027-02-18T15:00:00.000Z", centavos: 225 },
  tierProgress: { nextTierLabel: "Silver", missingPoints: 60, missingPurchaseDays: 0, progressBp: 7000, tierExpiresAt: "2027-12-02T15:00:00.000Z" },
  perks: perksForTier(DEMO_RULES_V3, "T1", "PORTAL"),
  nextTierTeaser: (() => {
    const t = nextTierPerkTeaser(DEMO_RULES_V3, "T1")
    return t ? { tierLabel: t.tierLabel, perkLabels: t.perkLabels } : null
  })(),
  referralCode: "MARINA-7Q2K",
}

/** Complemento do portal ainda sem DTO: nome completo, adesão, pendente, pontos e extras do portal. */
export type PortalExtrasView = {
  memberFullName: string
  memberSince: string
  points: number
  nextTierMinPoints: number | null
  nextRelease: { at: string; centavos: number } | null
  ledger: LedgerLineDTO[]
  referrals: { name: string; status: "LIBERADA" | "PENDENTE" | "AGUARDANDO"; detail: string; statusText: string }[]
  referralsThisMonth: number
  referralMonthlyCap: number
  preferences: { balanceAlerts: boolean; balanceAlertsSince: string | null; offers: boolean }
  devices: { label: string; activatedAt: string; current: boolean }[]
  regulamento: { version: string; acceptedAt: string }
}
export const DEMO_PORTAL_EXTRAS: PortalExtrasView = {
  memberFullName: "Marina Alves",
  memberSince: "2026-11-05T15:00:00.000Z",
  points: 240,
  nextTierMinPoints: 300,
  nextRelease: { at: "2026-12-17T15:00:00.000Z", centavos: 450 },
  ledger: [
    ...MARINA_LEDGER,
    { entryId: "demo-l0", kind: "AJUSTE", centavos: 0, points: 0, label: "Entrou no Clube · regulamento v2 aceito", sourceKey: "adesao:demo", at: "2026-11-05T15:00:00.000Z", actorName: null, reason: null },
  ],
  referrals: [
    { name: "Paula R.", status: "LIBERADA", detail: "comprou 08/12", statusText: "R$ 10,00 liberado" },
    { name: "Thiago M.", status: "PENDENTE", detail: "comprou 12/12", statusText: "Pendente até 19/12" },
    { name: "Convite enviado", status: "AGUARDANDO", detail: "10/12", statusText: "Aguardando compra" },
  ],
  referralsThisMonth: 3,
  referralMonthlyCap: 10,
  preferences: { balanceAlerts: true, balanceAlertsSince: "2026-11-05T15:00:00.000Z", offers: false },
  devices: [{ label: "Android · Chrome (este)", activatedAt: "2026-12-13T15:00:00.000Z", current: true }],
  regulamento: { version: "v2", acceptedAt: "2026-11-05T15:00:00.000Z" },
}
