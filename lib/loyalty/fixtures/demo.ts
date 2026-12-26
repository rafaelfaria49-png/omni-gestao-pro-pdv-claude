/**
 * ⚠️ DADOS DE DEMONSTRAÇÃO — NÃO SÃO PERSISTÊNCIA REAL.
 *
 * Fixtures tipadas do Omni Loyalty para testes, simulador e telas do Codex (C6/C8/C9) ANTES das APIs
 * do C2. Regras de uso:
 * - toda tela que exibir isto mostra a faixa "Dados de demonstração" (`origin: "DEMO"`);
 * - nunca gravar no banco, nunca misturar com dado real, nunca usar em rota de produção;
 * - ids começam com `demo-`; nomes são fictícios.
 *
 * Reproduz os números do canvas aprovado (v24): venda do Carlos (Gold VIP) com R$ 20,00 de cashback
 * usado → caixa recebe R$ 129,70 e o cashback previsto é R$ 8,15 na versão VIGENTE (v3, cabos Gold
 * 6%). O rascunho v4 sobe cabos Gold para 7% (a matriz mostra "ALTERADO"), que daria R$ 8,47.
 */
import { PILOT_DEFAULT_RULES, type LoyaltyRulesV1, type LoyaltyRulesVersion } from "../contracts/rules"
import type { QuoteInput, LotSnapshot } from "../contracts/quote"
import type { HubDashboardDTO, MemberListItemDTO } from "../contracts/hub"
import { rulesChecksum } from "../engine/versions"

export const DEMO_STORE_ID = "demo-loja"
export const DEMO_PROGRAM_ID = "demo-programa"
/** 13/12/2026 14:30 em São Paulo. */
export const DEMO_NOW = new Date("2026-12-13T17:30:00.000Z")

/** Versão vigente na demo: igual ao padrão do piloto, exceto cabos Gold VIP = 6%. */
export const DEMO_RULES_V3: LoyaltyRulesV1 = {
  ...PILOT_DEFAULT_RULES,
  categories: PILOT_DEFAULT_RULES.categories.map((c) => (c.code === "cabos" ? { ...c, ratesBp: { ...c.ratesBp, T3: 600 } } : c)),
}
/** Rascunho v4 = padrão do piloto (cabos Gold VIP 7%). */
export const DEMO_RULES_V4_DRAFT: LoyaltyRulesV1 = PILOT_DEFAULT_RULES

export const DEMO_VERSIONS: LoyaltyRulesVersion[] = [
  { id: "demo-regras-v3", programId: DEMO_PROGRAM_ID, number: 3, status: "VIGENTE", effectiveFrom: "2026-11-01T03:00:00.000Z", publishedAt: "2026-10-30T18:00:00.000Z", publishedByUserId: "demo-gerente", rules: DEMO_RULES_V3, checksum: rulesChecksum(DEMO_RULES_V3) },
  { id: "demo-regras-v4", programId: DEMO_PROGRAM_ID, number: 4, status: "RASCUNHO", effectiveFrom: null, publishedAt: null, publishedByUserId: null, rules: DEMO_RULES_V4_DRAFT, checksum: rulesChecksum(DEMO_RULES_V4_DRAFT) },
]

/** Carlos · Gold VIP · R$ 38,70 disponível em 3 lotes (vencem nesta ordem). */
export const DEMO_CARLOS_LOTS: LotSnapshot[] = [
  { lotId: "demo-lote-c1", kind: "CASHBACK", remainingCentavos: 1200, releaseAt: "2026-10-01T15:00:00.000Z", expiresAt: "2026-12-30T15:00:00.000Z" },
  { lotId: "demo-lote-c2", kind: "CASHBACK", remainingCentavos: 1430, releaseAt: "2026-10-20T15:00:00.000Z", expiresAt: "2027-01-18T15:00:00.000Z" },
  { lotId: "demo-lote-c3", kind: "CASHBACK", remainingCentavos: 1240, releaseAt: "2026-11-15T15:00:00.000Z", expiresAt: "2027-02-13T15:00:00.000Z" },
]

/** Marina · Bronze · 240 pontos · R$ 2,25 disponível e R$ 4,50 pendente. */
export const DEMO_MARINA_LOTS: LotSnapshot[] = [
  { lotId: "demo-lote-m1", kind: "CASHBACK", remainingCentavos: 225, releaseAt: "2026-11-20T15:00:00.000Z", expiresAt: "2027-02-18T15:00:00.000Z" },
  { lotId: "demo-lote-m2", kind: "CASHBACK", remainingCentavos: 450, releaseAt: "2026-12-17T15:00:00.000Z", expiresAt: "2027-03-17T15:00:00.000Z" },
]

