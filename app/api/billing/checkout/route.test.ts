import { beforeEach, describe, expect, it, vi } from "vitest"

const { requireModuleApiMock, authMock, queryRawMock, stripeCreate } = vi.hoisted(() => ({
  requireModuleApiMock: vi.fn(),
  authMock: vi.fn(),
  queryRawMock: vi.fn(),
  stripeCreate: vi.fn(),
}))

vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: requireModuleApiMock }))
vi.mock("@/auth", () => ({ auth: authMock }))
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: queryRawMock, adminUser: { findUnique: vi.fn(), update: vi.fn() } } }))
vi.mock("@/lib/stripe", () => ({
  stripe: { customers: { create: stripeCreate }, checkout: { sessions: { create: stripeCreate } } },
  getPriceId: () => "price_x",
  PLAN_CONFIG: { BRONZE: {} },
}))

import { POST } from "./route"

const req = (body = "{") => new Request("http://127.0.0.1/api/billing/checkout", { method: "POST", body })

describe("SAAS-003 · contenção do checkout Stripe legado", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireModuleApiMock.mockResolvedValue(null)
    authMock.mockResolvedValue({ user: { id: "u1", lojaId: "loja-x", allowedStoreIds: ["loja-x"] } })
  })

  it("usuário de organização comercial → 410, sem tocar o Stripe", async () => {
    queryRawMock.mockResolvedValue([{ comercial: true }])
    const r = await POST(req('{"plan":"BRONZE"}'))
    expect(r.status).toBe(410)
    expect((await r.json()).code).toBe("OFERTA_COMERCIAL_USA_ASSINATURA_DA_ORGANIZACAO")
    expect(stripeCreate).not.toHaveBeenCalled()
  })

  it("falha ao verificar → recusa (fail-closed)", async () => {
    queryRawMock.mockRejectedValue(new Error("db"))
    expect((await POST(req('{"plan":"BRONZE"}'))).status).toBe(410)
    expect(stripeCreate).not.toHaveBeenCalled()
  })

  it("usuário legado segue o fluxo antigo (aqui: JSON inválido → 400)", async () => {
    queryRawMock.mockResolvedValue([{ comercial: false }])
    expect((await POST(req("{"))).status).toBe(400)
  })

  it("o gate de módulo continua primeiro (organização sem Stripe já era negada)", async () => {
    requireModuleApiMock.mockResolvedValue(new Response(null, { status: 403 }))
    expect((await POST(req())).status).toBe(403)
    expect(queryRawMock).not.toHaveBeenCalled()
  })
})
