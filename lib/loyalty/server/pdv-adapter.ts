/**
 * Adaptador isolado de integração com o PDV (C4 / C5 / C7 — SEM alterar `lib/ops-upsert-venda.ts`
 * nem `app/api/ops/venda-persist/**`).
 *
 * Regras invioláveis:
 * - Flag desligada (`isLoyaltyEnabledForStore === false`) → no-op transparente; a venda segue intacta.
 * - Venda anônima (`memberId === null`) → sem erro, sem desconto, sem acúmulo.
 * - Resgate real (desconto tipado · ADR-0027) exige parecer contábil/fiscal D1
 *   (`LOYALTY_REDEEM_FISCAL_APPROVED=1`), além da flag da loja.
 * - NUNCA reutiliza `ClienteCredito` ou `creditoVale` (tPag 21).
 * - Offline: bloqueia uso de saldo/cupom/troca (`OFFLINE_BLOCKED`); permite enfileirar pontuação no sync.
 */
import type { CampaignLineDiscount, QuoteInput, QuoteResult } from "../contracts"
import { LoyaltyError, loyaltyKeys } from "../contracts"
import { isLoyaltyEnabledForStore } from "../flags"
import { enqueueReversal, enqueueSaleAccrual, type ReversalPayload } from "./accrual"
import { useCoupon, useTradeIn } from "./campaigns"
import type { Db, Tx } from "./db"
import { commitSaleRedeem, serverQuote } from "./quote"

export function isLoyaltyRedeemFiscalApproved(env: Record<string, string | undefined> = process.env): boolean {
  return env.LOYALTY_REDEEM_FISCAL_APPROVED === "1"
}

export type PdvQuoteOutcome =
  | { enabled: false; reason: "LOYALTY_DISABLED"; quote: null }
  | { enabled: true; fiscalRedeemAllowed: boolean; quote: QuoteResult & { programId: string } }

/**
 * Cotação isolada para o PDV (endpoint `/api/loyalty/pdv/quote` e futuro painel C7).
 * Trata venda anônima, flag desligada, modo offline e bloqueio fiscal D1 sem afetar o fluxo da venda.
 */
export async function quoteSaleForPdv(
  db: Db | Tx,
  args: {
    storeId: string
    memberId: string | null
    lines: QuoteInput["lines"]
    campaignDiscounts?: CampaignLineDiscount[]
    redeemRequestCentavos: number
    payments: QuoteInput["payments"]
    actor: QuoteInput["actor"]
    online?: boolean
    now: Date
    env?: Record<string, string | undefined>
  },
): Promise<PdvQuoteOutcome> {
  const env = args.env ?? process.env
  if (!isLoyaltyEnabledForStore(args.storeId, env)) {
    return { enabled: false, reason: "LOYALTY_DISABLED", quote: null }
  }
  const fiscalRedeemAllowed = isLoyaltyRedeemFiscalApproved(env)
  if (args.redeemRequestCentavos > 0 && !fiscalRedeemAllowed) {
    throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { reason: "PARECER_FISCAL_D1_PENDENTE" })
  }
  const quote = await serverQuote(db, { ...args, env })
  return { enabled: true, fiscalRedeemAllowed, quote }
}

export type CommitSaleLoyaltyArgs = {
  storeId: string
  vendaId: string
  clientSaleId: string
  memberId: string | null
  lines: QuoteInput["lines"]
  payments: QuoteInput["payments"]
  actor: QuoteInput["actor"]
  online: boolean
  redeem?: { validUntil: string; appliedCentavos: number } | null
  couponCode?: string | null
  tradeInCampaignId?: string | null
  now: Date
  env?: Record<string, string | undefined>
}

export type CommitSaleLoyaltyResult =
  | { applied: false; reason: "LOYALTY_DISABLED" | "VENDA_ANONIMA" }
  | {
      applied: true
      discounts: QuoteResult["discounts"]
      redeemKey: string | null
      benefitKeys: string[]
      accrualStatus: "ENFILEIRADO" | "IGNORADO" | "SEM_ACUMULO"
      accrualRequestId: string | null
    }

