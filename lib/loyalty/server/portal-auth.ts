/**
 * Autenticação e sessão independente REAL do Portal do Cliente (`/clube` · C9 + C1-B).
 *
 * Garantias de segurança (D7):
 * - NUNCA permite acesso à carteira por CPF, telefone ou recibo.
 * - Ativação presencial de uso único (`loyalty_portal_codes`, hash SHA-256, TTL curto, limite de tentativas
 *   persistido FORA de transações com rollback).
 * - PIN de 6 dígitos persistido em `loyalty_portal_credentials` (`scrypt` + sal 16 bytes + `timingSafeEqual`).
 *   Incrementos de tentativas inválidas e bloqueio persistente após 5 falhas são gravados diretamente no
 *   banco raiz ANTES de lançar erro — jamais revertidos por rollback!
 * - Recuperação presencial: emissão + resgate de novo código de balcão desbloqueia PIN e limpa contadores.
 * - WebAuthn Passkeys (`loyalty_portal_passkeys` + `loyalty_portal_challenges`): desafio único no banco,
 *   verificação completa de `challenge`, `origin`, `rpIdHash`, flags `UP`/`UV`, assinatura criptográfica e
 *   monotonicidade de `signCount` (proteção contra replay/clonagem).
 * - Rate limit persistente em `loyalty_portal_rate_limits` (anti-brute-force entre instâncias).
 * - Cookie de sessão `httpOnly` + `SameSite=Lax` + `Secure` (produção) + renovação com rotação de token,
 *   e cookie de dispositivo assinado com HMAC-SHA256 para reautenticação por PIN/Passkey no mesmo aparelho.
 */
import { createHash, createHmac, createPublicKey, randomBytes, randomInt, scryptSync, timingSafeEqual, verify } from "node:crypto"
import { resolveDeploymentIdentity } from "@/lib/deploy/deployment-runtime.mjs"
import { Prisma } from "@/generated/prisma"
import type {
  CampaignParams,
  LedgerLineDTO,
  LoyaltyRulesV1,
  PortalDeviceDTO,
  PortalExtrasDTO,
  PortalHomeDTO,
  PortalReferralItemDTO,
  PortalReferralOfferDTO,
  PortalSession,
  PublicClubRulesDTO,
} from "../contracts"
import {
  LoyaltyError,
  loyaltyRulesV1Schema,
  nextTierPerkTeaser,
  perksForTier,
  tierProgress,
} from "../contracts"
import { isLoyaltyEnabledForStore } from "../flags"
import { activeCampaigns, bodyOf, perkUsage } from "./campaigns"
import { inTx, type Db, type Tx } from "./db"
import { audit } from "./events"
import { currentConsents, setConsent } from "./members"
import { getProgram, versionInEffect } from "./program"
import { tierWindowStats } from "./tiers"
import { memberStatement } from "./wallet"
import { verifyWebAuthnAssertion, verifyWebAuthnRegistration } from "./portal-webauthn"

export const PORTAL_SESSION_COOKIE = "omni_loyalty_portal_session"
export const PORTAL_DEVICE_COOKIE = "omni_loyalty_portal_device"
export const PORTAL_CODE_TTL_MINUTES = 15
export const PORTAL_CODE_MAX_ATTEMPTS = 5
export const PORTAL_SESSION_TTL_DAYS = 30
export const PORTAL_DEVICE_TTL_DAYS = 180
export const PORTAL_PIN_MAX_ATTEMPTS = 5
export const PORTAL_CHALLENGE_TTL_MINUTES = 5
export const PORTAL_RATE_WINDOW_MINUTES = 10
export const PORTAL_RATE_MAX_ATTEMPTS = 15
export const PORTAL_RATE_BLOCK_MINUTES = 15

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const TRIVIAL_PINS = new Set([
  "000000", "111111", "222222", "333333", "444444",
  "555555", "666666", "777777", "888888", "999999",
  "123456", "654321", "012345", "543210",
])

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

export function portalCookieOptions(maxAgeSeconds: number, env: Record<string, string | undefined> = process.env) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.NODE_ENV === "production" || resolveDeploymentIdentity(env).platform !== "vercel" || env.VERCEL_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  }
}

function resolveDeviceSigningSecret(env: Record<string, string | undefined> = process.env): string {
  const s = (env.LOYALTY_PORTAL_DEVICE_SECRET || env.AUTH_SECRET || env.NEXTAUTH_SECRET || "").trim()
  if (s.length >= 16) return s
  if (env.NODE_ENV === "production" || resolveDeploymentIdentity(env).platform !== "vercel" || env.VERCEL_ENV === "production") {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "PORTAL_SECRET_MISSING" })
  }
  return "omni-loyalty-portal-dev-device-secret-do-not-use-in-prod"
}

export type PortalDevicePayload = {
  storeId: string
  programId: string
  memberId: string
  deviceLabel: string
  issuedAt: number
}

/** Assina cookie de vínculo do dispositivo já ativado no balcão (HMAC-SHA256). */
export function signPortalDeviceCookie(
  payload: PortalDevicePayload,
  env: Record<string, string | undefined> = process.env,
): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  const sig = createHmac("sha256", resolveDeviceSigningSecret(env)).update(body).digest("base64url")
  return `${body}.${sig}`
}

/** Projeta apenas campos voltados ao cliente, removendo segredos de negócio (margem, orçamento, overrides, staff). */
export function projectPublicClubRules(rules: LoyaltyRulesV1): PublicClubRulesDTO {
  const {
    marginGuard: _mg,
    budget: _b,
    productOverrides: _po,
    categoryMapping: _cm,
    osEligibility: _os,
    staff: _st,
    quote: _q,
    ...publicRules
  } = rules
  return publicRules
}

export function verifyPortalDeviceCookie(
  raw: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
  now: Date = new Date(),
): PortalDevicePayload | null {
  if (!raw) return null
  const parts = raw.split(".")
  if (parts.length !== 2) return null
  const [body, sig] = parts
  if (!body || !sig) return null
  try {
    const expected = createHmac("sha256", resolveDeviceSigningSecret(env)).update(body).digest("base64url")
    const a = Buffer.from(sig, "utf8")
    const b = Buffer.from(expected, "utf8")
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<PortalDevicePayload>
    if (!parsed.storeId || !parsed.programId || !parsed.memberId) return null
    const issuedAt = typeof parsed.issuedAt === "number" ? parsed.issuedAt : 0
    if (issuedAt <= 0 || now.getTime() - issuedAt > PORTAL_DEVICE_TTL_DAYS * 86_400_000) {
      return null
    }
    return {
      storeId: parsed.storeId,
      programId: parsed.programId,
      memberId: parsed.memberId,
      deviceLabel: parsed.deviceLabel || "Dispositivo",
      issuedAt,
    }
  } catch {
    return null
  }
}

