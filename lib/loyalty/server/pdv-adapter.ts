/**
 * Adaptador isolado e endurecido de integração com o PDV (C4 / C5 / C7 — SEM alterar
 * `lib/ops-upsert-venda.ts` nem `app/api/ops/venda-persist/**`).
 *
 * Autoridade estrita do servidor:
 * - Custo (`Produto.precoCusto`), preço de catálogo (`Produto.price`), categoria do Clube
 *   (`productOverrides` → `categoryMapping` → `Produto.category`) e elegibilidade são resolvidos
 *   exclusivamente no servidor a partir do PostgreSQL da mesma loja (`storeId`).
 * - NUNCA confia em `categoryCode`, `costCentavos` ou `approverUserId` enviados pelo cliente.
 * - Vincula `memberId` ao `clienteId` da venda (`saleClienteId`).
 * - Valida integridade da cotação (`rulesVersionId`, `quoteHash`, `validUntil`), rateio proporcional
 *   de cupons/benefícios nas linhas elegíveis, compra mínima da troca de capinha, combinações
 *   proibidas MESMO sem resgate de cashback e Margin Guard NO COMMIT.
 * - Deduplica venda vinculada à OS (não duplica acúmulo do serviço já enfileirado em `os:{osId}`,
 *   preservando acúmulo dos acessórios vendidos junto e consumindo `loyalty_pending_offers`).
 * - Ordem de locks compatível com #455 (estoque atômico):
 *   estoque/holds (#455) → Venda → ClienteCredito → LoyaltyMember (`lockMember`) → LoyaltyCampaign.
 */
import type { CampaignLineDiscount, CampaignParams, LoyaltyRulesV1, QuoteInput, QuoteLineInput, QuoteResult } from "../contracts"
import { LoyaltyError, loyaltyKeys } from "../contracts"
import { apportion } from "../engine/money"
import { computeQuote } from "../engine/quote"
import { isLoyaltyEnabledForStore } from "../flags"
import { enqueueReversal, enqueueSaleAccrual, type ReversalPayload } from "./accrual"
import { bodyOf, specialRatesFor, useCoupon, useTradeIn } from "./campaigns"
import { lockMember, type Db, type Tx } from "./db"
import { loadActiveContext } from "./program"
import { commitSaleRedeem, serverQuote } from "./quote"
import { walletSummary } from "../engine/wallet"
import { loadLots, pointsOnDay } from "./wallet"
import { dayKey } from "../engine/time"

export function isLoyaltyRedeemFiscalApproved(env: Record<string, string | undefined> = process.env): boolean {
  return env.LOYALTY_REDEEM_FISCAL_APPROVED === "1"
}

/** Linha bruta enviada pelo PDV (sem autoridade sobre custo ou categoria de produto). */
export type AuthoritativePdvClientLine = {
  lineIndex: number
  produtoId: string | null
  quantity: number
  /** Preço líquido unitário ou total só é aceito para linhas de serviço sem `produtoId`, ou validado contra catálogo. */
  netCentavos?: number
  manualDiscountCentavos?: number
  /** Somente aceito quando `produtoId === null` E mapeia para categoria `SERVICO`. */
  serviceCategoryCode?: string | null
  isOsServiceLine?: boolean
}

function resolveCategoryCodeForProduct(
  rules: LoyaltyRulesV1,
  produtoId: string,
  productCategory: string | null,
): string | null {
  const override = rules.productOverrides.find((o) => o.produtoId === produtoId)
  if (override?.categoryCode) return override.categoryCode

  const rawCat = productCategory?.trim()
  if (!rawCat) return null
  const lower = rawCat.toLowerCase()

  if (rules.categoryMapping) {
    for (const [erpCat, clubCode] of Object.entries(rules.categoryMapping)) {
      if (erpCat.trim().toLowerCase() === lower) return clubCode
    }
  }
  const direct = rules.categories.find(
    (c) => c.code.toLowerCase() === lower || c.label.trim().toLowerCase() === lower,
  )
  return direct?.code ?? null
}

/**
 * Resolve linhas do PDV com AUTORIDADE EXCLUSIVA DO SERVIDOR:
 * consulta `Produto` na mesma `storeId` para custo, preço e categoria; rejeita produto de outra loja
 * ou desconto maior que o valor da linha; impede mascaramento de desconto manual em `netCentavos`.
 */
