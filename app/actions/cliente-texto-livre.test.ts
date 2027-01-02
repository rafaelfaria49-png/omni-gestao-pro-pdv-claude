import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "next-auth"

const h = vi.hoisted(() => ({
  session: null as Session | null,
  rows: [] as Record<string, unknown>[],
  create: vi.fn(async (_args: unknown) => ({ id: "synthetic-new" })),
  update: vi.fn(async (_args: unknown) => ({ id: "synthetic-existing" })),
  audit: vi.fn(async (_args: unknown) => ({})),
  query: vi.fn(),
}))
vi.mock("@/auth", () => ({ auth: async () => h.session }))
vi.mock("@/lib/auth/session-entitlement", () => ({ getSessionEntitlement: async () => ({ ok: !!h.session }) }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: {
  cliente: {
    findFirst: async ({ where }: { where: { id: string; storeId: string } }) => h.rows.find((r) => r.id === where.id && r.storeId === where.storeId) ?? null,
  },
  $transaction: async (fn: (tx: unknown) => unknown) => fn({
    cliente: {
      findMany: async ({ where }: { where: { storeId: string } }) => { h.query(where); return h.rows.filter((r) => r.storeId === where.storeId) },
      findFirst: async ({ where }: { where: { id: string; storeId: string } }) => h.rows.find((r) => r.id === where.id && r.storeId === where.storeId) ?? null,
      create: h.create, update: h.update,
    }, logsAuditoria: { create: h.audit },
  }),
} }))