/**
 * Contrato atômico pronto para ser chamado dentro da transação de persistência da venda (C4)
 * após a reconciliação de #431/#455 e aprovação do gate do core PDV.
 * Ordem de locks no chamador: estoque → ClienteCredito → carteira do membro (aqui dentro).
 */
export async function prepareAndCommitSaleLoyalty(
  tx: Tx,
  args: CommitSaleLoyaltyArgs,
): Promise<CommitSaleLoyaltyResult> {
  const env = args.env ?? process.env
  if (!isLoyaltyEnabledForStore(args.storeId, env)) {
    return { applied: false, reason: "LOYALTY_DISABLED" }
  }
  if (!args.memberId) {
    return { applied: false, reason: "VENDA_ANONIMA" }
  }

  const wantsRedeem = Boolean(args.redeem && args.redeem.appliedCentavos > 0)
  const wantsCoupon = Boolean(args.couponCode?.trim())
  const wantsTradeIn = Boolean(args.tradeInCampaignId)

  if (!args.online && (wantsRedeem || wantsCoupon || wantsTradeIn)) {
    throw new LoyaltyError("OFFLINE_BLOCKED")
  }
  if (wantsRedeem && !isLoyaltyRedeemFiscalApproved(env)) {
    throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { reason: "PARECER_FISCAL_D1_PENDENTE" })
  }

  const benefitKeys: string[] = []
  const campaignDiscounts: CampaignLineDiscount[] = []

  // Resolve cupom / troca de capinha antes do rateio de cashback (se online)
  if (wantsCoupon || wantsTradeIn) {
    const program = await tx.loyaltyProgram.findUnique({ where: { storeId: args.storeId }, select: { id: true } })
    if (!program) throw new LoyaltyError("LOYALTY_DISABLED", { reason: "PROGRAMA_INEXISTENTE" })
    const totalEligible = args.lines.reduce((s, l) => s + l.netCentavos, 0)
    const firstEligibleLine = args.lines[0]?.lineIndex ?? 0

    if (wantsCoupon && args.couponCode) {
      const cu = await useCoupon(tx, {
        storeId: args.storeId,
        programId: program.id,
        code: args.couponCode,
        memberId: args.memberId,
        purchaseCentavos: totalEligible,
        saleKey: args.clientSaleId,
        actorUserId: args.actor.userId,
        approverUserId: args.actor.approverUserId,
        now: args.now,
      })
      benefitKeys.push(`cupom:${args.clientSaleId}`)
      if (cu.campaignId && cu.centavos > 0) {
        campaignDiscounts.push({ lineIndex: firstEligibleLine, kind: "COUPON", centavos: cu.centavos, campaignId: cu.campaignId })
      }
    }
    if (wantsTradeIn && args.tradeInCampaignId) {
      const tu = await useTradeIn(tx, {
        storeId: args.storeId,
        campaignId: args.tradeInCampaignId,
        memberId: args.memberId,
        saleKey: args.clientSaleId,
        actorUserId: args.actor.userId,
        approverUserId: args.actor.approverUserId,
        now: args.now,
      })
      benefitKeys.push(`troca:${args.clientSaleId}`)
      if (tu.campaignId && tu.centavos > 0) {
        campaignDiscounts.push({ lineIndex: firstEligibleLine, kind: "TRADE_IN", centavos: tu.centavos, campaignId: tu.campaignId })
      }
    }
  }

  let redeemKey: string | null = null
  let discounts: QuoteResult["discounts"] = []
  let redeemAllocation: { lotId: string; kind: "CASHBACK" | "CAMPANHA"; centavos: number }[] = []

  if (wantsRedeem && args.redeem) {
    const committed = await commitSaleRedeem(tx, {
      storeId: args.storeId,
      memberId: args.memberId,
      clientSaleId: args.clientSaleId,
      lines: args.lines,
      campaignDiscounts,
      payments: args.payments,
      actor: args.actor,
      online: args.online,
      shown: args.redeem,
      now: args.now,
      env,
    })
    redeemKey = committed.redeemKey
    discounts = committed.quote.discounts
    redeemAllocation = committed.quote.redeem.allocation
  } else if (campaignDiscounts.length > 0) {
    discounts = campaignDiscounts.map((d) => ({ lineIndex: d.lineIndex, kind: d.kind, centavos: d.centavos }))
  }

  const accrual = await enqueueSaleAccrual(tx, {
    storeId: args.storeId,
    vendaId: args.vendaId,
    memberId: args.memberId,
    lines: args.lines,
    campaignDiscounts,
    payments: args.payments,
    actor: args.actor,
    committedAt: args.now,
    redeem: redeemKey ? { redeemKey, allocation: redeemAllocation } : null,
    env,
  })

  return {
    applied: true,
    discounts,
    redeemKey,
    benefitKeys,
    accrualStatus: accrual.status,
    accrualRequestId: accrual.status === "ENFILEIRADO" ? accrual.requestId : null,
  }
}

