import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  whatsAppPhoneNumber: { findUnique: vi.fn(), upsert: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  logsAuditoria: { findFirst: vi.fn(), create: vi.fn() },
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import { concluirCoexistencia, defaultTokenEnvKey, desligarNumero, readCoexConfig, registrarDesconexaoDaMeta, type GraphFetch } from "@/lib/whatsapp/coexistence-onboarding"
import { resolveCredentialsFromRow } from "@/lib/whatsapp/store-credentials"

const COFRE = Buffer.alloc(32, 7)
const cfg = { cofre: null as Buffer | null, appId: "1474", configId: "cfg", appSecret: "s", tokenEnvKey: "WHATSAPP_ACCESS_TOKEN_LOJA_1", apiVersion: "v21.0" }
const input = { storeId: "loja-1", code: "abc", wabaId: "2212214769353398", phoneNumberId: "1310649018794810", actor: "Admin" }

function graph(numero: Record<string, unknown> | null) {
  const calls: string[] = []
  const f: GraphFetch = async (url, init) => {
    calls.push(`${init?.method ?? "GET"} ${url.replace(/\?.*/, "")}`)
    const res = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body })
    if (url.includes("/oauth/access_token")) return res({ access_token: "TOKEN" })
    if (url.includes("/phone_numbers")) return res({ data: numero ? [numero] : [] })
    return res({ success: true })
  }
  return { f, calls }
}

beforeEach(() => {
  vi.clearAllMocks()
  db.whatsAppPhoneNumber.findUnique.mockResolvedValue(null)
  db.logsAuditoria.findFirst.mockResolvedValue(null)
  db.logsAuditoria.create.mockResolvedValue({})
})