export function extractPortalRateClientKey(req: Request): string {
  const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
  const realIp = req.headers.get("x-real-ip")?.trim()
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
  return sha256Hex(`ip:${vercelIp || realIp || fwd || "local"}`)
}

/**
 * Rate limit persistente e ATÔMICO em `loyalty_portal_rate_limits` (`INSERT ... ON CONFLICT DO UPDATE`).
 * Executa FORA de transações que dão rollback para que o contador jamais seja desfeito em erro ou corrida!
 */
export async function enforcePortalRateLimit(
  db: Db,
  args: {
    scope: string
    clientKey: string
    now: Date
    maxAttempts?: number
    windowMinutes?: number
    blockMinutes?: number
  },
): Promise<void> {
  const maxAttempts = args.maxAttempts ?? PORTAL_RATE_MAX_ATTEMPTS
  const windowMs = (args.windowMinutes ?? PORTAL_RATE_WINDOW_MINUTES) * 60_000
  const blockMs = (args.blockMinutes ?? PORTAL_RATE_BLOCK_MINUTES) * 60_000
  const bucketKey = sha256Hex(`${args.scope}:${args.clientKey}`)
  const windowCutoff = new Date(args.now.getTime() - windowMs)
  const blockUntil = new Date(args.now.getTime() + blockMs)

  const nowUtc = args.now.toISOString().replace("Z", "")
  const cutoffUtc = windowCutoff.toISOString().replace("Z", "")
  const blockUtc = blockUntil.toISOString().replace("Z", "")
  const rowId = `rl_${randomBytes(12).toString("hex")}`
  const rows = await db.$queryRaw<Array<{ attempts: number; blockedUntil: Date | null }>>(Prisma.sql`
    INSERT INTO "loyalty_portal_rate_limits" ("id", "bucketKey", "windowStart", "attempts", "blockedUntil", "updatedAt")
    VALUES (${rowId}, ${bucketKey}, ${nowUtc}::timestamp, 1, NULL, ${nowUtc}::timestamp)
    ON CONFLICT ("bucketKey") DO UPDATE SET
      "windowStart" = CASE
        WHEN "loyalty_portal_rate_limits"."blockedUntil" IS NOT NULL
          AND "loyalty_portal_rate_limits"."blockedUntil" > ${nowUtc}::timestamp
          THEN "loyalty_portal_rate_limits"."windowStart"
        WHEN "loyalty_portal_rate_limits"."windowStart" < ${cutoffUtc}::timestamp
          THEN ${nowUtc}::timestamp
        ELSE "loyalty_portal_rate_limits"."windowStart"
      END,
      "attempts" = CASE
        WHEN "loyalty_portal_rate_limits"."blockedUntil" IS NOT NULL
          AND "loyalty_portal_rate_limits"."blockedUntil" > ${nowUtc}::timestamp
          THEN "loyalty_portal_rate_limits"."attempts" + 1
        WHEN "loyalty_portal_rate_limits"."windowStart" < ${cutoffUtc}::timestamp
          THEN 1
        ELSE "loyalty_portal_rate_limits"."attempts" + 1
      END,
      "blockedUntil" = CASE
        WHEN "loyalty_portal_rate_limits"."blockedUntil" IS NOT NULL
          AND "loyalty_portal_rate_limits"."blockedUntil" > ${nowUtc}::timestamp
          THEN "loyalty_portal_rate_limits"."blockedUntil"
        WHEN "loyalty_portal_rate_limits"."windowStart" < ${cutoffUtc}::timestamp
          THEN NULL
        WHEN "loyalty_portal_rate_limits"."attempts" + 1 > ${maxAttempts}
          THEN ${blockUtc}::timestamp
        ELSE NULL
      END,
      "updatedAt" = ${nowUtc}::timestamp
    RETURNING "attempts", "blockedUntil"
  `)
  const row = rows[0]
  if (row && (row.attempts > maxAttempts || (row.blockedUntil && row.blockedUntil.getTime() > args.now.getTime()))) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "RATE_LIMITED" })
  }
}