/** Sincronização offline: nunca aplica resgate; apenas enfileira o acúmulo pela hora do SERVIDOR. */
export async function enqueueOfflineSaleSyncAccrual(
  tx: Tx,
  args: {
    storeId: string
    vendaId: string
    memberId: string | null
    lines: QuoteInput["lines"]
    payments: QuoteInput["payments"]
    actor: QuoteInput["actor"]
    serverSyncedAt: Date
    env?: Record<string, string | undefined>
  },
) {
  const env = args.env ?? process.env
  if (!isLoyaltyEnabledForStore(args.storeId, env)) return { status: "IGNORADO" as const, reason: "LOYALTY_DISABLED" }
  if (!args.memberId) return { status: "IGNORADO" as const, reason: "VENDA_ANONIMA" }
  return enqueueSaleAccrual(tx, {
    storeId: args.storeId,
    vendaId: args.vendaId,
    memberId: args.memberId,
    lines: args.lines,
    payments: args.payments,
    actor: args.actor,
    committedAt: args.serverSyncedAt,
    redeem: null,
    env,
  })
}

/** C5 isolado: enfileira estorno total em cancelamento de venda. */
export async function enqueueSaleCancellationReversal(
  tx: Tx,
  args: {
    storeId: string
    vendaId: string
    cancelId: string
    memberId: string
    redeemKey?: string | null
    restoreRedeemCentavos?: number
    benefitKeys?: string[]
    now: Date
  },
) {
  const payload: ReversalPayload = {
    memberId: args.memberId,
    originalSourceKey: loyaltyKeys.venda(args.vendaId),
    redeemKey: args.redeemKey ?? null,
    restoreRedeemCentavos: args.restoreRedeemCentavos ?? 0,
    benefitKeys: args.benefitKeys ?? [],
  }
  return enqueueReversal(tx, {
    storeId: args.storeId,
    kind: "CANCELAMENTO",
    reversalSourceKey: `cancelamento:${args.cancelId}`,
    payload,
    now: args.now,
  })
}

/** C5 isolado: enfileira estorno proporcional em devolução parcial de linhas da venda. */
export async function enqueuePartialReturnReversal(
  tx: Tx,
  args: {
    storeId: string
    vendaId: string
    devolucaoId: string
    memberId: string
    returnedLines: { lineIndex: number; returnedQuantity: number }[]
    redeemKey?: string | null
    restoreRedeemCentavos?: number
    now: Date
  },
) {
  const payload: ReversalPayload = {
    memberId: args.memberId,
    originalSourceKey: loyaltyKeys.venda(args.vendaId),
    lines: args.returnedLines,
    redeemKey: args.redeemKey ?? null,
    restoreRedeemCentavos: args.restoreRedeemCentavos ?? 0,
  }
  return enqueueReversal(tx, {
    storeId: args.storeId,
    kind: "DEVOLUCAO",
    reversalSourceKey: `devolucao:${args.devolucaoId}`,
    payload,
    now: args.now,
  })
}