import { interpretarClienteTextoLivre, salvarClienteRevisado } from "./cliente-texto-livre"
import { EXTRAS_VAZIOS } from "@/lib/cadastros/client-extras"
import type { ClientEditorValues } from "@/lib/cadastros/natural-text/cliente"
import * as clientText from "@/lib/cadastros/natural-text/cliente"
import { CLIENT_CAPTURE_SOURCE_INVALID_MESSAGE } from "@/lib/cadastros/voice-capture/cliente"
const input = (): ClientEditorValues => ({ nome: "Lia de Teste", telefone: "14999998888", documento: "", email: "", cidade: "Itaí", endereco: "", uf: "", tipo: "PF", tags: "", observacoes: "", active: true })
function session(role = "ADMIN", allowedStoreIds = ["loja-a"]): Session {
  return { user: { id: "actor-canonical", email: "operator@example.invalid", role, storeModules: Object.fromEntries(allowedStoreIds.map(id => [id, ["catalog"]])), storeAccess: "restricted", allowedStoreIds }, expires: "2099-01-01" } as Session
}
function row(overrides: Record<string, unknown> = {}) {
  return { id: "synthetic-existing", storeId: "loja-a", name: "Lia de Teste", phone: "14999998888", email: null, kind: "PF", document: "", documentKey: null, tags: { private: "preserve", address: { zip: "private" } }, city: "", active: true, totalSpent: 42, lastPurchaseAt: null, ...overrides }
}
beforeEach(() => { vi.clearAllMocks(); h.session = session(); h.rows = []; h.create.mockResolvedValue({ id: "synthetic-new" }); vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External transfer forbidden") })) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("Cliente actions with real access gate, identity and ClientWriteService", () => {
  it("interprets without database writes, network, logs or cache", async () => {
    const log = vi.spyOn(console, "log"), error = vi.spyOn(console, "error")
    const r = await interpretarClienteTextoLivre("loja-a", "Novo cliente Lia de Teste, telefone 14999998888, mora em Itaí")
    expect(r.ok).toBe(true)
    expect(h.create).not.toHaveBeenCalled(); expect(h.query).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled(); expect(log).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled()
    log.mockRestore(); error.mockRestore()
  })
  it.each([null, session("UNKNOWN"), session("CONTADOR"), session("VENDEDOR", ["loja-b"])])("rejects unauthorized session/profile/store for both actions", async (s) => {
    h.session = s
    await expect(interpretarClienteTextoLivre("loja-a", "Lia")).rejects.toThrow()
    await expect(salvarClienteRevisado("loja-a", null, input(), true)).rejects.toThrow()
    expect(h.create).not.toHaveBeenCalled(); expect(h.query).not.toHaveBeenCalled()
  })
  it.each([
    "audio", "local", "remote", "whisper", "TEXT", "Text", "Voice", "VOICE", " text", "text ", " voice", "", null,
    true, false, 0, 1, [], ["text"], ["voice"], { enabled: true }, { captureSource: "voice", approved: true },
  ])("direct Action refuses unknown source %j before parsing or any side effect", async (source) => {
    const parser = vi.spyOn(clientText, "interpretarTextoCliente")
    const log = vi.spyOn(console, "log"), error = vi.spyOn(console, "error")
    const result = await interpretarClienteTextoLivre("loja-a", "SYNTHETIC-RAW-CAPTURE-DO-NOT-LOG", source)
    expect(result).toEqual({ ok: false, message: CLIENT_CAPTURE_SOURCE_INVALID_MESSAGE })
    expect(JSON.stringify(result)).not.toContain("SYNTHETIC-RAW-CAPTURE")
    expect(parser).not.toHaveBeenCalled()
    expect(h.query).not.toHaveBeenCalled(); expect(h.create).not.toHaveBeenCalled()
    expect(h.update).not.toHaveBeenCalled(); expect(h.audit).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled()
  })
  it.each([null, session("UNKNOWN"), session("CONTADOR"), session("VENDEDOR", ["loja-b"])])("voice source is no proof of authorization: unauthorized callers are rejected before parsing", async (s) => {
    h.session = s
    const parser = vi.spyOn(clientText, "interpretarTextoCliente")
    await expect(interpretarClienteTextoLivre("loja-a", "Nome: Sintética", "voice")).rejects.toThrow()
    expect(parser).not.toHaveBeenCalled()
    expect(h.query).not.toHaveBeenCalled(); expect(h.create).not.toHaveBeenCalled()
  })
  it("voice transcript uses the same deterministic parser and suggestion as text, without writes, network or logs", async () => {
    const log = vi.spyOn(console, "log"), error = vi.spyOn(console, "error"), info = vi.spyOn(console, "info")
    const text = "Novo cliente Lia de Teste, telefone 14999998888, mora em Itaí"
    const viaVoice = await interpretarClienteTextoLivre("loja-a", text, "voice")
    expect(viaVoice).toEqual(await interpretarClienteTextoLivre("loja-a", text, "text"))
    expect(viaVoice).toMatchObject({ ok: true, sugestao: { source: "local-deterministico" } })
    expect(JSON.stringify(viaVoice)).not.toMatch(/voice|captureSource|transcri/i)
    expect(h.create).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled(); expect(h.audit).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled(); expect(info).not.toHaveBeenCalled()
  })
  it("preserves manual text interpretation with explicit or default text source", async () => {
    expect(await interpretarClienteTextoLivre("loja-a", "Nome: Lia de Teste", "text")).toMatchObject({ ok: true })
    expect(await interpretarClienteTextoLivre("loja-a", "Nome: Lia de Teste")).toMatchObject({ ok: true })
    expect(h.create).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled()
  })
  it("requires explicit confirmation and validates corrected values before writing", async () => {
    expect(await salvarClienteRevisado("loja-a", null, input(), false)).toMatchObject({ ok: false })
    expect(await salvarClienteRevisado("loja-a", null, { ...input(), documento: "11111111111" }, true)).toMatchObject({ ok: false, errors: { documento: expect.any(String) } })
    expect(h.create).not.toHaveBeenCalled()
  })
  it("saves reviewed fields with canonical store, author and documentKey, discarding extra payload", async () => {
    const payload = { ...input(), documento: "52998224725", transcript: "do not persist", captureSource: "voice", audio: "c3ludGhldGlj", storeId: "loja-b", principal: "spoof", totalSpent: 999, tagsRaw: { private: "spoof" } }
    expect(await salvarClienteRevisado("loja-a", null, payload, true)).toEqual({ ok: true, id: "synthetic-new" })
    const data = (h.create.mock.calls[0][0] as { data: Record<string, unknown> }).data
    expect(data).toMatchObject({ storeId: "loja-a", documentKey: "52998224725", totalSpent: 0 })
    expect(JSON.stringify(data)).not.toMatch(/transcript|do not persist|spoof|voice|captureSource|c3ludGhldGlj/)
    expect(JSON.stringify(h.audit.mock.calls)).not.toMatch(/transcript|do not persist|voice|c3ludGhldGlj/)
    expect(h.audit).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
  })
  it("grava os campos da ficha completa por cima do cadastro, sem apagar o que a ficha não mostra", async () => {
    h.rows = [row({ tags: { private: "preserve", rg_ie: "antigo", address: { zip: "private", complement: "Fundos" }, financial: { interno: 1, creditLimit: 9 } } })]
    const extras = { ...EXTRAS_VAZIOS, rgIe: "novo", complemento: "Casa 2", permiteFiado: true, limiteCredito: 500 }
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", { ...input(), tags: "VIP" }, true, extras)).toMatchObject({ ok: true })
    const tags = (h.update.mock.calls[0][0] as { data: { tags: Record<string, unknown> } }).data.tags
    expect(tags).toMatchObject({ private: "preserve", rg_ie: "novo", labels: ["VIP"], address: { zip: "private", complement: "Casa 2" }, financial: { interno: 1, creditLimit: 500, permitsFiado: true, inadimplente: false }, operational: { vip: true } })
  })
  it("sem os campos extras, o que já está gravado fica; com formato estranho, recusa", async () => {
    h.rows = [row({ tags: { rg_ie: "antigo", financial: { creditLimit: 9 } } })]
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", input(), true)).toMatchObject({ ok: true })
    expect((h.update.mock.calls[0][0] as { data: { tags: unknown } }).data.tags).toMatchObject({ rg_ie: "antigo", financial: { creditLimit: 9 } })
    for (const ruim of [null, "x", { rgIe: 1 }]) expect(await salvarClienteRevisado("loja-a", "synthetic-existing", input(), true, ruim)).toMatchObject({ ok: false })
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", input(), true, { ...EXTRAS_VAZIOS, whatsapp: "123" })).toMatchObject({ ok: false, errosExtras: { whatsapp: expect.any(String) } })
    expect(h.update).toHaveBeenCalledOnce()
  })
  it("cliente novo já nasce com os campos da ficha completa", async () => {
    expect(await salvarClienteRevisado("loja-a", null, input(), true, { ...EXTRAS_VAZIOS, origem: "Google" })).toMatchObject({ ok: true })
    expect((h.create.mock.calls[0][0] as { data: { tags: unknown } }).data.tags).toMatchObject({ operational: { source: "Google", vip: false } })
  })
  it("blocks same-store contact duplicates without merge or writes", async () => {
    h.rows = [row()]
    expect(await salvarClienteRevisado("loja-a", null, input(), true)).toMatchObject({ ok: false, code: "IDENTITY_REVIEW_REQUIRED" })
    expect(h.create).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled()
  })
  it("blocks strong document conflict and exact document duplicates", async () => {
    h.rows = [row({ document: "52998224725", documentKey: "52998224725" })]
    expect(await salvarClienteRevisado("loja-a", null, { ...input(), documento: "39053344705" }, true)).toMatchObject({ ok: false, code: "IDENTITY_CONFLICT" })
    expect(await salvarClienteRevisado("loja-a", null, { ...input(), documento: "52998224725" }, true)).toMatchObject({ ok: false, code: "IDENTITY_REVIEW_REQUIRED" })
    expect(h.create).not.toHaveBeenCalled()
  })
  it("isolates other-store matches and preserves hidden metadata on edit", async () => {
    h.rows = [row({ storeId: "loja-b" })]
    expect(await salvarClienteRevisado("loja-a", null, input(), true)).toMatchObject({ ok: true })
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", input(), true)).toMatchObject({ ok: false, code: "NOT_FOUND" })
    h.rows = [row()]
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", { ...input(), endereco: "Rua de Teste" }, true)).toMatchObject({ ok: true })
    expect((h.update.mock.calls[0][0] as { data: Record<string, unknown> }).data.tags).toMatchObject({ private: "preserve", address: { zip: "private", street: "Rua de Teste" } })
  })
  it("writes number, district and CEP apart from the street, and only when the form sent them", async () => {
    expect(await salvarClienteRevisado("loja-a", null, { ...input(), endereco: "Avenida Paulista", numero: " 1000 ", bairro: "Bela Vista", cep: "01310-100", uf: "sp" }, true)).toMatchObject({ ok: true })
    expect((h.create.mock.calls[0][0] as { data: { tags: { address: unknown } } }).data.tags.address).toMatchObject({ street: "Avenida Paulista", number: "1000", neighborhood: "Bela Vista", cep: "01310-100", state: "SP" })
    h.rows = [row({ tags: { address: { street: "Rua A", number: "45", neighborhood: "Centro", cep: "18730-000" } } })]
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", { ...input(), endereco: "Rua B" }, true)).toMatchObject({ ok: true })
    expect((h.update.mock.calls[0][0] as { data: { tags: unknown } }).data.tags).toMatchObject({ address: { street: "Rua B", number: "45", neighborhood: "Centro", cep: "18730-000" } })
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", { ...input(), endereco: "Rua B", numero: "" }, true)).toMatchObject({ ok: true })
    expect((h.update.mock.calls[1][0] as { data: { tags: { address: { number: unknown } } } }).data.tags.address.number || "").toBe("")
  })
  it("maps a concurrent UNIQUE collision without leaking database errors or PII", async () => {
    h.create.mockRejectedValueOnce({ code: "P2002", name: "PrismaClientKnownRequestError", meta: { target: ["storeId", "documentKey"] } })
    const r = await salvarClienteRevisado("loja-a", null, { ...input(), documento: "52998224725" }, true)
    expect(r).toMatchObject({ ok: false, code: "IDENTITY_REVIEW_REQUIRED" })
    expect(JSON.stringify(r)).not.toContain("52998224725")
  })
  it("preserves canonical legacy-edit rules without requiring repair of historical identity fields", async () => {
    h.rows = [row({ document: "LEGACY-SYNTHETIC", phone: "123" })]
    const r = await salvarClienteRevisado("loja-a", "synthetic-existing", { ...input(), documento: "LEGACY-SYNTHETIC", telefone: "123" }, true)
    expect(r).toMatchObject({ ok: true })
    expect(h.update).toHaveBeenCalledOnce()
    expect((h.update.mock.calls[0][0] as { data: Record<string, unknown> }).data).not.toHaveProperty("document")
  })
  it("revalidates kind/document together when the operator changes kind", async () => {
    h.rows = [row({ document: "52998224725", documentKey: "52998224725" })]
    const r = await salvarClienteRevisado("loja-a", "synthetic-existing", { ...input(), documento: "52998224725", tipo: "PJ" }, true)
    expect(r).toMatchObject({ ok: false, errors: { documento: expect.any(String) } })
    expect(h.update).not.toHaveBeenCalled()
  })
  it("rejects newly invalid identity values while preserving untouched legacy identity", async () => {
    h.rows = [row({ document: "LEGACY-SYNTHETIC", phone: "123" })]
    const base = { ...input(), documento: "LEGACY-SYNTHETIC", telefone: "123" }
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", { ...base, documento: "OTHER-INVALID" }, true)).toMatchObject({ ok: false, errors: { documento: expect.any(String) } })
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", { ...base, telefone: "456" }, true)).toMatchObject({ ok: false, errors: { telefone: expect.any(String) } })
    expect(await salvarClienteRevisado("loja-a", "synthetic-existing", { ...base, email: "invalid" }, true)).toMatchObject({ ok: false, errors: { email: expect.any(String) } })
    expect(h.update).not.toHaveBeenCalled()
  })
})
