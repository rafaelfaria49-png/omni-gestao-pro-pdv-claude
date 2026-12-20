import { describe, expect, it } from "vitest"
import {
  normalizeMetaStatusEvent,
  outboundDisplayStatus,
  readDeliveryRecord,
  shouldApplyDeliveryStatus,
  withDeliveryRecord,
} from "@/lib/whatsapp/delivery-status"

describe("delivery-status", () => {
  it("só avança sent → delivered → read", () => {
    expect(shouldApplyDeliveryStatus(null, "sent")).toBe(true)
    expect(shouldApplyDeliveryStatus("sent", "delivered")).toBe(true)
    expect(shouldApplyDeliveryStatus("delivered", "sent")).toBe(false)
    expect(shouldApplyDeliveryStatus("read", "delivered")).toBe(false)
    expect(shouldApplyDeliveryStatus("delivered", "delivered")).toBe(false)
  })

  it("failed vence sent/delivered, mas não read; nada sai de failed", () => {
    expect(shouldApplyDeliveryStatus("sent", "failed")).toBe(true)
    expect(shouldApplyDeliveryStatus("delivered", "failed")).toBe(true)
    expect(shouldApplyDeliveryStatus("read", "failed")).toBe(false)
    expect(shouldApplyDeliveryStatus("failed", "delivered")).toBe(false)
  })

  it("normaliza evento Meta com erro (ex.: 131042 pagamento)", () => {
    const n = normalizeMetaStatusEvent({
      id: "wamid.X",
      status: "failed",
      timestamp: "1766200000",
      errors: [{ code: 131042, title: "Business eligibility payment issue" }],
    })
    expect(n?.wamid).toBe("wamid.X")
    expect(n?.record.status).toBe("failed")
    expect(n?.record.errors?.[0]).toEqual({ code: 131042, title: "Business eligibility payment issue" })
    expect(n?.record.at).toBe(new Date(1766200000 * 1000).toISOString())
  })

  it("ignora evento sem wamid ou status desconhecido", () => {
    expect(normalizeMetaStatusEvent({ status: "sent" })).toBeNull()
    expect(normalizeMetaStatusEvent({ id: "w", status: "deleted" })).toBeNull()
  })

  it("grava delivery preservando o payload e lê de volta", () => {
    const p = withDeliveryRecord({ cloud: { kind: "text", wamid: "w" }, other: 1 }, { status: "delivered", at: "t" })
    expect(p.other).toBe(1)
    expect((p.cloud as Record<string, unknown>).kind).toBe("text")
    expect(readDeliveryRecord(p)?.status).toBe("delivered")
  })

  it("exibição: interno sem wamid, aceita com wamid, status quando houver", () => {
    expect(outboundDisplayStatus({ externalMessageId: "", payload: null })).toBe("internal")
    expect(outboundDisplayStatus({ externalMessageId: "wamid.1", payload: { cloud: {} } })).toBe("accepted")
    expect(
      outboundDisplayStatus({ externalMessageId: "wamid.1", payload: { cloud: { delivery: { status: "failed", at: "" } } } })
    ).toBe("failed")
  })
})
