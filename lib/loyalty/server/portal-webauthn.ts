/**
 * Verificação WebAuthn L2/L3 pura (sem dependências externas) usando Node `node:crypto` + CBOR RFC 8949.
 *
 * Valida estritamente:
 * - `clientDataJSON`: `type` (`webauthn.create` | `webauthn.get`), `challenge` (timing-safe), `origin`, `crossOrigin !== true`
 * - `authenticatorData`: `rpIdHash === SHA-256(rpId)` (timing-safe), flags `UP` (`0x01`), `UV` (`0x04` quando exigido), `AT` (`0x40` no registro)
 * - Registro: extrai `credentialId` e chave pública COSE (`ES256` alg -7 ou `RS256` alg -257) do `attestationObject`
 *   e converte para DER SPKI via `createPublicKey({ key: jwk, format: "jwk" })` — nunca confia em SPKI arbitrário do cliente.
 * - Autenticação: verifica assinatura criptográfica sobre `authenticatorData || SHA-256(clientDataJSON)` e
 *   monotonicidade de `signCount` (proteção contra replay/clonagem).
 */
import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto"
import { normalizePublicOrigin, resolveDeploymentIdentity } from "@/lib/deploy/deployment-runtime.mjs"
import { LoyaltyError } from "../contracts/errors"

export type CborValue =
  | number
  | string
  | Buffer
  | boolean
  | null
  | CborValue[]
  | Map<number | string, CborValue>

function readUInt(buf: Buffer, offset: number, additional: number): { value: number; next: number } {
  if (additional < 24) return { value: additional, next: offset }
  if (additional === 24) {
    if (offset + 1 > buf.length) throw new Error("CBOR_TRUNCATED")
    return { value: buf.readUInt8(offset), next: offset + 1 }
  }
  if (additional === 25) {
    if (offset + 2 > buf.length) throw new Error("CBOR_TRUNCATED")
    return { value: buf.readUInt16BE(offset), next: offset + 2 }
  }
  if (additional === 26) {
    if (offset + 4 > buf.length) throw new Error("CBOR_TRUNCATED")
    return { value: buf.readUInt32BE(offset), next: offset + 4 }
  }
  throw new Error("CBOR_UNSUPPORTED_INT")
}

function decodeCborAt(buf: Buffer, offset: number, depth = 0): { value: CborValue; next: number } {
  if (depth > 8 || offset >= buf.length) throw new Error("CBOR_INVALID")
  const initial = buf.readUInt8(offset)
  const major = initial >> 5
  const additional = initial & 0x1f
  const pos = offset + 1

  if (major === 0) {
    return readUInt(buf, pos, additional)
  }
  if (major === 1) {
    const r = readUInt(buf, pos, additional)
    return { value: -1 - r.value, next: r.next }
  }
  if (major === 2) {
    const r = readUInt(buf, pos, additional)
    const end = r.next + r.value
    if (end > buf.length) throw new Error("CBOR_TRUNCATED")
    return { value: Buffer.from(buf.subarray(r.next, end)), next: end }
  }
  if (major === 3) {
    const r = readUInt(buf, pos, additional)
    const end = r.next + r.value
    if (end > buf.length) throw new Error("CBOR_TRUNCATED")
    return { value: buf.subarray(r.next, end).toString("utf8"), next: end }
  }
  if (major === 4) {
    const r = readUInt(buf, pos, additional)
    const arr: CborValue[] = []
    let cur = r.next
    for (let i = 0; i < r.value; i++) {
      const item = decodeCborAt(buf, cur, depth + 1)
      arr.push(item.value)
      cur = item.next
    }
    return { value: arr, next: cur }
  }
  if (major === 5) {
    const r = readUInt(buf, pos, additional)
    const map = new Map<number | string, CborValue>()
    let cur = r.next
    for (let i = 0; i < r.value; i++) {
      const k = decodeCborAt(buf, cur, depth + 1)
      const v = decodeCborAt(buf, k.next, depth + 1)
      if (typeof k.value !== "number" && typeof k.value !== "string") throw new Error("CBOR_MAP_KEY")
      map.set(k.value, v.value)
      cur = v.next
    }
    return { value: map, next: cur }
  }
  if (major === 7) {
    if (additional === 20) return { value: false, next: pos }
    if (additional === 21) return { value: true, next: pos }
    if (additional === 22 || additional === 23) return { value: null, next: pos }
  }
  throw new Error("CBOR_UNSUPPORTED_TYPE")
}

