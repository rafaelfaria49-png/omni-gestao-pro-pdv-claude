/**
 * F-01 (HOMOLOG-006A) — troca de senha atrás de proxy TLS.
 *
 * Reais: política de origem (`validarOrigemMutacao`), schema de senha e bcrypt.
 * Mockados: `auth()` e Prisma. Senhas e hashes são sintéticos.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import bcrypt from "bcryptjs"

vi.setConfig({ testTimeout: 30_000 })

const ATUAL = "Senha-Sintetica-Atual-42"
const NOVA = "Senha-Sintetica-Nova-77"

const h = vi.hoisted(() => ({
  auth: vi.fn(async (): Promise<unknown> => ({ user: { id: "u1" } })),
  findUnique: vi.fn(async (_args: unknown): Promise<unknown> => null),
  updateMany: vi.fn(async (_args: unknown): Promise<{ count: number }> => ({ count: 1 })),
}))

vi.mock("@/auth", () => ({ auth: h.auth }))
vi.mock("@/lib/prisma", () => ({
  prisma: { adminUser: { findUnique: h.findUnique, updateMany: h.updateMany } },
}))

let hash = ""
beforeAll(async () => {
  hash = await bcrypt.hash(ATUAL, 4)
})
beforeEach(() => {
  h.auth.mockClear()
  h.updateMany.mockClear()
  h.findUnique.mockImplementation(async () => ({ id: "u1", active: true, password: hash, sessionVersion: 3 }))
})

const PUB = "staging.exemplo.test"
/** Como o nginx do self-host entrega a requisição ao app: URL interna http + X-Forwarded-*. */
function atrasDoProxy(headers: Record<string, string>) {
  return new Request("http://127.0.0.1:3000/api/account/password", {
    method: "POST",
    headers: { "content-type": "application/json", host: PUB, "x-forwarded-host": PUB, "x-forwarded-proto": "https", ...headers },
    body: JSON.stringify({ currentPassword: ATUAL, newPassword: NOVA }),
  })
}

async function post(req: Request) {
  const { POST } = await import("./route")
  return POST(req)
}

describe("POST /api/account/password — origem", () => {
  it("aceita o navegador atrás do proxy TLS (Origin https = host público)", async () => {
    const res = await post(atrasDoProxy({ origin: `https://${PUB}`, "sec-fetch-site": "same-origin" }))
    expect(res.status).toBe(200)
    expect(h.updateMany).toHaveBeenCalledTimes(1)
  })

  it("recusa Origin de outro site", async () => {
    const res = await post(atrasDoProxy({ origin: "https://atacante.test" }))
    expect(res.status).toBe(403)
    expect(h.updateMany).not.toHaveBeenCalled()
  })

  it("recusa Origin http quando o proxy declara https", async () => {
    const res = await post(atrasDoProxy({ origin: `http://${PUB}` }))
    expect(res.status).toBe(403)
    expect(h.updateMany).not.toHaveBeenCalled()
  })

  it("recusa sec-fetch-site cross-site mesmo sem Origin", async () => {
    const res = await post(atrasDoProxy({ "sec-fetch-site": "cross-site" }))
    expect(res.status).toBe(403)
    expect(h.updateMany).not.toHaveBeenCalled()
  })

  it("recusa same-site sem Origin nem Referer", async () => {
    const res = await post(atrasDoProxy({ "sec-fetch-site": "same-site" }))
    expect(res.status).toBe(403)
    expect(h.updateMany).not.toHaveBeenCalled()
  })

  it("mantém o acesso direto sem proxy (Origin = URL da requisição)", async () => {
    const req = new Request("http://localhost:3000/api/account/password", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ currentPassword: ATUAL, newPassword: NOVA }),
    })
    expect((await post(req)).status).toBe(200)
  })

  it("sem sessão continua 401 antes de qualquer checagem", async () => {
    h.auth.mockImplementationOnce(async () => null)
    const res = await post(atrasDoProxy({ origin: `https://${PUB}` }))
    expect(res.status).toBe(401)
  })
})