export async function resolveAuthoritativePdvLines(
  db: Db | Tx,
  storeId: string,
  rules: LoyaltyRulesV1,
  clientLines: AuthoritativePdvClientLine[],
): Promise<{ lines: QuoteLineInput[]; osServiceLineIndices: Set<number> }> {
  const productIds = [...new Set(clientLines.map((l) => l.produtoId).filter((id): id is string => Boolean(id)))]
  const products = productIds.length
    ? await db.produto.findMany({
        where: { storeId, id: { in: productIds } },
        select: { id: true, price: true, precoCusto: true, category: true, active: true },
      })
    : []
  const byId = new Map(products.map((p) => [p.id, p]))

  const osServiceLineIndices = new Set<number>()
  const resolved: QuoteLineInput[] = []

  for (const l of clientLines) {
    if (!Number.isFinite(l.quantity) || l.quantity <= 0) {
      throw new LoyaltyError("RULES_INVALID", { reason: "QUANTIDADE_INVALIDA", lineIndex: l.lineIndex })
    }
    const declaredManual = l.manualDiscountCentavos ?? 0
    if (!Number.isSafeInteger(declaredManual) || declaredManual < 0) {
      throw new LoyaltyError("RULES_INVALID", { reason: "DESCONTO_INVALIDO", lineIndex: l.lineIndex })
    }

    if (l.produtoId) {
      const prod = byId.get(l.produtoId)
      if (!prod) {
        throw new LoyaltyError("RULES_INVALID", { reason: "PRODUTO_INVALIDO_NA_LOJA", produtoId: l.produtoId })
      }
      const grossCentavos = Math.max(0, Math.round(prod.price * 100 * l.quantity))
      if (declaredManual > grossCentavos) {
        throw new LoyaltyError("RULES_INVALID", { reason: "DESCONTO_MAIOR_QUE_LINHA", lineIndex: l.lineIndex })
      }
      let effectiveNet = grossCentavos - declaredManual
      let effectiveManual = declaredManual
      if (l.netCentavos !== undefined) {
        if (!Number.isSafeInteger(l.netCentavos) || l.netCentavos < 0 || l.netCentavos > grossCentavos) {
          throw new LoyaltyError("RULES_INVALID", { reason: "VALOR_LINHA_MANIPULADO", lineIndex: l.lineIndex })
        }
        const implicitDiscount = grossCentavos - l.netCentavos
        effectiveManual = Math.max(declaredManual, implicitDiscount)
        effectiveNet = grossCentavos - effectiveManual
      }
      const costCentavos = prod.precoCusto > 0 ? Math.round(prod.precoCusto * 100 * l.quantity) : null
      const categoryCode = resolveCategoryCodeForProduct(rules, prod.id, prod.category)
      if (l.isOsServiceLine) osServiceLineIndices.add(l.lineIndex)
      resolved.push({
        lineIndex: l.lineIndex,
        produtoId: prod.id,
        categoryCode,
        quantity: l.quantity,
        netCentavos: effectiveNet,
        costCentavos,
        manualDiscountCentavos: effectiveManual > 0 ? effectiveManual : undefined,
      })
    } else {
      // Linha sem produtoId: somente serviço (nunca mercadoria forjada e custo sempre null -> não resgatável)
      const net = l.netCentavos ?? 0
      if (!Number.isSafeInteger(net) || net < 0) {
        throw new LoyaltyError("RULES_INVALID", { reason: "VALOR_LINHA_INVALIDO", lineIndex: l.lineIndex })
      }
      const cat = l.serviceCategoryCode
        ? rules.categories.find((c) => c.code === l.serviceCategoryCode && c.kind === "SERVICO") ?? null
        : null
      if (l.serviceCategoryCode && !cat) {
        throw new LoyaltyError("RULES_INVALID", { reason: "CATEGORIA_SERVICO_INVALIDA", lineIndex: l.lineIndex })
      }
      if (l.isOsServiceLine || cat?.kind === "SERVICO") osServiceLineIndices.add(l.lineIndex)
      resolved.push({
        lineIndex: l.lineIndex,
        produtoId: null,
        categoryCode: cat?.code ?? null,
        quantity: l.quantity,
        netCentavos: net,
        costCentavos: null,
        manualDiscountCentavos: declaredManual > 0 ? declaredManual : undefined,
      })
    }
  }

  return { lines: resolved, osServiceLineIndices }
}

