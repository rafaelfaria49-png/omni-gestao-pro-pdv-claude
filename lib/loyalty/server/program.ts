/**
 * Programa e versões de regras (GOAL 003 · C2).
 * - Programa só nasce por ação explícita e desligado (`enabled=false`).
 * - Rascunho é editável; publicar exige simulação do MESMO checksum (o banco também exige);
 *   versão publicada é imutável; agendada pode ser cancelada antes de valer.
 * - Situação AGENDADA/VIGENTE/SUPERADA é derivada da data, sem job.
 */
import type { LoyaltyProgramStatus, LoyaltyRulesV1, LoyaltyRulesVersion, RulesVersionStatus } from "../contracts/rules"
import { loyaltyRulesV1Schema, programStatusSchema } from "../contracts/rules"
import { LoyaltyError } from "../contracts/errors"
import { rulesChecksum, versionAt } from "../engine/versions"
import { computeQuote } from "../engine/quote"
import { isLoyaltyEnabledForStore } from "../flags"
import { asJson, inTx, lockProgram, type Db, type Tx } from "./db"
import { audit } from "./events"

export type ProgramRow = {
  id: string
  storeId: string
  name: string
  status: string
  enabled: boolean
  timezone: string
  regulamentoVersion: string | null
}

export async function createProgram(db: Db | Tx, args: { storeId: string; name: string; timezone?: string; regulamentoVersion: string; actorUserId: string }): Promise<ProgramRow> {
  return inTx(db, async (tx) => {
    const existing = await tx.loyaltyProgram.findUnique({ where: { storeId: args.storeId } })
    if (existing) return existing
    const p = await tx.loyaltyProgram.create({
      data: { storeId: args.storeId, name: args.name, timezone: args.timezone ?? "America/Sao_Paulo", regulamentoVersion: args.regulamentoVersion, createdById: args.actorUserId, enabled: false },
    })
    await audit(tx, { storeId: p.storeId, programId: p.id, action: "PROGRAMA_CRIADO", actorUserId: args.actorUserId, targetId: p.id })
    return p
  })
}

export async function getProgram(db: Db | Tx, storeId: string): Promise<ProgramRow | null> {
  return db.loyaltyProgram.findUnique({ where: { storeId } })
}

export async function setProgramState(db: Db | Tx, args: { storeId: string; programId: string; enabled?: boolean; status?: LoyaltyProgramStatus; regulamentoVersion?: string; actorUserId: string; reason: string }): Promise<ProgramRow> {
  if (args.status) programStatusSchema.parse(args.status)
  return inTx(db, async (tx) => {
    await lockProgram(tx, args.storeId, args.programId)
    const p = await tx.loyaltyProgram.update({
      where: { id: args.programId },
      data: { ...(args.enabled !== undefined ? { enabled: args.enabled } : {}), ...(args.status ? { status: args.status } : {}), ...(args.regulamentoVersion ? { regulamentoVersion: args.regulamentoVersion } : {}) },
    })
    await audit(tx, { storeId: args.storeId, programId: args.programId, action: "PROGRAMA_ESTADO", actorUserId: args.actorUserId, reason: args.reason, details: { enabled: args.enabled, status: args.status, regulamentoVersion: args.regulamentoVersion } })
    return p
  })
}

type VersionRow = {
  id: string
  programId: string
  storeId: string
  number: number
  state: string
  rules: unknown
  checksum: string
  simulatedChecksum: string | null
  effectiveFrom: Date | null
  publishedAt: Date | null
  publishedById: string | null
}

export function toContractVersion(v: VersionRow): LoyaltyRulesVersion {
  return {
    id: v.id,
    programId: v.programId,
    number: v.number,
    // Estado bruto; a situação derivada vem de `deriveVersionStatuses`.
    status: v.state === "RASCUNHO" ? "RASCUNHO" : "SUPERADA",
    effectiveFrom: v.effectiveFrom?.toISOString() ?? null,
    publishedAt: v.publishedAt?.toISOString() ?? null,
    publishedByUserId: v.publishedById,
    rules: v.rules as LoyaltyRulesV1,
    checksum: v.checksum,
  }
}

/** Situação de cada versão num instante: AGENDADA (futura), VIGENTE (a que vale), SUPERADA, RASCUNHO. */
export function deriveVersionStatuses(rows: VersionRow[], now: Date): (LoyaltyRulesVersion & { state: string })[] {
  const published = rows.filter((r) => r.state === "PUBLICADA").map(toContractVersion)
  const current = versionAt(published.map((v) => ({ ...v, status: "VIGENTE" as RulesVersionStatus })), now)
  return rows.map((r) => {
    const v = toContractVersion(r)
    let status: RulesVersionStatus = "RASCUNHO"
    if (r.state === "PUBLICADA") status = r.effectiveFrom && r.effectiveFrom.getTime() > now.getTime() ? "AGENDADA" : r.id === current?.id ? "VIGENTE" : "SUPERADA"
    if (r.state === "CANCELADA") status = "SUPERADA"
    return { ...v, status, state: r.state }
  })
}

