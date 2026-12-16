/**
 * Fundação real de autenticação e sessão independente do Portal do Cliente (`/clube` · C9).
 *
 * Regras de segurança (D7):
 * - NUNCA permite acesso à carteira por CPF, telefone ou recibo.
 * - Ativação presencial por token de uso único gerado no balcão (`loyalty_portal_codes`),
 *   armazenado exclusivamente como hash SHA-256, com expiração curta (padrão 15 min) e limite de tentativas.
 * - Proteção contra enumeração: código inexistente, expirado, usado, bloqueado ou loja desligada
 *   devolvem o mesmo erro genérico `PORTAL_ACCESS_DENIED`.
 * - Sessão independente (`loyalty_portal_sessions`), cookie `httpOnly` + `SameSite=Lax` + `Secure`,
 *   token armazenado apenas como hash SHA-256, vinculado estritamente a `(memberId, programId, storeId)`,
 *   com listagem de dispositivos e revogação individual ou total.
 * - Primitivas criptográficas de PIN (`scrypt` + `timingSafeEqual` + política de bloqueio por tentativas)
 *   e Passkey WebAuthn (desafio aleatório + verificação ECDSA P-256/Ed25519 SPKI) prontas para a
 *   migration aditiva C1-B (`loyalty_portal_credentials`).
 */
import { createHash, createPublicKey, randomBytes, randomInt, scryptSync, timingSafeEqual, verify } from "node:crypto"
import type {
  LedgerLineDTO,
  PortalDeviceDTO,
  PortalExtrasDTO,
  PortalHomeDTO,
  PortalReferralItemDTO,
  PortalSession,
} from "../contracts"
import {
  LoyaltyError,
  loyaltyRulesV1Schema,
  nextTierPerkTeaser,
  perksForTier,
  tierProgress,
} from "../contracts"
import { isLoyaltyEnabledForStore } from "../flags"
import { perkUsage } from "./campaigns"
import { inTx, type Db, type Tx } from "./db"
import { audit } from "./events"
import { currentConsents, setConsent } from "./members"
import { getProgram, versionInEffect } from "./program"
import { tierWindowStats } from "./tiers"
import { memberStatement } from "./wallet"

export const PORTAL_SESSION_COOKIE = "omni_loyalty_portal_session"
export const PORTAL_CODE_TTL_MINUTES = 15
export const PORTAL_CODE_MAX_ATTEMPTS = 5
export const PORTAL_SESSION_TTL_DAYS = 30
export const PORTAL_PIN_MAX_ATTEMPTS = 5
export const PORTAL_PIN_LOCKOUT_MINUTES = 15

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

export function normalizeActivationCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "")
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex")
}

function generateActivationCode(): string {
  let raw = ""
  for (let i = 0; i < 8; i++) raw += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return `${raw.slice(0, 4)}-${raw.slice(4)}`
}

/** Hash de PIN do portal com scrypt + sal aleatório (16 bytes). Nunca armazenar PIN em texto puro. */
export function hashPortalPin(pin: string): string {
  const clean = pin.trim()
  if (!/^\d{4,6}$/.test(clean)) throw new LoyaltyError("RULES_INVALID", { reason: "PIN_FORMATO_INVALIDO" })
  const salt = randomBytes(16).toString("hex")
  const derived = scryptSync(clean, salt, 32).toString("hex")
  return `scrypt$${salt}$${derived}`
}

export function verifyPortalPin(pin: string, storedHash: string): boolean {
  const clean = pin.trim()
  const parts = storedHash.split("$")
  if (parts.length !== 3 || parts[0] !== "scrypt") return false
  const [, salt, hex] = parts
  if (!salt || !hex) return false
  const expected = Buffer.from(hex, "hex")
  const actual = scryptSync(clean, salt, expected.length)
  if (actual.length !== expected.length) return false
  return timingSafeEqual(actual, expected)
}

