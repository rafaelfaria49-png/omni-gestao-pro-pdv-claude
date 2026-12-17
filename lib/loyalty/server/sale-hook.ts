/**
 * C4 / C5 — Hooks transacionais do Omni Loyalty para o motor de vendas, cancelamentos,
 * devoluções e trocas.
 *
 * Princípios:
 * - Zero efeito e zero consulta quando `isLoyaltyEnabledForStore(storeId)` está desligado.
 * - Ordem de locks compatível com #455 (estoque/holds):
 *     estoque/holds → Venda → ClienteCredito → LoyaltyMember → LoyaltyCampaign → LoyaltyPendingOffer.
 * - Autoridade exclusiva do servidor: custo, preço, categoria, elegibilidade, supervisor e
 *   descontos tipados (ADR-0027) são resolvidos no PostgreSQL; campos `loyalty` crus do cliente
 *   são sempre descartados.
 * - Nunca usa `ClienteCredito` / `creditoVale` para cashback e nunca cria forma de pagamento.
 */
import "server-only"

import { z } from "zod"
import type { Prisma } from "@/generated/prisma"
import type {
  PdvReceiptLoyaltySummary,
  QuoteResult,
  SaleLoyaltyCommittedSnapshot,
  SaleLoyaltyRequest,
} from "../contracts"
import { LoyaltyError, loyaltyKeys } from "../contracts"
import { apportion } from "../engine/money"
import { proportionalReversal } from "../engine/reversal"
import { isLoyaltyEnabledForStore } from "../flags"
import type { Tx } from "./db"
import {
  enqueueOfflineSaleSyncAccrual,
  enqueuePartialReturnReversal,
  enqueueSaleCancellationReversal,
  prepareAndCommitSaleLoyalty,
  resolveAuthoritativePdvLines,
  type AuthoritativePdvClientLine,
} from "./pdv-adapter"
import { loadActiveContext } from "./program"

const saleLoyaltyRequestSchema = z
  .object({
    memberId: z.string().trim().min(1).max(120).nullable().optional(),
    quoteHash: z.string().trim().min(1).max(128).nullable().optional(),
    rulesVersionId: z.string().trim().min(1).max(120).nullable().optional(),
    validUntil: z.string().trim().min(1).max(64).nullable().optional(),
    redeemCentavos: z.number().int().nonnegative().default(0),
    couponCode: z.string().trim().min(1).max(64).nullable().optional(),
    tradeInCampaignId: z.string().trim().min(1).max(120).nullable().optional(),
    perkCodes: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
    referralCode: z.string().trim().min(1).max(64).nullable().optional(),
    supervisorPin: z.string().trim().min(4).max(32).nullable().optional(),
    supervisorId: z.string().trim().min(1).max(120).nullable().optional(),
  })
  .strict()

export type ValidatedSaleLoyaltyContext = {
  request: SaleLoyaltyRequest | null
  actorUserId: string
  /** Aprovador validado NO SERVIDOR via PIN individual de supervisor (nunca do cliente). */
  approverUserId: string | null
  env?: Record<string, string | undefined>
}

export function parseSaleLoyaltyRequest(raw: unknown): SaleLoyaltyRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const parsed = saleLoyaltyRequestSchema.safeParse(raw)
  if (!parsed.success) {
    throw new LoyaltyError("RULES_INVALID", { reason: "LOYALTY_REQUEST_INVALIDO" })
  }
  const d = parsed.data
  return {
    memberId: d.memberId ?? null,
    quoteHash: d.quoteHash ?? null,
    rulesVersionId: d.rulesVersionId ?? null,
    validUntil: d.validUntil ?? null,
    redeemCentavos: d.redeemCentavos,
    couponCode: d.couponCode ?? null,
    tradeInCampaignId: d.tradeInCampaignId ?? null,
    perkCodes: d.perkCodes,
    referralCode: d.referralCode ?? null,
    supervisorPin: d.supervisorPin ?? null,
    supervisorId: d.supervisorId ?? null,
  }
}

