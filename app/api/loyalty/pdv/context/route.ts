import { prisma } from "@/lib/prisma"
import { walletSummary, type CampaignParams } from "@/lib/loyalty/contracts"
import { isLoyaltyEnabledForStore } from "@/lib/loyalty/flags"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { activeCampaigns, bodyOf } from "@/lib/loyalty/server/campaigns"
import { findMemberByCliente } from "@/lib/loyalty/server/members"
import { listPendingPdvOffersForMember } from "@/lib/loyalty/server/os-service"
import { isLoyaltyRedeemFiscalApproved } from "@/lib/loyalty/server/pdv-adapter"
import { loadActiveContext } from "@/lib/loyalty/server/program"
import { loadLots } from "@/lib/loyalty/server/wallet"

/**
 * GET /api/loyalty/pdv/context?clienteId=...
 *
 * Retorna o contexto seguro do Clube para o painel lateral do PDV (C7 · Variante A).
 * Fail-closed: quando a loja não está na allowlist ou não possui programa ativo, devolve `{ enabled: false }`.
 */
export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, {
    mode: "read",
    check: (p) => p.useAtCounter || p.viewHub,
    requireStoreEnabled: false,
  })
  if (!guard.ok) return guard.response

  if (!isLoyaltyEnabledForStore(guard.ctx.storeId)) {
    return jsonOk({ enabled: false })
  }

  try {
    const now = new Date()
    let ctx: Awaited<ReturnType<typeof loadActiveContext>>
    try {
      ctx = await loadActiveContext(prisma, guard.ctx.storeId, now)
    } catch {
      return jsonOk({ enabled: false })
    }

    const url = new URL(req.url)
    const clienteId = url.searchParams.get("clienteId")?.trim() || null
    const clubName = ctx.rules.identity?.clubName?.trim() || ctx.program.name
    const fiscalRedeemAllowed = isLoyaltyRedeemFiscalApproved()

    const [tradeInRows, couponRows] = await Promise.all([
      activeCampaigns(prisma, ctx.program.id, now, "TROCA_CAPINHA"),
      activeCampaigns(prisma, ctx.program.id, now, "CUPOM"),
    ])

    const tradeInCampaigns = tradeInRows.map((c) => {
      const p = bodyOf(c).params as Extract<CampaignParams, { kind: "TROCA_CAPINHA" }>
      return {
        id: c.id,
        name: c.label,
        discountCentavos: p.discountCentavos,
        minPurchaseCentavos: p.minPurchaseCentavos ?? 0,
        categoryCodes: p.categoryCodes,
      }
    })

    if (!clienteId) {
      return jsonOk({
        enabled: true,
        clubName,
        regulamentoVersion: ctx.program.regulamentoVersion || "v1",
        fiscalRedeemAllowed,
        member: null,
        pendingOffers: [],
        tradeInCampaigns,
        hasCoupons: couponRows.length > 0,
      })
    }

    const member = await findMemberByCliente(prisma, guard.ctx.storeId, clienteId)
    if (!member) {
      return jsonOk({
        enabled: true,
        clubName,
        regulamentoVersion: ctx.program.regulamentoVersion || "v1",
        fiscalRedeemAllowed,
        member: null,
        pendingOffers: [],
        tradeInCampaigns,
        hasCoupons: couponRows.length > 0,
      })
    }

    const [lots, pendingOffers] = await Promise.all([
      loadLots(prisma, member),
      listPendingPdvOffersForMember(prisma, guard.ctx.storeId, member.id, now),
    ])
    const wallet = walletSummary(lots, now, ctx.rules.timezone)
    const tierIdx = ctx.rules.tiers.findIndex((t) => t.code === member.tierCode)
    const tier = tierIdx >= 0 ? ctx.rules.tiers[tierIdx] : null

    return jsonOk({
      enabled: true,
      clubName,
      regulamentoVersion: ctx.program.regulamentoVersion || "v1",
      fiscalRedeemAllowed,
      member: {
        id: member.id,
        clienteId: member.clienteId,
        status: member.status,
        tierCode: member.tierCode,
        tierLabel: tier?.label ?? member.tierCode,
        tierIndex: Math.max(0, tierIdx),
        availableCentavos: wallet.availableCentavos,
        pendingCentavos: wallet.pendingCentavos,
        nextExpiry: wallet.nextExpiry,
      },
      pendingOffers: pendingOffers.filter((o) => o.status === "PENDENTE"),
      tradeInCampaigns,
      hasCoupons: couponRows.length > 0,
    })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