/** Rateia desconto de campanha proporcionalmente apenas nas linhas elegíveis (jamais excede a linha). */
export function allocateCampaignDiscountsAcrossEligibleLines(
  rules: LoyaltyRulesV1,
  lines: QuoteLineInput[],
  campaignCategoryCodes: string[],
  rawDiscountCentavos: number,
  kind: CampaignLineDiscount["kind"],
  campaignId: string,
  existingDiscounts: CampaignLineDiscount[] = [],
): { discounts: CampaignLineDiscount[]; eligibleTotalCentavos: number; appliedCentavos: number } {
  const existingByLine = new Map<number, number>()
  for (const d of existingDiscounts) {
    existingByLine.set(d.lineIndex, (existingByLine.get(d.lineIndex) ?? 0) + d.centavos)
  }

  const eligible = lines
    .map((l) => {
      const override = l.produtoId ? rules.productOverrides.find((o) => o.produtoId === l.produtoId) : undefined
      const code = override?.categoryCode ?? l.categoryCode
      const cat = code ? rules.categories.find((c) => c.code === code) : undefined
      if (!cat || cat.kind === "LIQUIDACAO" || override?.eligible === false) return { line: l, room: 0 }
      if (rules.marginGuard.unknownCost === "INELIGIBLE" && (l.costCentavos === null || l.costCentavos <= 0)) {
        return { line: l, room: 0 }
      }
      if (campaignCategoryCodes.length > 0 && !campaignCategoryCodes.includes(cat.code)) return { line: l, room: 0 }
      const used = existingByLine.get(l.lineIndex) ?? 0
      const room = Math.max(0, l.netCentavos - used)
      return { line: l, room }
    })
    .filter((x) => x.room > 0)

  const eligibleTotalCentavos = eligible.reduce((s, x) => s + x.room, 0)
  if (eligible.length === 0 || eligibleTotalCentavos <= 0) {
    throw new LoyaltyError("COUPON_INVALID", { reason: "SEM_ITENS_ELEGIVEIS" })
  }

  const appliedCentavos = Math.min(Math.max(0, rawDiscountCentavos), eligibleTotalCentavos)
  const shares = apportion(appliedCentavos, eligible.map((x) => x.room))
  const discounts: CampaignLineDiscount[] = []
  eligible.forEach((x, i) => {
    if (shares[i] > 0) {
      discounts.push({ lineIndex: x.line.lineIndex, kind, centavos: shares[i], campaignId })
    }
  })

  return { discounts, eligibleTotalCentavos, appliedCentavos }
}

/**
 * Garante Margin Guard NO COMMIT sobre descontos de campanha (cupom, troca de capinha, benefício):
 * nenhuma linha com custo conhecido pode ficar abaixo de `rules.marginGuard.minMarginBp` nem negativa.
 */
export function assertCommitMarginGuard(
  rules: LoyaltyRulesV1,
  lines: QuoteLineInput[],
  campaignDiscounts: CampaignLineDiscount[],
): void {
  const byLine = new Map<number, number>()
  for (const d of campaignDiscounts) {
    byLine.set(d.lineIndex, (byLine.get(d.lineIndex) ?? 0) + d.centavos)
  }
  for (const l of lines) {
    const disc = byLine.get(l.lineIndex) ?? 0
    if (disc <= 0) continue
    if (disc > l.netCentavos) {
      throw new LoyaltyError("RULES_INVALID", { reason: "DESCONTO_MAIOR_QUE_LINHA", lineIndex: l.lineIndex })
    }
    if (rules.marginGuard.unknownCost === "INELIGIBLE" && (l.costCentavos === null || l.costCentavos <= 0)) {
      throw new LoyaltyError("RULES_INVALID", { reason: "CUSTO_DESCONHECIDO_PARA_DESCONTO", lineIndex: l.lineIndex })
    }
    if (l.costCentavos !== null && l.costCentavos > 0) {
      const netAfter = l.netCentavos - disc
      const marginFloorOk = netAfter > 0 && (netAfter - l.costCentavos) * 10_000 >= netAfter * rules.marginGuard.minMarginBp
      if (!marginFloorOk) {
        throw new LoyaltyError("RULES_INVALID", {
          reason: "MARGEM_MINIMA_VIOLADA_NO_COMMIT",
          lineIndex: l.lineIndex,
          minMarginBp: rules.marginGuard.minMarginBp,
        })
      }
    }
  }
}