/**
 * Valida o pedido de fidelidade + eventual PIN de 2º supervisor ANTES da transação da venda
 * (usado pelas rotas `/api/ops/venda-persist` e `/api/ops/venda-persist/v2`).
 */
export async function prepareSaleLoyaltyContext(args: {
  storeId: string
  rawLoyaltyRequest: unknown
  actorUserId: string | null | undefined
  env?: Record<string, string | undefined>
}): Promise<ValidatedSaleLoyaltyContext | null> {
  const env = args.env ?? process.env
  if (!isLoyaltyEnabledForStore(args.storeId, env)) return null

  const request = parseSaleLoyaltyRequest(args.rawLoyaltyRequest)
  const actorUserId = (args.actorUserId ?? "").trim() || "pdv-operador"

  let approverUserId: string | null = null
  if (request?.supervisorPin) {
    const { resolveSecondSupervisorApprover } = await import("./api-auth")
    const approver = await resolveSecondSupervisorApprover(request.supervisorPin, actorUserId, {
      storeId: args.storeId,
      supervisorId: request.supervisorId ?? null,
      acao: "loyalty_pdv_commit",
    })
    approverUserId = approver.id
  }

  return {
    request,
    actorUserId,
    approverUserId,
    env,
  }
}

export type ResolvedSaleLineForLoyalty = {
  lineIndex: number
  produtoId: string | null
  quantity: number
  unitPrice: number
  lineTotal: number
  isVirtual: boolean
  isService: boolean
  isOsServiceLine: boolean
}

/**
 * Executa a integração transacional C4 do Clube DENTRO da `$transaction` de `upsertVendaInTransaction`.
 *
 * Deve ser chamado APÓS:
 *   1. Estoque / atomic holds (#455)
 *   2. Venda (`Venda.create`)
 *   3. `ClienteCredito` (quando `creditoVale > 0`)
 * garantindo a ordem determinística de locks anti-deadlock.
 */