/** Versão que vale no instante `at` (publicadas, não canceladas). */
export async function versionInEffect(db: Db | Tx, programId: string, at: Date): Promise<LoyaltyRulesVersion | null> {
  const rows = await db.loyaltyRulesVersion.findMany({ where: { programId, state: "PUBLICADA", effectiveFrom: { lte: at } }, orderBy: [{ effectiveFrom: "desc" }, { number: "desc" }], take: 1 })
  return rows[0] ? { ...toContractVersion(rows[0]), status: "VIGENTE" } : null
}

export async function getVersion(db: Db | Tx, programId: string, versionId: string): Promise<LoyaltyRulesVersion> {
  const v = await db.loyaltyRulesVersion.findFirst({ where: { id: versionId, programId } })
  if (!v) throw new LoyaltyError("RULES_INVALID", { reason: "VERSAO_INEXISTENTE", versionId })
  return toContractVersion(v)
}

function parseRulesOrThrow(input: unknown): LoyaltyRulesV1 {
  const r = loyaltyRulesV1Schema.safeParse(input)
  if (!r.success) throw new LoyaltyError("RULES_INVALID", { issues: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) })
  return r.data
}

export async function createDraft(db: Db | Tx, args: { storeId: string; programId: string; rules: unknown; actorUserId: string }) {
  const rules = parseRulesOrThrow(args.rules)
  return inTx(db, async (tx) => {
    await lockProgram(tx, args.storeId, args.programId)
    const last = await tx.loyaltyRulesVersion.findFirst({ where: { programId: args.programId }, orderBy: { number: "desc" }, select: { number: true } })
    return tx.loyaltyRulesVersion.create({
      data: { storeId: args.storeId, programId: args.programId, number: (last?.number ?? 0) + 1, state: "RASCUNHO", rules: asJson(rules), checksum: rulesChecksum(rules), createdById: args.actorUserId },
    })
  })
}

/** Editar rascunho invalida a simulação anterior (precisa simular de novo). */
export async function updateDraft(db: Db | Tx, args: { storeId: string; programId: string; versionId: string; rules: unknown }) {
  const rules = parseRulesOrThrow(args.rules)
  const r = await db.loyaltyRulesVersion.updateMany({
    where: { id: args.versionId, programId: args.programId, storeId: args.storeId, state: "RASCUNHO" },
    data: { rules: asJson(rules), checksum: rulesChecksum(rules), simulatedChecksum: null, simulatedAt: null },
  })
  if (r.count !== 1) throw new LoyaltyError("RULES_INVALID", { reason: "SO_RASCUNHO_EDITAVEL" })
}

/** Carrinhos de referência para a simulação obrigatória (ticket típico por categoria × nível). */
export function referenceScenarios(rules: LoyaltyRulesV1) {
  return rules.categories.map((c, i) => ({ lineIndex: i, produtoId: `sim-${c.code}`, categoryCode: c.code, quantity: 1, netCentavos: 10_000, costCentavos: 4_000 }))
}

export type SimulationSummary = {
  byTier: { tierCode: string; cashbackCentavos: number; points: number; marginCappedLines: number; maxRedeemCentavos: number }[]
  ineligibleCategories: string[]
}

/** Roda o motor com as regras do rascunho em carrinhos de referência e grava o checksum simulado. */
export async function simulateDraft(db: Db | Tx, args: { storeId: string; programId: string; versionId: string; now: Date; actorUserId: string }): Promise<SimulationSummary> {
  return inTx(db, async (tx) => {
    const v = await tx.loyaltyRulesVersion.findFirst({ where: { id: args.versionId, programId: args.programId, storeId: args.storeId, state: "RASCUNHO" } })
    if (!v) throw new LoyaltyError("RULES_INVALID", { reason: "SO_RASCUNHO_SIMULAVEL" })
    const rules = parseRulesOrThrow(v.rules)
    const lines = referenceScenarios(rules)
    const lot = { lotId: "sim", kind: "CASHBACK" as const, remainingCentavos: 1_000_000, releaseAt: new Date(args.now.getTime() - 86_400_000).toISOString(), expiresAt: new Date(args.now.getTime() + 86_400_000 * 30).toISOString() }
    const byTier = rules.tiers.map((t) => {
      const q = computeQuote({ rules, rulesVersionId: v.id, programStatus: "ATIVO", now: args.now, online: true, member: { memberId: "sim", tierCode: t.code, status: "ATIVO", staffUserId: null, pointsTodayBefore: 0 }, actor: { userId: "sim" }, lines, lots: [lot], redeemRequestCentavos: 0, payments: null })
      return { tierCode: t.code, cashbackCentavos: q.expectedCashbackCentavos, points: q.expectedPointsBeforeCap, marginCappedLines: q.lines.filter((l) => l.marginCapped).length, maxRedeemCentavos: q.redeem.maxCentavos }
    })
    const summary: SimulationSummary = { byTier, ineligibleCategories: rules.categories.filter((c) => Object.values(c.ratesBp).every((x) => x === 0)).map((c) => c.code) }
    await tx.loyaltyRulesVersion.update({ where: { id: v.id }, data: { simulatedChecksum: v.checksum, simulatedAt: args.now, simulationSummary: asJson(summary) } })
    await audit(tx, { storeId: args.storeId, programId: args.programId, action: "REGRAS_SIMULADAS", actorUserId: args.actorUserId, targetId: v.id, details: { checksum: v.checksum } })
    return summary
  })
}