export type PdvQuoteOutcome =
  | { enabled: false; reason: "LOYALTY_DISABLED"; quote: null }
  | { enabled: true; fiscalRedeemAllowed: boolean; quote: QuoteResult & { programId: string } }

/**
 * Cotação isolada e endurecida para o PDV (`/api/loyalty/pdv/quote` e futuro painel C7).
 * - Se `clientLines` for fornecido, resolve preço/custo/categoria exclusivamente no servidor via `Produto`.
 * - Se `saleClienteId` for fornecido com `memberId`, valida o vínculo membro ↔ cliente da venda.
 * - Mantém bloqueio fiscal D1 (`LOYALTY_REDEEM_FISCAL_APPROVED`).
 */
export async function quoteSaleForPdv(
  db: Db | Tx,
  args: {
    storeId: string
    memberId: string | null
    saleClienteId?: string | null
    /** Preferencial (HTTP/PDV): linhas brutas resolvidas contra `Produto` no servidor. */
    clientLines?: AuthoritativePdvClientLine[]
    /** Somente uso interno/testes de motor quando já resolvidas no servidor. */
    lines?: QuoteInput["lines"]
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

  const ctx = await loadActiveContext(db, args.storeId, args.now, env)

  if (args.memberId && args.saleClienteId !== undefined) {
    if (!args.saleClienteId) {
      throw new LoyaltyError("MEMBER_NOT_FOUND", { reason: "VENDA_ANONIMA_NAO_ACEITA_MEMBRO" })
    }
    const m = await db.loyaltyMember.findFirst({
      where: { id: args.memberId, storeId: args.storeId, programId: ctx.program.id },
      select: { clienteId: true },
    })
    if (!m || m.clienteId !== args.saleClienteId) {
      throw new LoyaltyError("MEMBER_NOT_FOUND", { reason: "MEMBRO_DIVERGENTE_DO_CLIENTE_DA_VENDA" })
    }
  }

  const resolvedLines = args.clientLines
    ? (await resolveAuthoritativePdvLines(db, args.storeId, ctx.rules, args.clientLines)).lines
    : (args.lines ?? [])

  if (args.campaignDiscounts && args.campaignDiscounts.length > 0) {
    assertCommitMarginGuard(ctx.rules, resolvedLines, args.campaignDiscounts)
  }

  const quote = await serverQuote(db, {
    storeId: args.storeId,
    memberId: args.memberId,
    lines: resolvedLines,
    campaignDiscounts: args.campaignDiscounts,
    redeemRequestCentavos: args.redeemRequestCentavos,
    payments: args.payments,
    actor: args.actor,
    online: args.online,
    now: args.now,
    env,
  })
  return { enabled: true, fiscalRedeemAllowed, quote }
}

export type CommitSaleLoyaltyArgs = {
  storeId: string
  vendaId: string
  clientSaleId: string
  memberId: string | null
  /** Cliente vinculado à venda: obrigatório corresponder ao membro quando `memberId !== null`. */
  saleClienteId?: string | null
  /** Preferencial: linhas brutas resolvidas no servidor a partir do catálogo `Produto`. */
  clientLines?: AuthoritativePdvClientLine[]
  /** Fallback para testes já com linhas autoritativas. */
  lines?: QuoteInput["lines"]
  payments: QuoteInput["payments"]
  actor: QuoteInput["actor"]
  online: boolean
  redeem?: { validUntil: string; appliedCentavos: number; rulesVersionId?: string; quoteHash?: string } | null
  expectedQuote?: { rulesVersionId?: string; quoteHash?: string; validUntil?: string } | null
  couponCode?: string | null
  tradeInCampaignId?: string | null
  /** OS vinculada à mesma venda: evita duplicar acúmulo do serviço, preservando acessórios e consumindo oferta pendente. */
  linkedOsId?: string | null
  now: Date
  env?: Record<string, string | undefined>
}

export type CommitSaleLoyaltyResult =
  | { applied: false; reason: "LOYALTY_DISABLED" | "VENDA_ANONIMA" }
  | {
      applied: true
      programId: string
      clubName: string
      rulesVersionId: string
      memberId: string
      tierCode: string | null
      tierLabel: string | null
      discounts: QuoteResult["discounts"]
      redeemKey: string | null
      redeemCentavos: number
      benefitKeys: string[]
      consumedOfferId: string | null
      expectedCashbackCentavos: number
      expectedPoints: number
      releaseDays: number
      expectedReleaseAt: string | null
      expectedExpiresAt: string | null
      availableAfterCentavos: number
      showBalanceOnReceipt: boolean
      accrualStatus: "ENFILEIRADO" | "IGNORADO" | "SEM_ACUMULO"
      accrualRequestId: string | null
    }

/**
 * Contrato atômico endurecido para a transação de persistência da venda (C4).
 *
 * Ordem de locks compatível com #455 (holds/estoque atômico):
 *   1. Estoque / atomic holds (#455) [chamador]
 *   2. Venda (`ops-upsert-venda`) [chamador]
 *   3. `ClienteCredito` [chamador, se houver — separado do cashback]
 *   4. `LoyaltyMember` (`lockMember` — aqui dentro, SEMPRE antes de `LoyaltyCampaign`)
 *   5. `LoyaltyCampaign` (`reserveBudget` condicional)
 *   6. `LoyaltyPendingOffer` (consumo se `linkedOsId`)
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

  const ctx = await loadActiveContext(tx, args.storeId, args.now, env)
  // Trava do membro ANTES de qualquer campanha (ordem determinística anti-deadlock)
  const lockedMember = await lockMember(tx, args.storeId, args.memberId)
  if (lockedMember.programId !== ctx.program.id) {
    throw new LoyaltyError("MEMBER_NOT_FOUND")
  }
  if (args.saleClienteId !== undefined && (!args.saleClienteId || lockedMember.clienteId !== args.saleClienteId)) {
    throw new LoyaltyError("MEMBER_NOT_FOUND", { reason: "MEMBRO_DIVERGENTE_DO_CLIENTE_DA_VENDA" })
  }
  if (lockedMember.status === "ENCERRADO" || lockedMember.status === "BLOQUEADO") {
    throw new LoyaltyError("MEMBER_BLOCKED", { reason: lockedMember.status })
  }

  // Valida versão de regras da cotação exibida no PDV
  const expectedRulesVersionId = args.redeem?.rulesVersionId ?? args.expectedQuote?.rulesVersionId
  if (expectedRulesVersionId && expectedRulesVersionId !== ctx.version.id) {
    throw new LoyaltyError("QUOTE_STALE", { reason: "VERSAO_REGRAS_MUDOU" })
  }
  const expectedValidUntil = args.expectedQuote?.validUntil
  if (expectedValidUntil && Date.parse(expectedValidUntil) < args.now.getTime()) {
    throw new LoyaltyError("QUOTE_EXPIRED")
  }

  const resolvedPack = args.clientLines
    ? await resolveAuthoritativePdvLines(tx, args.storeId, ctx.rules, args.clientLines)
    : { lines: args.lines ?? [], osServiceLineIndices: new Set<number>() }
  const lines = resolvedPack.lines

  // Validação defensiva das linhas mesmo no caminho interno
  for (const l of lines) {
    if (!Number.isSafeInteger(l.netCentavos) || l.netCentavos < 0) {
      throw new LoyaltyError("RULES_INVALID", { reason: "VALOR_LINHA_INVALIDO", lineIndex: l.lineIndex })
    }
    if ((l.manualDiscountCentavos ?? 0) < 0) {
      throw new LoyaltyError("RULES_INVALID", { reason: "DESCONTO_INVALIDO", lineIndex: l.lineIndex })
    }
  }

  const benefitKeys: string[] = []
  const campaignDiscounts: CampaignLineDiscount[] = []

  if (wantsCoupon && args.couponCode) {
    const camp = await tx.loyaltyCampaign.findFirst({
      where: { programId: ctx.program.id, storeId: args.storeId, couponCode: args.couponCode.trim().toUpperCase() },
    })
    if (!camp || camp.kind !== "CUPOM") throw new LoyaltyError("COUPON_INVALID")
    const p = bodyOf(camp).params as Extract<CampaignParams, { kind: "CUPOM" }>
    const preEligible = allocateCampaignDiscountsAcrossEligibleLines(
      ctx.rules,
      lines,
      p.categoryCodes,
      1,
      "COUPON",
      camp.id,
      campaignDiscounts,
    )
    const cu = await useCoupon(tx, {
      storeId: args.storeId,
      programId: ctx.program.id,
      code: args.couponCode,
      memberId: lockedMember.id,
      purchaseCentavos: preEligible.eligibleTotalCentavos,
      saleKey: args.clientSaleId,
      actorUserId: args.actor.userId,
      approverUserId: args.actor.approverUserId,
      now: args.now,
    })
    benefitKeys.push(`cupom:${args.clientSaleId}`)
    if (cu.campaignId && cu.centavos > 0) {
      const alloc = allocateCampaignDiscountsAcrossEligibleLines(
        ctx.rules,
        lines,
        p.categoryCodes,
        cu.centavos,
        "COUPON",
        cu.campaignId,
        campaignDiscounts,
      )
      campaignDiscounts.push(...alloc.discounts)
    }
  }

  if (wantsTradeIn && args.tradeInCampaignId) {
    const camp = await tx.loyaltyCampaign.findFirst({
      where: { id: args.tradeInCampaignId, storeId: args.storeId, programId: ctx.program.id },
    })
    if (!camp || camp.kind !== "TROCA_CAPINHA") throw new LoyaltyError("COUPON_INVALID")
    const p = bodyOf(camp).params as Extract<CampaignParams, { kind: "TROCA_CAPINHA" }>
    const preEligible = allocateCampaignDiscountsAcrossEligibleLines(
      ctx.rules,
      lines,
      p.categoryCodes,
      p.discountCentavos,
      "TRADE_IN",
      camp.id,
      campaignDiscounts,
    )
    const tu = await useTradeIn(tx, {
      storeId: args.storeId,
      campaignId: args.tradeInCampaignId,
      memberId: lockedMember.id,
      saleKey: args.clientSaleId,
      purchaseCentavos: preEligible.eligibleTotalCentavos,
      actorUserId: args.actor.userId,
      approverUserId: args.actor.approverUserId,
      now: args.now,
    })
    benefitKeys.push(`troca:${args.clientSaleId}`)
    if (tu.campaignId && tu.centavos > 0) {
      const alloc = allocateCampaignDiscountsAcrossEligibleLines(
        ctx.rules,
        lines,
        p.categoryCodes,
        tu.centavos,
        "TRADE_IN",
        tu.campaignId,
        campaignDiscounts,
      )
      campaignDiscounts.push(...alloc.discounts)
    }
  }

  // Proteção de margem NO COMMIT sobre todos os descontos de campanha (mesmo sem resgate de cashback!)
  assertCommitMarginGuard(ctx.rules, lines, campaignDiscounts)

  let redeemKey: string | null = null
  let discounts: QuoteResult["discounts"] = []
  let redeemAllocation: { lotId: string; kind: "CASHBACK" | "CAMPANHA"; centavos: number }[] = []
  let finalQuote: QuoteResult

  if (wantsRedeem && args.redeem) {
    const committed = await commitSaleRedeem(tx, {
      storeId: args.storeId,
      memberId: lockedMember.id,
      clientSaleId: args.clientSaleId,
      lines,
      campaignDiscounts,
      payments: args.payments,
      actor: args.actor,
      online: args.online,
      shown: args.redeem,
      now: args.now,
      env,
    })
    if (args.redeem.quoteHash && committed.quote.quoteHash !== args.redeem.quoteHash) {
      throw new LoyaltyError("QUOTE_STALE", { reason: "HASH_COTACAO_DIVERGENTE" })
    }
    redeemKey = committed.redeemKey
    discounts = committed.quote.discounts
    redeemAllocation = committed.quote.redeem.allocation
    finalQuote = committed.quote
  } else {
    // Valida combinações proibidas, autobenefício e integridade da cotação MESMO quando redeem === 0!
    const [lots, pointsTodayBefore, campaignRates] = await Promise.all([
      loadLots(tx, lockedMember),
      pointsOnDay(tx, lockedMember.id, dayKey(args.now, ctx.rules.timezone)),
      specialRatesFor(tx, ctx.program.id, lockedMember, lines, ctx.rules, args.now),
    ])
    const verifiedQuote = computeQuote({
      rules: ctx.rules,
      rulesVersionId: ctx.version.id,
      programStatus: ctx.program.status as "ATIVO" | "ACUMULO_PAUSADO" | "ENCERRANDO" | "ENCERRADO",
      now: args.now,
      online: args.online,
      member: {
        memberId: lockedMember.id,
        tierCode: lockedMember.tierCode,
        status: lockedMember.status as "ATIVO" | "BLOQUEADO",
        staffUserId: lockedMember.staffUserId,
        pointsTodayBefore,
      },
      actor: args.actor,
      lines,
      lots,
      campaignDiscounts,
      campaignRates,
      redeemRequestCentavos: 0,
      payments: args.payments,
    })
    if (args.expectedQuote?.quoteHash && verifiedQuote.quoteHash !== args.expectedQuote.quoteHash) {
      throw new LoyaltyError("QUOTE_STALE", { reason: "HASH_COTACAO_DIVERGENTE" })
    }
    discounts = verifiedQuote.discounts
    finalQuote = verifiedQuote
  }

  // Saldo disponível atualizado após o eventual resgate (para exibição autorizada no recibo 80 mm)
  const lotsAfter = await loadLots(tx, lockedMember)
  const availableAfterCentavos = walletSummary(lotsAfter, args.now, ctx.rules.timezone).availableCentavos
  const tierLabel = ctx.rules.tiers.find((t) => t.code === lockedMember.tierCode)?.label ?? lockedMember.tierCode
  const clubName = ctx.rules.identity?.clubName?.trim() || ctx.program.name
  const balanceAlertConsent = await tx.loyaltyConsent.findFirst({
    where: {
      storeId: args.storeId,
      programId: ctx.program.id,
      memberId: lockedMember.id,
      kind: "AVISOS_SALDO",
    },
    orderBy: { at: "desc" },
    select: { granted: true },
  })
  const showBalanceOnReceipt = balanceAlertConsent ? balanceAlertConsent.granted : true

  // Consome oferta pendente OS -> PDV se a venda está vinculada à OS
  let consumedOfferId: string | null = null
  if (args.linkedOsId) {
    const pending = await tx.loyaltyPendingOffer.findUnique({
      where: { storeId_osId_memberId: { storeId: args.storeId, osId: args.linkedOsId, memberId: lockedMember.id } },
    })
    if (pending && pending.status === "PENDENTE" && pending.expiresAt.getTime() > args.now.getTime()) {
      const upd = await tx.loyaltyPendingOffer.updateMany({
        where: { id: pending.id, status: "PENDENTE" },
        data: { status: "APLICADA", consumedSaleId: args.vendaId, consumedAt: args.now },
      })
      if (upd.count === 1) consumedOfferId = pending.id
    }
  }

  // Deduplicação OS × venda: quando vinculada à OS, exclui linhas de serviço da OS (já pontuadas por `os:{osId}`),
  // mantendo acessórios vendidos na mesma nota!
  const accrualLines = args.linkedOsId
    ? lines.filter((l) => {
        if (resolvedPack.osServiceLineIndices.has(l.lineIndex)) return false
        const cat = l.categoryCode ? ctx.rules.categories.find((c) => c.code === l.categoryCode) : undefined
        return cat?.kind !== "SERVICO"
      })
    : lines

  let accrualStatus: "ENFILEIRADO" | "IGNORADO" | "SEM_ACUMULO" = "SEM_ACUMULO"
  let accrualRequestId: string | null = null

  if (accrualLines.length > 0) {
    const accrual = await enqueueSaleAccrual(tx, {
      storeId: args.storeId,
      vendaId: args.vendaId,
      memberId: lockedMember.id,
      lines: accrualLines,
      campaignDiscounts: campaignDiscounts.filter((d) => accrualLines.some((l) => l.lineIndex === d.lineIndex)),
      payments: args.payments,
      actor: args.actor,
      committedAt: args.now,
      redeem: redeemKey ? { redeemKey, allocation: redeemAllocation } : null,
      env,
    })
    accrualStatus = accrual.status
    accrualRequestId = accrual.status === "ENFILEIRADO" ? accrual.requestId : null
  }

  return {
    applied: true,
    programId: ctx.program.id,
    clubName,
    rulesVersionId: ctx.version.id,
    memberId: lockedMember.id,
    tierCode: lockedMember.tierCode,
    tierLabel,
    discounts,
    redeemKey,
    redeemCentavos: finalQuote.redeem.appliedCentavos,
    benefitKeys,
    consumedOfferId,
    expectedCashbackCentavos: accrualLines.length > 0 ? finalQuote.expectedCashbackCentavos : 0,
    expectedPoints: accrualLines.length > 0 ? finalQuote.expectedPoints : 0,
    releaseDays: ctx.rules.releaseDays.venda,
    expectedReleaseAt: finalQuote.expectedRelease?.releaseAt ?? null,
    expectedExpiresAt: finalQuote.expectedRelease?.expiresAt ?? null,
    availableAfterCentavos,
    showBalanceOnReceipt,
    accrualStatus,
    accrualRequestId,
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
