import { beforeEach, describe, expect, it, vi } from "vitest"

// OMNI-SAAS-002 · P1-01 da revisão independente — o PATCH de usuário decide quem PASSA A OCUPAR vaga
// a partir da linha RELIDA depois do FOR UPDATE, não da leitura feita antes do bcrypt (que pode
// estar velha: outra requisição desativou o usuário e um terceiro ocupou a vaga no meio).
const h = vi.hoisted(() => ({
  fora: null as unknown,
  dentro: null as unknown,
  vaga: vi.fn(),
  update: vi.fn(),
}))
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "dono", role: "ADMIN", accessScope: "STORE", lojaId: "loja-c" } })) }))
vi.mock("@/lib/auth/admin-users-policy", () => ({
  canAccessAdminUsersApi: () => true, actorMayManageUser: () => true, assertActorMayAssignRole: () => undefined,
  normalizeAllowedStoreIdsForActor: (_s: unknown, ids: string[]) => ids,
}))
vi.mock("@/lib/auth/enterprise-permissions", () => ({ canUseModule: () => true }))
vi.mock("@/lib/config-audit/record", () => ({ recordConfigAuditFromSession: vi.fn() }))
vi.mock("@/lib/saas/vagas", () => ({ assertVagaUsuario: h.vaga }))
vi.mock("@/lib/prisma", () => {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    adminUser: { findUnique: vi.fn(async () => h.dentro), update: h.update },
    adminUserStore: { deleteMany: vi.fn() },
  }
  return {
    prisma: {
      adminUser: { findUnique: vi.fn(async () => h.fora) },
      store: { count: vi.fn(async (q: { where: { id: { in: string[] } } }) => q.where.id.in.length) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  }
})
import { PATCH } from "@/app/api/admin/users/[id]/route"

const usuario = (active: boolean, lojas: string[] = ["loja-c"]) => ({ id: "x", role: "OPERADOR", accessScope: "STORE", active, lojaId: "loja-c", adminUserStores: lojas.map((storeId) => ({ storeId })) })
const patch = (body: unknown) => PATCH(new Request("http://t/api/admin/users/x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "x" }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.update.mockResolvedValue({ id: "x", lojaId: "loja-c" })
})

describe("PATCH /api/admin/users/[id] — vaga decidida pela linha relida na transação", () => {
  it("leitura externa velha (ativo) × linha atual inativa: reativar CONFERE a vaga", async () => {
    h.fora = usuario(true)
    h.dentro = usuario(false)
    await patch({ active: true })
    expect(h.vaga).toHaveBeenCalledWith(expect.anything(), ["loja-c"], { adminUserId: "x" })
  })
  it("recusa da vaga vira 403 com código e nada é gravado", async () => {
    h.fora = usuario(true)
    h.dentro = usuario(false)
    const { EscritaRecusadaPorAssinatura } = await import("@/lib/saas/escrita-permitida")
    h.vaga.mockRejectedValueOnce(new EscritaRecusadaPorAssinatura("ASSINATURA_LIMITE_USUARIOS", "limite"))
    const r = await patch({ active: true })
    expect(r.status).toBe(403)
    expect((await r.json()).code).toBe("ASSINATURA_LIMITE_USUARIOS")
    expect(h.update).not.toHaveBeenCalled()
  })
  // R-01 (2ª revisão): o "depois" também sai da linha relida — não só o "antes".
  it("R-01 (a): reativado por outra requisição no meio; esta acrescenta loja ⇒ a loja nova CONFERE vaga", async () => {
    h.fora = usuario(false)
    h.dentro = usuario(true)
    await patch({ allowedStoreIds: ["loja-c", "loja-cheia"] })
    expect(h.vaga).toHaveBeenCalledWith(expect.anything(), ["loja-cheia"], { adminUserId: "x" })
  })
  it("R-01 (b): loja acrescentada por outra requisição no meio; esta reativa ⇒ confere TODAS as lojas atuais", async () => {
    h.fora = usuario(false)
    h.dentro = usuario(false, ["loja-c", "loja-cheia"])
    await patch({ active: true })
    expect(h.vaga).toHaveBeenCalledWith(expect.anything(), ["loja-c", "loja-cheia"], { adminUserId: "x" })
    expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.not.objectContaining({ adminUserStores: expect.anything() }) }))
  })
  it("usuário que já ocupa a vaga (linha atual ativa): renomear não consulta vaga", async () => {
    h.fora = usuario(true)
    h.dentro = usuario(true)
    await patch({ name: "Novo nome" })
    expect(h.vaga).not.toHaveBeenCalled()
  })
})
