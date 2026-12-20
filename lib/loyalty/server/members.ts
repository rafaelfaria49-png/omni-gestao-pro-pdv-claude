/**
 * Adesão, consentimentos e bloqueio (GOAL 003 · C2).
 * - Adesão só sobre um Cliente EXISTENTE da mesma loja; exige aceite do regulamento vigente;
 *   WhatsApp promocional é consentimento separado e opcional. Idempotente por (programa, cliente).
 * - Consentimentos são append-only e versionados: o último registro de cada tipo vale.
 */
import { randomInt } from "node:crypto"
import type { ConsentKind, EnrollmentChannel, EnrollRequest } from "../contracts/member"
import { enrollRequestSchema } from "../contracts/member"
import { LoyaltyError } from "../contracts/errors"
import type { LoyaltyProgramStatus } from "../contracts/rules"
import { programAllows } from "../engine/guards"
import { inTx, lockMember, type Db, type Tx } from "./db"
import { audit, emitEvent } from "./events"
import { loadActiveContext } from "./program"
import { linkReferralOnEnroll } from "./campaigns"

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

/** Código de indicação público (sem dado pessoal), 8 símbolos sem ambíguos. */
export function newReferralCode(): string {
  let s = ""
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return s
}

export type EnrollArgs = EnrollRequest & { storeId: string; actorUserId: string; staffUserId?: string | null; now: Date; env?: Record<string, string | undefined> }

export async function enrollMember(db: Db | Tx, args: EnrollArgs) {
  const req = enrollRequestSchema.parse(args)
  return inTx(db, async (tx) => {
    const ctx = await loadActiveContext(tx, args.storeId, args.now, args.env)
    if (!programAllows(ctx.program.status as LoyaltyProgramStatus, "ENROLL")) throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { action: "ENROLL" })
    if (!ctx.program.regulamentoVersion || req.acceptedRegulamentoVersion !== ctx.program.regulamentoVersion) throw new LoyaltyError("CONSENT_REQUIRED", { regulamentoVersion: ctx.program.regulamentoVersion })
    const cliente = await tx.cliente.findFirst({ where: { id: req.clienteId, storeId: args.storeId }, select: { id: true } })
    if (!cliente) throw new LoyaltyError("MEMBER_NOT_FOUND", { reason: "CLIENTE_INEXISTENTE_NA_LOJA" })
    // Duas adesões simultâneas do mesmo cliente: a segunda espera e devolve a primeira.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`loyalty-enroll:${ctx.program.id}:${req.clienteId}`}))`
    const existing = await tx.loyaltyMember.findUnique({ where: { programId_clienteId: { programId: ctx.program.id, clienteId: req.clienteId } } })
    if (existing) return { member: existing, created: false }
    if (args.staffUserId && !ctx.rules.staff.allowStaffMembers) throw new LoyaltyError("MEMBER_BLOCKED", { reason: "FUNCIONARIO_NAO_PERMITIDO" })
    const member = await tx.loyaltyMember.create({
      data: { storeId: args.storeId, programId: ctx.program.id, clienteId: req.clienteId, tierCode: ctx.rules.tiers[0].code, tierSince: args.now, enrolledVia: req.channel, enrolledById: args.actorUserId, referralCode: newReferralCode(), staffUserId: args.staffUserId ?? null, enrolledAt: args.now },
    })
    await tx.loyaltyConsent.createMany({
      data: [
        { storeId: args.storeId, programId: ctx.program.id, memberId: member.id, kind: "REGULAMENTO", granted: true, textVersion: req.acceptedRegulamentoVersion, channel: req.channel, actorUserId: args.actorUserId, at: args.now },
        { storeId: args.storeId, programId: ctx.program.id, memberId: member.id, kind: "WHATSAPP_PROMOCIONAL", granted: req.whatsappPromocional, textVersion: req.acceptedRegulamentoVersion, channel: req.channel, actorUserId: args.actorUserId, at: args.now },
      ],
    })
    await tx.loyaltyTierHistory.create({ data: { storeId: args.storeId, programId: ctx.program.id, memberId: member.id, fromTier: null, toTier: member.tierCode, reason: "ADESAO", pointsInWindow: 0, purchaseDays: 0, idempotencyKey: `adesao:${member.id}`, rulesVersionId: ctx.version.id, actorUserId: args.actorUserId, at: args.now } })
    await emitEvent(tx, { storeId: args.storeId, programId: ctx.program.id, memberId: member.id, event: "fidelidade_membro_aderiu", key: member.id, sourceKey: `adesao:${member.id}`, occurredAt: args.now, data: { channel: req.channel, whatsappPromocional: req.whatsappPromocional } })
    let referral: Awaited<ReturnType<typeof linkReferralOnEnroll>> = null
    if (req.referralCode) referral = await linkReferralOnEnroll(tx, { storeId: args.storeId, programId: ctx.program.id, refereeMemberId: member.id, code: req.referralCode, now: args.now })
    return { member, created: true, referral }
  })
}