export async function commitSaleLoyaltyInTx(
  tx: Prisma.TransactionClient,
  args: {
    storeId: string
    vendaId: string
    clientSaleId: string
    saleClienteId: string | null
    linkedOsId: string | null
    lines: ResolvedSaleLineForLoyalty[]
    totalReais: number
    aPrazoReais: number
    online: boolean
    enforceStock: boolean
    loyaltyContext?: ValidatedSaleLoyaltyContext | null
    rawLoyaltyRequest?: unknown
    now?: Date
    env?: Record<string, string | undefined>
  },
): Promise<SaleLoyaltyCommittedSnapshot | null> {
  const env = args.loyaltyContext?.env ?? args.env ?? process.env
  if (!isLoyaltyEnabledForStore(args.storeId, env)) return null

  const now = args.now ?? new Date()
  const request =
    args.loyaltyContext !== undefined
      ? args.loyaltyContext?.request ?? null
      : parseSaleLoyaltyRequest(args.rawLoyaltyRequest)

  const actor = {
    userId: args.loyaltyContext?.actorUserId ?? "pdv-operador",
    approverUserId: args.loyaltyContext?.approverUserId ?? null,
  }

  const loyaltyTx = tx as unknown as Tx

  // Resolve o programa ativo. Se a loja está na allowlist mas ainda não tem programa publicado/ativo,
  // uma venda SEM pedido explícito de resgate/cupom segue normalmente sem erro; com pedido explícito, falha fail-closed.
  const wantsBenefit = Boolean(
    (request?.redeemCentavos ?? 0) > 0 || request?.couponCode?.trim() || request?.tradeInCampaignId,
  )

  let programId: string | null = null
  let clubName = "Clube"
  let rulesVersionId = ""
  let releaseDays = 7
  try {
    const ctx = await loadActiveContext(loyaltyTx, args.storeId, now, env)
    programId = ctx.program.id
    clubName = ctx.rules.identity?.clubName?.trim() || ctx.program.name
    rulesVersionId = ctx.version.id
    releaseDays = ctx.rules.releaseDays.venda
  } catch (err) {
    if (wantsBenefit) throw err
    return null
  }

  // Resolve membro: pelo `request.memberId` (validado contra `saleClienteId`) ou automaticamente por `saleClienteId`
  let resolvedMemberId = request?.memberId ?? null
  if (!resolvedMemberId && args.saleClienteId) {
    const member = await loyaltyTx.loyaltyMember.findFirst({
      where: { storeId: args.storeId, programId, clienteId: args.saleClienteId },
      select: { id: true, status: true },
    })
    if (member && member.status === "ATIVO") {
      resolvedMemberId = member.id
    }
  }

  if (!resolvedMemberId) {
    if (wantsBenefit) throw new LoyaltyError("MEMBER_NOT_FOUND")
    return null
  }

  const totalCentavos = Math.max(0, Math.round(args.totalReais * 100))
  const deferredCentavos = Math.max(0, Math.min(totalCentavos, Math.round(args.aPrazoReais * 100)))
  const paidNowCentavos = Math.max(0, totalCentavos - deferredCentavos)
  const payments = { paidNowCentavos, deferredCentavos }

  // Monta linhas autoritativas (para produtos físicos, o servidor lê preço/custo/categoria do `Produto`
  // e compara `netCentavos` enviado com o preço de catálogo para detectar desconto implícito de item).
  const clientLines: AuthoritativePdvClientLine[] = args.lines.map((l) => {
    const lineCentavos = Math.max(0, Math.round(l.lineTotal * 100))
    if (l.produtoId) {
      return {
        lineIndex: l.lineIndex,
        produtoId: l.produtoId,
        quantity: l.quantity,
        netCentavos: lineCentavos,
        isOsServiceLine: l.isOsServiceLine,
      }
    }
    return {
      lineIndex: l.lineIndex,
      produtoId: null,
      quantity: l.quantity,
      netCentavos: lineCentavos,
      isOsServiceLine: l.isOsServiceLine || l.isService,
    }
  })

  // Valida vínculo fail-closed entre `request.memberId` e `saleClienteId` em TODOS os fluxos (online e offline)
  if (request?.memberId) {
    if (!args.saleClienteId) {
      throw new LoyaltyError("MEMBER_NOT_FOUND", { reason: "VENDA_ANONIMA_NAO_ACEITA_MEMBRO" })
    }
    const bound = await loyaltyTx.loyaltyMember.findFirst({
      where: { id: request.memberId, storeId: args.storeId, programId },
      select: { clienteId: true },
    })
    if (!bound || bound.clienteId !== args.saleClienteId) {
      throw new LoyaltyError("MEMBER_NOT_FOUND", { reason: "MEMBRO_DIVERGENTE_DO_CLIENTE_DA_VENDA" })
    }
  }

  // Sincronização offline: bloqueia qualquer uso de saldo/cupom/troca; enfileira acúmulo pela hora do SERVIDOR.
  if (!args.online) {
    if (wantsBenefit) {
      throw new LoyaltyError("OFFLINE_BLOCKED")
    }
    const ctx = await loadActiveContext(loyaltyTx, args.storeId, now, env)
    const { lines: resolvedLines, osServiceLineIndices } = await resolveAuthoritativePdvLines(
      loyaltyTx,
      args.storeId,
      ctx.rules,
      clientLines,
    )
    const accrualLines =
      args.linkedOsId && osServiceLineIndices.size > 0
        ? resolvedLines.filter((l) => !osServiceLineIndices.has(l.lineIndex))
        : resolvedLines
    const offlineAccrual = await enqueueOfflineSaleSyncAccrual(loyaltyTx, {
      storeId: args.storeId,
      vendaId: args.vendaId,
      memberId: resolvedMemberId,
      lines: accrualLines,
      payments,
      actor,
      serverSyncedAt: now,
      env,
    })
    const status =
      offlineAccrual.status === "ENFILEIRADO"
        ? "ENFILEIRADO"
        : offlineAccrual.status === "SEM_ACUMULO"
          ? "SEM_ACUMULO"
          : "IGNORADO"
    return {
      version: 1,
      programId,
      clubName,
      rulesVersionId,
      memberId: resolvedMemberId,
      tierCode: null,
      tierLabel: null,
      redeemKey: null,
      redeemCentavos: 0,
      benefitKeys: [],
      discounts: [],
      expectedCashbackCentavos: 0,
      expectedPoints: 0,
      releaseDays,
      expectedReleaseAt: null,
      expectedExpiresAt: null,
      availableAfterCentavos: null,
      showBalanceOnReceipt: false,
      portalPublicPath: `/clube?loja=${encodeURIComponent(args.storeId)}`,
      consumedOfferId: null,
      accrualStatus: status,
      accrualRequestId: offlineAccrual.status === "ENFILEIRADO" ? offlineAccrual.requestId : null,
      committedAt: now.toISOString(),
    }
  }

  // Pré-resolve linhas autoritativas no servidor (catálogo `Produto.price`) para detectar desconto manual
  // global (inclusive quando combinado com cupom/troca) e validar consistência do total cobrado (ADR-0027).
  const ctxPre = await loadActiveContext(loyaltyTx, args.storeId, now, env)
  const { lines: catalogResolved } = await resolveAuthoritativePdvLines(
    loyaltyTx,
    args.storeId,
    ctxPre.rules,
    clientLines,
  )
  const grossCatalogCentavos = catalogResolved.reduce((s, l) => s + l.netCentavos, 0)
  const implicitItemDiscounts = catalogResolved.reduce((s, l) => s + (l.manualDiscountCentavos ?? 0), 0)
  const totalSaleDiscountCentavos = Math.max(0, grossCatalogCentavos - totalCentavos)
  const requestedRedeem = request?.redeemCentavos ?? 0

  // Estima o teto legítimo de desconto de campanha (cupom/troca) para não mascarar desconto manual adicional
  let maxExpectedCampaignDiscount = 0
  if (request?.couponCode?.trim()) {
    const camp = await loyaltyTx.loyaltyCampaign.findFirst({
      where: {
        programId,
        storeId: args.storeId,
        couponCode: request.couponCode.trim().toUpperCase(),
        status: "ATIVA",
      },
      select: { def: true },
    })
    const params = (camp?.def as { params?: { discountCentavos?: number; discountBp?: number } } | null)?.params
    if (params?.discountCentavos) maxExpectedCampaignDiscount += params.discountCentavos
    else if (params?.discountBp) maxExpectedCampaignDiscount += Math.floor((grossCatalogCentavos * params.discountBp) / 10_000)
  }
  if (request?.tradeInCampaignId) {
    const camp = await loyaltyTx.loyaltyCampaign.findFirst({
      where: {
        id: request.tradeInCampaignId,
        programId,
        storeId: args.storeId,
        status: "ATIVA",
      },
      select: { def: true },
    })
    const params = (camp?.def as { params?: { discountCentavos?: number } } | null)?.params
    if (params?.discountCentavos) maxExpectedCampaignDiscount += params.discountCentavos
  }

  const extraManual = Math.max(
    0,
    totalSaleDiscountCentavos - requestedRedeem - maxExpectedCampaignDiscount - implicitItemDiscounts,
  )
  if (extraManual > 2) {
    const weights = catalogResolved.map((l) => l.netCentavos)
    if (weights.some((w) => w > 0)) {
      const shares = apportion(extraManual, weights)
      clientLines.forEach((cl, idx) => {
        if (shares[idx] > 0) cl.manualDiscountCentavos = (cl.manualDiscountCentavos ?? 0) + shares[idx]
      })
    }
  }

  const committed = await prepareAndCommitSaleLoyalty(loyaltyTx, {
    storeId: args.storeId,
    vendaId: args.vendaId,
    clientSaleId: args.clientSaleId,
    memberId: resolvedMemberId,
    saleClienteId: args.saleClienteId,
    clientLines,
    payments,
    actor,
    online: true,
    redeem:
      requestedRedeem > 0
        ? {
            appliedCentavos: requestedRedeem,
            validUntil: request?.validUntil ?? new Date(now.getTime() + 60_000).toISOString(),
            rulesVersionId: request?.rulesVersionId ?? undefined,
            quoteHash: request?.quoteHash ?? undefined,
          }
        : null,
    expectedQuote:
      request && (request.quoteHash || request.rulesVersionId || request.validUntil)
        ? {
            quoteHash: request.quoteHash ?? undefined,
            rulesVersionId: request.rulesVersionId ?? undefined,
            validUntil: request.validUntil ?? undefined,
          }
        : null,
    couponCode: request?.couponCode ?? null,
    tradeInCampaignId: request?.tradeInCampaignId ?? null,
    linkedOsId: args.linkedOsId,
    now,
    env,
  })

  if (!committed.applied) return null

  // Consistência entre total cobrado (autoridade de catálogo), descontos tipados do Clube e pagamentos (ADR-0027):
  // se o Clube aplicou desconto (cashback/cupom/troca), o total da venda não pode ignorar esse desconto.
  const appliedLoyaltyDiscountCentavos = committed.discounts.reduce((s, d) => s + d.centavos, 0)
  if (appliedLoyaltyDiscountCentavos > 0 && grossCatalogCentavos > 0) {
    const maxAllowedTotalCentavos = Math.max(0, grossCatalogCentavos - appliedLoyaltyDiscountCentavos)
    if (totalCentavos > maxAllowedTotalCentavos + 2) {
      throw new LoyaltyError("QUOTE_STALE", {
        reason: "TOTAL_VENDA_NAO_REFLETE_DESCONTO_CLUBE",
        totalCentavos,
        maxAllowedTotalCentavos,
        appliedLoyaltyDiscountCentavos,
      })
    }
  }

  return {
    version: 1,
    programId: committed.programId,
    clubName: committed.clubName,
    rulesVersionId: committed.rulesVersionId,
    memberId: committed.memberId,
    tierCode: committed.tierCode,
    tierLabel: committed.tierLabel,
    redeemKey: committed.redeemKey,
    redeemCentavos: committed.redeemCentavos,
    benefitKeys: committed.benefitKeys,
    discounts: committed.discounts,
    expectedCashbackCentavos: committed.expectedCashbackCentavos,
    expectedPoints: committed.expectedPoints,
    releaseDays: committed.releaseDays,
    expectedReleaseAt: committed.expectedReleaseAt,
    expectedExpiresAt: committed.expectedExpiresAt,
    availableAfterCentavos: committed.availableAfterCentavos,
    showBalanceOnReceipt: committed.showBalanceOnReceipt,
    portalPublicPath: `/clube?loja=${encodeURIComponent(args.storeId)}`,
    consumedOfferId: committed.consumedOfferId,
    accrualStatus: committed.accrualStatus,
    accrualRequestId: committed.accrualRequestId,
    committedAt: now.toISOString(),
  }
}

