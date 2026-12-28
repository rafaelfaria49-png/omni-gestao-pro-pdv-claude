import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ findUnique: vi.fn(), updateMany: vi.fn(), compare: vi.fn() }))
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "func" } }) }))
vi.mock("@/lib/prisma", () => ({ prisma: { adminUser: { findUnique: h.findUnique, updateMany: h.updateMany } } }))
vi.mock("bcryptjs", () => ({ default: { compare: h.compare, hash: async () => "hash-novo" } }))
import { POST } from "./route"

const PUBLICO = "https://loja.exemplo.test"
/** No self-host o servidor enxerga o próprio endereço interno, não o que o navegador usou. */
const trocar = (origin: string | null, url = "https://127.0.0.1:3000") =>
  POST(new Request(`${url}/api/account/password`, {
    method: "POST",
    headers: origin ? { origin, "x-forwarded-host": "loja.exemplo.test" } : {},
    body: JSON.stringify({ currentPassword: "Temporaria-1", newPassword: "SenhaSinteticaNova9" }),
  }))

beforeEach(() => {
  vi.clearAllMocks()
  for (const nome of Object.keys(process.env)) if (/^(NEXT_PUBLIC_)?VERCEL(_|$)/.test(nome)) vi.stubEnv(nome, "")
  h.findUnique.mockResolvedValue({ id: "func", active: true, password: "hash-antigo", sessionVersion: 4 })
  h.compare.mockImplementation(async (senha: string) => senha === "Temporaria-1")
  h.updateMany.mockResolvedValue({ count: 1 })
})
afterEach(() => vi.unstubAllEnvs())

describe("troca de senha no self-host, atrás do proxy", () => {
  beforeEach(() => {
    vi.stubEnv("OMNI_DEPLOY_PLATFORM", "selfhost")
    vi.stubEnv("OMNI_PUBLIC_URL", PUBLICO)
  })
  it("aceita o endereço público e conclui o primeiro acesso", async () => {
    expect((await trocar(PUBLICO)).status).toBe(200)
    expect(h.updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: "func", sessionVersion: 4 },
      data: { password: "hash-novo", mustChangePassword: false, sessionVersion: { increment: 1 } },
    })
  })
  it.each(["https://malicioso.exemplo.test", "https://127.0.0.1:3000", "http://loja.exemplo.test", "null"])("recusa %s", async (origin) => {
    expect((await trocar(origin)).status).toBe(403)
    expect(h.updateMany).not.toHaveBeenCalled()
  })
  it("sem endereço público configurado, recusa", async () => {
    vi.stubEnv("OMNI_PUBLIC_URL", "")
    expect((await trocar(PUBLICO)).status).toBe(403)
  })
})

describe("troca de senha fora do self-host", () => {
  beforeEach(() => vi.stubEnv("OMNI_DEPLOY_PLATFORM", ""))
  it("continua comparando com o endereço do pedido", async () => {
    expect((await trocar(PUBLICO, PUBLICO)).status).toBe(200)
    expect((await trocar("https://malicioso.exemplo.test", PUBLICO)).status).toBe(403)
  })
  it("a senha atual errada continua recusada", async () => {
    h.compare.mockResolvedValue(false)
    expect((await trocar(PUBLICO, PUBLICO)).status).toBe(400)
    expect(h.updateMany).not.toHaveBeenCalled()
  })
})
