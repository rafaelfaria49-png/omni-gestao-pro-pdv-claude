import { createHash, generateKeyPairSync, sign } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  encodeCbor,
  resolveWebAuthnRp,
  verifyWebAuthnAssertion,
  verifyWebAuthnRegistration,
} from "./portal-webauthn"

function buildSyntheticWebAuthnRegistration(opts: {
  challenge: string
  origin: string
  rpId: string
  credentialIdBytes: Buffer
  flags?: number
  counter?: number
}) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string }
  const coseMap = new Map<number | string, number | Buffer>([
    [1, 2], // kty: EC2
    [3, -7], // alg: ES256
    [-1, 1], // crv: P-256
    [-2, Buffer.from(jwk.x, "base64url")],
    [-3, Buffer.from(jwk.y, "base64url")],
  ])
  const coseBytes = encodeCbor(coseMap)
  const rpIdHash = createHash("sha256").update(opts.rpId, "utf8").digest()
  const flags = Buffer.from([opts.flags ?? 0x45]) // UP | UV | AT
  const counterBuf = Buffer.alloc(4)
  counterBuf.writeUInt32BE(opts.counter ?? 0, 0)
  const aaguid = Buffer.alloc(16, 0)
  const credLen = Buffer.alloc(2)
  credLen.writeUInt16BE(opts.credentialIdBytes.length, 0)
  const authData = Buffer.concat([rpIdHash, flags, counterBuf, aaguid, credLen, opts.credentialIdBytes, coseBytes])

  const attObj = encodeCbor(
    new Map<number | string, unknown>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", authData],
    ]) as Map<number | string, never>,
  )
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: "webauthn.create", challenge: opts.challenge, origin: opts.origin, crossOrigin: false }),
    "utf8",
  ).toString("base64url")

  return {
    privateKey,
    credentialId: opts.credentialIdBytes.toString("base64url"),
    clientDataJSON,
    attestationObject: attObj.toString("base64url"),
  }
}

function buildSyntheticWebAuthnAssertion(opts: {
  privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"]
  challenge: string
  origin: string
  rpId: string
  counter: number
  flags?: number
}) {
  const clientDataRaw = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge: opts.challenge, origin: opts.origin, crossOrigin: false }),
    "utf8",
  )
  const rpIdHash = createHash("sha256").update(opts.rpId, "utf8").digest()
  const flags = Buffer.from([opts.flags ?? 0x05]) // UP | UV
  const counterBuf = Buffer.alloc(4)
  counterBuf.writeUInt32BE(opts.counter, 0)
  const authData = Buffer.concat([rpIdHash, flags, counterBuf])
  const clientDataHash = createHash("sha256").update(clientDataRaw).digest()
  const sig = sign("sha256", Buffer.concat([authData, clientDataHash]), opts.privateKey)
  return {
    clientDataJSONBase64Url: clientDataRaw.toString("base64url"),
    authenticatorDataBase64Url: authData.toString("base64url"),
    signatureBase64Url: sig.toString("base64url"),
  }
}