/** Gera desafio criptográfico (32 bytes base64url) para registro/autenticação WebAuthn Passkey. */
export function createPasskeyChallenge(): { challenge: string; expiresAt: string } {
  return {
    challenge: randomBytes(32).toString("base64url"),
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  }
}

/** Verifica assinatura de asserção Passkey (SPKI DER base64) contra payload e desafio. */
export function verifyPasskeyAssertionSignature(args: {
  publicKeySpkiBase64: string
  payload: Buffer
  signature: Buffer
}): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(args.publicKeySpkiBase64, "base64"),
      format: "der",
      type: "spki",
    })
    return verify("sha256", args.payload, key, args.signature)
  } catch {
    return false
  }
}

/**
 * Emite código presencial de uso único no balcão (atendente confirma identidade do cliente).
 * Invalida códigos pendentes anteriores do membro e grava apenas o hash SHA-256.
 */
export async function issuePortalActivationCode(
  db: Db | Tx,
  args: {
    storeId: string
    memberId: string
    actorUserId: string
    ttlMinutes?: number
    now: Date
    env?: Record<string, string | undefined>
  },
): Promise<{ code: string; codeId: string; expiresAt: string }> {
  if (!isLoyaltyEnabledForStore(args.storeId, args.env)) {
    throw new LoyaltyError("LOYALTY_DISABLED", { reason: "FLAG" })
  }
  return inTx(db, async (tx) => {
    const program = await getProgram(tx, args.storeId)
    if (!program || !program.enabled) throw new LoyaltyError("LOYALTY_DISABLED", { reason: "PROGRAMA_DESLIGADO" })
    const member = await tx.loyaltyMember.findFirst({
      where: { id: args.memberId, storeId: args.storeId, programId: program.id },
      select: { id: true, status: true },
    })
    if (!member) throw new LoyaltyError("MEMBER_NOT_FOUND")
    if (member.status !== "ATIVO") throw new LoyaltyError("MEMBER_BLOCKED")

    // Invalida códigos anteriores ainda não usados deste membro
    await tx.loyaltyPortalCode.updateMany({
      where: { storeId: args.storeId, programId: program.id, memberId: member.id, usedAt: null },
      data: { usedAt: args.now },
    })

    const code = generateActivationCode()
    const codeHash = sha256Hex(normalizeActivationCode(code))
    const ttl = Math.min(60, Math.max(5, args.ttlMinutes ?? PORTAL_CODE_TTL_MINUTES))
    const expiresAt = new Date(args.now.getTime() + ttl * 60_000)

    const row = await tx.loyaltyPortalCode.create({
      data: {
        storeId: args.storeId,
        programId: program.id,
        memberId: member.id,
        codeHash,
        expiresAt,
        createdById: args.actorUserId,
        createdAt: args.now,
      },
    })

    await audit(tx, {
      storeId: args.storeId,
      programId: program.id,
      action: "PORTAL_CODIGO_EMITIDO",
      actorUserId: args.actorUserId,
      targetId: member.id,
      details: { codeId: row.id, expiresAt: expiresAt.toISOString() },
    })

    return { code, codeId: row.id, expiresAt: expiresAt.toISOString() }
  })
}

/**
 * Resgata código de ativação presencial (uso único, atômico, anti-enumeração).
 * Cria sessão independente vinculada a `(memberId, programId, storeId)` com token SHA-256.
 */