export function decodeCbor(buf: Buffer): { value: CborValue; bytesRead: number } {
  const res = decodeCborAt(buf, 0, 0)
  return { value: res.value, bytesRead: res.next }
}

/** Codificador CBOR mínimo (usado nos testes de registro WebAuthn e validação). */
export function encodeCbor(val: CborValue): Buffer {
  const writeHeader = (major: number, n: number): Buffer => {
    const prefix = major << 5
    if (n < 24) return Buffer.from([prefix | n])
    if (n < 256) return Buffer.from([prefix | 24, n])
    if (n < 65536) {
      const b = Buffer.alloc(3)
      b[0] = prefix | 25
      b.writeUInt16BE(n, 1)
      return b
    }
    const b = Buffer.alloc(5)
    b[0] = prefix | 26
    b.writeUInt32BE(n, 1)
    return b
  }
  if (typeof val === "number") {
    return val >= 0 ? writeHeader(0, val) : writeHeader(1, -1 - val)
  }
  if (Buffer.isBuffer(val)) {
    return Buffer.concat([writeHeader(2, val.length), val])
  }
  if (typeof val === "string") {
    const s = Buffer.from(val, "utf8")
    return Buffer.concat([writeHeader(3, s.length), s])
  }
  if (Array.isArray(val)) {
    return Buffer.concat([writeHeader(4, val.length), ...val.map(encodeCbor)])
  }
  if (val instanceof Map) {
    const parts: Buffer[] = [writeHeader(5, val.size)]
    for (const [k, v] of val.entries()) {
      parts.push(encodeCbor(k), encodeCbor(v))
    }
    return Buffer.concat(parts)
  }
  if (val === false) return Buffer.from([0xf4])
  if (val === true) return Buffer.from([0xf5])
  return Buffer.from([0xf6])
}

function safeEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function safeEqualStr(a: string, b: string): boolean {
  return safeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"))
}

function fromBase64Url(input: string): Buffer {
  return Buffer.from(input, "base64url")
}

function parseClientData(
  clientDataJSONBase64Url: string,
  expectedType: "webauthn.create" | "webauthn.get",
  expectedChallenge: string,
  expectedOrigin: string,
): { raw: Buffer } {
  const raw = fromBase64Url(clientDataJSONBase64Url)
  let parsed: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown }
  try {
    parsed = JSON.parse(raw.toString("utf8")) as { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown }
  } catch {
    throw new Error("WEBAUTHN_CLIENT_DATA_INVALID")
  }
  if (parsed.type !== expectedType) throw new Error("WEBAUTHN_TYPE_MISMATCH")
  if (typeof parsed.challenge !== "string" || !safeEqualStr(parsed.challenge, expectedChallenge)) {
    throw new Error("WEBAUTHN_CHALLENGE_MISMATCH")
  }
  if (typeof parsed.origin !== "string" || !safeEqualStr(parsed.origin, expectedOrigin)) {
    throw new Error("WEBAUTHN_ORIGIN_MISMATCH")
  }
  if (parsed.crossOrigin === true) {
    throw new Error("WEBAUTHN_CROSS_ORIGIN_FORBIDDEN")
  }
  return { raw }
}

function coseKeyToSpki(coseMap: Map<number | string, CborValue>): { publicKeySpkiBase64: string; algorithm: -7 | -257 } {
  const kty = coseMap.get(1)
  const alg = coseMap.get(3)

  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1)
    const x = coseMap.get(-2)
    const y = coseMap.get(-3)
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) {
      throw new Error("WEBAUTHN_COSE_EC2_INVALID")
    }
    const pub = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: x.toString("base64url"), y: y.toString("base64url") },
      format: "jwk",
    })
    const spki = pub.export({ format: "der", type: "spki" }) as Buffer
    return { publicKeySpkiBase64: spki.toString("base64"), algorithm: -7 }
  }

  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1)
    const e = coseMap.get(-2)
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e) || n.length < 256 || e.length < 1) {
      throw new Error("WEBAUTHN_COSE_RSA_INVALID")
    }
    const pub = createPublicKey({
      key: { kty: "RSA", n: n.toString("base64url"), e: e.toString("base64url") },
      format: "jwk",
    })
    const spki = pub.export({ format: "der", type: "spki" }) as Buffer
    return { publicKeySpkiBase64: spki.toString("base64"), algorithm: -257 }
  }

  throw new Error("WEBAUTHN_UNSUPPORTED_COSE_ALG")
}

