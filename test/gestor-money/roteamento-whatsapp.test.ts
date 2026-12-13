import { createHmac } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { processMetaWhatsAppWebhookPayload } from "@/lib/whatsapp-meta-cloud-webhook"
import { verifyMetaXHubSignature256 } from "@/lib/whatsapp-meta-webhook-signature"

const mocks = vi.hoisted(() => ({
  resolver: vi.fn(), auditoria: vi.fn().mockResolvedValue(null), registro: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/lib/prisma", () => ({ prisma: { logsAuditoria: { create: mocks.auditoria } } }))
vi.mock("@/lib/whatsapp/whatsapp-service", () => ({
  resolveStoreIdByPhoneNumberId: mocks.resolver, logWebhookPayload: mocks.registro,
  addMessage: vi.fn(), createOrUpdateContact: vi.fn(), findOrCreateOpenConversation: vi.fn(),
}))

describe("Isolamento do envelope da Meta", () => {
  it("confere HMAC sobre os bytes recebidos, mesmo quando a decodificação seria igual", () => {
    const invalido = Buffer.from([0xff])
    const legitimo = Buffer.from("\uFFFD")
    const segredo = "fixture"
    const assinatura = `sha256=${createHmac("sha256", segredo).update(legitimo).digest("hex")}`
    expect(verifyMetaXHubSignature256(legitimo, assinatura, segredo)).toBe(true)
    expect(verifyMetaXHubSignature256(invalido, assinatura, segredo)).toBe(false)
  })

  it("account_update (Coexistence) é só auditado/repassado; mensagens das lojas seguem idênticas no mesmo lote", async () => {
    mocks.registro.mockClear(); mocks.auditoria.mockClear()
    const lojaA = { field: "messages", value: { metadata: { phone_number_id: "1" }, statuses: [{ id: "da-loja-a" }] } }
    const desconexao = { field: "account_update", value: { event: "PARTNER_REMOVED", waba_info: { waba_id: "4445556667" },
      disconnection_info: { reason: "PRIMARY_INACTIVITY", initiated_by: "SYSTEM" } } }
    mocks.resolver.mockImplementation(async id => (id === "1" ? "loja-a" : null))
    await processMetaWhatsAppWebhookPayload({ object: "whatsapp_business_account", entry: [{ id: "4445556667", time: 1, changes: [desconexao, lojaA] }] })
    expect(mocks.registro.mock.calls).toEqual([
      ["loja-a", { object: "whatsapp_business_account", entry: [{ id: "4445556667", changes: [lojaA] }] }],
    ])
    expect(mocks.auditoria).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "whatsapp_meta_account_update",
      userLabel: "waba:4445***667", detail: "PARTNER_REMOVED:PRIMARY_INACTIVITY" }) })
  })

  it("audita cada change só na sua loja e descarta do log comercial o número de gestão", async () => {
    mocks.registro.mockClear()
    const lojaA = { field: "messages", value: { metadata: { phone_number_id: "1" }, statuses: [{ id: "da-loja-a" }] } }
    const lojaB = { field: "messages", value: { metadata: { phone_number_id: "2" }, statuses: [{ id: "da-loja-b" }] } }
    const financeiro = { field: "messages", value: { metadata: { phone_number_id: "3" }, messages: [{ id: "somente-gestao" }] } }
    const lojas = new Map([["1", "loja-a"], ["2", "loja-b"]])
    mocks.resolver.mockImplementation(async id => lojas.get(id) ?? null)
    await processMetaWhatsAppWebhookPayload({ object: "whatsapp_business_account", entry: [
      { id: "11", changes: [lojaA, financeiro] }, { id: "22", changes: [lojaB] },
    ] })
    expect(mocks.registro.mock.calls).toEqual([
      ["loja-a", { object: "whatsapp_business_account", entry: [{ id: "11", changes: [lojaA] }] }],
      ["loja-b", { object: "whatsapp_business_account", entry: [{ id: "22", changes: [lojaB] }] }],
    ])
  })
})
