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
 * Registra oferta pendente de acessório ("Levar oferta ao PDV") na tabela dedicada `loyalty_pending_offers`
 * (migration C1-B), deduplicada por `(storeId, osId, memberId)` + evento/auditoria.
 */
export async function createPendingPdvOffer(
  db: Db | Tx,
  args: {
    storeId: string
    memberId: string
    osId: string | null
    campaignId?: string | null
    sku: string
    label: string
    categoryCode: string
    priceCentavos: number
    discountCentavos: number
    discountBp?: number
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
    const expiresAtDate = new Date(args.now.getTime() + ttlMs)
    const osKey = args.osId?.trim() || `balcao:${args.sku}`

    const existing = await tx.loyaltyPendingOffer.findUnique({
      where: { storeId_osId_memberId: { storeId: args.storeId, osId: osKey, memberId: member.id } },
    })
    const row =
      existing ??
      (await tx.loyaltyPendingOffer.create({
        data: {
          storeId: args.storeId,
          programId: ctx.program.id,
          memberId: member.id,
          osId: osKey,
          campaignId: args.campaignId ?? null,
          label: args.label,
          categoryCodes: [args.categoryCode],
          discountCentavos: args.discountCentavos,
          discountBp: args.discountBp ?? 0,
          status: "PENDENTE",
          expiresAt: expiresAtDate,
          createdById: args.actorUserId,
          createdAt: args.now,
        },
      }))

    const offer: PendingPdvOfferDTO = {
      offerId: row.id,
      storeId: args.storeId,
      memberId: member.id,
      clienteId: member.clienteId,
      osId: args.osId,
      sku: args.sku,
      label: row.label,
      categoryCode: args.categoryCode,
      priceCentavos: args.priceCentavos,
      discountCentavos: row.discountCentavos,
      status: row.status as PendingPdvOfferDTO["status"],
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      createdByUserId: row.createdById ?? args.actorUserId,
    }

    if (!existing) {
      await emitEvent(tx, {
        storeId: args.storeId,
        programId: ctx.program.id,
        memberId: member.id,
        event: "fidelidade_oferta_pdv_criada",
        key: row.id,
        sourceKey: args.osId ? `os:${args.osId}` : `oferta:${member.id}`,
        occurredAt: args.now,
        data: offer,
      })
      await audit(tx, {
        storeId: args.storeId,
        programId: ctx.program.id,
        action: "OFERTA_PDV_CRIADA",
        actorUserId: args.actorUserId,
        targetId: row.id,
        details: { sku: args.sku, osId: args.osId, discountCentavos: args.discountCentavos },
      })
    }
    return offer
  })
}

export async function listPendingPdvOffersForMember(
  db: Db | Tx,
  storeId: string,
  memberId: string,
  now: Date,
): Promise<PendingPdvOfferDTO[]> {
  const rows = await db.loyaltyPendingOffer.findMany({
    where: { storeId, memberId, status: { in: ["PENDENTE", "APLICADA"] } },
    include: { member: { select: { clienteId: true } } },
    orderBy: { createdAt: "desc" },
    take: 20,
  })
  const nowMs = now.getTime()
  return rows.map((r) => {
    const cats = Array.isArray(r.categoryCodes) ? (r.categoryCodes as string[]) : []
    const expired = r.status === "PENDENTE" && r.expiresAt.getTime() <= nowMs
    return {
      offerId: r.id,
      storeId: r.storeId,
      memberId: r.memberId,
      clienteId: r.member.clienteId,
      osId: r.osId.startsWith("balcao:") ? null : r.osId,
      sku: r.osId.startsWith("balcao:") ? r.osId.slice("balcao:".length) : "",
      label: r.label,
      categoryCode: cats[0] ?? "",
      priceCentavos: 0,
      discountCentavos: r.discountCentavos,
      status: expired ? "EXPIRADA" : (r.status as PendingPdvOfferDTO["status"]),
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      createdByUserId: r.createdById ?? null,
    }
  })
}

/** Wrapper isolado da C3 mantendo deduplicação exata por `os:{osId}` entre PDV, recebimento misto e F9. */
export const enqueueOsAccrualFromService = enqueueOsAccrual
