import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { obterCobrancaMock, registrarMock, processarMock } = vi.hoisted(() => ({
  obterCobrancaMock: vi.fn(),
  registrarMock: vi.fn(),
  processarMock: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/saas/billing/servidor", () => ({ obterCobranca: obterCobrancaMock }))
vi.mock("@/lib/saas/billing/conciliacao", () => ({ registrarEvento: registrarMock, processarEventosPendentes: processarMock }))

import { POST } from "./route"

const TOKEN = "tok-webhook-rota-unitario-saas-003-xyz"
const ENV = { SAAS_COBRANCA: "on", SAAS_COBRANCA_AMBIENTE: "laboratorio", SAAS_LABORATORIO_ID: "lab-rota-unitario-000001", ASAAS_WEBHOOK_TOKEN: TOKEN, DATABASE_URL: "postgresql://u@127.0.0.1:5432/saas_lab_unit", DIRECT_URL: "postgresql://u@127.0.0.1:5432/saas_lab_unit" }
const EV = { id: "evt_1", event: "PAYMENT_RECEIVED", payment: { id: "pay_1" } }
const chamar = (corpo: unknown = EV, token: string | null = TOKEN) =>
  POST(new Request("http://x/api/webhooks/billing/asaas", { method: "POST", headers: token === null ? {} : { "asaas-access-token": token }, body: JSON.stringify(corpo) }))

describe("POST /api/webhooks/billing/asaas", () => {
  const antes = { ...process.env }
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(process.env, ENV)
    for (const k of ["VERCEL", "VERCEL_ENV", "VERCEL_URL"]) delete process.env[k]
    obterCobrancaMock.mockResolvedValue({ ok: true, ambiente: { modo: "laboratorio" }, adaptador: { provedor: "laboratorio", ambiente: "laboratorio" } })
    registrarMock.mockResolvedValue({ id: "be_1", novo: true })
    processarMock.mockResolvedValue({ processados: 1 })
  })
  afterEach(() => {
    process.env = { ...antes }
  })

  it("falha fechado: sem flag ou sem token configurado → 503 sem registrar", async () => {
    process.env.SAAS_COBRANCA = ""
    expect((await chamar()).status).toBe(503)
    process.env.SAAS_COBRANCA = "on"
    process.env.ASAAS_WEBHOOK_TOKEN = ""
    expect((await chamar(EV, "")).status).toBe(503)
    expect(registrarMock).not.toHaveBeenCalled()
  })

  it("token errado/ausente → 401 sem registrar", async () => {
    expect((await chamar(EV, null)).status).toBe(401)
    expect((await chamar(EV, "outro-token-qualquer-com-tamanho-suficiente")).status).toBe(401)
    expect(registrarMock).not.toHaveBeenCalled()
  })

  it("registrado e processado → 200; repetido → 200 duplicado sem processar", async () => {
    expect((await chamar()).status).toBe(200)
    expect(processarMock).toHaveBeenCalledWith({}, expect.anything(), { id: "be_1", limite: 1 })
    registrarMock.mockResolvedValue({ id: "be_1", novo: false })
    processarMock.mockClear()
    const r = await chamar()
    expect(await r.json()).toMatchObject({ duplicado: true })
    expect(processarMock).not.toHaveBeenCalled()
  })

  it("falha DEPOIS do registro → 200 (o worker recupera); falha ao registrar → 500 (o provedor reenvia)", async () => {
    processarMock.mockRejectedValue(new Error("boom"))
    expect((await chamar()).status).toBe(200)
    registrarMock.mockRejectedValue(new Error("db"))
    expect((await chamar()).status).toBe(500)
  })

  it("logs nunca levam o corpo", async () => {
    const espiao = vi.spyOn(console, "info").mockImplementation(() => undefined)
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined)
    await chamar({ ...EV, payment: { id: "pay_1", customerEmail: "pessoa@exemplo.invalid", value: 69.9 } })
    const tudo = JSON.stringify([...espiao.mock.calls, ...erro.mock.calls])
    expect(tudo).not.toContain("pessoa@exemplo.invalid")
    expect(tudo).not.toContain("pay_1")
    espiao.mockRestore()
    erro.mockRestore()
  })
})