/** Lê com segurança o snapshot autoritativo `Venda.payload.loyalty`. */
export function extractLoyaltySnapshotFromPayload(payload: unknown): SaleLoyaltyCommittedSnapshot | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const raw = (payload as Record<string, unknown>).loyalty
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const l = raw as Record<string, unknown>
  if (l.version !== 1 || typeof l.memberId !== "string" || typeof l.programId !== "string") return null
  return raw as SaleLoyaltyCommittedSnapshot
}

/** Projeta o snapshot persistido da venda para o bloco seguro do recibo 80 mm (zero tokens secretos). */
export function toReceiptLoyaltySummary(
  snapshot: SaleLoyaltyCommittedSnapshot | null | undefined,
): PdvReceiptLoyaltySummary | null {
  if (!snapshot) return null
  const benefitUsedCentavos = Array.isArray(snapshot.discounts)
    ? snapshot.discounts.reduce((s, d) => s + (Number(d.centavos) || 0), 0)
    : snapshot.redeemCentavos || 0

  const byKind = new Map<"CASHBACK" | "COUPON" | "TRADE_IN" | "PERK_DISCOUNT", number>()
  for (const d of snapshot.discounts ?? []) {
    if (d.centavos > 0) byKind.set(d.kind, (byKind.get(d.kind) ?? 0) + d.centavos)
  }

  return {
    clubName: snapshot.clubName || "Clube",
    tierLabel: snapshot.tierLabel ?? null,
    benefitUsedCentavos,
    discounts: [...byKind.entries()].map(([kind, centavos]) => ({ kind, centavos })),
    expectedCashbackCentavos: snapshot.expectedCashbackCentavos || 0,
    expectedPoints: snapshot.expectedPoints || 0,
    releaseDays: snapshot.releaseDays ?? 7,
    expectedReleaseAt: snapshot.expectedReleaseAt ?? null,
    availableAfterCentavos: snapshot.showBalanceOnReceipt ? snapshot.availableAfterCentavos : null,
    showBalanceOnReceipt: snapshot.showBalanceOnReceipt === true,
    portalPublicUrl: snapshot.portalPublicPath || "/clube",
  }
}