/** Publica (imutável). `effectiveFrom` nunca no passado; padrão = agora. */
export async function publishDraft(db: Db | Tx, args: { storeId: string; programId: string; versionId: string; effectiveFrom?: Date; now: Date; actorUserId: string }) {
  return inTx(db, async (tx) => {
    await lockProgram(tx, args.storeId, args.programId)
    const v = await tx.loyaltyRulesVersion.findFirst({ where: { id: args.versionId, programId: args.programId, storeId: args.storeId } })
    if (!v || v.state !== "RASCUNHO") throw new LoyaltyError("RULES_INVALID", { reason: "SO_RASCUNHO_PUBLICAVEL" })
    parseRulesOrThrow(v.rules)
    if (v.simulatedChecksum !== v.checksum) throw new LoyaltyError("RULES_INVALID", { reason: "SIMULACAO_PENDENTE" })
    const effectiveFrom = args.effectiveFrom ?? args.now
    if (effectiveFrom.getTime() < args.now.getTime() - 1_000) throw new LoyaltyError("RULES_INVALID", { reason: "VIGENCIA_RETROATIVA" })
    const clash = await tx.loyaltyRulesVersion.findFirst({ where: { programId: args.programId, state: "PUBLICADA", effectiveFrom } })
    if (clash) throw new LoyaltyError("RULES_INVALID", { reason: "VIGENCIA_DUPLICADA" })
    const published = await tx.loyaltyRulesVersion.update({ where: { id: v.id }, data: { state: "PUBLICADA", effectiveFrom, publishedAt: args.now, publishedById: args.actorUserId } })
    await audit(tx, { storeId: args.storeId, programId: args.programId, action: "PUBLICAR_REGRAS", actorUserId: args.actorUserId, targetId: v.id, details: { number: v.number, checksum: v.checksum, effectiveFrom: effectiveFrom.toISOString() } })
    return published
  })
}

export async function cancelScheduled(db: Db | Tx, args: { storeId: string; programId: string; versionId: string; now: Date; actorUserId: string; reason: string }) {
  return inTx(db, async (tx) => {
    await lockProgram(tx, args.storeId, args.programId)
    const r = await tx.loyaltyRulesVersion.updateMany({ where: { id: args.versionId, programId: args.programId, state: "PUBLICADA", effectiveFrom: { gt: args.now } }, data: { state: "CANCELADA" } })
    if (r.count !== 1) throw new LoyaltyError("RULES_INVALID", { reason: "SO_AGENDADA_CANCELAVEL" })
    await audit(tx, { storeId: args.storeId, programId: args.programId, action: "CANCELAR_VERSAO", actorUserId: args.actorUserId, targetId: args.versionId, reason: args.reason })
  })
}

export type ActiveContext = { program: ProgramRow; version: LoyaltyRulesVersion; rules: LoyaltyRulesV1 }

/**
 * Contexto ATIVO da loja: flag da loja (env) + programa ligado + versão vigente. Qualquer falta =
 * LOYALTY_DISABLED (fail-closed). `env` injetável para teste.
 */
export async function loadActiveContext(db: Db | Tx, storeId: string, now: Date, env: Record<string, string | undefined> = process.env): Promise<ActiveContext> {
  if (!isLoyaltyEnabledForStore(storeId, env)) throw new LoyaltyError("LOYALTY_DISABLED", { reason: "FLAG" })
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) throw new LoyaltyError("LOYALTY_DISABLED", { reason: "PROGRAMA_DESLIGADO" })
  const version = await versionInEffect(db, program.id, now)
  if (!version) throw new LoyaltyError("LOYALTY_DISABLED", { reason: "SEM_VERSAO_VIGENTE" })
  return { program, version, rules: version.rules }
}
