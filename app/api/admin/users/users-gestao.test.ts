import { beforeEach, describe, expect, it, vi } from "vitest"

type Row = {
  id: string; name: string; email: string; role: string; lojaId: string | null; active: boolean
  accessScope: string | null; sessionVersion: number; adminUserStores: { storeId: string }[]
}
const h = vi.hoisted(() => ({
  session: null as unknown,
  rows: {} as Record<string, unknown>,
  update: vi.fn(),
  removed: vi.fn(),
  findMany: vi.fn(async (_args: { where: unknown }) => [] as unknown[]),
  audit: vi.fn(async (_req: unknown, _session: unknown, _params: { changes: { field: string }[] }) => 1),
}))
vi.mock("@/auth", () => ({ auth: async () => h.session }))
vi.mock("@/lib/config-audit/record", () => ({ recordConfigAuditFromSession: h.audit }))
vi.mock("@/lib/prisma", () => {
  const tx = {
    $queryRaw: async () => [],
    adminUserStore: { deleteMany: h.removed },
    adminUser: {
      update: async (a: { where: { id: string }; data: Record<string, unknown> }) => {
        h.update(a.data)
        const row = h.rows[a.where.id] as Row
        return { ...row, name: a.data.name ?? row.name, role: a.data.role ?? row.role }
      },
    },
  }
  return {
    prisma: {
      adminUser: { findUnique: async (a: { where: { id: string } }) => h.rows[a.where.id] ?? null, findMany: h.findMany },
      store: { count: async (a: { where: { id: { in: string[] } } }) => a.where.id.in.length },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  }
})
import { MODULES } from "@/lib/auth/access-policy"
import { GET } from "./route"
import { PATCH } from "./[id]/route"

const row = (over: Partial<Row>): Row => ({
  id: "func", name: "Antes", email: "f@exemplo.test", role: "GERENTE", lojaId: "loja-1", active: true,
  accessScope: "STORE", sessionVersion: 3, adminUserStores: [{ storeId: "loja-1" }], ...over,
})
const plataforma = { expires: "2099-01-01", user: { id: "dono", role: "ADMIN", platformAuthority: true, accessScope: "PLATFORM", allowedStoreIds: [], storeModules: {}, storeAccess: "all" } }
const adminLoja = { expires: "2099-01-01", user: { id: "adm", role: "ADMIN", platformAuthority: false, accessScope: "STORE", lojaId: "loja-1", allowedStoreIds: ["loja-1"], storeModules: { "loja-1": [...MODULES] }, storeAccess: "restricted" } }
const patch = (id: string, body: unknown) =>
  PATCH(new Request(`http://localhost/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.session = plataforma
  h.rows = {
    dono: row({ id: "dono", role: "ADMIN", accessScope: "PLATFORM", adminUserStores: [] }),
    donoAntigo: row({ id: "donoAntigo", role: "ADMIN", accessScope: null, adminUserStores: [] }),
    func: row({}),
    antigo: row({ id: "antigo", role: "VENDEDOR", accessScope: "STORE", adminUserStores: [] }),
  }
})

describe("editar usuário: o nome não é acesso", () => {
  it.each(["dono", "donoAntigo", "func", "antigo"])("renomear %s grava só o nome e não encerra a sessão", async (id) => {
    const r = await patch(id, { name: "Depois" })
    expect(r.status).toBe(200)
    const data = h.update.mock.calls[0]![0]
    expect(data.name).toBe("Depois")
    expect(data.sessionVersion).toBeUndefined()
    expect([data.role, data.accessScope, data.lojaId, data.active, data.password]).toEqual([undefined, undefined, undefined, undefined, undefined])
    expect(h.removed).not.toHaveBeenCalled()
  })
  it("reenviar papel e lojas iguais não encerra a sessão", async () => {
    expect((await patch("func", { name: "Depois", role: "GERENTE", allowedStoreIds: ["loja-1"] })).status).toBe(200)
    expect(h.update.mock.calls[0]![0].sessionVersion).toBeUndefined()
  })
  it.each([
    ["papel", { role: "CAIXA" }],
    ["lojas", { allowedStoreIds: ["loja-1", "loja-2"] }],
    ["desativar", { active: false }],
    ["senha", { password: "SenhaDeTeste123" }],
  ])("mudar %s continua encerrando a sessão", async (_nome, body) => {
    expect((await patch("func", body)).status).toBe(200)
    expect(h.update.mock.calls[0]![0].sessionVersion).toEqual({ increment: 1 })
  })
})

describe("promover a administrador da loja", () => {
  it("conta antiga de escopo vazio vira administradora da LOJA, nunca da plataforma", async () => {
    h.rows.legado = row({ id: "legado", role: "GERENTE", accessScope: null })
    expect((await patch("legado", { role: "ADMIN" })).status).toBe(200)
    expect(h.update.mock.calls[0]![0]).toMatchObject({ role: "ADMIN", accessScope: "STORE", sessionVersion: { increment: 1 } })
  })
  it("não toca no escopo do dono antigo nem de quem já tem escopo de loja", async () => {
    await patch("donoAntigo", { name: "X" })
    await patch("func", { role: "ADMIN" })
    expect(h.update.mock.calls.map(([d]) => d.accessScope)).toEqual([undefined, undefined])
  })
})

describe("loja padrão", () => {
  it("troca a loja original por outra quando a padrão vai junto", async () => {
    expect((await patch("func", { allowedStoreIds: ["loja-2"], lojaId: "loja-2" })).status).toBe(200)
    expect(h.update.mock.calls[0]![0]).toMatchObject({ lojaId: "loja-2", sessionVersion: { increment: 1 } })
    expect(h.removed).toHaveBeenCalledTimes(1)
  })
})

describe("as proteções continuam", () => {
  it.each([{ role: "CAIXA" }, { active: false }, { accessScope: "STORE" }, { password: "SenhaDeTeste123" }])("conta da plataforma recusa %j", async (body) => {
    expect((await patch("dono", body)).status).toBe(403)
    expect((await patch("donoAntigo", body)).status).toBe(403)
    expect(h.update).not.toHaveBeenCalled()
  })
  it("tirar todas as lojas ou a loja padrão continua recusado", async () => {
    expect((await patch("func", { allowedStoreIds: [] })).status).toBe(400)
    expect((await patch("func", { allowedStoreIds: ["loja-2"] })).status).toBe(400)
    expect(h.update).not.toHaveBeenCalled()
  })
  it("administrador de loja não renomeia o dono, a si mesmo nem gestor", async () => {
    h.session = adminLoja
    h.rows.adm = row({ id: "adm", role: "ADMIN" })
    for (const id of ["dono", "adm", "func"]) expect((await patch(id, { name: "X" })).status).toBe(403)
    expect(h.update).not.toHaveBeenCalled()
  })
})

describe("equipe de uma loja na Gestão da Rede", () => {
  it("com storeId, a plataforma recebe só quem acessa aquela loja", async () => {
    await GET(new Request("http://localhost/api/admin/users?storeId=loja-2"))
    expect(h.findMany.mock.calls[0]![0].where).toEqual({ OR: [
      { accessScope: "PLATFORM" },
      { accessScope: null, role: { in: ["ADMIN", "SUPER_ADMIN"] } },
      { adminUserStores: { some: { storeId: "loja-2" } } },
      { lojaId: "loja-2", adminUserStores: { none: {} } },
    ] })
  })
  it("sem storeId, a lista geral da plataforma segue completa", async () => {
    await GET(new Request("http://localhost/api/admin/users"))
    expect(h.findMany.mock.calls[0]![0].where).toEqual({})
  })
  it("a plataforma não recebe a lista só de leitura", async () => {
    const j = await (await GET(new Request("http://localhost/api/admin/users"))).json()
    expect(j.gestores).toEqual([])
    expect(h.findMany).toHaveBeenCalledTimes(1)
  })
  it("administrador de loja vê os gestores da própria loja, sem e-mail nem loja alheia", async () => {
    h.session = adminLoja
    h.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: "ger", name: "Gerente", role: "GERENTE", active: true, lojaId: "loja-1", adminUserStores: [{ storeId: "loja-1" }, { storeId: "loja-9" }] },
    ])
    const j = await (await GET(new Request("http://localhost/api/admin/users"))).json()
    expect(j.gestores).toEqual([{ id: "ger", name: "Gerente", role: "GERENTE", active: true, storeIds: ["loja-1"] }])
    const q = h.findMany.mock.calls[1]![0] as unknown as { where: { AND: unknown[] }; select: Record<string, unknown> }
    expect(q.select.email).toBeUndefined()
    expect(q.where.AND).toEqual([
      { OR: [{ accessScope: "STORE", role: { in: ["ADMIN", "GERENTE"] } }, { accessScope: null, role: "GERENTE" }] },
      { OR: [{ adminUserStores: { some: { storeId: { in: ["loja-1"] } } } }, { lojaId: { in: ["loja-1"] }, adminUserStores: { none: {} } }] },
    ])
  })
  it("administrador de loja continua sem ver outra loja", async () => {
    h.session = adminLoja
    expect((await GET(new Request("http://localhost/api/admin/users?storeId=loja-2"))).status).toBe(403)
    expect(h.findMany).not.toHaveBeenCalled()
  })
})