/** Hash de PIN de 6 dígitos com scrypt + sal aleatório (16 bytes). Recusa sequências triviais. */
export function hashPortalPin(pin: string): string {
  const clean = pin.trim()
  if (!/^\d{6}$/.test(clean) || TRIVIAL_PINS.has(clean)) {
    throw new LoyaltyError("RULES_INVALID", { reason: "PIN_FORMATO_INVALIDO" })
  }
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

/** Gera desafio criptográfico (32 bytes base64url) para WebAuthn Passkey. */
export function createPasskeyChallenge(now: Date = new Date()): { challenge: string; expiresAt: string } {
  return {
    challenge: randomBytes(32).toString("base64url"),
    expiresAt: new Date(now.getTime() + PORTAL_CHALLENGE_TTL_MINUTES * 60_000).toISOString(),
  }
}

/** Verifica assinatura SPKI direta (mantida para compatibilidade de testes unitários). */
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
 * Também serve como recuperação presencial quando o PIN está bloqueado.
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
 * - Incrementos de tentativas inválidas ocorrem FORA da transação que dá rollback!
 * - Se `pin` (6 dígitos) for enviado, persiste o hash `scrypt` em `loyalty_portal_credentials`.
 * - Recuperação presencial: resgate válido limpa bloqueio anterior de PIN (`pinLockedPermanently=false`).
 */
export async function redeemPortalActivationCode(
  db: Db,
  args: {
    code: string
    deviceLabel?: string | null
    pin?: string | null
    clientKey?: string
    now: Date
    env?: Record<string, string | undefined>
  },
): Promise<{ rawToken: string; deviceCookie: string; pinConfigured: boolean; session: PortalSession }> {
  if (args.clientKey) {
    await enforcePortalRateLimit(db, { scope: "portal:activate", clientKey: args.clientKey, now: args.now })
  }

  // Valida o formato do PIN ANTES de consultar o código (elimina oráculo de existência do código!)
  const pinHash = args.pin ? hashPortalPin(args.pin) : null

  const normalized = normalizeActivationCode(args.code)
  if (normalized.length < 6) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }
  const codeHash = sha256Hex(normalized)

  // Validação prévia fora da transação: falhas gravam `attempts + 1` sem rollback!
  const probe = await db.loyaltyPortalCode.findUnique({
    where: { codeHash },
    include: { member: { select: { id: true, storeId: true, programId: true, status: true } } },
  })
  if (!probe) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }
  if (probe.usedAt !== null || probe.expiresAt.getTime() <= args.now.getTime() || probe.attempts >= PORTAL_CODE_MAX_ATTEMPTS) {
    await db.loyaltyPortalCode.update({
      where: { id: probe.id },
      data: { attempts: { increment: 1 } },
    })
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }
  if (!isLoyaltyEnabledForStore(probe.storeId, args.env)) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  const label = (args.deviceLabel?.trim() || "Navegador").slice(0, 80)

  return inTx(db, async (tx) => {
    const program = await tx.loyaltyProgram.findUnique({
      where: { id: probe.programId },
      select: { id: true, enabled: true, status: true },
    })
    if (!program || !program.enabled || program.status === "ENCERRADO" || probe.member.status !== "ATIVO") {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED")
    }

    const consumed = await tx.loyaltyPortalCode.updateMany({
      where: {
        id: probe.id,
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

    const sess = await tx.loyaltyPortalSession.create({
      data: {
        storeId: probe.storeId,
        programId: probe.programId,
        memberId: probe.memberId,
        tokenHash,
        deviceLabel: label,
        authMethod: "ATIVACAO_BALCAO_COM_CODIGO",
        expiresAt,
        lastSeenAt: args.now,
        createdAt: args.now,
      },
    })

    // Persiste/recupera credencial do portal (PIN scrypt + desbloqueio presencial)
    await tx.loyaltyPortalCredential.upsert({
      where: { memberId: probe.memberId },
      create: {
        storeId: probe.storeId,
        programId: probe.programId,
        memberId: probe.memberId,
        pinHash,
        pinSetAt: pinHash ? args.now : null,
        pinFailedAttempts: 0,
        pinLockedUntil: null,
        pinLockedPermanently: false,
        recoveryRequired: false,
      },
      update: {
        ...(pinHash ? { pinHash, pinSetAt: args.now } : {}),
        pinFailedAttempts: 0,
        pinLockedUntil: null,
        pinLockedPermanently: false,
        recoveryRequired: false,
      },
    })

    await audit(tx, {
      storeId: probe.storeId,
      programId: probe.programId,
      action: "PORTAL_SESSAO_ATIVADA",
      actorUserId: null,
      targetId: sess.id,
      details: {
        memberId: probe.memberId,
        deviceLabel: label,
        pinConfigured: Boolean(pinHash),
      },
    })

    const deviceCookie = signPortalDeviceCookie(
      {
        storeId: probe.storeId,
        programId: probe.programId,
        memberId: probe.memberId,
        deviceLabel: label,
        issuedAt: args.now.getTime(),
      },
      args.env,
    )

    return {
      rawToken,
      deviceCookie,
      pinConfigured: Boolean(pinHash),
      session: {
        sessionId: sess.id,
        memberId: sess.memberId,
        storeId: sess.storeId,
        programId: sess.programId,
        method: "ATIVACAO_BALCAO_COM_CODIGO",
        deviceLabel: label,
        issuedAt: sess.createdAt.toISOString(),
        expiresAt: sess.expiresAt.toISOString(),
        lastSeenAt: sess.lastSeenAt?.toISOString() ?? null,
      },
    }
  })
}

/** Registra ou atualiza o PIN de 6 dígitos em `loyalty_portal_credentials` para sessão autenticada. */
export async function registerPortalPin(
  db: Db,
  args: { storeId: string; programId: string; memberId: string; pin: string; now: Date },
): Promise<{ pinConfigured: true }> {
  const pinHash = hashPortalPin(args.pin)
  await inTx(db, async (tx) => {
    await tx.loyaltyPortalCredential.upsert({
      where: { memberId: args.memberId },
      create: {
        storeId: args.storeId,
        programId: args.programId,
        memberId: args.memberId,
        pinHash,
        pinSetAt: args.now,
        pinFailedAttempts: 0,
        pinLockedUntil: null,
        pinLockedPermanently: false,
        recoveryRequired: false,
      },
      update: {
        pinHash,
        pinSetAt: args.now,
        pinFailedAttempts: 0,
        pinLockedUntil: null,
        pinLockedPermanently: false,
        recoveryRequired: false,
      },
    })
    await audit(tx, {
      storeId: args.storeId,
      programId: args.programId,
      action: "PORTAL_PIN_DEFINIDO",
      actorUserId: null,
      targetId: args.memberId,
      details: { at: args.now.toISOString() },
    })
  })
  return { pinConfigured: true }
}

/**
 * Autentica por PIN de 6 dígitos usando o vínculo criptográfico do dispositivo já ativado.
 * Incremento de tentativas erradas e bloqueio após 5 falhas são gravados FORA de qualquer transação
 * com rollback para garantir persistência imutável do bloqueio.
 */
export async function verifyPortalPinAndCreateSession(
  db: Db,
  args: {
    storeId: string
    programId: string
    memberId: string
    pin: string
    deviceLabel?: string | null
    clientKey?: string
    now: Date
    env?: Record<string, string | undefined>
  },
): Promise<{ rawToken: string; session: PortalSession }> {
  if (args.clientKey) {
    await enforcePortalRateLimit(db, { scope: "portal:pin", clientKey: args.clientKey, now: args.now })
  }
  if (!isLoyaltyEnabledForStore(args.storeId, args.env)) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  const cred = await db.loyaltyPortalCredential.findUnique({
    where: { memberId: args.memberId },
    include: {
      member: { select: { id: true, storeId: true, programId: true, status: true } },
    },
  })
  if (
    !cred ||
    cred.storeId !== args.storeId ||
    cred.programId !== args.programId ||
    cred.member.status !== "ATIVO" ||
    !cred.pinHash
  ) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  const program = await db.loyaltyProgram.findUnique({
    where: { id: args.programId },
    select: { enabled: true, status: true },
  })
  if (!program || !program.enabled || program.status === "ENCERRADO") {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  if (cred.pinLockedPermanently || cred.recoveryRequired || (cred.pinLockedUntil && cred.pinLockedUntil.getTime() > args.now.getTime())) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { locked: true })
  }

  // Rate limit adicional por membro (impede rotação de IP contra o PIN de um membro específico)
  await enforcePortalRateLimit(db, {
    scope: "portal:pin:member",
    clientKey: args.memberId,
    now: args.now,
    maxAttempts: PORTAL_PIN_MAX_ATTEMPTS * 2,
  })

  const valid = verifyPortalPin(args.pin, cred.pinHash)
  if (!valid) {
    // INCREMENTO ATÔMICO EM SQL FORA DE TRANSAÇÃO: elimina corrida entre tentativas concorrentes e nunca sofre rollback!
    const lockUntilUtc = new Date(args.now.getTime() + 365 * 86_400_000).toISOString().replace("Z", "")
    const nowUtc = args.now.toISOString().replace("Z", "")
    const updatedRows = await db.$queryRaw<Array<{ pinFailedAttempts: number; pinLockedPermanently: boolean }>>(Prisma.sql`
      UPDATE "loyalty_portal_credentials"
      SET
        "pinFailedAttempts" = "pinFailedAttempts" + 1,
        "pinLockedPermanently" = ("pinFailedAttempts" + 1 >= ${PORTAL_PIN_MAX_ATTEMPTS}),
        "recoveryRequired" = ("recoveryRequired" OR ("pinFailedAttempts" + 1 >= ${PORTAL_PIN_MAX_ATTEMPTS})),
        "pinLockedUntil" = CASE
          WHEN ("pinFailedAttempts" + 1 >= ${PORTAL_PIN_MAX_ATTEMPTS}) THEN ${lockUntilUtc}::timestamp
          ELSE "pinLockedUntil"
        END,
        "updatedAt" = ${nowUtc}::timestamp
      WHERE "id" = ${cred.id}
      RETURNING "pinFailedAttempts", "pinLockedPermanently"
    `)
    const nextAttempts = updatedRows[0]?.pinFailedAttempts ?? cred.pinFailedAttempts + 1
    const nowLocked = updatedRows[0]?.pinLockedPermanently ?? nextAttempts >= PORTAL_PIN_MAX_ATTEMPTS
    await audit(db, {
      storeId: cred.storeId,
      programId: cred.programId,
      action: nowLocked ? "PORTAL_PIN_BLOQUEADO" : "PORTAL_PIN_FALHA",
      actorUserId: null,
      targetId: cred.memberId,
      details: { attempts: nextAttempts, locked: nowLocked },
    })
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", {
      locked: nowLocked,
      attemptsRemaining: Math.max(0, PORTAL_PIN_MAX_ATTEMPTS - nextAttempts),
    })
  }

  const label = (args.deviceLabel?.trim() || "Navegador").slice(0, 80)
  return inTx(db, async (tx) => {
    await tx.loyaltyPortalCredential.update({
      where: { id: cred.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    })
    const rawToken = randomBytes(32).toString("base64url")
    const tokenHash = sha256Hex(rawToken)
    const expiresAt = new Date(args.now.getTime() + PORTAL_SESSION_TTL_DAYS * 86_400_000)
    const sess = await tx.loyaltyPortalSession.create({
      data: {
        storeId: cred.storeId,
        programId: cred.programId,
        memberId: cred.memberId,
        tokenHash,
        deviceLabel: label,
        authMethod: "PIN",
        expiresAt,
        lastSeenAt: args.now,
        createdAt: args.now,
      },
    })
    await audit(tx, {
      storeId: cred.storeId,
      programId: cred.programId,
      action: "PORTAL_SESSAO_PIN",
      actorUserId: null,
      targetId: sess.id,
      details: { memberId: cred.memberId, deviceLabel: label },
    })
    return {
      rawToken,
      session: {
        sessionId: sess.id,
        memberId: sess.memberId,
        storeId: sess.storeId,
        programId: sess.programId,
        method: "PIN_DISPOSITIVO",
        deviceLabel: label,
        issuedAt: sess.createdAt.toISOString(),
        expiresAt: sess.expiresAt.toISOString(),
        lastSeenAt: sess.lastSeenAt?.toISOString() ?? null,
      },
    }
  })
}