/**
 * C5 — Enfileira estorno total de fidelidade dentro da transação de cancelamento da venda.
 * Idempotente por `cancelamento:${cancelId}`. Zero efeito quando a venda não tem fidelidade.
 */
export async function enqueueSaleLoyaltyCancellationInTx(
  tx: Prisma.TransactionClient,
  args: {
    storeId: string
    vendaId: string
    payload: unknown
    cancelId: string
    now: Date
  },
): Promise<{ enqueued: boolean; requestId?: string | null }> {
  const loyaltyTx = tx as unknown as Tx
  if (!loyaltyTx?.loyaltyAccrualRequest || typeof loyaltyTx.loyaltyAccrualRequest.findUnique !== "function") {
    return { enqueued: false }
  }
  const snap = extractLoyaltySnapshotFromPayload(args.payload)

  let memberId = snap?.memberId ?? null
  let redeemKey = snap?.redeemKey ?? null
  let redeemCentavos = snap?.redeemCentavos ?? 0
  const benefitKeys = snap?.benefitKeys ?? []

  if (!memberId) {
    // Fallback defensivo: caso exista pedido de acúmulo na fila para esta venda
    const orig = await loyaltyTx.loyaltyAccrualRequest.findUnique({
      where: { storeId_sourceKey: { storeId: args.storeId, sourceKey: loyaltyKeys.venda(args.vendaId) } },
      select: { payload: true },
    })
    const op = orig?.payload as { memberId?: unknown; redeemKey?: unknown } | null | undefined
    if (typeof op?.memberId === "string" && op.memberId) {
      memberId = op.memberId
      if (typeof op.redeemKey === "string") redeemKey = op.redeemKey
    }
  }

  if (!memberId) return { enqueued: false }

  // Desconta eventual resgate já restaurado por devoluções parciais anteriores
  if (redeemKey && redeemCentavos > 0) {
    const alreadyRestored = await loyaltyTx.loyaltyLedgerEntry.aggregate({
      where: {
        storeId: args.storeId,
        memberId,
        kind: "ESTORNO_RESGATE",
        sourceKey: redeemKey,
      },
      _sum: { centavos: true },
    })
    const restoredSum = alreadyRestored._sum.centavos ?? 0
    redeemCentavos = Math.max(0, redeemCentavos - restoredSum)
  }

  const res = await enqueueSaleCancellationReversal(loyaltyTx, {
    storeId: args.storeId,
    vendaId: args.vendaId,
    cancelId: args.cancelId,
    memberId,
    redeemKey,
    restoreRedeemCentavos: redeemCentavos,
    benefitKeys,
    now: args.now,
  })
  return {
    enqueued: res.status === "ENFILEIRADO",
    requestId: res.status === "ENFILEIRADO" ? res.requestId : null,
  }
}

