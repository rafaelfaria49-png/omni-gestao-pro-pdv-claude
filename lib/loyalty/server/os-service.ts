/**
 * Integração real dos painéis do Clube na Assistência Técnica / OS (C8).
 *
 * Isolada: NÃO altera transações de Operações/Financeiro. Os fluxos de recebimento e entrega
 * consomem estes serviços após autorização de montagem (gate C4/C8).
 * Preserva integralmente a deduplicação por OS (`os:{osId}`) da C3.
 */
import type {
  CampaignParams,
  OsLoyaltyPanelDTO,
  PendingPdvOfferDTO,
} from "../contracts"
import {
  LoyaltyError,
  dayKey,
  perksForTier,
  walletSummary,
} from "../contracts"
import { activeCampaigns, audienceAllows, bodyOf, perkUsage, usePerk } from "./campaigns"
import { enqueueOsAccrual } from "./accrual"
import { inTx, type Db, type Tx } from "./db"
import { audit, emitEvent } from "./events"
import { findMemberByCliente } from "./members"
import { loadActiveContext } from "./program"
import { loadLots, pointsOnDay } from "./wallet"

function isServiceEligibleForOsBonus(
  serviceDescription: string | null | undefined,
  osEligibility?: { eligibleServiceKeywords?: string[]; excludedServiceKeywords?: string[] },
): boolean {
  if (!osEligibility) return true
  const desc = (serviceDescription ?? "").toLowerCase()
  const excluded = osEligibility.excludedServiceKeywords ?? []
  if (excluded.some((k) => desc.includes(k.toLowerCase()))) return false
  const eligible = osEligibility.eligibleServiceKeywords ?? []
  if (eligible.length === 0) return true
  return eligible.some((k) => desc.includes(k.toLowerCase()))
}

/**
 * Monta o `OsLoyaltyPanelDTO` real para um cliente e valor de OS na recepção ou entrega.
 * Fail-closed: se o Clube estiver desligado na loja, lança `LOYALTY_DISABLED`.
 */
export async function getOsLoyaltyPanel(
  db: Db | Tx,
  args: {
    storeId: string
    clienteId: string
    osTotalCentavos: number
    serviceDescription?: string | null
    now: Date
    env?: Record<string, string | undefined>
  },
): Promise<{ panel: OsLoyaltyPanelDTO; clubName: string; regulamentoVersion: string | null }> {
  const ctx = await loadActiveContext(db, args.storeId, args.now, args.env)
  const rules = ctx.rules
  const member = await findMemberByCliente(db, args.storeId, args.clienteId)

  const osCat = rules.categories.find((c) => c.kind === "SERVICO")
  const rawPoints = osCat ? Math.round((Math.max(0, args.osTotalCentavos) * osCat.pointsPerRealMilli) / 100_000) : 0
  const pointsTodayBefore = member
    ? await pointsOnDay(db, member.id, dayKey(args.now, rules.timezone))
    : 0
  const expectedPoints = Math.min(rawPoints, Math.max(0, rules.caps.pointsPerDay - pointsTodayBefore))

  let availableCentavos = 0
  let tierLabel: string | null = null
  let perks: OsLoyaltyPanelDTO["perks"] = []

  if (member && member.status === "ATIVO") {
    const [lots, usage] = await Promise.all([
      loadLots(db, member),
      perkUsage(db, member.id, rules, member.tierCode, args.now),
    ])
    availableCentavos = walletSummary(lots, args.now, rules.timezone).availableCentavos
    tierLabel = rules.tiers.find((t) => t.code === member.tierCode)?.label ?? member.tierCode
    perks = perksForTier(rules, member.tierCode, "OS", usage)
  }

  // Verifica bônus de boas-vindas pós-OS ativo (BOAS_VINDAS_OS)
  let welcomeBonusCentavos: number | null = null
  if (isServiceEligibleForOsBonus(args.serviceDescription, rules.osEligibility)) {
    const bonusCampaigns = await activeCampaigns(db, ctx.program.id, args.now, "BOAS_VINDAS_OS")
    for (const c of bonusCampaigns) {
      const p = bodyOf(c).params as Extract<CampaignParams, { kind: "BOAS_VINDAS_OS" }>
      if (args.osTotalCentavos < p.minOsCentavos) continue
      if (member && !audienceAllows(c, member)) continue
      if (member && p.firstOsOnly) {
        const already = await db.loyaltyLedgerEntry.findFirst({
          where: { storeId: args.storeId, programId: ctx.program.id, memberId: member.id, sourceKey: { startsWith: "os:" } },
          select: { id: true },
        })
        if (already) continue
      }
      welcomeBonusCentavos = p.bonusCentavos
      break
    }
  }

  return {
    clubName: rules.identity?.clubName?.trim() || ctx.program.name,
    regulamentoVersion: ctx.program.regulamentoVersion,
    panel: {
      memberId: member?.id ?? null,
      tierLabel,
      availableCentavos,
      expectedPoints,
      welcomeBonusCentavos,
      perks,
      canInvite: !member,
    },
  }
}

