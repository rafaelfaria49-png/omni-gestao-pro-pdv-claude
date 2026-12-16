/**
 * Omni Loyalty — entrada e saída do motor de cálculo (quote) (GOAL 003 · C0).
 *
 * O quote não reserva saldo e vale `rules.quote.ttlMinutes`. No commit da venda o SERVIDOR recalcula
 * com o mesmo motor; se o máximo caiu, responde QUOTE_STALE e o PDV pede nova confirmação. O valor
 * nunca muda em silêncio e o cashback a ganhar é sempre "previsto".
 */
import type { LoyaltyProgramStatus, LoyaltyRulesV1, Centavos, BenefitKind } from "./rules"
import type { LotKind } from "./ledger"

export type QuoteLineInput = {
  lineIndex: number
  produtoId: string | null
  /** Categoria do ESTOQUE já mapeada para a categoria do Clube; null = sem mapeamento (inelegível). */
  categoryCode: string | null
  quantity: number
  /** Valor líquido da linha ANTES dos benefícios do Clube (já com desconto manual), em centavos. */
  netCentavos: Centavos
  /** Custo histórico total da linha; null = sem custo cadastrado (não gera cashback). */
  costCentavos: Centavos | null
  /** Desconto manual do operador nesta linha (só para a matriz de combinações). */
  manualDiscountCentavos?: Centavos
}

/** Desconto de campanha/benefício já resolvido pelo serviço de campanhas (C2) para uma linha. */
export type CampaignLineDiscount = {
  lineIndex: number
  kind: Extract<BenefitKind, "COUPON" | "TRADE_IN" | "PERK_DISCOUNT">
  centavos: Centavos
  campaignId: string
}

/** Cashback especial: substitui a taxa do nível quando for MAIOR; nunca soma. */
export type CampaignRateOverride = { lineIndex: number; rateBp: number; campaignId: string }

export type LotSnapshot = {
  lotId: string
  kind: LotKind
  remainingCentavos: Centavos
  releaseAt: string
  expiresAt: string
}

export type QuoteMember = {
  memberId: string
  tierCode: string
  status: "ATIVO" | "BLOQUEADO"
  /** Usuário do sistema quando o membro é funcionário (antifraude). */
  staffUserId: string | null
  /** Pontos já creditados HOJE (dia civil no fuso do programa, hora do servidor). */
  pointsTodayBefore: number
}

export type QuoteInput = {
  rules: LoyaltyRulesV1
  rulesVersionId: string
  programStatus: LoyaltyProgramStatus
  /** Hora do SERVIDOR. Nunca o relógio do PDV. */
  now: Date
  online: boolean
  member: QuoteMember | null
  actor: { userId: string; approverUserId?: string | null }
  lines: QuoteLineInput[]
  lots: LotSnapshot[]
  campaignDiscounts?: CampaignLineDiscount[]
  campaignRates?: CampaignRateOverride[]
  /** Cashback que o operador quer usar (0 = nenhum). */
  redeemRequestCentavos: Centavos
  /**
   * Pagamento: só a parte paga NO ATO pontua (V1). null no quote = considera tudo pago agora.
   * Crédito de devolução (creditoVale) conta como pago; cashback usado não é pagamento.
   */
  payments: { paidNowCentavos: Centavos; deferredCentavos: Centavos } | null
}

export type IneligibleReason = "SEM_CATEGORIA" | "SEM_CUSTO" | "PRODUTO" | "CATEGORIA" | "LIQUIDACAO" | "MARGEM"

export type QuoteLineResult = {
  lineIndex: number
  /** Recebe resgate (D4: só mercadoria elegível). */
  redeemable: boolean
  redeemCentavos: Centavos
  campaignDiscountCentavos: Centavos
  /** Valor pago na linha depois de cupom/troca/benefício e do cashback usado. */
  paidCentavos: Centavos
  /** Parte do pago que conta para acúmulo (a prazo: proporcional ao pago no ato). */
  earnBaseCentavos: Centavos
  rateBp: number
  rateSource: "NIVEL" | "PRODUTO" | "CAMPANHA" | "NENHUMA"
  marginCapped: boolean
  cashbackCentavos: Centavos
  points: number
  ineligibleReason: IneligibleReason | null
}