/** Renova sessão ativa com rotação de token e revogação atômica da sessão anterior. */
export async function renewPortalSession(
  db: Db,
  args: { rawToken: string; now: Date; env?: Record<string, string | undefined> },
): Promise<{ rawToken: string; session: PortalSession }> {
  const auth = await authenticatePortalSession(db, { rawToken: args.rawToken, now: args.now, env: args.env })
  if (!auth.ok) throw new LoyaltyError("PORTAL_ACCESS_DENIED")

  return inTx(db, async (tx) => {
    const old = await tx.loyaltyPortalSession.findUnique({ where: { id: auth.ctx.sessionId } })
    if (!old || old.revokedAt !== null) throw new LoyaltyError("PORTAL_ACCESS_DENIED")

    const revoked = await tx.loyaltyPortalSession.updateMany({
      where: { id: old.id, revokedAt: null },
      data: { revokedAt: args.now },
    })
    if (revoked.count !== 1) throw new LoyaltyError("PORTAL_ACCESS_DENIED")

    const rawToken = randomBytes(32).toString("base64url")
    const tokenHash = sha256Hex(rawToken)
    const expiresAt = new Date(args.now.getTime() + PORTAL_SESSION_TTL_DAYS * 86_400_000)

    const next = await tx.loyaltyPortalSession.create({
      data: {
        storeId: old.storeId,
        programId: old.programId,
        memberId: old.memberId,
        tokenHash,
        deviceLabel: old.deviceLabel,
        authMethod: "RENOVACAO",
        rotatedFromId: old.id,
        expiresAt,
        lastSeenAt: args.now,
        createdAt: args.now,
      },
    })
    return {
      rawToken,
      session: {
        sessionId: next.id,
        memberId: next.memberId,
        storeId: next.storeId,
        programId: next.programId,
        method: "ATIVACAO_BALCAO_COM_CODIGO",
        deviceLabel: next.deviceLabel,
        issuedAt: next.createdAt.toISOString(),
        expiresAt: next.expiresAt.toISOString(),
        lastSeenAt: next.lastSeenAt?.toISOString() ?? null,
      },
    }
  })
}