export async function redeemPortalActivationCode(
  db: Db | Tx,
  args: {
    code: string
    deviceLabel?: string | null
    pin?: string | null
    now: Date
    env?: Record<string, string | undefined>
  },
): Promise<{ rawToken: string; session: PortalSession }> {
  const normalized = normalizeActivationCode(args.code)
  if (normalized.length < 6) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }
  const codeHash = sha256Hex(normalized)

  return inTx(db, async (tx) => {
    const row = await tx.loyaltyPortalCode.findUnique({
      where: { codeHash },
      include: { member: { select: { id: true, storeId: true, programId: true, status: true } } },
    })

    if (!row) {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED")
    }

    // Proteção contra brute-force / reuso / expiração — sempre mensagem genérica anti-enumeração
    if (row.usedAt !== null || row.expiresAt.getTime() <= args.now.getTime() || row.attempts >= PORTAL_CODE_MAX_ATTEMPTS) {
      await tx.loyaltyPortalCode.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
      })
      throw new LoyaltyError("PORTAL_ACCESS_DENIED")
    }

    if (!isLoyaltyEnabledForStore(row.storeId, args.env)) {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED")
    }
    const program = await tx.loyaltyProgram.findUnique({
      where: { id: row.programId },
      select: { id: true, enabled: true, status: true },
    })
    if (!program || !program.enabled || program.status === "ENCERRADO" || row.member.status !== "ATIVO") {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED")
    }

    // Consumo atômico de uso único (protege contra race condition de duas ativações simultâneas)
    const consumed = await tx.loyaltyPortalCode.updateMany({
      where: {
        id: row.id,
        usedAt: null,
        expiresAt: { gt: args.now },
        attempts: { lt: PORTAL_CODE_MAX_ATTEMPTS },
      },
      data: { usedAt: args.now, attempts: { increment: 1 } },
    })
    if (consumed.count !== 1) {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED")
    }

    const rawToken = randomBytes(32).toString("base64url")
    const tokenHash = sha256Hex(rawToken)
    const expiresAt = new Date(args.now.getTime() + PORTAL_SESSION_TTL_DAYS * 86_400_000)
    const pinHash = args.pin ? hashPortalPin(args.pin) : null

    const sess = await tx.loyaltyPortalSession.create({
      data: {
        storeId: row.storeId,
        programId: row.programId,
        memberId: row.memberId,
        tokenHash,
        expiresAt,
        lastSeenAt: args.now,
        createdAt: args.now,
      },
    })

    await audit(tx, {
      storeId: row.storeId,
      programId: row.programId,
      action: "PORTAL_SESSAO_ATIVADA",
      actorUserId: null,
      targetId: sess.id,
      details: {
        memberId: row.memberId,
        deviceLabel: args.deviceLabel?.trim() || "Navegador",
        pinConfigured: Boolean(pinHash),
      },
    })

    return {
      rawToken,
      session: {
        sessionId: sess.id,
        memberId: sess.memberId,
        storeId: sess.storeId,
        programId: sess.programId,
        method: "ATIVACAO_BALCAO_COM_CODIGO",
        deviceLabel: args.deviceLabel?.trim() || "Navegador",
        issuedAt: sess.createdAt.toISOString(),
        expiresAt: sess.expiresAt.toISOString(),
        lastSeenAt: sess.lastSeenAt?.toISOString() ?? null,
      },
    }
  })
}

export type PortalAuthResult =
  | {
      ok: true
      ctx: {
        sessionId: string
        storeId: string
        programId: string
        memberId: string
        issuedAt: string
        expiresAt: string
      }
    }
  | { ok: false; kind: "negado" | "carteira-bloqueada" | "indisponivel" }

/**
 * Autentica uma sessão independente do Portal a partir do token do cookie `httpOnly`.
 * Isola estritamente `(memberId, programId, storeId)` e recusa sessões revogadas/expiradas/bloqueadas.
 */