export type QuoteResult = {
  rulesVersionId: string
  memberId: string | null
  tierCode: string | null
  /** Saldo por data (sem job): disponível, pendente e próximo vencimento. */
  wallet: {
    availableCentavos: Centavos
    availableCashbackCentavos: Centavos
    availableCampaignCentavos: Centavos
    pendingCentavos: Centavos
    nextRelease: { at: string; centavos: Centavos } | null
    nextExpiry: { at: string; centavos: Centavos } | null
  }
  redeem: {
    /** Soma das linhas resgatáveis depois dos descontos de campanha. */
    baseCentavos: Centavos
    maxCentavos: Centavos
    maxCashbackCentavos: Centavos
    maxCampaignCentavos: Centavos
    appliedCentavos: Centavos
    /** FEFO: vence antes, sai antes. */
    allocation: { lotId: string; kind: LotKind; centavos: Centavos }[]
  }
  lines: QuoteLineResult[]
  /** Benefícios desta venda como DESCONTO tipado por linha (ADR-0027). Nunca forma de pagamento. */
  discounts: { lineIndex: number; kind: Extract<BenefitKind, "CASHBACK" | "COUPON" | "TRADE_IN" | "PERK_DISCOUNT">; centavos: Centavos }[]
  totalBeforeCentavos: Centavos
  totalToPayCentavos: Centavos
  expectedCashbackCentavos: Centavos
  expectedPointsBeforeCap: number
  /** Depois do teto diário. */
  expectedPoints: number
  /** Datas que o recibo mostra: "libera em … · válido até …". */
  expectedRelease: { releaseAt: string; expiresAt: string } | null
  issuedAt: string
  validUntil: string
  /** Hash estável dos insumos; o servidor compara no commit. */
  quoteHash: string
}

/** O que o PDV manda no fechamento. O servidor descarta qualquer outro campo de fidelidade. */
export type SaleLoyaltyRequest = {
  memberId?: string | null
  quoteHash?: string | null
  rulesVersionId?: string | null
  validUntil?: string | null
  redeemCentavos: Centavos
  couponCode?: string | null
  tradeInCampaignId?: string | null
  tradeIn?: { units: 1 } | null
  perkCodes?: string[]
  referralCode?: string | null
  /** PIN do 2º supervisor (validado no servidor; nunca confiar em approverUserId cru). */
  supervisorPin?: string | null
  supervisorId?: string | null
  approverUserId?: string | null
}

/** Snapshot autoritativo gravado pelo SERVIDOR em `Venda.payload.loyalty` no commit (C4/C5/Recibo). */
export type SaleLoyaltyCommittedSnapshot = {
  version: 1
  programId: string
  clubName: string
  rulesVersionId: string
  memberId: string
  tierCode: string | null
  tierLabel: string | null
  redeemKey: string | null
  redeemCentavos: Centavos
  benefitKeys: string[]
  discounts: QuoteResult["discounts"]
  expectedCashbackCentavos: Centavos
  expectedPoints: number
  releaseDays: number
  expectedReleaseAt: string | null
  expectedExpiresAt: string | null
  /** Saldo disponível após commit; só exibido no recibo quando autorizado (`showBalanceOnReceipt`). */
  availableAfterCentavos: Centavos | null
  showBalanceOnReceipt: boolean
  /** Caminho público seguro do portal (ex.: `/clube`). NUNCA inclui tokens secretos ou códigos de ativação. */
  portalPublicPath: string
  consumedOfferId: string | null
  accrualStatus: "ENFILEIRADO" | "IGNORADO" | "SEM_ACUMULO"
  accrualRequestId: string | null
  committedAt: string
}

/** Subconjunto seguro para impressão no recibo térmico 80 mm (zero tokens secretos). */
export type PdvReceiptLoyaltySummary = {
  clubName: string
  tierLabel?: string | null
  benefitUsedCentavos: Centavos
  discounts?: Array<{ kind: "CASHBACK" | "COUPON" | "TRADE_IN" | "PERK_DISCOUNT"; centavos: Centavos }>
  expectedCashbackCentavos: Centavos
  expectedPoints: number
  releaseDays: number
  expectedReleaseAt?: string | null
  /** Impresso somente quando explicitamente autorizado (`showBalanceOnReceipt === true`). */
  availableAfterCentavos?: Centavos | null
  showBalanceOnReceipt?: boolean
  /** URL pública segura do Clube (ex.: `/clube` ou `https://.../clube`), nunca token/credencial. */
  portalPublicUrl: string
}

/**
 * Oferta pendente de acessórios gerada na entrega da OS ("Levar oferta ao PDV" · C8)
 * para ser consumida no PDV sem alterar o core da venda até o gate C4.
 */
export type PendingPdvOfferStatus = "PENDENTE" | "APLICADA" | "EXPIRADA" | "CANCELADA"

export type PendingPdvOfferDTO = {
  offerId: string
  storeId: string
  memberId: string
  clienteId: string
  osId: string | null
  sku: string
  label: string
  categoryCode: string
  priceCentavos: Centavos
  discountCentavos: Centavos
  status: PendingPdvOfferStatus
  expiresAt: string
  createdAt: string
  createdByUserId: string | null
}