/** Inicia registro de Passkey WebAuthn para sessão já autenticada. */
export async function beginPasskeyRegistration(
  db: Db,
  args: {
    storeId: string
    programId: string
    memberId: string
    rpId: string
    origin: string
    now: Date
  },
) {
  const member = await db.loyaltyMember.findFirst({
    where: { id: args.memberId, storeId: args.storeId, programId: args.programId, status: "ATIVO" },
    include: { cliente: { select: { name: true } }, program: { select: { name: true } } },
  })
  if (!member) throw new LoyaltyError("PORTAL_ACCESS_DENIED")

  const existingPasskeys = await db.loyaltyPortalPasskey.findMany({
    where: { storeId: args.storeId, memberId: args.memberId, revokedAt: null },
    select: { credentialId: true },
  })

  const { challenge, expiresAt } = createPasskeyChallenge(args.now)
  await db.loyaltyPortalChallenge.create({
    data: {
      storeId: args.storeId,
      programId: args.programId,
      memberId: args.memberId,
      purpose: "REGISTER",
      challengeHash: sha256Hex(challenge),
      rpId: args.rpId,
      origin: args.origin,
      expiresAt: new Date(expiresAt),
      createdAt: args.now,
    },
  })

  return {
    challenge,
    expiresAt,
    rp: { id: args.rpId, name: member.program.name },
    user: {
      id: Buffer.from(member.id, "utf8").toString("base64url"),
      name: `membro-${member.referralCode.toLowerCase()}`,
      displayName: member.cliente.name.split(/\s+/)[0] || "Cliente",
    },
    pubKeyCredParams: [
      { type: "public-key" as const, alg: -7 },
      { type: "public-key" as const, alg: -257 },
    ],
    timeout: 60_000,
    attestation: "none" as const,
    authenticatorSelection: {
      residentKey: "preferred" as const,
      userVerification: "required" as const,
    },
    excludeCredentials: existingPasskeys.map((k) => ({ id: k.credentialId, type: "public-key" as const })),
  }
}

/** Finaliza registro de Passkey WebAuthn: consome desafio único, verifica CBOR/COSE/origin/rpId e persiste. */
export async function finishPasskeyRegistration(
  db: Db,
  args: {
    storeId: string
    programId: string
    memberId: string
    challenge: string
    clientDataJSON: string
    attestationObject: string
    credentialId?: string
    deviceLabel?: string | null
    transports?: string[]
    requireUserVerification?: boolean
    now: Date
  },
): Promise<{ passkeyId: string; credentialId: string; deviceLabel: string }> {
  const challengeHash = sha256Hex(args.challenge)
  const ch = await db.loyaltyPortalChallenge.findUnique({ where: { challengeHash } })
  if (
    !ch ||
    ch.consumedAt !== null ||
    ch.expiresAt.getTime() <= args.now.getTime() ||
    ch.purpose !== "REGISTER" ||
    ch.memberId !== args.memberId ||
    ch.storeId !== args.storeId
  ) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "CHALLENGE_INVALIDO" })
  }

  // Consumo atômico de uso único ANTES da verificação criptográfica (anti-replay)
  const consumed = await db.loyaltyPortalChallenge.updateMany({
    where: { id: ch.id, consumedAt: null, expiresAt: { gt: args.now } },
    data: { consumedAt: args.now },
  })
  if (consumed.count !== 1) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "CHALLENGE_USADO" })
  }

  let verified: ReturnType<typeof verifyWebAuthnRegistration>
  try {
    verified = verifyWebAuthnRegistration({
      expectedChallenge: args.challenge,
      expectedOrigin: ch.origin,
      expectedRpId: ch.rpId,
      clientDataJSONBase64Url: args.clientDataJSON,
      attestationObjectBase64Url: args.attestationObject,
      submittedCredentialIdBase64Url: args.credentialId,
      requireUserVerification: args.requireUserVerification ?? true,
    })
  } catch (err) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", {
      reason: err instanceof Error ? err.message : "WEBAUTHN_INVALID",
    })
  }

  const label = (args.deviceLabel?.trim() || "Chave de acesso").slice(0, 80)
  return inTx(db, async (tx) => {
    const pk = await tx.loyaltyPortalPasskey.create({
      data: {
        storeId: args.storeId,
        programId: args.programId,
        memberId: args.memberId,
        credentialId: verified.credentialId,
        publicKeySpki: verified.publicKeySpkiBase64,
        algorithm: verified.algorithm,
        counter: BigInt(verified.counter),
        deviceLabel: label,
        transports: args.transports ?? [],
        createdAt: args.now,
      },
    })
    await audit(tx, {
      storeId: args.storeId,
      programId: args.programId,
      action: "PORTAL_PASSKEY_REGISTRADA",
      actorUserId: null,
      targetId: pk.id,
      details: { memberId: args.memberId, deviceLabel: label, algorithm: verified.algorithm },
    })
    return { passkeyId: pk.id, credentialId: pk.credentialId, deviceLabel: label }
  })
}

/** Inicia autenticação WebAuthn para dispositivo previamente vinculado via cookie HMAC. */
export async function beginPasskeyAuthentication(
  db: Db,
  args: {
    storeId: string
    programId: string
    memberId: string
    rpId: string
    origin: string
    clientKey?: string
    now: Date
    env?: Record<string, string | undefined>
  },
) {
  if (args.clientKey) {
    await enforcePortalRateLimit(db, { scope: "portal:passkey:options", clientKey: args.clientKey, now: args.now })
  }
  await enforcePortalRateLimit(db, { scope: "portal:passkey:member", clientKey: args.memberId, now: args.now })
  if (!isLoyaltyEnabledForStore(args.storeId, args.env)) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }
  const cred = await db.loyaltyPortalCredential.findUnique({
    where: { memberId: args.memberId },
    select: { recoveryRequired: true },
  })
  if (cred?.recoveryRequired) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { locked: true, reason: "RECUPERACAO_NECESSARIA" })
  }
  const passkeys = await db.loyaltyPortalPasskey.findMany({
    where: { storeId: args.storeId, programId: args.programId, memberId: args.memberId, revokedAt: null },
    select: { credentialId: true, transports: true },
  })
  if (passkeys.length === 0) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "SEM_PASSKEY" })
  }
  const { challenge, expiresAt } = createPasskeyChallenge(args.now)
  await db.loyaltyPortalChallenge.create({
    data: {
      storeId: args.storeId,
      programId: args.programId,
      memberId: args.memberId,
      purpose: "AUTHENTICATE",
      challengeHash: sha256Hex(challenge),
      rpId: args.rpId,
      origin: args.origin,
      expiresAt: new Date(expiresAt),
      createdAt: args.now,
    },
  })
  return {
    challenge,
    expiresAt,
    rpId: args.rpId,
    timeout: 60_000,
    userVerification: "required" as const,
    allowCredentials: passkeys.map((k) => ({
      id: k.credentialId,
      type: "public-key" as const,
      transports: Array.isArray(k.transports) ? (k.transports as string[]) : undefined,
    })),
  }
}