describe("concluirCoexistencia", () => {
  it("vincula o número do app Business, inscreve webhooks e pede as duas sincronizações", async () => {
    const g = graph({ id: input.phoneNumberId, display_phone_number: "+55 14 99856-8812", is_on_biz_app: true, platform_type: "CLOUD_API" })
    const r = await concluirCoexistencia(input, cfg, g.f)
    expect(r.ok).toBe(true)
    expect(db.whatsAppPhoneNumber.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ storeId: "loja-1", tokenEnvKey: "WHATSAPP_ACCESS_TOKEN_LOJA_1", active: true }) }),
    )
    expect(g.calls.filter((c) => c.startsWith("POST"))).toEqual([
      `POST https://graph.facebook.com/v21.0/${input.wabaId}/subscribed_apps`,
      `POST https://graph.facebook.com/v21.0/${input.phoneNumberId}/smb_app_data`,
      `POST https://graph.facebook.com/v21.0/${input.phoneNumberId}/smb_app_data`,
    ])
    expect(g.calls.some((c) => c.includes("/register"))).toBe(false)
  })

  it("recusa número que não está no app Business (número de teste da Meta) sem vincular", async () => {
    const g = graph({ id: input.phoneNumberId, display_phone_number: "+1 555", is_on_biz_app: false })
    const r = await concluirCoexistencia(input, cfg, g.f)
    expect(r).toMatchObject({ ok: false, code: "NAO_E_COEXISTENCE" })
    expect(db.whatsAppPhoneNumber.upsert).not.toHaveBeenCalled()
  })

  it("recusa número de outra loja", async () => {
    db.whatsAppPhoneNumber.findUnique.mockResolvedValue({ storeId: "loja-2" })
    const g = graph({ id: input.phoneNumberId, is_on_biz_app: true })
    const r = await concluirCoexistencia(input, cfg, g.f)
    expect(r).toMatchObject({ ok: false, code: "NUMERO_DE_OUTRA_LOJA" })
    expect(db.whatsAppPhoneNumber.upsert).not.toHaveBeenCalled()
  })

  it("não repete sincronização já solicitada (a Meta só aceita uma vez)", async () => {
    db.logsAuditoria.findFirst.mockResolvedValue({ id: "x" })
    const g = graph({ id: input.phoneNumberId, is_on_biz_app: true })
    const r = await concluirCoexistencia(input, cfg, g.f)
    expect(r.ok).toBe(true)
    expect(g.calls.filter((c) => c.includes("smb_app_data"))).toHaveLength(0)
  })

  it("guarda a chave da loja cifrada; ela só abre na própria loja e número", async () => {
    const g = graph({ id: input.phoneNumberId, is_on_biz_app: true })
    const r = await concluirCoexistencia({ ...input, storeId: "cliente-padaria-sol" }, { ...cfg, cofre: COFRE }, g.f)
    const gravado = db.whatsAppPhoneNumber.upsert.mock.calls[0]![0].create as { storeId: string; phoneNumberId: string; tokenEnvKey: string; tokenCifrado: string }
    expect(gravado.tokenCifrado).toMatch(/^v1\./)
    expect(JSON.stringify([db.whatsAppPhoneNumber.upsert.mock.calls, db.logsAuditoria.create.mock.calls, r])).not.toContain("TOKEN\"")
    const env = { WHATSAPP_TOKEN_ENCRYPTION_KEY: COFRE.toString("base64") }
    expect(resolveCredentialsFromRow(gravado, env)).toEqual({ phoneNumberId: input.phoneNumberId, accessToken: "TOKEN" })
    expect(resolveCredentialsFromRow({ ...gravado, storeId: "cliente-outra" }, env)).toBeNull()
  })

  it("loja de cliente sem a chave do servidor: para antes de falar com a Meta", async () => {
    const g = graph({ id: input.phoneNumberId, is_on_biz_app: true })
    const r = await concluirCoexistencia({ ...input, storeId: "cliente-padaria-sol" }, cfg, g.f)
    expect(r).toMatchObject({ ok: false, code: "COFRE_AUSENTE" })
    expect(g.calls).toHaveLength(0)
    expect(db.whatsAppPhoneNumber.upsert).not.toHaveBeenCalled()
  })

  it("loja de cliente nunca aponta para a chave fixa da loja do dono", () => {
    const env = { META_APP_ID: "1", WHATSAPP_ES_CONFIG_ID: "2", WHATSAPP_APP_SECRET: "3", WHATSAPP_COEX_TOKEN_ENV_KEY: "WHATSAPP_ACCESS_TOKEN" }
    expect(readCoexConfig("loja-1", env)?.tokenEnvKey).toBe("WHATSAPP_ACCESS_TOKEN")
    expect(readCoexConfig("cliente-padaria-sol", env)?.tokenEnvKey).toBe("WHATSAPP_ACCESS_TOKEN_CLIENTE_PADARIA_SOL")
  })

  it("desligar apaga a chave só nesta loja; número que não é dela não muda", async () => {
    db.whatsAppPhoneNumber.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    expect(await desligarNumero({ storeId: "loja-1", phoneNumberId: "9", actor: "A" })).toBe(true)
    expect(db.whatsAppPhoneNumber.updateMany.mock.calls[0]![0]).toEqual({
      where: { storeId: "loja-1", phoneNumberId: "9", active: true }, data: { active: false, tokenCifrado: null, tokenExpiraEm: null },
    })
    expect(await desligarNumero({ storeId: "loja-1", phoneNumberId: "10", actor: "A" })).toBe(false)
    expect(db.logsAuditoria.create).toHaveBeenCalledTimes(1)
  })

  it("quando a Meta avisa que o dono saiu, a chave guardada é apagada", async () => {
    db.whatsAppPhoneNumber.findMany.mockResolvedValueOnce([])
    expect(await registrarDesconexaoDaMeta("77", "PARTNER_REMOVED")).toBe(0)
    expect(db.whatsAppPhoneNumber.updateMany).not.toHaveBeenCalled()
    db.whatsAppPhoneNumber.findMany.mockResolvedValueOnce([{ storeId: "cliente-a", phoneNumberId: "9" }])
    expect(await registrarDesconexaoDaMeta("77", "PARTNER_REMOVED")).toBe(1)
    expect(db.whatsAppPhoneNumber.updateMany).toHaveBeenCalledWith({ where: { wabaId: "77" }, data: { tokenCifrado: null, tokenExpiraEm: null } })
  })

  it("config exige app, config_id e secret; env do token derivada da loja", () => {
    expect(readCoexConfig("loja-1", {})).toBeNull()
    expect(readCoexConfig("loja-1", { META_APP_ID: "1", WHATSAPP_ES_CONFIG_ID: "2", WHATSAPP_APP_SECRET: "3" })?.tokenEnvKey).toBe(
      "WHATSAPP_ACCESS_TOKEN_LOJA_1",
    )
    expect(defaultTokenEnvKey("loja-1")).toBe("WHATSAPP_ACCESS_TOKEN_LOJA_1")
  })
})