/** Registra o uso de benefício fixo do nível na OS (ex.: check-up, limpeza básica). Idempotente por `(perkCode, memberId, osId)`. */
export async function recordOsPerkUse(
  db: Db | Tx,
  args: {
    storeId: string
    memberId: string
    perkCode: string
    osId: string
    centavos?: number
    actorUserId: string
    approverUserId?: string | null
    now: Date
    env?: Record<string, string | undefined>
  },
) {
  const ctx = await loadActiveContext(db, args.storeId, args.now, args.env)
  return usePerk(db, {
    storeId: args.storeId,
    memberId: args.memberId,
    perkCode: args.perkCode,
    usoId: `os:${args.osId}`,
    centavos: args.centavos ?? 0,
    rules: ctx.rules,
    actorUserId: args.actorUserId,
    approverUserId: args.approverUserId,
    now: args.now,
  })
}

/**
 * Registra oferta pendente de acessório ("Levar oferta ao PDV") para consumo pelo PDV.
 * Persistida de forma idempotente em `loyalty_events` (`fidelidade_oferta_pdv_criada`) + auditoria,
 * sem alterar tabelas existentes até a migration aditiva C1-B (`loyalty_pending_offers`).
 */
export async function createPendingPdvOffer(
  db: Db | Tx,
  args: {
    storeId: string
    memberId: string
    osId: string | null
    sku: string
    label: string
    categoryCode: string
    priceCentavos: number
    discountCentavos: number
    ttlHours?: number
    actorUserId: string
    now: Date
    env?: Record<string, string | undefined>
  },
): Promise<PendingPdvOfferDTO> {
  return inTx(db, async (tx) => {
    const ctx = await loadActiveContext(tx, args.storeId, args.now, args.env)
    const member = await tx.loyaltyMember.findFirst({
      where: { id: args.memberId, storeId: args.storeId, programId: ctx.program.id },
      select: { id: true, clienteId: true, status: true },
    })
    if (!member) throw new LoyaltyError("MEMBER_NOT_FOUND")
    if (member.status !== "ATIVO") throw new LoyaltyError("MEMBER_BLOCKED")
    if (!ctx.rules.categories.some((c) => c.code === args.categoryCode)) {
      throw new LoyaltyError("RULES_INVALID", { reason: "CATEGORIA_DESCONHECIDA", categoryCode: args.categoryCode })
    }
    if (args.priceCentavos < 0 || args.discountCentavos < 0 || args.discountCentavos > args.priceCentavos) {
      throw new LoyaltyError("RULES_INVALID", { reason: "DESCONTO_OFERTA_INVALIDO" })
    }

    const ttlMs = (args.ttlHours ?? 24) * 3_600_000
    const expiresAt = new Date(args.now.getTime() + ttlMs).toISOString()
    const key = `${args.osId ?? "balcao"}:${member.id}:${args.sku}`
    const offer: PendingPdvOfferDTO = {
      offerId: `oferta:${key}`,
      storeId: args.storeId,
      memberId: member.id,
      clienteId: member.clienteId,
      osId: args.osId,
      sku: args.sku,
      label: args.label,
      categoryCode: args.categoryCode,
      priceCentavos: args.priceCentavos,
      discountCentavos: args.discountCentavos,
      status: "PENDENTE",
      expiresAt,
      createdAt: args.now.toISOString(),
      createdByUserId: args.actorUserId,
    }

    await emitEvent(tx, {
      storeId: args.storeId,
      programId: ctx.program.id,
      memberId: member.id,
      event: "fidelidade_oferta_pdv_criada",
      key,
      sourceKey: args.osId ? `os:${args.osId}` : `oferta:${member.id}`,
      occurredAt: args.now,
      data: offer,
    })
    await audit(tx, {
      storeId: args.storeId,
      programId: ctx.program.id,
      action: "OFERTA_PDV_CRIADA",
      actorUserId: args.actorUserId,
      targetId: offer.offerId,
      details: { sku: args.sku, osId: args.osId, discountCentavos: args.discountCentavos },
    })
    return offer
  })
}

export async function listPendingPdvOffersForMember(
  db: Db | Tx,
  storeId: string,
  memberId: string,
  now: Date,
): Promise<PendingPdvOfferDTO[]> {
  const rows = await db.loyaltyEvent.findMany({
    where: { storeId, memberId, event: "fidelidade_oferta_pdv_criada", consumedAt: null },
    orderBy: { occurredAt: "desc" },
    take: 20,
  })
  const nowMs = now.getTime()
  const out: PendingPdvOfferDTO[] = []
  for (const r of rows) {
    const p = r.payload as Partial<PendingPdvOfferDTO> | null
    if (!p || !p.offerId || !p.expiresAt) continue
    const expired = Date.parse(p.expiresAt) <= nowMs
    out.push({
      offerId: p.offerId,
      storeId: p.storeId ?? storeId,
      memberId: p.memberId ?? memberId,
      clienteId: p.clienteId ?? "",
      osId: p.osId ?? null,
      sku: p.sku ?? "",
      label: p.label ?? "",
      categoryCode: p.categoryCode ?? "",
      priceCentavos: p.priceCentavos ?? 0,
      discountCentavos: p.discountCentavos ?? 0,
      status: expired ? "EXPIRADA" : "PENDENTE",
      expiresAt: p.expiresAt,
      createdAt: p.createdAt ?? r.occurredAt.toISOString(),
      createdByUserId: p.createdByUserId ?? null,
    })
  }
  return out
}

/** Wrapper isolado da C3 mantendo deduplicação exata por `os:{osId}` entre PDV, recebimento misto e F9. */
export const enqueueOsAccrualFromService = enqueueOsAccrual