/** Finaliza autenticação WebAuthn: verifica desafio único, assinatura, origem, RP ID e signCount anti-replay. */
export async function finishPasskeyAuthentication(
  db: Db,
  args: {
    storeId: string
    programId: string
    memberId: string
    challenge: string
    credentialId: string
    clientDataJSON: string
    authenticatorData: string
    signature: string
    deviceLabel?: string | null
    clientKey?: string
    requireUserVerification?: boolean
    now: Date
    env?: Record<string, string | undefined>
  },
): Promise<{ rawToken: string; session: PortalSession }> {
  if (args.clientKey) {
    await enforcePortalRateLimit(db, { scope: "portal:passkey", clientKey: args.clientKey, now: args.now })
  }
  await enforcePortalRateLimit(db, { scope: "portal:passkey:member", clientKey: args.memberId, now: args.now })
  if (!isLoyaltyEnabledForStore(args.storeId, args.env)) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  const credCheck = await db.loyaltyPortalCredential.findUnique({
    where: { memberId: args.memberId },
    select: { recoveryRequired: true },
  })
  if (credCheck?.recoveryRequired) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { locked: true, reason: "RECUPERACAO_NECESSARIA" })
  }

  const challengeHash = sha256Hex(args.challenge)
  const ch = await db.loyaltyPortalChallenge.findUnique({ where: { challengeHash } })
  if (
    !ch ||
    ch.consumedAt !== null ||
    ch.expiresAt.getTime() <= args.now.getTime() ||
    ch.purpose !== "AUTHENTICATE" ||
    ch.memberId !== args.memberId ||
    ch.programId !== args.programId ||
    ch.storeId !== args.storeId
  ) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  const consumed = await db.loyaltyPortalChallenge.updateMany({
    where: { id: ch.id, consumedAt: null, expiresAt: { gt: args.now } },
    data: { consumedAt: args.now },
  })
  if (consumed.count !== 1) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  const pk = await db.loyaltyPortalPasskey.findUnique({
    where: { credentialId: args.credentialId },
    include: { member: { select: { id: true, storeId: true, programId: true, status: true } } },
  })
  if (
    !pk ||
    pk.revokedAt !== null ||
    pk.storeId !== args.storeId ||
    pk.programId !== args.programId ||
    pk.memberId !== args.memberId ||
    pk.member.status !== "ATIVO"
  ) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  const program = await db.loyaltyProgram.findUnique({
    where: { id: pk.programId },
    select: { enabled: true, status: true },
  })
  if (!program || !program.enabled || program.status === "ENCERRADO") {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  let verified: ReturnType<typeof verifyWebAuthnAssertion>
  try {
    verified = verifyWebAuthnAssertion({
      expectedChallenge: args.challenge,
      expectedOrigin: ch.origin,
      expectedRpId: ch.rpId,
      publicKeySpkiBase64: pk.publicKeySpki,
      previousCounter: Number(pk.counter),
      clientDataJSONBase64Url: args.clientDataJSON,
      authenticatorDataBase64Url: args.authenticatorData,
      signatureBase64Url: args.signature,
      requireUserVerification: args.requireUserVerification ?? true,
    })
  } catch {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED")
  }

  const label = (args.deviceLabel?.trim() || pk.deviceLabel || "Dispositivo").slice(0, 80)
  return inTx(db, async (tx) => {
    await tx.loyaltyPortalPasskey.update({
      where: { id: pk.id },
      data: { counter: BigInt(verified.counter), lastUsedAt: args.now },
    })
    const rawToken = randomBytes(32).toString("base64url")
    const tokenHash = sha256Hex(rawToken)
    const expiresAt = new Date(args.now.getTime() + PORTAL_SESSION_TTL_DAYS * 86_400_000)
    const sess = await tx.loyaltyPortalSession.create({
      data: {
        storeId: pk.storeId,
        programId: pk.programId,
        memberId: pk.memberId,
        tokenHash,
        deviceLabel: label,
        authMethod: "PASSKEY",
        expiresAt,
        lastSeenAt: args.now,
        createdAt: args.now,
      },
    })
    await audit(tx, {
      storeId: pk.storeId,
      programId: pk.programId,
      action: "PORTAL_SESSAO_PASSKEY",
      actorUserId: null,
      targetId: sess.id,
      details: { memberId: pk.memberId, passkeyId: pk.id, counter: verified.counter },
    })
    return {
      rawToken,
      session: {
        sessionId: sess.id,
        memberId: sess.memberId,
        storeId: sess.storeId,
        programId: sess.programId,
        method: "PASSKEY",
        deviceLabel: label,
        issuedAt: sess.createdAt.toISOString(),
        expiresAt: sess.expiresAt.toISOString(),
        lastSeenAt: sess.lastSeenAt?.toISOString() ?? null,
      },
    }
  })
}

export async function listPortalPasskeys(db: Db | Tx, storeId: string, memberId: string) {
  const rows = await db.loyaltyPortalPasskey.findMany({
    where: { storeId, memberId, revokedAt: null },
    orderBy: { createdAt: "desc" },
  })
  return rows.map((r) => ({
    passkeyId: r.id,
    credentialId: r.credentialId,
    deviceLabel: r.deviceLabel,
    createdAt: r.createdAt.toISOString(),
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  }))
}

