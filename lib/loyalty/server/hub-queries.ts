/**
 * Consultas e agregações reais do HUB do Clube (Omni Loyalty · GOAL 003).
 *
 * Todas as consultas são estritamente isoladas por `storeId` e lêem exclusivamente
 * das tabelas `loyalty_*` + projeções somente leitura de `Store`, `Cliente`, `User` e `Produto`.
 * Nunca retornam dados DEMO como reais; se o programa não existir na loja, devolvem `null`.
 */
import type {
  AuditEntryDTO,
  CampaignListItemDTO,
  CampaignMarginRowDTO,
  FinancialSimulationDTO,
  HubDashboardDTO,
  IntegrationStatusDTO,
  LedgerLineDTO,
  LotDTO,
  LoyaltyProgramStatus,
  LoyaltyRulesV1,
  LoyaltyRulesVersion,
  MemberDetailDTO,
  MemberListItemDTO,
  MemberListQuery,
  MemberStatus,
  ReferralListItemDTO,
  ReportsDTO,
  RulesVersionListItemDTO,
} from "../contracts"
import {
  computeQuote,
  dayKey,
  lotTiming,
  loyaltyRulesV1Schema,
  marginCapBp,
  perksForTier,
  rulesDiff,
  tierProgress,
  walletSummary,
} from "../contracts"
import type { Db, Tx } from "./db"
import { bodyOf, perkUsage } from "./campaigns"
import { currentConsents } from "./members"
import { deriveVersionStatuses, getProgram, versionInEffect } from "./program"
import { tierWindowStats } from "./tiers"
import { loadLots, memberStatement } from "./wallet"

export function maskPhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  const d = raw.replace(/\D/g, "")
  if (d.length < 4) return null
  const last4 = d.slice(-4)
  if (d.length >= 10) {
    const ddd = d.slice(0, 2)
    const first = d.length >= 11 ? d.slice(2, 3) : ""
    return `(${ddd}) ${first}••••-${last4}`
  }
  return `••••-${last4}`
}

function monthKeyFromDate(d: Date, tz: string): string {
  return dayKey(d, tz).slice(0, 7)
}

function lastNMonths(now: Date, tz: string, n: number): string[] {
  const out: string[] = []
  const cur = dayKey(now, tz)
  let year = Number(cur.slice(0, 4))
  let month = Number(cur.slice(5, 7))
  for (let i = 0; i < n; i++) {
    out.unshift(`${year}-${String(month).padStart(2, "0")}`)
    month--
    if (month === 0) {
      month = 12
      year--
    }
  }
  return out
}

function mapAuditAction(raw: string): AuditEntryDTO["action"] {
  if (raw === "PUBLICAR_REGRAS" || raw === "REGRAS_SIMULADAS" || raw === "CANCELAR_VERSAO") return "PUBLICAR_REGRAS"
  if (raw === "BLOQUEAR_CARTEIRA") return "BLOQUEIO"
  if (raw === "DESBLOQUEAR_CARTEIRA") return "DESBLOQUEIO"
  if (raw.startsWith("CAMPANHA")) return "CAMPANHA"
  if (raw === "ESTORNO_BENEFICIO" || raw === "ESTORNO_CREDITO" || raw === "ESTORNO_RESGATE") return "ESTORNO"
  if (raw === "PERDA_ABSORVIDA") return "PERDA_ABSORVIDA"
  if (raw === "AUTO_BENEFICIO_NEGADO") return "AUTO_BENEFICIO_NEGADO"
  return "AJUSTE_MANUAL"
}

function resolveClubName(programName: string, rules: LoyaltyRulesV1 | null): string {
  return rules?.identity?.clubName?.trim() || programName
}

function formatSourceLabel(kind: string, sourceKey: string): string {
  if (sourceKey.startsWith("venda:")) return `Venda ${sourceKey.slice(6)}`
  if (sourceKey.startsWith("venda-cliente:")) return `Venda ${sourceKey.slice(14)}`
  if (sourceKey.startsWith("resgate:")) return `Resgate · venda ${sourceKey.slice(8)}`
  if (sourceKey.startsWith("os:")) return `Ordem de serviço ${sourceKey.slice(3)}`
  if (sourceKey.startsWith("campanha:")) return "Bônus de campanha"
  if (sourceKey.startsWith("indicacao:")) return "Bônus de indicação"
  if (sourceKey.startsWith("ajuste:")) return "Ajuste manual"
  if (kind === "ESTORNO_CREDITO") return `Estorno · ${sourceKey}`
  if (kind === "ESTORNO_RESGATE") return `Devolução de resgate · ${sourceKey}`
  if (kind === "PERDA_ABSORVIDA") return `Perda absorvida · ${sourceKey}`
  return sourceKey
}

async function userNamesById(db: Db | Tx, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))]
  if (unique.length === 0) return new Map()
  const rows = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } })
  return new Map(rows.map((u) => [u.id, u.name || "Operador"]))
}

