import { describe, it, expect, beforeEach, vi } from "vitest"

const h = vi.hoisted(() => ({
  session: null as ReturnType<typeof storeSession> | null,
  list: vi.fn(async (_storeId: string) => [] as unknown[]),
}))

vi.mock("@/auth", () => ({ auth: vi.fn(async () => h.session) }))
vi.mock("@/lib/prisma", () => ({ prisma: {}, prismaEnsureConnected: vi.fn(async () => undefined) }))
vi.mock("@/lib/financeiro/services", () => ({
  listContasPagarByStore: h.list,
  buildContaPagarSummary: () => ({}),
  buildContaPagarAuditTrail: () => [],
}))

import { GET } from "./route"
import { storeSession } from "@/test/fixtures/store-session"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"

const path = "http://localhost/api/ops/contas-pagar-list"
const req = (storeId: string) => new Request(path, { headers: { "x-assistec-loja-id": storeId } })

describe("GET /api/ops/contas-pagar-list — acesso do usuário da loja", () => {
  beforeEach(() => {
    h.session = null
    h.list.mockClear()
  })

  it.each(["ADMIN", "GERENTE"])("%s com módulo Financeiro lista os títulos da própria loja", async (role) => {
    h.session = storeSession({ stores: ["loja-a"], modules: ["finance"], role })
    const res = await GET(req("loja-a"))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true, metadata: { storeId: "loja-a" } })
    expect(h.list).toHaveBeenCalledWith("loja-a")
  })

  it("usuário sem o módulo Financeiro na loja continua recusado (403), sem ler nada", async () => {
    h.session = storeSession({ stores: ["loja-a"], modules: ["pdv", "cash"] })
    const res = await GET(req("loja-a"))
    expect(res.status).toBe(403)
    expect(h.list).not.toHaveBeenCalled()
  })

  it("loja de outro dono no header é recusada (isolamento multiloja), sem ler nada", async () => {
    h.session = storeSession({ stores: ["loja-a"], modules: ["finance"] })
    const res = await GET(req("loja-b"))
    expect(res.status).toBe(403)
    expect(h.list).not.toHaveBeenCalled()
  })

  it.each([
    new Request(`${path}?lojaId=loja-b`, { headers: { "x-assistec-loja-id": "loja-a" } }),
    new Request(path, { headers: { "x-assistec-loja-id": "loja-a", cookie: `${ASSISTEC_ACTIVE_STORE_COOKIE}=loja-b` } }),
  ])("recusa identificador de outra unidade mesmo com header autorizado (%s)", async (request) => {
    h.session = storeSession({ stores: ["loja-a"], modules: ["finance"] })
    expect((await GET(request)).status).toBe(403)
    expect(h.list).not.toHaveBeenCalled()
  })

  it("Caixa não pode listar títulos mesmo quando a loja contratou Financeiro", async () => {
    h.session = storeSession({ stores: ["loja-a"], modules: ["pdv", "cash", "finance"], role: "CAIXA" })
    expect((await GET(req("loja-a"))).status).toBe(403)
    expect(h.list).not.toHaveBeenCalled()
  })

  it("exige unidade na requisição mesmo quando há uma unidade na sessão", async () => {
    h.session = storeSession({ stores: ["loja-a"], modules: ["finance"] })
    expect((await GET(new Request(path))).status).toBe(400)
    expect(h.list).not.toHaveBeenCalled()
  })

  it("sem sessão: 401", async () => {
    expect((await GET(req("loja-a"))).status).toBe(401)
    expect(h.list).not.toHaveBeenCalled()
  })
})
