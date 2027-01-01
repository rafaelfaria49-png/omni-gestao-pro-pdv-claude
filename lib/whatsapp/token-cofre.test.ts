/** Chave do WhatsApp de cada loja (ADR-0028): cifrada, amarrada ao dono e nunca trocada pela de outra loja. */
import { describe, expect, it } from "vitest"
import { resolveCredentialsFromRow } from "./store-credentials"
import { abrirToken, chaveDoCofre, guardarToken } from "./token-cofre"

const chave = Buffer.alloc(32, 1)
const dono = { storeId: "cliente-sol", phoneNumberId: "111" }
const env = { WHATSAPP_TOKEN_ENCRYPTION_KEY: chave.toString("base64"), WHATSAPP_ACCESS_TOKEN: "da-env" }
const linha = { ...dono, tokenEnvKey: "WHATSAPP_ACCESS_TOKEN_CLIENTE_SOL", tokenCifrado: guardarToken("segredo", dono, chave), tokenExpiraEm: null as Date | null }

describe("cofre da chave do WhatsApp", () => {
  it("abre só com a mesma chave, na mesma loja e no mesmo número", () => {
    const g = guardarToken("segredo", dono, chave)
    expect(g).not.toContain("segredo")
    expect(g).not.toBe(guardarToken("segredo", dono, chave))
    expect(abrirToken(g, dono, chave)).toBe("segredo")
    expect(abrirToken(g, { ...dono, storeId: "cliente-lua" }, chave)).toBeNull()
    expect(abrirToken(g, { ...dono, phoneNumberId: "222" }, chave)).toBeNull()
    expect(abrirToken(g, dono, Buffer.alloc(32, 2))).toBeNull()
  })
  it.each(["", "segredo", "v2.a.b.c", "v1.a.b", "v1.a.b.c.d", "v1.!!.!!.!!"])("texto estranho (%s) não abre nem derruba", (t) => expect(abrirToken(t, dono, chave)).toBeNull())
  it("a chave do servidor precisa ter 32 bytes", () => {
    expect(chaveDoCofre(env)).toEqual(chave)
    expect(chaveDoCofre({})).toBeNull()
    expect(chaveDoCofre({ WHATSAPP_TOKEN_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") })).toBeNull()
  })
})

describe("credencial da loja com a chave guardada", () => {
  it("usa a chave da própria loja antes da env", () => {
    expect(resolveCredentialsFromRow({ ...linha, tokenEnvKey: "WHATSAPP_ACCESS_TOKEN" }, env)).toEqual({ phoneNumberId: "111", accessToken: "segredo" })
  })
  it("vencida, de outra loja ou sem a chave do servidor: não envia com a chave de ninguém", () => {
    expect(resolveCredentialsFromRow({ ...linha, tokenExpiraEm: new Date(Date.now() - 1000) }, env)).toBeNull()
    expect(resolveCredentialsFromRow({ ...linha, storeId: "cliente-lua" }, env)).toBeNull()
    expect(resolveCredentialsFromRow(linha, { WHATSAPP_ACCESS_TOKEN: "da-env" })).toBeNull()
    expect(resolveCredentialsFromRow({ ...linha, tokenExpiraEm: new Date(Date.now() + 60_000) }, env)?.accessToken).toBe("segredo")
  })
})