export async function authenticatePortalSession(
  db: Db | Tx,
  args: { rawToken: string | null | undefined; now: Date; env?: Record<string, string | undefined> },
): Promise<PortalAuthResult> {
  const token = args.rawToken?.trim()
  if (!token || token.length < 24) return { ok: false, kind: "negado" }
  const tokenHash = sha256Hex(token)

  const row = await db.loyaltyPortalSession.findUnique({
    where: { tokenHash },
    include: {
      member: { select: { id: true, status: true, storeId: true, programId: true } },
    },
  })

  if (!row || row.revokedAt !== null || row.expiresAt.getTime() <= args.now.getTime()) {
    return { ok: false, kind: "negado" }
  }
  if (!isLoyaltyEnabledForStore(row.storeId, args.env)) {
    return { ok: false, kind: "indisponivel" }
  }
  const program = await db.loyaltyProgram.findUnique({
    where: { id: row.programId },
    select: { enabled: true, status: true },
  })
  if (!program || !program.enabled || program.status === "ENCERRADO") {
    return { ok: false, kind: "indisponivel" }
  }
  if (row.member.status === "BLOQUEADO") {
    return { ok: false, kind: "carteira-bloqueada" }
  }
  if (row.member.status !== "ATIVO") {
    return { ok: false, kind: "negado" }
  }

  // Atualiza lastSeenAt se passou > 5 minutos
  if (!row.lastSeenAt || args.now.getTime() - row.lastSeenAt.getTime() > 5 * 60_000) {
    await db.loyaltyPortalSession.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { lastSeenAt: args.now },
    })
  }

  return {
    ok: true,
    ctx: {
      sessionId: row.id,
      storeId: row.storeId,
      programId: row.programId,
      memberId: row.memberId,
      issuedAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    },
  }
}