export async function queryProgramHeader(db: Db | Tx, storeId: string, now: Date) {
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null
  const [store, current] = await Promise.all([
    db.store.findUnique({ where: { id: storeId }, select: { name: true } }),
    versionInEffect(db, program.id, now),
  ])
  if (!current) return null
  const rules = loyaltyRulesV1Schema.parse(current.rules)
  return {
    programId: program.id,
    clubName: resolveClubName(program.name, rules),
    storeName: store?.name || "Loja",
    currentVersion: current,
    rulesTierCodes: rules.tiers.map((t) => t.code),
    programStatus: program.status as LoyaltyProgramStatus,
    regulamentoVersion: program.regulamentoVersion,
  }
}

export async function queryHubDashboard(db: Db | Tx, storeId: string, now: Date) {
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null
  const current = await versionInEffect(db, program.id, now)
  if (!current) return null
  const rules = loyaltyRulesV1Schema.parse(current.rules)
  const tz = rules.timezone
  const months = lastNMonths(now, tz, 6)
  const currentMonth = months[months.length - 1]!
  const monthStart = new Date(`${currentMonth}-01T00:00:00.000Z`)

  const [members, lots, ledger, alerts, campaignsData, referralsData, noCostProductsCount] = await Promise.all([
    db.loyaltyMember.findMany({ where: { storeId, programId: program.id }, select: { id: true, status: true, tierCode: true, enrolledAt: true } }),
    db.loyaltyLot.findMany({ where: { storeId, programId: program.id }, select: { id: true, kind: true, remainingCentavos: true, releaseAt: true, expiresAt: true } }),
    db.loyaltyLedgerEntry.findMany({
      where: { storeId, programId: program.id, dayKey: { gte: `${months[0]}-01` } },
      select: { kind: true, centavos: true, dayKey: true },
    }),
    db.loyaltyAlert.findMany({ where: { storeId, programId: program.id, resolvedAt: null }, orderBy: { detectedAt: "desc" }, take: 10 }),
    queryCampaignListOnly(db, storeId, program.id),
    queryReferralListOnly(db, storeId, program.id),
    db.produto.count({ where: { storeId, active: true, precoCusto: { lte: 0 } } }),
  ])

  const activeMembers = members.filter((m) => m.status === "ATIVO").length
  const newMembersInPeriod = members.filter((m) => m.enrolledAt.getTime() >= monthStart.getTime()).length

  const monthlyMap = new Map(months.map((m) => [m, { month: m, issuedCentavos: 0, usedCentavos: 0 }]))
  for (const e of ledger) {
    const mk = e.dayKey.slice(0, 7)
    const row = monthlyMap.get(mk)
    if (!row) continue
    if (e.kind === "CREDITO" || (e.kind === "AJUSTE" && e.centavos > 0)) row.issuedCentavos += e.centavos
    if (e.kind === "RESGATE") row.usedCentavos += Math.abs(e.centavos)
  }
  const monthly = [...monthlyMap.values()]
  const curRow = monthlyMap.get(currentMonth) ?? { issuedCentavos: 0, usedCentavos: 0 }

  let outstandingCentavos = 0
  let pendingCentavos = 0
  let expiring30dCentavos = 0
  const buckets = { "0_30": 0, "31_60": 0, "61_90": 0, "90_MAIS": 0 }
  const nowMs = now.getTime()
  const dayMs = 86_400_000

  for (const l of lots) {
    if (l.remainingCentavos <= 0) continue
    const st = lotTiming({ releaseAt: l.releaseAt.toISOString(), expiresAt: l.expiresAt.toISOString() }, now)
    if (st === "PENDENTE") {
      pendingCentavos += l.remainingCentavos
    } else if (st === "DISPONIVEL") {
      outstandingCentavos += l.remainingCentavos
      const daysLeft = (l.expiresAt.getTime() - nowMs) / dayMs
      if (daysLeft <= 30) {
        expiring30dCentavos += l.remainingCentavos
        buckets["0_30"] += l.remainingCentavos
      } else if (daysLeft <= 60) {
        buckets["31_60"] += l.remainingCentavos
      } else if (daysLeft <= 90) {
        buckets["61_90"] += l.remainingCentavos
      } else {
        buckets["90_MAIS"] += l.remainingCentavos
      }
    }
  }

  const tierCountMap = new Map<string, number>()
  for (const m of members) {
    if (m.status === "ATIVO") tierCountMap.set(m.tierCode, (tierCountMap.get(m.tierCode) ?? 0) + 1)
  }
  const tierDistribution = rules.tiers.map((t) => ({
    tierCode: t.code,
    tierLabel: t.label,
    members: tierCountMap.get(t.code) ?? 0,
  }))

  const budgetUsedBp =
    rules.budget.monthlyCentavos > 0
      ? Math.min(10_000, Math.round((curRow.issuedCentavos * 10_000) / rules.budget.monthlyCentavos))
      : 0

  const mappedAlerts: HubDashboardDTO["alerts"] = []
  if (noCostProductsCount > 0) {
    mappedAlerts.push({
      kind: "MARGEM",
      text: `${noCostProductsCount} produtos sem custo não geram cashback e aparecem como inelegíveis no PDV.`,
      href: "/dashboard/fidelizacao/configuracoes/beneficios",
    })
  }
  for (const a of alerts) {
    const kind: HubDashboardDTO["alerts"][number]["kind"] =
      a.kind === "ORCAMENTO_MENSAL"
        ? "ORCAMENTO"
        : a.kind === "NIVEL_VENCIDO"
          ? "VENCIMENTO"
          : "REVISAO"
    mappedAlerts.push({
      kind,
      text: `Alerta ${a.kind}: verifique detalhes na aba Auditoria e integrações.`,
      href: "/dashboard/fidelizacao/auditoria",
    })
  }
  if (expiring30dCentavos > 0) {
    mappedAlerts.push({
      kind: "VENCIMENTO",
      text: `Há R$ ${(expiring30dCentavos / 100).toFixed(2).replace(".", ",")} em saldo vencendo nos próximos 30 dias.`,
      href: "/dashboard/fidelizacao/membros",
    })
  }

  const dashboard: HubDashboardDTO = {
    origin: "REAL",
    programStatus: program.status as LoyaltyProgramStatus,
    periodLabel: `Mês ${currentMonth}`,
    kpis: {
      activeMembers,
      newMembersInPeriod,
      issuedCentavos: curRow.issuedCentavos,
      usedCentavos: curRow.usedCentavos,
      outstandingCentavos,
      pendingCentavos,
      expiring30dCentavos,
      memberRevenueShareBp: 0,
      budgetUsedBp,
    },
    monthly,
    outstandingByExpiry: [
      { bucket: "0_30", centavos: buckets["0_30"] },
      { bucket: "31_60", centavos: buckets["31_60"] },
      { bucket: "61_90", centavos: buckets["61_90"] },
      { bucket: "90_MAIS", centavos: buckets["90_MAIS"] },
    ],
    tierDistribution,
    alerts: mappedAlerts,
  }

  return { dashboard, campaigns: campaignsData, referrals: referralsData }
}