export async function setConsent(db: Db | Tx, a: { storeId: string; memberId: string; kind: ConsentKind; granted: boolean; textVersion: string; channel: EnrollmentChannel | "PORTAL"; actorUserId: string | null; now: Date }) {
  return inTx(db, async (tx) => {
    const m = await lockMember(tx, a.storeId, a.memberId)
    if (a.kind === "REGULAMENTO" && !a.granted) throw new LoyaltyError("CONSENT_REQUIRED", { reason: "REGULAMENTO_OBRIGATORIO_ENCERRE_A_ADESAO" })
    const c = await tx.loyaltyConsent.create({ data: { storeId: m.storeId, programId: m.programId, memberId: m.id, kind: a.kind, granted: a.granted, textVersion: a.textVersion, channel: a.channel, actorUserId: a.actorUserId, at: a.now } })
    await emitEvent(tx, { storeId: m.storeId, programId: m.programId, memberId: m.id, event: "fidelidade_consentimento_alterado", key: c.id, sourceKey: `consentimento:${m.id}`, occurredAt: a.now, data: { kind: a.kind, granted: a.granted, textVersion: a.textVersion } })
    return c
  })
}

/** Último registro de cada tipo de consentimento (o histórico inteiro fica preservado). */
export async function currentConsents(db: Db | Tx, storeId: string, memberId: string) {
  const rows = await db.loyaltyConsent.findMany({ where: { storeId, memberId }, orderBy: [{ at: "desc" }, { id: "desc" }] })
  const out = new Map<string, (typeof rows)[number]>()
  for (const r of rows) if (!out.has(r.kind)) out.set(r.kind, r)
  return [...out.values()]
}

/** Bloqueio/desbloqueio da carteira: motivo e aprovador diferente de quem pede, auditado. */
export async function setMemberBlocked(db: Db | Tx, a: { storeId: string; memberId: string; blocked: boolean; reason: string; actorUserId: string; approverUserId: string | null; now: Date }) {
  if (!a.approverUserId || a.approverUserId === a.actorUserId || a.reason.trim().length < 5) throw new LoyaltyError("SUPERVISOR_REQUIRED")
  return inTx(db, async (tx) => {
    const m = await lockMember(tx, a.storeId, a.memberId)
    if (m.status === "ENCERRADO") throw new LoyaltyError("MEMBER_BLOCKED", { reason: "ENCERRADO" })
    await tx.loyaltyMember.update({ where: { id: m.id }, data: { status: a.blocked ? "BLOQUEADO" : "ATIVO", blockedReason: a.blocked ? a.reason.trim() : null } })
    await audit(tx, { storeId: m.storeId, programId: m.programId, action: a.blocked ? "BLOQUEAR_CARTEIRA" : "DESBLOQUEAR_CARTEIRA", actorUserId: a.actorUserId, approverUserId: a.approverUserId, targetId: m.id, reason: a.reason.trim() })
  })
}

export async function findMemberByCliente(db: Db | Tx, storeId: string, clienteId: string) {
  return db.loyaltyMember.findFirst({ where: { storeId, clienteId } })
}

/**
 * Encerramento da participação do membro (admin com 2º supervisor + motivo, ou pelo próprio
 * titular no portal). Revoga todas as sessões e passkeys do portal e registra auditoria.
 */
export async function closeMemberParticipation(
  db: Db | Tx,
  a: {
    storeId: string
    memberId: string
    reason: string
    actorUserId: string | null
    approverUserId: string | null
    selfInitiated?: boolean
    now: Date
  },
) {
  const cleanReason = a.reason.trim()
  if (cleanReason.length < 5) throw new LoyaltyError("RULES_INVALID", { reason: "MOTIVO_CURTO" })
  if (!a.selfInitiated && (!a.approverUserId || !a.actorUserId || a.approverUserId === a.actorUserId)) {
    throw new LoyaltyError("SUPERVISOR_REQUIRED")
  }
  return inTx(db, async (tx) => {
    const m = await lockMember(tx, a.storeId, a.memberId)
    if (m.status === "ENCERRADO") return { memberId: m.id, alreadyClosed: true }
    await tx.loyaltyMember.update({
      where: { id: m.id },
      data: { status: "ENCERRADO", blockedReason: cleanReason },
    })
    await tx.loyaltyPortalSession.updateMany({
      where: { storeId: m.storeId, memberId: m.id, revokedAt: null },
      data: { revokedAt: a.now },
    })
    await tx.loyaltyPortalPasskey.updateMany({
      where: { storeId: m.storeId, memberId: m.id, revokedAt: null },
      data: { revokedAt: a.now },
    })
    await audit(tx, {
      storeId: m.storeId,
      programId: m.programId,
      action: "ENCERRAR_PARTICIPACAO",
      actorUserId: a.actorUserId,
      approverUserId: a.approverUserId,
      targetId: m.id,
      reason: cleanReason,
      details: { selfInitiated: Boolean(a.selfInitiated) },
    })
    return { memberId: m.id, alreadyClosed: false }
  })
}