export async function revokePortalPasskey(
  db: Db | Tx,
  args: { storeId: string; memberId: string; passkeyId: string; now: Date },
): Promise<{ revoked: boolean }> {
  const r = await db.loyaltyPortalPasskey.updateMany({
    where: { id: args.passkeyId, storeId: args.storeId, memberId: args.memberId, revokedAt: null },
    data: { revokedAt: args.now },
  })
  return { revoked: r.count === 1 }
}

export async function getPortalSecuritySummary(db: Db | Tx, storeId: string, memberId: string) {
  const [cred, passkeys] = await Promise.all([
    db.loyaltyPortalCredential.findUnique({ where: { memberId } }),
    listPortalPasskeys(db, storeId, memberId),
  ])
  return {
    pinConfigured: Boolean(cred?.pinHash),
    pinLocked: Boolean(cred?.pinLockedPermanently || cred?.recoveryRequired),
    pinFailedAttempts: cred?.pinFailedAttempts ?? 0,
    passkeys,
  }
}

export type PortalAuthResult =
  | {
      ok: true
      ctx: {
        sessionId: string
        storeId: string
        programId: string
        memberId: string
        deviceLabel: string
        authMethod: string
        issuedAt: string
        expiresAt: string
      }
    }
  | { ok: false; kind: "negado" | "pin-bloqueado" | "carteira-bloqueada" | "indisponivel" }

/**
 * Autentica sessão independente do Portal a partir do token do cookie `httpOnly`.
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
      deviceLabel: row.deviceLabel,
      authMethod: row.authMethod,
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
  return sessions.map((s) => {
    const baseLabel = s.deviceLabel || "Dispositivo ativado"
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

export async function revokeAllPortalSessions(
  db: Db | Tx,
  args: { storeId: string; memberId: string; actorUserId: string | null; reason: string; now: Date },
): Promise<{ revokedCount: number }> {
  return inTx(db, async (tx) => {
    const r = await tx.loyaltyPortalSession.updateMany({
      where: { storeId: args.storeId, memberId: args.memberId, revokedAt: null },
      data: { revokedAt: args.now },
    })
    // Revoga também todas as Passkeys vinculadas e marca `recoveryRequired = true`,
    // impedindo que um aparelho perdido/roubado com `PORTAL_DEVICE_COOKIE` emita nova sessão sem novo código no balcão.
    const pkRevoked = await tx.loyaltyPortalPasskey.updateMany({
      where: { storeId: args.storeId, memberId: args.memberId, revokedAt: null },
      data: { revokedAt: args.now },
    })
    const program = await getProgram(tx, args.storeId)
    if (program) {
      await tx.loyaltyPortalCredential.upsert({
        where: { memberId: args.memberId },
        create: {
          storeId: args.storeId,
          programId: program.id,
          memberId: args.memberId,
          recoveryRequired: true,
        },
        update: {
          recoveryRequired: true,
        },
      })
      await audit(tx, {
        storeId: args.storeId,
        programId: program.id,
        action: "PORTAL_SESSOES_REVOGADAS",
        actorUserId: args.actorUserId,
        targetId: args.memberId,
        reason: args.reason,
        details: { revokedCount: r.count, passkeysRevoked: pkRevoked.count, devicesInvalidated: true },
      })
    }
    return { revokedCount: r.count }
  })
}

/**
 * Monta os DTOs reais do Portal (`PortalHomeDTO` + `PortalExtrasDTO` + regras vigentes + segurança)
 * exclusivamente para o membro autenticado na sessão independente.
 */