export type VerifiedWebAuthnRegistration = {
  credentialId: string
  publicKeySpkiBase64: string
  algorithm: -7 | -257
  counter: number
}

export function verifyWebAuthnRegistration(args: {
  expectedChallenge: string
  expectedOrigin: string
  expectedRpId: string
  clientDataJSONBase64Url: string
  attestationObjectBase64Url: string
  submittedCredentialIdBase64Url?: string
  requireUserVerification?: boolean
}): VerifiedWebAuthnRegistration {
  parseClientData(args.clientDataJSONBase64Url, "webauthn.create", args.expectedChallenge, args.expectedOrigin)

  const attBuf = fromBase64Url(args.attestationObjectBase64Url)
  const { value: attObj } = decodeCbor(attBuf)
  if (!(attObj instanceof Map)) throw new Error("WEBAUTHN_ATTESTATION_INVALID")
  const authData = attObj.get("authData")
  if (!Buffer.isBuffer(authData) || authData.length < 55) throw new Error("WEBAUTHN_AUTHDATA_INVALID")

  const rpIdHash = authData.subarray(0, 32)
  const expectedRpIdHash = createHash("sha256").update(args.expectedRpId, "utf8").digest()
  if (!safeEqual(rpIdHash, expectedRpIdHash)) throw new Error("WEBAUTHN_RPID_MISMATCH")

  const flags = authData.readUInt8(32)
  const userPresent = (flags & 0x01) !== 0
  const userVerified = (flags & 0x04) !== 0
  const attestedCredData = (flags & 0x40) !== 0
  if (!userPresent) throw new Error("WEBAUTHN_USER_NOT_PRESENT")
  if ((args.requireUserVerification ?? true) && !userVerified) throw new Error("WEBAUTHN_USER_NOT_VERIFIED")
  if (!attestedCredData) throw new Error("WEBAUTHN_NO_ATTESTED_CRED_DATA")

  const counter = authData.readUInt32BE(33)
  // Bytes 37..52 = AAGUID (16 bytes); 53..54 = credentialIdLength
  const credIdLen = authData.readUInt16BE(53)
  const credIdEnd = 55 + credIdLen
  if (credIdLen === 0 || credIdEnd >= authData.length) throw new Error("WEBAUTHN_CREDID_INVALID")

  const credentialId = authData.subarray(55, credIdEnd).toString("base64url")
  if (args.submittedCredentialIdBase64Url && !safeEqualStr(credentialId, args.submittedCredentialIdBase64Url)) {
    throw new Error("WEBAUTHN_CREDID_MISMATCH")
  }

  const coseBytes = authData.subarray(credIdEnd)
  const { value: coseKey } = decodeCbor(coseBytes)
  if (!(coseKey instanceof Map)) throw new Error("WEBAUTHN_COSE_KEY_INVALID")

  const { publicKeySpkiBase64, algorithm } = coseKeyToSpki(coseKey)
  return { credentialId, publicKeySpkiBase64, algorithm, counter }
}

export type VerifiedWebAuthnAssertion = {
  counter: number
  userVerified: boolean
}