/**
 * C5 — Enfileira estorno proporcional de fidelidade dentro da transação de devolução parcial ou troca.
 * Calcula a parcela proporcional do resgate CASHBACK rateado nas linhas devolvidas.
 * Idempotente por `devolucao:${devolucaoId}`.
 */
export async function enqueueSaleLoyaltyPartialReturnInTx(
  tx: Prisma.TransactionClient,
  args: {
    storeId: string
    vendaId: string
    payload: unknown
    originalLines: Array<{ lineIndex: number; quantity: number }>
    returnedLines: Array<{ lineIndex: number; returnedQuantity: number }>
    devolucaoId: string
    now: Date
  },
): Promise<{ enqueued: boolean; requestId?: string | null; restoreRedeemCentavos: number }> {
  const loyaltyTx = tx as unknown as Tx
  if (!loyaltyTx?.loyaltyAccrualRequest || typeof loyaltyTx.loyaltyAccrualRequest.findUnique !== "function") {
    return { enqueued: false, restoreRedeemCentavos: 0 }
  }
  const snap = extractLoyaltySnapshotFromPayload(args.payload)
  if (!snap || !snap.memberId || args.returnedLines.length === 0) {
    return { enqueued: false, restoreRedeemCentavos: 0 }
  }

  const qtyByLine = new Map(args.originalLines.map((l) => [l.lineIndex, l.quantity]))
  const cashbackDiscountByLine = new Map<number, number>()
  for (const d of snap.discounts ?? []) {
    if (d.kind === "CASHBACK" && d.centavos > 0) {
      cashbackDiscountByLine.set(d.lineIndex, (cashbackDiscountByLine.get(d.lineIndex) ?? 0) + d.centavos)
    }
  }

  let restoreRedeemCentavos = 0
  if (snap.redeemKey && snap.redeemCentavos > 0) {
    for (const r of args.returnedLines) {
      const origQty = qtyByLine.get(r.lineIndex) ?? 0
      const lineRedeem = cashbackDiscountByLine.get(r.lineIndex) ?? 0
      if (origQty > 0 && lineRedeem > 0 && r.returnedQuantity > 0) {
        restoreRedeemCentavos += proportionalReversal(lineRedeem, origQty, r.returnedQuantity)
      }
    }
    const alreadyRestored = await loyaltyTx.loyaltyLedgerEntry.aggregate({
      where: {
        storeId: args.storeId,
        memberId: snap.memberId,
        kind: "ESTORNO_RESGATE",
        sourceKey: snap.redeemKey,
      },
      _sum: { centavos: true },
    })
    const remaining = Math.max(0, snap.redeemCentavos - (alreadyRestored._sum.centavos ?? 0))
    restoreRedeemCentavos = Math.min(restoreRedeemCentavos, remaining)
  }

  const res = await enqueuePartialReturnReversal(loyaltyTx, {
    storeId: args.storeId,
    vendaId: args.vendaId,
    devolucaoId: args.devolucaoId,
    memberId: snap.memberId,
    returnedLines: args.returnedLines,
    redeemKey: restoreRedeemCentavos > 0 ? snap.redeemKey : null,
    restoreRedeemCentavos,
    now: args.now,
  })
  return {
    enqueued: res.status === "ENFILEIRADO",
    requestId: res.status === "ENFILEIRADO" ? res.requestId : null,
    restoreRedeemCentavos,
  }
}

export type LoyaltySaleDiscounts = QuoteResult["discounts"]