describe("WebAuthn Passkey L2/L3 verification (CBOR + COSE + replay + origin/rpId)", () => {
  const origin = "https://clube.rafacell.com.br"
  const rpId = "clube.rafacell.com.br"

  it("valida registro EC2 P-256, extrai SPKI e autentica asserção com signCount crescente", () => {
    const regChallenge = "reg-challenge-1234567890abcdef"
    const reg = buildSyntheticWebAuthnRegistration({
      challenge: regChallenge,
      origin,
      rpId,
      credentialIdBytes: Buffer.from("cred-rafacell-001"),
      counter: 1,
    })

    const verifiedReg = verifyWebAuthnRegistration({
      expectedChallenge: regChallenge,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJSONBase64Url: reg.clientDataJSON,
      attestationObjectBase64Url: reg.attestationObject,
      submittedCredentialIdBase64Url: reg.credentialId,
    })
    expect(verifiedReg.credentialId).toBe(reg.credentialId)
    expect(verifiedReg.algorithm).toBe(-7)
    expect(verifiedReg.counter).toBe(1)
    expect(verifiedReg.publicKeySpkiBase64.length).toBeGreaterThan(40)

    const authChallenge = "auth-challenge-abcdef1234567890"
    const assertion = buildSyntheticWebAuthnAssertion({
      privateKey: reg.privateKey,
      challenge: authChallenge,
      origin,
      rpId,
      counter: 2,
    })
    const verifiedAuth = verifyWebAuthnAssertion({
      expectedChallenge: authChallenge,
      expectedOrigin: origin,
      expectedRpId: rpId,
      publicKeySpkiBase64: verifiedReg.publicKeySpkiBase64,
      previousCounter: 1,
      ...assertion,
    })
    expect(verifiedAuth).toEqual({ counter: 2, userVerified: true })

    // Replay com mesmo signCount (2 <= 2) DEVE falhar
    expect(() =>
      verifyWebAuthnAssertion({
        expectedChallenge: authChallenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
        publicKeySpkiBase64: verifiedReg.publicKeySpkiBase64,
        previousCounter: 2,
        ...assertion,
      }),
    ).toThrow("WEBAUTHN_COUNTER_REPLAY")
  })

  it("rejeita origin divergente, rpIdHash divergente, UV ausente e assinatura adulterada", () => {
    const regChallenge = "reg-challenge-sec-test-123456"
    const reg = buildSyntheticWebAuthnRegistration({
      challenge: regChallenge,
      origin,
      rpId,
      credentialIdBytes: Buffer.from("cred-sec-002"),
    })

    // Origin adulterado
    expect(() =>
      verifyWebAuthnRegistration({
        expectedChallenge: regChallenge,
        expectedOrigin: "https://evil.example.com",
        expectedRpId: rpId,
        clientDataJSONBase64Url: reg.clientDataJSON,
        attestationObjectBase64Url: reg.attestationObject,
      }),
    ).toThrow("WEBAUTHN_ORIGIN_MISMATCH")

    // RP ID adulterado
    expect(() =>
      verifyWebAuthnRegistration({
        expectedChallenge: regChallenge,
        expectedOrigin: origin,
        expectedRpId: "other.example.com",
        clientDataJSONBase64Url: reg.clientDataJSON,
        attestationObjectBase64Url: reg.attestationObject,
      }),
    ).toThrow("WEBAUTHN_RPID_MISMATCH")

    const verifiedReg = verifyWebAuthnRegistration({
      expectedChallenge: regChallenge,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJSONBase64Url: reg.clientDataJSON,
      attestationObjectBase64Url: reg.attestationObject,
    })

    // Assinatura adulterada
    const badSig = buildSyntheticWebAuthnAssertion({
      privateKey: reg.privateKey,
      challenge: "auth-c-1",
      origin,
      rpId,
      counter: 1,
    })
    expect(() =>
      verifyWebAuthnAssertion({
        expectedChallenge: "auth-c-1",
        expectedOrigin: origin,
        expectedRpId: rpId,
        publicKeySpkiBase64: verifiedReg.publicKeySpkiBase64,
        previousCounter: 0,
        ...badSig,
        signatureBase64Url: Buffer.from("invalid-signature-bytes").toString("base64url"),
      }),
    ).toThrow("WEBAUTHN_SIGNATURE_INVALID")

    // Flag UV ausente quando exigido
    const noUv = buildSyntheticWebAuthnAssertion({
      privateKey: reg.privateKey,
      challenge: "auth-c-2",
      origin,
      rpId,
      counter: 2,
      flags: 0x01, // só UP, sem UV
    })
    expect(() =>
      verifyWebAuthnAssertion({
        expectedChallenge: "auth-c-2",
        expectedOrigin: origin,
        expectedRpId: rpId,
        publicKeySpkiBase64: verifiedReg.publicKeySpkiBase64,
        previousCounter: 1,
        ...noUv,
      }),
    ).toThrow("WEBAUTHN_USER_NOT_VERIFIED")
  })

  it("self-host usa exclusivamente OMNI_PUBLIC_URL e recusa origem ausente, inválida ou conflito", () => {
    const canonical = "https://app.example.test"
    const req = (origin: string) => new Request("http://127.0.0.1:3000/api/loyalty", {
      headers: { origin, "x-forwarded-host": "spoof.example.test" },
    })
    const env = {
      OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "production", OMNI_PUBLIC_URL: canonical,
      NEXT_PUBLIC_APP_URL: "https://old.example.test",
    }
    expect(resolveWebAuthnRp(req(canonical), env)).toEqual({ rpId: "app.example.test", origin: canonical })
    expect(() => resolveWebAuthnRp(req("https://old.example.test"), env)).toThrow()
    expect(() => resolveWebAuthnRp(req("https://spoof.example.test"), env)).toThrow()
    expect(() => resolveWebAuthnRp(req(canonical), { ...env, OMNI_PUBLIC_URL: "" })).toThrow()
    expect(() => resolveWebAuthnRp(req(canonical), { ...env, VERCEL_ENV: "preview" })).toThrow()
  })

  it("GOAL 004 P0-1: resolveWebAuthnRp rejeita Origin não confiável e nunca aceita spoofing de RP ID", () => {
    const reqSpoof = new Request("https://clube.rafacell.com.br/api/loyalty/portal/passkey/auth/options", {
      headers: {
        host: "clube.rafacell.com.br",
        origin: "https://evil-attacker.example",
      },
    })
    let caught: unknown = null
    try {
      resolveWebAuthnRp(reqSpoof, { NEXT_PUBLIC_APP_URL: "https://clube.rafacell.com.br" })
    } catch (e) {
      caught = e
    }
    expect(caught).toMatchObject({ code: "PORTAL_ACCESS_DENIED" })

    const reqValid = new Request("https://clube.rafacell.com.br/api/loyalty/portal/passkey/auth/options", {
      headers: {
        host: "clube.rafacell.com.br",
        origin: "https://clube.rafacell.com.br",
      },
    })
    const rp = resolveWebAuthnRp(reqValid, { NEXT_PUBLIC_APP_URL: "https://clube.rafacell.com.br" })
    expect(rp.rpId).toBe("clube.rafacell.com.br")
    expect(rp.origin).toBe("https://clube.rafacell.com.br")
  })
})