export function verifyWebAuthnAssertion(args: {
  expectedChallenge: string
  expectedOrigin: string
  expectedRpId: string
  publicKeySpkiBase64: string
  previousCounter: number
  clientDataJSONBase64Url: string
  authenticatorDataBase64Url: string
  signatureBase64Url: string
  requireUserVerification?: boolean
}): VerifiedWebAuthnAssertion {
  const { raw: clientDataRaw } = parseClientData(
    args.clientDataJSONBase64Url,
    "webauthn.get",
    args.expectedChallenge,
    args.expectedOrigin,
  )

  const authData = fromBase64Url(args.authenticatorDataBase64Url)
  if (authData.length < 37) throw new Error("WEBAUTHN_AUTHDATA_INVALID")

  const rpIdHash = authData.subarray(0, 32)
  const expectedRpIdHash = createHash("sha256").update(args.expectedRpId, "utf8").digest()
  if (!safeEqual(rpIdHash, expectedRpIdHash)) throw new Error("WEBAUTHN_RPID_MISMATCH")

  const flags = authData.readUInt8(32)
  const userPresent = (flags & 0x01) !== 0
  const userVerified = (flags & 0x04) !== 0
  if (!userPresent) throw new Error("WEBAUTHN_USER_NOT_PRESENT")
  if ((args.requireUserVerification ?? true) && !userVerified) throw new Error("WEBAUTHN_USER_NOT_VERIFIED")

  const counter = authData.readUInt32BE(33)
  // Proteção contra replay/clonagem conforme WebAuthn §7.2: se qualquer contador > 0, exige incremento estrito.
  if ((args.previousCounter > 0 || counter > 0) && counter <= args.previousCounter) {
    throw new Error("WEBAUTHN_COUNTER_REPLAY")
  }

  const clientDataHash = createHash("sha256").update(clientDataRaw).digest()
  const signedData = Buffer.concat([authData, clientDataHash])
  const signature = fromBase64Url(args.signatureBase64Url)

  const key = createPublicKey({
    key: Buffer.from(args.publicKeySpkiBase64, "base64"),
    format: "der",
    type: "spki",
  })
  const ok = verify("sha256", signedData, key, signature)
  if (!ok) throw new Error("WEBAUTHN_SIGNATURE_INVALID")

  return { counter, userVerified }
}

/**
 * Resolve `(rpId, origin)` estritamente a partir de origens canônicas do servidor.
 * NUNCA aceita um header `Origin` arbitrário fora da allowlist (evita phishing/RP spoofing).
 */
export function resolveWebAuthnRp(req: Request, env: Record<string, string | undefined> = process.env): { rpId: string; origin: string } {
  const deployment = resolveDeploymentIdentity(env)
  if (deployment.platform === "conflict") {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "ORIGEM_INVALIDA" })
  }
  const selfhostOrigin = deployment.platform === "selfhost" ? normalizePublicOrigin(env.OMNI_PUBLIC_URL) : undefined
  if (deployment.platform === "selfhost" && !selfhostOrigin) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "ORIGEM_INVALIDA" })
  }
  const candidates = (selfhostOrigin ? [selfhostOrigin] : [
    env.NEXT_PUBLIC_APP_URL,
    env.NEXTAUTH_URL,
    env.AUTH_URL,
    ...(env.LOYALTY_PORTAL_ALLOWED_ORIGINS?.split(",") ?? []),
    env.VERCEL_URL ? `https://${env.VERCEL_URL}` : undefined,
  ])
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v))

  const allowed = new Map<string, URL>()
  for (const raw of candidates) {
    try {
      const u = new URL(raw)
      if (u.protocol === "https:" || u.protocol === "http:") {
        allowed.set(u.origin, u)
      }
    } catch {
      // ignora URL malformada de ambiente
    }
  }

  // Fallback para req.url somente quando nenhuma URL canônica foi configurada (dev/test local)
  if (allowed.size === 0) {
    try {
      const reqUrl = new URL(req.url)
      if (reqUrl.protocol === "https:" || reqUrl.protocol === "http:") {
        allowed.set(reqUrl.origin, reqUrl)
      }
    } catch {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "ORIGEM_INVALIDA" })
    }
  }

  const headerOrigin = req.headers.get("origin")?.trim()
  if (headerOrigin) {
    let parsedHeader: URL
    try {
      parsedHeader = new URL(headerOrigin)
    } catch {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "ORIGEM_INVALIDA" })
    }
    const matched = allowed.get(parsedHeader.origin)
    if (!matched) {
      throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "ORIGEM_NAO_AUTORIZADA" })
    }
    return { rpId: matched.hostname, origin: matched.origin }
  }

  const primary = allowed.values().next().value
  if (!primary) {
    throw new LoyaltyError("PORTAL_ACCESS_DENIED", { reason: "ORIGEM_INVALIDA" })
  }
  return {
    rpId: primary.hostname,
    origin: primary.origin,
  }
}
