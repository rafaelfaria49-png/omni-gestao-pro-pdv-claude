/**
 * Omni Loyalty — contrato do LEDGER (carteira em lotes), chaves idempotentes e eventos (GOAL 003 · C0).
 *
 * Regras invioláveis:
 * - saldo de cashback/bônus NÃO é dinheiro recebido pelo caixa: nunca entra em caixa, sangria,
 *   fechamento ou contas a receber; o resgate é um DESCONTO tipado na venda (ADR-0027);
 * - lançamentos nunca são apagados nem editados; correção = novo lançamento;
 * - lotes nunca mudam retroativamente quando uma versão nova de regras é publicada;
 * - toda chave idempotente é única por (storeId, programId).
 */
import type { Centavos } from "./rules"

/** Tipos de lote. CASHBACK = compra (teto normal); CAMPANHA = bônus, indicação, boas-vindas (teto de campanha). */
export const LOT_KINDS = ["CASHBACK", "CAMPANHA"] as const
export type LotKind = (typeof LOT_KINDS)[number]

export const LOT_ORIGINS = ["VENDA", "OS", "INDICACAO", "CAMPANHA", "AJUSTE", "RESTAURACAO"] as const
export type LotOrigin = (typeof LOT_ORIGINS)[number]

/** Estado DERIVADO por data (não há job): pendente até releaseAt, vencido após expiresAt. */
export type LotState = "PENDENTE" | "DISPONIVEL" | "CONSUMIDO" | "VENCIDO" | "ESTORNADO"

export type WalletLot = {
  lotId: string
  kind: LotKind
  origin: LotOrigin
  sourceKey: string
  amountCentavos: Centavos
  remainingCentavos: Centavos
  creditedAt: string
  releaseAt: string
  expiresAt: string
  rulesVersionId: string
  reversedAt?: string | null
}

export const LEDGER_ENTRY_KINDS = ["CREDITO", "RESGATE", "ESTORNO_CREDITO", "ESTORNO_RESGATE", "AJUSTE", "PERDA_ABSORVIDA"] as const
export type LedgerEntryKind = (typeof LEDGER_ENTRY_KINDS)[number]

export type LedgerEntry = {
  entryId: string
  storeId: string
  programId: string
  memberId: string
  kind: LedgerEntryKind
  /** Positivo = entra na carteira; negativo = sai. PERDA_ABSORVIDA é informativo (0 na carteira). */
  centavos: Centavos
  points: number
  idempotencyKey: string
  sourceKey: string
  rulesVersionId: string | null
  lotAllocations: { lotId: string; centavos: Centavos }[]
  actorUserId: string | null
  approverUserId: string | null
  reason: string | null
  at: string
}

/** Chaves idempotentes (únicas por loja + programa). A ORIGEM é o documento, não o pagamento. */
export const loyaltyKeys = {
  venda: (vendaId: string) => `venda:${vendaId}`,
  /** OS: um acúmulo só, quando quitada E entregue, por qualquer dos 3 caminhos (PDV, misto, F9). */
  os: (osId: string) => `os:${osId}`,
  resgate: (clientSaleId: string) => `resgate:${clientSaleId}`,
  cancelamento: (vendaId: string) => `cancelamento:${vendaId}`,
  devolucao: (devolucaoId: string) => `devolucao:${devolucaoId}`,
  indicacao: (indicacaoId: string) => `indicacao:${indicacaoId}`,
  campanha: (campanhaId: string, memberId: string, periodo: string) => `campanha:${campanhaId}:${memberId}:${periodo}`,
  perk: (perkCode: string, memberId: string, usoId: string) => `beneficio:${perkCode}:${memberId}:${usoId}`,
  ajuste: (uuid: string) => `ajuste:${uuid}`,
} as const

/**
 * Eventos gravados na MESMA transação do lançamento (outbox), sem consumidor na V1.
 * WhatsApp automático só consome depois da homologação. "Expirando" e "nível vencendo" são lidos, não emitidos.
 */
export const LOYALTY_EVENT_NAMES = [
  "fidelidade_membro_aderiu",
  "fidelidade_consentimento_alterado",
  "fidelidade_cashback_creditado",
  "fidelidade_cashback_resgatado",
  "fidelidade_cashback_estornado",
  "fidelidade_nivel_promovido",
  "fidelidade_nivel_renovado",
  "fidelidade_nivel_rebaixado",
  "fidelidade_indicacao_convertida",
  "fidelidade_campanha_concedida",
  "fidelidade_beneficio_usado",
  "fidelidade_ajuste_manual",
  "fidelidade_oferta_pdv_criada",
] as const
export type LoyaltyEventName = (typeof LOYALTY_EVENT_NAMES)[number]

export type LoyaltyEvent<TData extends Record<string, unknown> = Record<string, unknown>> = {
  event: LoyaltyEventName
  storeId: string
  programId: string
  memberId: string
  occurredAt: string
  rulesVersionId: string | null
  sourceKey: string
  /** Sem dados pessoais além do memberId; telefone/nome são resolvidos por quem consumir. */
  data: TData
}

/** Pedido de acúmulo gravado na transação da venda/OS e processado após o commit (outbox). */
export type AccrualRequest = {
  sourceKey: string
  storeId: string
  programId: string
  memberId: string
  /** Versão resolvida NO COMMIT pelo servidor (cobre relógio do PDV e venda offline). */
  rulesVersionId: string
  /** Nível no INÍCIO da venda (a promoção vale a partir da compra seguinte). */
  tierCodeAtStart: string
  /** Snapshot por linha: categoria, taxa, custo e decisão do Margin Guard congelados. */
  lines: AccrualLineSnapshot[]
  paidNowCentavos: Centavos
  deferredCentavos: Centavos
  /** OS: maior entre quitação e entrega. Venda: horário do servidor no commit. */
  effectiveAt: string
}

export type AccrualLineSnapshot = {
  lineIndex: number
  produtoId: string | null
  categoryCode: string | null
  netCentavos: Centavos
  costCentavos: Centavos | null
  campaignDiscountCentavos: Centavos
  redeemCentavos: Centavos
  rateBp: number
  marginCapped: boolean
  pointsPerRealMilli: number
}