export async function queryMembers(db: Db | Tx, storeId: string, query: MemberListQuery, now: Date) {
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null
  const current = await versionInEffect(db, program.id, now)
  if (!current) return null
  const rules = loyaltyRulesV1Schema.parse(current.rules)
  const tierLabels = new Map(rules.tiers.map((t) => [t.code, t.label]))

  const where = {
    storeId,
    programId: program.id,
    ...(query.tierCode ? { tierCode: query.tierCode } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.search?.trim()
      ? {
          cliente: {
            OR: [
              { name: { contains: query.search.trim(), mode: "insensitive" as const } },
              { phone: { contains: query.search.trim().replace(/\D/g, "") || query.search.trim() } },
            ],
          },
        }
      : {}),
  }

  const [rows, totalMembers] = await Promise.all([
    db.loyaltyMember.findMany({
      where,
      include: { cliente: { select: { name: true, phone: true } } },
      orderBy: [{ enrolledAt: "desc" }, { id: "asc" }],
      take: Math.min(200, Math.max(1, query.limit ?? 100)),
    }),
    db.loyaltyMember.count({ where: { storeId, programId: program.id, status: "ATIVO" } }),
  ])

  const members: MemberListItemDTO[] = []
  const details: Record<string, MemberDetailDTO> = {}

  for (const r of rows) {
    const [lots, stats, consents, lastEntry] = await Promise.all([
      loadLots(db, { id: r.id, storeId: r.storeId, programId: r.programId }),
      tierWindowStats(db, r.id, rules, now),
      currentConsents(db, storeId, r.id),
      db.loyaltyLedgerEntry.findFirst({
        where: { storeId, memberId: r.id, kind: "CREDITO" },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
    ])
    const summary = walletSummary(lots, now, rules.timezone)
    const waConsent = consents.find((c) => c.kind === "WHATSAPP_PROMOCIONAL")
    const item: MemberListItemDTO = {
      memberId: r.id,
      clienteId: r.clienteId,
      name: r.cliente.name,
      phoneMasked: maskPhone(r.cliente.phone),
      tierCode: r.tierCode,
      tierLabel: tierLabels.get(r.tierCode) ?? r.tierCode,
      status: r.status as MemberStatus,
      availableCentavos: summary.availableCentavos,
      pendingCentavos: summary.pendingCentavos,
      points12m: stats.points,
      lastPurchaseAt: lastEntry?.createdAt.toISOString() ?? null,
      whatsappOptIn: Boolean(waConsent?.granted),
      nextExpiryAt: summary.nextExpiry?.at ?? null,
      nextExpiryCentavos: summary.nextExpiry?.centavos ?? 0,
      isStaff: Boolean(r.staffUserId),
    }
    members.push(item)
  }

  // Carrega detalhe dos primeiros 25 para abertura imediata no HUB; demais sob demanda via API.
  for (const item of members.slice(0, 25)) {
    const d = await queryMemberDetail(db, storeId, item.memberId, now)
    if (d) details[item.memberId] = d
  }

  return { members, details, totalMembers, tierCodes: rules.tiers.map((t) => t.code) }
}

export async function queryMemberDetail(db: Db | Tx, storeId: string, memberId: string, now: Date): Promise<MemberDetailDTO | null> {
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null
  const current = await versionInEffect(db, program.id, now)
  if (!current) return null
  const rules = loyaltyRulesV1Schema.parse(current.rules)
  const tierLabels = new Map(rules.tiers.map((t) => [t.code, t.label]))

  const m = await db.loyaltyMember.findFirst({
    where: { id: memberId, storeId, programId: program.id },
    include: { cliente: { select: { name: true, phone: true } } },
  })
  if (!m) return null

  const [stmt, stats, consents, usage] = await Promise.all([
    memberStatement(db, storeId, m.id, now, { take: 50, timezone: rules.timezone }),
    tierWindowStats(db, m.id, rules, now),
    currentConsents(db, storeId, m.id),
    perkUsage(db, m.id, rules, m.tierCode, now),
  ])

  const regConsent = consents.find((c) => c.kind === "REGULAMENTO")
  const waConsent = consents.find((c) => c.kind === "WHATSAPP_PROMOCIONAL")
  const alertsConsent = consents.find((c) => c.kind === "AVISOS_SALDO")
  const latestConsentAt = consents.reduce<string | null>((acc, c) => (!acc || c.at.toISOString() > acc ? c.at.toISOString() : acc), null)
  const lastPurchase = stmt.entries.find((e) => e.kind === "CREDITO")?.at ?? null
  const progress = tierProgress(rules.tiers, m.tierCode, stats.points, stats.purchaseDays)

  const lots: LotDTO[] = stmt.lots.map((l) => ({
    lotId: l.lotId,
    kind: l.kind,
    origin: l.origin as LotDTO["origin"],
    state: l.state,
    amountCentavos: l.amountCentavos,
    remainingCentavos: l.remainingCentavos,
    releaseAt: l.releaseAt,
    expiresAt: l.expiresAt,
    sourceLabel: formatSourceLabel("CREDITO", l.sourceKey),
  }))

  const ledger: LedgerLineDTO[] = stmt.entries.map((e) => ({
    entryId: e.id,
    kind: e.kind as LedgerLineDTO["kind"],
    centavos: e.centavos,
    points: e.points,
    label: formatSourceLabel(e.kind, e.sourceKey),
    sourceKey: e.sourceKey,
    at: e.at,
    actorName: null,
    reason: e.reason,
  }))

  return {
    memberId: m.id,
    clienteId: m.clienteId,
    name: m.cliente.name,
    phoneMasked: maskPhone(m.cliente.phone),
    tierCode: m.tierCode,
    tierLabel: tierLabels.get(m.tierCode) ?? m.tierCode,
    status: m.status as MemberStatus,
    availableCentavos: stmt.wallet.availableCentavos,
    pendingCentavos: stmt.wallet.pendingCentavos,
    points12m: stats.points,
    lastPurchaseAt: lastPurchase,
    whatsappOptIn: Boolean(waConsent?.granted),
    nextExpiryAt: stmt.wallet.nextExpiry?.at ?? null,
    nextExpiryCentavos: stmt.wallet.nextExpiry?.centavos ?? 0,
    isStaff: Boolean(m.staffUserId),
    enrolledAt: m.enrolledAt.toISOString(),
    tierProgress: {
      nextTierLabel: progress.next?.label ?? null,
      missingPoints: progress.missingPoints,
      missingPurchaseDays: progress.missingPurchaseDays,
      progressBp: progress.progressBp,
      tierExpiresAt: m.tierExpiresAt?.toISOString() ?? null,
    },
    lots,
    ledger,
    perks: perksForTier(rules, m.tierCode, "OS", usage),
    referralCode: m.referralCode,
    consents: {
      regulamentoVersion: regConsent?.textVersion ?? null,
      whatsappPromocional: Boolean(waConsent?.granted),
      balanceAlerts: Boolean(alertsConsent?.granted),
      supportsBalanceAlertsConsent: true,
      updatedAt: latestConsentAt,
    },
  }
}

async function queryCampaignListOnly(db: Db | Tx, storeId: string, programId: string): Promise<CampaignListItemDTO[]> {
  const rows = await db.loyaltyCampaign.findMany({
    where: { storeId, programId },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  })
  return rows.map((c) => {
    const body = bodyOf(c)
    const budgetUsedBp = c.budgetCentavos > 0 ? Math.min(10_000, Math.round((c.grantedCentavos * 10_000) / c.budgetCentavos)) : 0
    return {
      def: {
        id: c.id,
        label: c.label,
        status: c.status as CampaignListItemDTO["def"]["status"],
        startsAt: c.startsAt.toISOString(),
        endsAt: c.endsAt?.toISOString() ?? null,
        budgetCentavos: c.budgetCentavos,
        audience: body.audience,
        combinableWith: body.combinableWith,
        customerText: body.customerText,
        params: body.params,
      },
      usage: {
        campaignId: c.id,
        grantedCentavos: c.grantedCentavos,
        usedCentavos: c.usedCentavos,
        grants: c.uses,
        attributedRevenueCentavos: 0,
      },
      budgetUsedBp,
      returnRatioBp: null,
    }
  })
}

async function queryReferralListOnly(db: Db | Tx, storeId: string, programId: string): Promise<ReferralListItemDTO[]> {
  const rows = await db.loyaltyReferral.findMany({
    where: { storeId, programId },
    include: {
      referrer: { include: { cliente: { select: { name: true } } } },
      referee: { include: { cliente: { select: { name: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  })
  return rows.map((r) => ({
    referralId: r.id,
    referrerMemberId: r.referrerMemberId,
    refereeMemberId: r.refereeMemberId,
    code: r.code,
    status: r.status as ReferralListItemDTO["status"],
    createdAt: r.createdAt.toISOString(),
    convertedAt: r.convertedAt?.toISOString() ?? null,
    blockedReason: r.blockedReason,
    referrerName: r.referrer.cliente.name,
    refereeName: r.referee?.cliente.name ?? null,
  }))
}

async function computeCampaignMarginRows(db: Db | Tx, storeId: string, rules: LoyaltyRulesV1): Promise<CampaignMarginRowDTO[]> {
  const produtos = await db.produto.findMany({
    where: { storeId, active: true },
    select: { category: true, price: true, precoCusto: true },
    take: 2000,
  })
  const groups = new Map<string, { sumPrice: number; sumCost: number; count: number }>()
  let noCostCount = 0

  for (const p of produtos) {
    const priceCents = Math.round((p.price || 0) * 100)
    const costCents = Math.round((p.precoCusto || 0) * 100)
    if (costCents <= 0 || priceCents <= 0) {
      noCostCount++
      continue
    }
    const label = (p.category || "Sem categoria").trim() || "Sem categoria"
    const g = groups.get(label) ?? { sumPrice: 0, sumCost: 0, count: 0 }
    g.sumPrice += priceCents
    g.sumCost += costCents
    g.count += 1
    groups.set(label, g)
  }

  const out: CampaignMarginRowDTO[] = []
  for (const [label, g] of [...groups.entries()].slice(0, 12)) {
    const avgPrice = Math.round(g.sumPrice / g.count)
    const avgCost = Math.round(g.sumCost / g.count)
    const maxRate = marginCapBp(avgPrice, avgCost, avgPrice, rules)
    const capRate = Math.min(rules.caps.maxCampaignRateBp, maxRate)
    const cashbackSample = Math.round((avgPrice * capRate) / 10_000)
    const marginAfterBp = avgPrice > 0 ? Math.round(((avgPrice - avgCost - cashbackSample) * 10_000) / avgPrice) : 0
    const ok = maxRate >= rules.caps.maxCampaignRateBp
    out.push({
      categoryLabel: label,
      avgPriceCentavos: avgPrice,
      avgCostCentavos: avgCost,
      marginAfterBp,
      note: ok
        ? `Dentro do mínimo (${(rules.marginGuard.minMarginBp / 100).toFixed(0)}%)`
        : `Taxa limitada a ${(maxRate / 100).toFixed(0)}% pelo Margin Guard`,
      ok,
    })
  }
  if (noCostCount > 0) {
    out.push({
      categoryLabel: "Sem custo",
      avgPriceCentavos: null,
      avgCostCentavos: null,
      marginAfterBp: null,
      note: `${noCostCount} produtos excluídos`,
      ok: null,
    })
  }
  return out
}

export async function queryCampaigns(db: Db | Tx, storeId: string, now: Date) {
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null
  const current = await versionInEffect(db, program.id, now)
  if (!current) return null
  const rules = loyaltyRulesV1Schema.parse(current.rules)
  const [campaigns, referrals, margin] = await Promise.all([
    queryCampaignListOnly(db, storeId, program.id),
    queryReferralListOnly(db, storeId, program.id),
    computeCampaignMarginRows(db, storeId, rules),
  ])
  return { campaigns, referrals, margin, caps: rules.caps, minMarginBp: rules.marginGuard.minMarginBp }
}

export async function queryReports(db: Db | Tx, storeId: string, now: Date) {
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null
  const current = await versionInEffect(db, program.id, now)
  if (!current) return null
  const rules = loyaltyRulesV1Schema.parse(current.rules)
  const months = lastNMonths(now, rules.timezone, 6)

  const [ledger, lots, members, benefitUses] = await Promise.all([
    db.loyaltyLedgerEntry.findMany({
      where: { storeId, programId: program.id, dayKey: { gte: `${months[0]}-01` } },
      select: { kind: true, centavos: true, dayKey: true, memberId: true, actorUserId: true, sourceKey: true },
    }),
    db.loyaltyLot.findMany({
      where: { storeId, programId: program.id, expiresAt: { lte: now }, remainingCentavos: { gt: 0 } },
      select: { remainingCentavos: true, expiresAt: true, origin: true, memberId: true },
    }),
    db.loyaltyMember.findMany({
      where: { storeId, programId: program.id },
      select: { id: true, tierCode: true, enrolledById: true, staffUserId: true },
    }),
    db.loyaltyBenefitUse.findMany({
      where: { storeId, programId: program.id, reversedAt: null },
      select: { kind: true, centavos: true, actorUserId: true, memberId: true },
    }),
  ])

  const movementMap = new Map(
    months.map((month) => [month, { month, issuedCentavos: 0, usedCentavos: 0, expiredCentavos: 0, reversedCentavos: 0 }]),
  )
  for (const e of ledger) {
    const row = movementMap.get(e.dayKey.slice(0, 7))
    if (!row) continue
    if (e.kind === "CREDITO" || (e.kind === "AJUSTE" && e.centavos > 0)) row.issuedCentavos += e.centavos
    if (e.kind === "RESGATE") row.usedCentavos += Math.abs(e.centavos)
    if (e.kind === "ESTORNO_CREDITO") row.reversedCentavos += Math.abs(e.centavos)
  }
  for (const l of lots) {
    const row = movementMap.get(monthKeyFromDate(l.expiresAt, rules.timezone))
    if (row) row.expiredCentavos += l.remainingCentavos
  }

  const tierByMember = new Map(members.map((m) => [m.id, m.tierCode]))
  const emptyTierTotals = () => Object.fromEntries(rules.tiers.map((t) => [t.code, 0])) as Record<string, number>
  const bonusByTier = emptyTierTotals()
  const saleCashbackByTier = emptyTierTotals()

  for (const e of ledger) {
    if (e.kind !== "CREDITO") continue
    const tc = tierByMember.get(e.memberId) ?? rules.tiers[0]!.code
    if (e.sourceKey.startsWith("campanha:") || e.sourceKey.startsWith("os:") || e.sourceKey.startsWith("indicacao:")) {
      bonusByTier[tc] = (bonusByTier[tc] ?? 0) + e.centavos
    } else {
      saleCashbackByTier[tc] = (saleCashbackByTier[tc] ?? 0) + e.centavos
    }
  }

  const costByCategory: ReportsDTO["costByCategory"] = [
    { categoryLabel: "Cashback sobre vendas", byTier: saleCashbackByTier, revenueShareBp: null },
    { categoryLabel: "Bônus fixos (OS, indicação, campanhas)", byTier: bonusByTier, revenueShareBp: null },
  ]

  // Ranking por operador
  const opMap = new Map<string, { enrollments: number; usedCentavos: number; coupons: number; tradeIns: number }>()
  const ensureOp = (uid: string) => {
    let row = opMap.get(uid)
    if (!row) {
      row = { enrollments: 0, usedCentavos: 0, coupons: 0, tradeIns: 0 }
      opMap.set(uid, row)
    }
    return row
  }
  for (const m of members) {
    if (m.enrolledById) ensureOp(m.enrolledById).enrollments += 1
  }
  for (const e of ledger) {
    if (e.kind === "RESGATE" && e.actorUserId) ensureOp(e.actorUserId).usedCentavos += Math.abs(e.centavos)
  }
  for (const u of benefitUses) {
    if (!u.actorUserId) continue
    if (u.kind === "COUPON") ensureOp(u.actorUserId).coupons += 1
    if (u.kind === "TRADE_IN") ensureOp(u.actorUserId).tradeIns += 1
  }
  const opNames = await userNamesById(db, [...opMap.keys()])
  const staffMemberUserIds = new Set(members.map((m) => m.staffUserId).filter((x): x is string => Boolean(x)))

  const operators: ReportsDTO["operators"] = [...opMap.entries()].map(([uid, v]) => ({
    name: opNames.get(uid) ?? "Operador",
    ...v,
    signal: staffMemberUserIds.has(uid) ? "Membro funcionário (autobenefício bloqueado pelo servidor)" : null,
  }))

  return {
    periodLabel: `${months[0]} – ${months[months.length - 1]}`,
    movement: [...movementMap.values()],
    costByCategory,
    operators,
    tiers: rules.tiers.map((t) => ({ code: t.code, label: t.label })),
  }
}

export async function queryAuditAndIntegrations(db: Db | Tx, storeId: string, now: Date) {
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null

  const [auditRows, lossRows, queuePending, queueErrors, lastReconcile, activePortalSessions, eventCounts] = await Promise.all([
    db.loyaltyAuditLog.findMany({ where: { storeId, programId: program.id }, orderBy: { at: "desc" }, take: 50 }),
    db.loyaltyLedgerEntry.findMany({
      where: { storeId, programId: program.id, kind: { in: ["AJUSTE", "PERDA_ABSORVIDA"] } },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { member: { include: { cliente: { select: { name: true } } } } },
    }),
    db.loyaltyAccrualRequest.count({ where: { storeId, programId: program.id, status: { in: ["PENDENTE", "PROCESSANDO"] } } }),
    db.loyaltyAccrualRequest.count({ where: { storeId, programId: program.id, status: "ERRO" } }),
    db.loyaltyReconciliationRun.findFirst({ where: { storeId, programId: program.id }, orderBy: { startedAt: "desc" } }),
    db.loyaltyPortalSession.count({ where: { storeId, programId: program.id, revokedAt: null, expiresAt: { gt: now } } }),
    db.loyaltyEvent.groupBy({ by: ["event"], where: { storeId, programId: program.id }, _count: { _all: true } }),
  ])

  const userIds = [
    ...auditRows.flatMap((a) => [a.actorUserId, a.approverUserId]),
    ...lossRows.flatMap((l) => [l.actorUserId, l.approverUserId]),
  ]
  const names = await userNamesById(db, userIds)

  const audit: AuditEntryDTO[] = [
    ...auditRows.map((a) => ({
      id: a.id,
      at: a.at.toISOString(),
      actorName: a.actorUserId ? names.get(a.actorUserId) ?? null : "Sistema",
      approverName: a.approverUserId ? names.get(a.approverUserId) ?? null : null,
      action: mapAuditAction(a.action),
      memberName: null,
      centavos: null,
      reason: a.reason ?? a.action,
    })),
    ...lossRows.map((l) => ({
      id: l.id,
      at: l.createdAt.toISOString(),
      actorName: l.actorUserId ? names.get(l.actorUserId) ?? null : "Sistema",
      approverName: l.approverUserId ? names.get(l.approverUserId) ?? null : null,
      action: (l.kind === "PERDA_ABSORVIDA" ? "PERDA_ABSORVIDA" : "AJUSTE_MANUAL") as AuditEntryDTO["action"],
      memberName: l.member.cliente.name,
      centavos: l.kind === "PERDA_ABSORVIDA" ? l.lossCentavos : l.centavos,
      reason: l.reason,
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 60)

  const totalEvents = eventCounts.reduce((s, e) => s + e._count._all, 0)
  const eventSummary =
    eventCounts.length > 0
      ? eventCounts.map((e) => `${e.event.replace("fidelidade_", "")} ${e._count._all}`).join(" · ")
      : "Nenhum evento gravado ainda."

  const fiscalApproved = process.env.LOYALTY_REDEEM_FISCAL_APPROVED === "1"

  const integrations: IntegrationStatusDTO[] = [
    {
      key: "pontuacao",
      title: "Pontuação automática",
      status: queueErrors > 0 ? `${queueErrors} com erro` : queuePending > 0 ? `${queuePending} pendentes` : "Em dia",
      tone: queueErrors > 0 ? "warning" : queuePending > 0 ? "info" : "success",
      lines: [
        `Pendentes na fila: ${queuePending} · Com erro: ${queueErrors}.`,
        lastReconcile ? `Última reconciliação: ${lastReconcile.startedAt.toISOString()} (${lastReconcile.status}).` : "Reconciliação ainda não executada.",
      ],
      action: "Reprocessar agora",
    },
    {
      key: "whatsapp",
      title: "WhatsApp",
      status: "Envio automático desligado",
      tone: "muted",
      lines: [
        "Aguardando homologação da integração oficial. Eventos continuam gravados no outbox.",
        `${totalEvents} eventos gravados · 0 enviados automaticamente.`,
      ],
      action: null,
    },
    {
      key: "fiscal",
      title: "Fiscal",
      status: fiscalApproved ? "Parecer D1 habilitado" : "Sem parecer registrado (D1)",
      tone: fiscalApproved ? "success" : "warning",
      lines: [
        fiscalApproved
          ? "Resgate tipado habilitado conforme ADR-0027."
          : "Sem parecer contábil/fiscal (D1), o resgate real permanece bloqueado e somente o acúmulo funciona.",
      ],
      action: null,
    },
    {
      key: "pdvs",
      title: "PDVs",
      status: "Acúmulo em todos os PDVs",
      tone: "info",
      lines: [
        "Venda com cliente membro identificado acumula no servidor em qualquer PDV.",
        "Painel do Clube no caixa (consulta e uso de cashback): somente no PDV Assistência.",
      ],
      action: null,
    },
    {
      key: "portal",
      title: "Portal do cliente",
      status: activePortalSessions > 0 ? `${activePortalSessions} sessões ativas` : "Pronto (gate auth/proxy)",
      tone: "info",
      lines: [
        `${activePortalSessions} sessões ativas · ativação presencial com token de uso único (hash SHA-256).`,
      ],
      action: "Revogar sessões de um membro",
    },
    {
      key: "eventos",
      title: "Eventos de fidelidade",
      status: "Gravando",
      tone: "info",
      lines: [eventSummary],
      action: null,
    },
  ]

  return { audit, integrations }
}

export async function queryConfig(db: Db | Tx, storeId: string, now: Date) {
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null

  const [versionRows, campaigns, members] = await Promise.all([
    db.loyaltyRulesVersion.findMany({ where: { storeId, programId: program.id }, orderBy: { number: "asc" } }),
    queryCampaignListOnly(db, storeId, program.id),
    db.loyaltyMember.findMany({ where: { storeId, programId: program.id, status: "ATIVO" }, select: { tierCode: true } }),
  ])

  const derived = deriveVersionStatuses(versionRows, now)
  const versions: LoyaltyRulesVersion[] = derived.map(({ state: _s, ...v }) => v)
  const current = versions.find((v) => v.status === "VIGENTE") ?? null
  const draft = versions.find((v) => v.status === "RASCUNHO") ?? null
  const publishers = await userNamesById(db, versionRows.map((v) => v.publishedById))

  const versionList: (RulesVersionListItemDTO & { summary: string; effectiveTo: string | null })[] = versions
    .slice()
    .reverse()
    .map((v) => {
      const diffCount = current && v.id !== current.id ? rulesDiff(current.rules, v.rules).length : 0
      return {
        id: v.id,
        number: v.number,
        status: v.status,
        effectiveFrom: v.effectiveFrom,
        publishedAt: v.publishedAt,
        checksum: v.checksum,
        publishedByName: v.publishedByUserId ? publishers.get(v.publishedByUserId) ?? null : null,
        summary: v.status === "RASCUNHO" ? `${diffCount} alteração(ões) em rascunho` : `Versão v${v.number}`,
        effectiveTo: null,
      }
    })

  const baseRules = current?.rules ?? draft?.rules ?? null
  const financial = buildFinancialSimulation(current?.rules ?? null, draft?.rules ?? current?.rules ?? null, members, now)

  return {
    versions,
    versionList,
    financial,
    campaigns,
    clubName: resolveClubName(program.name, baseRules),
    programId: program.id,
    programStatus: program.status as LoyaltyProgramStatus,
  }
}

/** Simulação financeira determinística sobre o motor puro (`computeQuote`), sem inventar regras paralelas. */
export function buildFinancialSimulation(
  currentRules: LoyaltyRulesV1 | null,
  draftRules: LoyaltyRulesV1 | null,
  activeMembers: { tierCode: string }[],
  now: Date,
): FinancialSimulationDTO {
  const refRules = draftRules ?? currentRules
  if (!refRules) {
    return {
      baseLabel: "sem versão configurada",
      monthlyCost: { currentCentavos: 0, draftCentavos: 0 },
      costRevenueBp: { current: 0, draft: 0, ceiling: 600 },
      marginCappedSkus: 0,
      newOutstandingCentavos: 0,
      byTier: [],
    }
  }

  const countByTier = new Map<string, number>()
  for (const m of activeMembers) countByTier.set(m.tierCode, (countByTier.get(m.tierCode) ?? 0) + 1)

  const sampleCart = (rules: LoyaltyRulesV1) =>
    rules.categories
      .filter((c) => c.kind === "MERCADORIA")
      .map((c, i) => ({
        lineIndex: i,
        produtoId: `sim-${c.code}`,
        categoryCode: c.code,
        quantity: 1,
        netCentavos: 5_000,
        costCentavos: 2_000,
      }))

  const evalFor = (rules: LoyaltyRulesV1 | null, tierCode: string) => {
    if (!rules || !rules.tiers.some((t) => t.code === tierCode)) return { cashback: 0, capped: 0, rev: 0 }
    const lines = sampleCart(rules)
    const rev = lines.reduce((s, l) => s + l.netCentavos, 0)
    if (lines.length === 0) return { cashback: 0, capped: 0, rev: 0 }
    const q = computeQuote({
      rules,
      rulesVersionId: "sim",
      programStatus: "ATIVO",
      now,
      online: true,
      member: { memberId: "sim", tierCode, status: "ATIVO", staffUserId: null, pointsTodayBefore: 0 },
      actor: { userId: "sim" },
      lines,
      lots: [],
      redeemRequestCentavos: 0,
      payments: null,
    })
    return {
      cashback: q.expectedCashbackCentavos,
      capped: q.lines.filter((l) => l.marginCapped).length,
      rev,
    }
  }

  let totalCur = 0
  let totalDraft = 0
  let totalRev = 0
  let maxCapped = 0

  const byTier = refRules.tiers.map((t) => {
    const members = countByTier.get(t.code) ?? 0
    const weight = Math.max(1, members)
    const c = evalFor(currentRules, t.code)
    const d = evalFor(draftRules ?? currentRules, t.code)
    const cashbackCur = c.cashback * weight
    const cashbackDraft = d.cashback * weight
    totalCur += cashbackCur
    totalDraft += cashbackDraft
    totalRev += d.rev * weight
    maxCapped = Math.max(maxCapped, d.capped)
    return {
      tierCode: t.code,
      tierLabel: t.label,
      membersCurrent: members,
      membersDraft: members,
      cashbackCurrentCentavos: cashbackCur,
      cashbackDraftCentavos: cashbackDraft,
    }
  })

  return {
    baseLabel: activeMembers.length > 0 ? `${activeMembers.length} membros ativos (carrinho de referência por categoria)` : "carrinho de referência por categoria × nível",
    monthlyCost: { currentCentavos: totalCur, draftCentavos: totalDraft },
    costRevenueBp: {
      current: totalRev > 0 ? Math.round((totalCur * 10_000) / totalRev) : 0,
      draft: totalRev > 0 ? Math.round((totalDraft * 10_000) / totalRev) : 0,
      ceiling: 600,
    },
    marginCappedSkus: maxCapped,
    newOutstandingCentavos: Math.max(0, totalDraft - totalCur),
    byTier,
  }
}