/** Carrinho do canvas: hidrogel + cabo (resgatáveis) e caixa de som em liquidação (fora do Clube). */
export const DEMO_CART_LINES: QuoteInput["lines"] = [
  { lineIndex: 0, produtoId: "demo-hidrogel", categoryCode: "capinhas_peliculas", quantity: 1, netCentavos: 6000, costCentavos: 3250 },
  { lineIndex: 1, produtoId: "demo-cabo-usbc", categoryCode: "cabos", quantity: 1, netCentavos: 3990, costCentavos: 1200 },
  { lineIndex: 2, produtoId: "demo-caixa-som", categoryCode: "liquidacao", quantity: 1, netCentavos: 4980, costCentavos: 3000 },
]

export function demoCarlosQuoteInput(overrides: Partial<QuoteInput> = {}): QuoteInput {
  return {
    rules: DEMO_RULES_V3,
    rulesVersionId: "demo-regras-v3",
    programStatus: "ATIVO",
    now: DEMO_NOW,
    online: true,
    member: { memberId: "demo-membro-carlos", tierCode: "T3", status: "ATIVO", staffUserId: null, pointsTodayBefore: 0 },
    actor: { userId: "demo-caixa" },
    lines: DEMO_CART_LINES,
    lots: DEMO_CARLOS_LOTS,
    redeemRequestCentavos: 2000,
    payments: null,
    ...overrides,
  }
}

export const DEMO_MEMBERS: MemberListItemDTO[] = [
  { memberId: "demo-membro-marina", clienteId: "demo-cliente-marina", name: "Marina Alves", phoneMasked: "(11) 9••••-1842", tierCode: "T1", tierLabel: "Bronze", status: "ATIVO", availableCentavos: 225, pendingCentavos: 450, points12m: 240, lastPurchaseAt: "2026-12-10T19:12:00.000Z", whatsappOptIn: true },
  { memberId: "demo-membro-carlos", clienteId: "demo-cliente-carlos", name: "Carlos Menezes", phoneMasked: "(11) 9••••-7730", tierCode: "T3", tierLabel: "Gold VIP", status: "ATIVO", availableCentavos: 3870, pendingCentavos: 0, points12m: 820, lastPurchaseAt: "2026-11-15T15:00:00.000Z", whatsappOptIn: false },
]

/** João: cliente cadastrado que NÃO é membro (PDV mostra convite, sem saldo). */
export const DEMO_NON_MEMBER = { clienteId: "demo-cliente-joao", name: "João Pereira" } as const

export const DEMO_HUB_DASHBOARD: HubDashboardDTO = {
  origin: "DEMO",
  programStatus: "ATIVO",
  periodLabel: "Dezembro de 2026",
  kpis: { activeMembers: 312, newMembersInPeriod: 41, issuedCentavos: 186_540, usedCentavos: 92_310, outstandingCentavos: 241_880, pendingCentavos: 38_920, expiring30dCentavos: 27_400, memberRevenueShareBp: 3420, budgetUsedBp: 6150 },
  monthly: [
    { month: "2026-07", issuedCentavos: 98_200, usedCentavos: 31_400 },
    { month: "2026-08", issuedCentavos: 121_900, usedCentavos: 52_800 },
    { month: "2026-09", issuedCentavos: 140_300, usedCentavos: 66_100 },
    { month: "2026-10", issuedCentavos: 162_700, usedCentavos: 78_900 },
    { month: "2026-11", issuedCentavos: 171_200, usedCentavos: 88_600 },
    { month: "2026-12", issuedCentavos: 186_540, usedCentavos: 92_310 },
  ],
  outstandingByExpiry: [
    { bucket: "0_30", centavos: 27_400 },
    { bucket: "31_60", centavos: 88_120 },
    { bucket: "61_90", centavos: 126_360 },
    { bucket: "90_MAIS", centavos: 0 },
  ],
  tierDistribution: [
    { tierCode: "T0", tierLabel: "Member", members: 168 },
    { tierCode: "T1", tierLabel: "Bronze", members: 92 },
    { tierCode: "T2", tierLabel: "Silver", members: 37 },
    { tierCode: "T3", tierLabel: "Gold VIP", members: 15 },
  ],
  alerts: [{ kind: "VENCIMENTO", text: "R$ 274,00 vencem nos próximos 30 dias.", href: null }],
}
