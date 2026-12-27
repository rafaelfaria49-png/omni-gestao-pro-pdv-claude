import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  session: null as unknown,
  moduleAccess: null as unknown,
  update: vi.fn(),
  audit: vi.fn(async (_req: unknown, _session: unknown, _params: { storeId: string; changes: unknown[] }) => 1),
}))
vi.mock("@/auth", () => ({ auth: async () => h.session }))
vi.mock("@/lib/config-audit/record", () => ({ recordConfigAuditFromSession: h.audit }))
vi.mock("@/lib/prisma", () => ({
  prisma: { store: {
    findUnique: async () => ({ moduleAccess: h.moduleAccess }),
    update: async (a: { where: { id: string }; data: { moduleAccess: unknown } }) => { h.update(a.data); return { id: a.where.id, moduleAccess: a.data.moduleAccess, updatedAt: new Date(0) } },
  } },
}))
import { MODULES } from "@/lib/auth/access-policy"
import { PATCH } from "./route"

const enviar = (modules: string[]) =>
  PATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ version: 1, modules }) }), { params: Promise.resolve({ id: "loja-1" }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.session = { user: { id: "dono", platformAuthority: true, mustChangePassword: false } }
  h.moduleAccess = null
})

describe("liberação por loja fica registrada", () => {
  it("de tudo liberado para uma lista sem PDV: registra o que saiu", async () => {
    expect((await enviar(MODULES.filter((m) => m !== "pdv"))).status).toBe(200)
    const p = h.audit.mock.calls[0]![2]
    expect(p.storeId).toBe("loja-1")
    expect(p.changes).toEqual([{ field: "modulos.retirados", oldValue: "pdv", newValue: null, area: "modulos" }])
  })
  it("registra o que entrou e o que saiu", async () => {
    h.moduleAccess = { version: 1, modules: ["home", "pdv"] }
    await enviar(["home", "sales"])
    expect(h.audit.mock.calls[0]![2].changes).toEqual([
      { field: "modulos.liberados", oldValue: null, newValue: "sales", area: "modulos" },
      { field: "modulos.retirados", oldValue: "pdv", newValue: null, area: "modulos" },
    ])
  })
  it("falha da auditoria não desfaz nem esconde a mudança salva", async () => {
    h.audit.mockRejectedValueOnce(new Error("fora"))
    expect((await enviar(["home"])).status).toBe(200)
    expect(h.update).toHaveBeenCalledTimes(1)
  })
  it("fora da plataforma: recusado, sem gravar e sem registrar", async () => {
    h.session = { user: { id: "adm", platformAuthority: false } }
    expect((await enviar(["home"])).status).toBe(403)
    expect(h.update).not.toHaveBeenCalled()
    expect(h.audit).not.toHaveBeenCalled()
  })
})