/**
 * Exportação estruturada LGPD dos dados do titular no Clube (sem expor hashes ou segredos internos).
 */
export async function exportMemberPersonalData(
  db: Db | Tx,
  storeId: string,
  memberId: string,
  now: Date,
  actorUserId: string | null = null,
) {
  const member = await db.loyaltyMember.findFirst({
    where: { id: memberId, storeId },
    include: {
      cliente: { select: { id: true, name: true, phone: true, email: true } },
      program: { select: { id: true, name: true, regulamentoVersion: true } },
    },
  })
  if (!member) throw new LoyaltyError("MEMBER_NOT_FOUND")
  await audit(db, {
    storeId,
    programId: member.programId,
    action: "EXPORTAR_DADOS_TITULAR",
    actorUserId,
    targetId: member.id,
    details: { channel: "HUB_LGPD_EXPORT" },
  })
  const [consents, lots, ledger, tierHistory, benefitUses, referralsOut, devices] = await Promise.all([
    db.loyaltyConsent.findMany({ where: { storeId, memberId }, orderBy: { at: "desc" } }),
    db.loyaltyLot.findMany({ where: { storeId, memberId }, orderBy: { createdAt: "desc" } }),
    db.loyaltyLedgerEntry.findMany({ where: { storeId, memberId }, orderBy: { createdAt: "desc" }, take: 500 }),
    db.loyaltyTierHistory.findMany({ where: { storeId, memberId }, orderBy: { at: "desc" } }),
    db.loyaltyBenefitUse.findMany({ where: { storeId, memberId }, orderBy: { at: "desc" } }),
    db.loyaltyReferral.findMany({ where: { storeId, referrerMemberId: memberId }, orderBy: { createdAt: "desc" } }),
    db.loyaltyPortalSession.findMany({
      where: { storeId, memberId },
      select: { id: true, deviceLabel: true, authMethod: true, createdAt: true, lastSeenAt: true, expiresAt: true, revokedAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ])
  return {
    exportedAt: now.toISOString(),
    program: member.program,
    member: {
      memberId: member.id,
      status: member.status,
      tierCode: member.tierCode,
      tierSince: member.tierSince.toISOString(),
      tierExpiresAt: member.tierExpiresAt?.toISOString() ?? null,
      enrolledAt: member.enrolledAt.toISOString(),
      enrolledVia: member.enrolledVia,
      referralCode: member.referralCode,
    },
    titular: {
      name: member.cliente.name,
      phone: member.cliente.phone,
      email: member.cliente.email,
    },
    consents: consents.map((c) => ({
      kind: c.kind,
      granted: c.granted,
      textVersion: c.textVersion,
      channel: c.channel,
      at: c.at.toISOString(),
    })),
    lots: lots.map((l) => ({
      id: l.id,
      kind: l.kind,
      origin: l.origin,
      sourceKey: l.sourceKey,
      amountCentavos: l.amountCentavos,
      remainingCentavos: l.remainingCentavos,
      releaseAt: l.releaseAt.toISOString(),
      expiresAt: l.expiresAt.toISOString(),
      createdAt: l.createdAt.toISOString(),
    })),
    ledger: ledger.map((e) => ({
      id: e.id,
      kind: e.kind,
      centavos: e.centavos,
      points: e.points,
      sourceKey: e.sourceKey,
      reason: e.reason,
      createdAt: e.createdAt.toISOString(),
    })),
    tierHistory: tierHistory.map((t) => ({
      fromTier: t.fromTier,
      toTier: t.toTier,
      reason: t.reason,
      pointsInWindow: t.pointsInWindow,
      at: t.at.toISOString(),
    })),
    benefitUses: benefitUses.map((b) => ({
      kind: b.kind,
      perkCode: b.perkCode,
      centavos: b.centavos,
      sourceKey: b.sourceKey,
      at: b.at.toISOString(),
    })),
    referrals: referralsOut.map((r) => ({
      code: r.code,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      convertedAt: r.convertedAt?.toISOString() ?? null,
    })),
    portalDevices: devices.map((d) => ({
      deviceLabel: d.deviceLabel,
      authMethod: d.authMethod,
      createdAt: d.createdAt.toISOString(),
      lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
      revokedAt: d.revokedAt?.toISOString() ?? null,
    })),
  }
}