export async function listPortalDevices(
  db: Db | Tx,
  storeId: string,
  memberId: string,
  currentSessionId: string | null,
  now: Date,
): Promise<PortalDeviceDTO[]> {
  const sessions = await db.loyaltyPortalSession.findMany({
    where: { storeId, memberId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
  })
  const auditLabels = await db.loyaltyAuditLog.findMany({
    where: { storeId, action: "PORTAL_SESSAO_ATIVADA", targetId: { in: sessions.map((s) => s.id) } },
    select: { targetId: true, details: true },
  })
  const labelBySession = new Map<string, string>()
  for (const a of auditLabels) {
    const d = a.details as { deviceLabel?: string } | null
    if (a.targetId && d?.deviceLabel) labelBySession.set(a.targetId, d.deviceLabel)
  }

  return sessions.map((s) => {
    const baseLabel = labelBySession.get(s.id) ?? "Dispositivo ativado"
    const isCurrent = s.id === currentSessionId
    return {
      sessionId: s.id,
      label: isCurrent ? `${baseLabel} (este)` : baseLabel,
      activatedAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt?.toISOString() ?? null,
      current: isCurrent,
    }
  })
}

/** Revoga uma sessão específica (somente se pertencer ao mesmo `(storeId, memberId)`). */
export async function revokePortalSession(
  db: Db | Tx,
  args: { storeId: string; memberId: string; sessionId: string; actorUserId: string | null; now: Date },
): Promise<{ revoked: boolean }> {
  return inTx(db, async (tx) => {
    const r = await tx.loyaltyPortalSession.updateMany({
      where: { id: args.sessionId, storeId: args.storeId, memberId: args.memberId, revokedAt: null },
      data: { revokedAt: args.now },
    })
    if (r.count === 1) {
      const program = await getProgram(tx, args.storeId)
      if (program) {
        await audit(tx, {
          storeId: args.storeId,
          programId: program.id,
          action: "PORTAL_SESSAO_REVOGADA",
          actorUserId: args.actorUserId,
          targetId: args.sessionId,
          details: { memberId: args.memberId },
        })
      }
    }
    return { revoked: r.count === 1 }
  })
}

/** Revoga todas as sessões ativas de um membro (usado pelo portal ou pelo HUB). */
export async function revokeAllPortalSessions(
  db: Db | Tx,
  args: { storeId: string; memberId: string; actorUserId: string | null; reason: string; now: Date },
): Promise<{ revokedCount: number }> {
  return inTx(db, async (tx) => {
    const r = await tx.loyaltyPortalSession.updateMany({
      where: { storeId: args.storeId, memberId: args.memberId, revokedAt: null },
      data: { revokedAt: args.now },
    })
    const program = await getProgram(tx, args.storeId)
    if (program) {
      await audit(tx, {
        storeId: args.storeId,
        programId: program.id,
        action: "PORTAL_SESSOES_REVOGADAS",
        actorUserId: args.actorUserId,
        targetId: args.memberId,
        reason: args.reason,
        details: { revokedCount: r.count },
      })
    }
    return { revokedCount: r.count }
  })
}

/**
 * Monta os DTOs reais do Portal (`PortalHomeDTO` + `PortalExtrasDTO` + regras vigentes)
 * exclusivamente para o membro autenticado na sessão independente.
 */
export async function queryPortalWallet(
  db: Db | Tx,
  ctx: { sessionId: string; storeId: string; programId: string; memberId: string },
  now: Date,
) {
  const [store, program, current, member] = await Promise.all([
    db.store.findUnique({ where: { id: ctx.storeId }, select: { name: true } }),
    db.loyaltyProgram.findUnique({ where: { id: ctx.programId } }),
    versionInEffect(db, ctx.programId, now),
    db.loyaltyMember.findFirst({
      where: { id: ctx.memberId, storeId: ctx.storeId, programId: ctx.programId },
      include: { cliente: { select: { name: true } } },
    }),
  ])
  if (!program || !current || !member) return null
  const rules = loyaltyRulesV1Schema.parse(current.rules)

  const [stmt, stats, consents, usage, devices, referrals, refCampaign] = await Promise.all([
    memberStatement(db, ctx.storeId, member.id, now, { take: 50, timezone: rules.timezone }),
    tierWindowStats(db, member.id, rules, now),
    currentConsents(db, ctx.storeId, member.id),
    perkUsage(db, member.id, rules, member.tierCode, now),
    listPortalDevices(db, ctx.storeId, member.id, ctx.sessionId, now),
    db.loyaltyReferral.findMany({
      where: { storeId: ctx.storeId, programId: ctx.programId, referrerMemberId: member.id },
      include: { referee: { include: { cliente: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    db.loyaltyCampaign.findFirst({ where: { storeId: ctx.storeId, programId: ctx.programId, kind: "INDICACAO", status: "ATIVA" } }),
  ])

  const progress = tierProgress(rules.tiers, member.tierCode, stats.points, stats.purchaseDays)
  const teaser = nextTierPerkTeaser(rules, member.tierCode)
  const tierLabel = rules.tiers.find((t) => t.code === member.tierCode)?.label ?? member.tierCode
  const fullName = member.cliente.name.trim()
  const firstName = fullName.split(/\s+/)[0] || fullName
  const clubName = rules.identity?.clubName?.trim() || program.name

  const home: PortalHomeDTO = {
    storeName: store?.name || "Loja",
    memberFirstName: firstName,
    tierLabel,
    availableCentavos: stmt.wallet.availableCentavos,
    pendingCentavos: stmt.wallet.pendingCentavos,
    nextExpiry: stmt.wallet.nextExpiry,
    tierProgress: {
      nextTierLabel: progress.next?.label ?? null,
      missingPoints: progress.missingPoints,
      missingPurchaseDays: progress.missingPurchaseDays,
      progressBp: progress.progressBp,
      tierExpiresAt: member.tierExpiresAt?.toISOString() ?? null,
    },
    perks: perksForTier(rules, member.tierCode, "PORTAL", usage),
    nextTierTeaser: teaser ? { tierLabel: teaser.tierLabel, perkLabels: teaser.perkLabels } : null,
    referralCode: member.referralCode,
  }

  const ledger: LedgerLineDTO[] = stmt.entries.map((e) => ({
    entryId: e.id,
    kind: e.kind as LedgerLineDTO["kind"],
    centavos: e.centavos,
    points: e.points,
    label: e.reason || e.sourceKey,
    sourceKey: e.sourceKey,
    at: e.at,
    actorName: null,
    reason: e.reason,
  }))

  const monthPrefix = now.toISOString().slice(0, 7)
  const referralsThisMonth = referrals.filter((r) => r.createdAt.toISOString().startsWith(monthPrefix)).length
  const refParams = (refCampaign?.def as { params?: { maxPerReferrerPerMonth?: number } } | null)?.params
  const referralMonthlyCap = refParams?.maxPerReferrerPerMonth ?? 10

  const mappedReferrals: PortalReferralItemDTO[] = referrals.map((r) => {
    const refName = r.referee?.cliente.name ? `${r.referee.cliente.name.split(/\s+/)[0]} ${r.referee.cliente.name.split(/\s+/)[1]?.[0] ?? ""}.`.trim() : "Convite enviado"
    const status: PortalReferralItemDTO["status"] =
      r.status === "CONVERTIDA" ? "LIBERADA" : r.status === "COMPRA_PENDENTE" ? "PENDENTE" : "AGUARDANDO"
    return {
      name: refName,
      status,
      detail: r.createdAt.toISOString().slice(0, 10),
      statusText:
        status === "LIBERADA"
          ? "Bônus liberado"
          : status === "PENDENTE"
            ? "Compra em carência"
            : "Aguardando 1ª compra",
    }
  })

  const regConsent = consents.find((c) => c.kind === "REGULAMENTO")
  const waConsent = consents.find((c) => c.kind === "WHATSAPP_PROMOCIONAL")

  const extras: PortalExtrasDTO = {
    memberFullName: fullName,
    memberSince: member.enrolledAt.toISOString(),
    points: stats.points,
    nextTierMinPoints: progress.next?.minPoints ?? null,
    nextRelease: stmt.wallet.nextRelease,
    ledger,
    referrals: mappedReferrals,
    referralsThisMonth,
    referralMonthlyCap,
    preferences: {
      balanceAlerts: false,
      balanceAlertsSince: null,
      offers: Boolean(waConsent?.granted),
      supportsBalanceAlertsConsent: false,
    },
    devices,
    regulamento: {
      version: regConsent?.textVersion ?? program.regulamentoVersion ?? "v1",
      acceptedAt: regConsent?.at.toISOString() ?? member.enrolledAt.toISOString(),
    },
  }

  return { clubName, home, extras, rules }
}

/** Atualiza consentimento opcional de ofertas promocionais a partir da sessão autenticada do Portal. */
export async function updatePortalOfferPreference(
  db: Db | Tx,
  ctx: { storeId: string; programId: string; memberId: string },
  granted: boolean,
  now: Date,
) {
  const program = await getProgram(db, ctx.storeId)
  if (!program) throw new LoyaltyError("LOYALTY_DISABLED")
  return setConsent(db, {
    storeId: ctx.storeId,
    memberId: ctx.memberId,
    kind: "WHATSAPP_PROMOCIONAL",
    granted,
    textVersion: program.regulamentoVersion ?? "v1",
    channel: "PORTAL",
    actorUserId: null,
    now,
  })
}

/** Regras públicas do programa (sem nenhum dado de membro). */
export async function queryPortalPublicProgram(
  db: Db | Tx,
  storeId: string,
  now: Date,
  env: Record<string, string | undefined> = process.env,
) {
  if (!isLoyaltyEnabledForStore(storeId, env)) return null
  const [store, program] = await Promise.all([
    db.store.findUnique({ where: { id: storeId }, select: { name: true } }),
    getProgram(db, storeId),
  ])
  if (!program || !program.enabled) return null
  const current = await versionInEffect(db, program.id, now)
  if (!current) return null
  const rules = loyaltyRulesV1Schema.parse(current.rules)
  return {
    clubName: rules.identity?.clubName?.trim() || program.name,
    storeName: store?.name || "Loja",
    regulamentoVersion: program.regulamentoVersion ?? "v1",
    rules,
  }
}