export async function queryPortalWallet(
  db: Db | Tx,
  args: { storeId: string; memberId: string; currentSessionId: string | null; now: Date },
): Promise<{
  clubName: string
  home: PortalHomeDTO
  extras: PortalExtrasDTO
  rules: PublicClubRulesDTO
  security: Awaited<ReturnType<typeof getPortalSecuritySummary>>
} | null> {
  const program = await getProgram(db, args.storeId)
  if (!program) return null
  const ver = await versionInEffect(db, program.id, args.now)
  if (!ver) return null
  const rules = loyaltyRulesV1Schema.parse(ver.rules)

  const member = await db.loyaltyMember.findFirst({
    where: { id: args.memberId, storeId: args.storeId, programId: program.id },
    include: { cliente: { select: { name: true } } },
  })
  if (!member) return null

  const [stmt, stats, usage, consents, devices, referrals, security, store] = await Promise.all([
    memberStatement(db, args.storeId, member.id, args.now, { take: 50, timezone: rules.timezone }),
    tierWindowStats(db, member.id, rules, args.now),
    perkUsage(db, member.id, rules, member.tierCode, args.now),
    currentConsents(db, args.storeId, member.id),
    listPortalDevices(db, args.storeId, member.id, args.currentSessionId, args.now),
    db.loyaltyReferral.findMany({
      where: { storeId: args.storeId, referrerMemberId: member.id },
      include: { referee: { include: { cliente: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    getPortalSecuritySummary(db, args.storeId, member.id),
    db.store.findUnique({ where: { id: args.storeId }, select: { name: true } }),
  ])

  const tier = rules.tiers.find((t) => t.code === member.tierCode) ?? rules.tiers[0]
  const tp = tierProgress(rules.tiers, member.tierCode, stats.points, stats.purchaseDays)
  const perks = perksForTier(rules, member.tierCode, "PORTAL", usage)
  const nextTierTeaser = nextTierPerkTeaser(rules, member.tierCode)

  const availLots = stmt.lots
    .filter((l) => l.state === "DISPONIVEL" && l.remainingCentavos > 0)
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
  const pendLots = stmt.lots
    .filter((l) => l.state === "PENDENTE" && l.remainingCentavos > 0)
    .sort((a, b) => a.releaseAt.localeCompare(b.releaseAt))

  const nextExpiry = availLots[0]
    ? { at: availLots[0].expiresAt, centavos: availLots[0].remainingCentavos }
    : null
  const nextRelease = pendLots[0]
    ? { at: pendLots[0].releaseAt, centavos: pendLots[0].remainingCentavos }
    : null

  const regConsent = consents.find((c) => c.kind === "REGULAMENTO")
  const waConsent = consents.find((c) => c.kind === "WHATSAPP_PROMOCIONAL")
  const alertsConsent = consents.find((c) => c.kind === "AVISOS_SALDO")

  const firstName = member.cliente.name.trim().split(/\s+/)[0] || "Cliente"
  const clubName = rules.identity?.clubName?.trim() || program.name

  const ledger: LedgerLineDTO[] = stmt.entries.map((e) => ({
    entryId: e.id,
    at: e.at,
    kind: e.kind as LedgerLineDTO["kind"],
    centavos: e.centavos,
    points: e.points,
    sourceKey: e.sourceKey,
    label: e.reason || e.sourceKey,
    actorName: null,
    reason: e.reason,
  }))

  const monthPrefix = args.now.toISOString().slice(0, 7)
  const referralsThisMonth = referrals.filter((r) => r.createdAt.toISOString().startsWith(monthPrefix)).length

  const portalReferrals: PortalReferralItemDTO[] = referrals.map((r) => {
    const name = r.referee?.cliente.name ?? `Convite ${r.code}`
    const status: PortalReferralItemDTO["status"] =
      r.status === "CONVERTIDA" ? "LIBERADA" : r.status === "COMPRA_PENDENTE" ? "PENDENTE" : "AGUARDANDO"
    const statusText =
      r.status === "CONVERTIDA"
        ? "Recompensa liberada"
        : r.status === "BLOQUEADA_FRAUDE"
          ? "Recusada"
          : r.status === "CANCELADA"
            ? "Cancelada"
            : "Aguardando 1ª compra"
    return {
      name,
      detail: r.convertedAt ? `Convertida em ${r.convertedAt.toISOString().slice(0, 10)}` : `Indicado em ${r.createdAt.toISOString().slice(0, 10)}`,
      status,
      statusText,
    }
  })

  const home: PortalHomeDTO = {
    storeName: store?.name || "Loja",
    memberFirstName: firstName,
    tierLabel: tier.label,
    availableCentavos: stmt.wallet.availableCentavos,
    pendingCentavos: stmt.wallet.pendingCentavos,
    nextExpiry,
    tierProgress: {
      nextTierLabel: tp.next?.label ?? null,
      missingPoints: tp.missingPoints,
      missingPurchaseDays: tp.missingPurchaseDays,
      progressBp: tp.progressBp,
      tierExpiresAt: member.tierExpiresAt?.toISOString() ?? null,
    },
    perks,
    nextTierTeaser,
    referralCode: member.referralCode,
  }

  const indCamps = await activeCampaigns(db, program.id, args.now, "INDICACAO")
  let referralOffer: PortalReferralOfferDTO | null = null
  if (indCamps[0]) {
    const body = bodyOf(indCamps[0])
    const p = body.params as Extract<CampaignParams, { kind: "INDICACAO" }>
    referralOffer = {
      bonusCentavos: p.referrerBonusCentavos,
      refereeDiscountCentavos: p.refereeDiscountCentavos,
      minPurchaseCentavos: 0,
      customerText: body.customerText || "",
    }
  }

  const extras: PortalExtrasDTO = {
    storeId: args.storeId,
    memberFullName: member.cliente.name,
    memberSince: member.enrolledAt.toISOString(),
    points: stats.points,
    nextTierMinPoints: tp.next?.minPoints ?? null,
    nextRelease,
    ledger,
    referrals: portalReferrals,
    referralsThisMonth,
    referralMonthlyCap: 5,
    referralOffer,
    devices,
    preferences: {
      balanceAlerts: Boolean(alertsConsent?.granted),
      balanceAlertsSince: alertsConsent?.granted ? alertsConsent.at.toISOString() : null,
      offers: Boolean(waConsent?.granted),
      supportsBalanceAlertsConsent: true,
    },
    regulamento: {
      version: regConsent?.textVersion ?? program.regulamentoVersion ?? "v1",
      acceptedAt: regConsent?.at.toISOString() ?? member.enrolledAt.toISOString(),
    },
  }

  return { clubName, home, extras, rules: projectPublicClubRules(rules), security }
}

/** Atualiza preferências do titular no portal (WHATSAPP_PROMOCIONAL e AVISOS_SALDO — C1-B). */
export async function updatePortalPreferences(
  db: Db | Tx,
  args: { storeId: string; memberId: string; offers?: boolean; balanceAlerts?: boolean; now: Date },
) {
  const program = await getProgram(db, args.storeId)
  if (!program) throw new LoyaltyError("LOYALTY_DISABLED")
  const textVersion = program.regulamentoVersion || "v1"
  const results: { offers?: boolean; balanceAlerts?: boolean } = {}
  if (typeof args.offers === "boolean") {
    await setConsent(db, {
      storeId: args.storeId,
      memberId: args.memberId,
      kind: "WHATSAPP_PROMOCIONAL",
      granted: args.offers,
      textVersion,
      channel: "PORTAL",
      actorUserId: null,
      now: args.now,
    })
    results.offers = args.offers
  }
  if (typeof args.balanceAlerts === "boolean") {
    await setConsent(db, {
      storeId: args.storeId,
      memberId: args.memberId,
      kind: "AVISOS_SALDO",
      granted: args.balanceAlerts,
      textVersion,
      channel: "PORTAL",
      actorUserId: null,
      now: args.now,
    })
    results.balanceAlerts = args.balanceAlerts
  }
  return results
}

/** Alias retrocompatível. */
export async function updatePortalOfferPreference(
  db: Db | Tx,
  args: { storeId: string; memberId: string; offers: boolean; now: Date },
) {
  return updatePortalPreferences(db, args)
}

/** Dados públicos do Clube (`/clube` e `/clube/regulamento`) sem qualquer PII ou dado de carteira. */
export async function queryPortalPublicProgram(
  db: Db | Tx,
  storeId: string,
  now: Date,
  env?: Record<string, string | undefined>,
): Promise<{
  clubName: string
  storeName: string
  regulamentoVersion: string
  rules: PublicClubRulesDTO
} | null> {
  if (!isLoyaltyEnabledForStore(storeId, env)) return null
  const program = await getProgram(db, storeId)
  if (!program || !program.enabled) return null
  const [ver, store] = await Promise.all([
    versionInEffect(db, program.id, now),
    db.store.findUnique({ where: { id: storeId }, select: { name: true } }),
  ])
  if (!ver) return null
  const rules = loyaltyRulesV1Schema.parse(ver.rules)
  return {
    clubName: rules.identity?.clubName?.trim() || program.name,
    storeName: store?.name || "Loja",
    regulamentoVersion: program.regulamentoVersion || `v${ver.number}`,
    rules: projectPublicClubRules(rules),
  }
}
