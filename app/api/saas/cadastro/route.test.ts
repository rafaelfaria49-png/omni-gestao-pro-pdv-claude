// OMNI-SAAS-001B — rotas públicas desligadas (padrão e Production) não tocam o banco: 503 imediato.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ tocou: vi.fn() }))
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy({}, { get: () => { h.tocou(); throw new Error("BANCO_NAO_DEVERIA_SER_TOCADO") } }),
}))

import { POST as cadastro } from "./route"
import { POST as reenviar } from "./reenviar/route"
import { POST as verificar } from "./verificar/route"
import { POST as esqueci } from "@/app/api/auth/senha/esqueci/route"
import { POST as redefinir } from "@/app/api/auth/senha/redefinir/route"

const ROTAS = { cadastro, reenviar, verificar, esqueci, redefinir }
const req = () => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "a@b.invalid", token: "x", acao: "confirmar" }) })

const ENVS = ["SAAS_CADASTRO_PUBLICO", "SAAS_CADASTRO_LABORATORIO", "SAAS_ENTITLEMENT_ENFORCE", "DATABASE_URL", "VERCEL_ENV", "AUTH_SECRET"] as const
let salvo: Record<string, string | undefined>
beforeEach(() => { salvo = Object.fromEntries(ENVS.map((k) => [k, process.env[k]])); h.tocou.mockReset() })
afterEach(() => { for (const k of ENVS) { if (salvo[k] === undefined) delete process.env[k]; else process.env[k] = salvo[k] } })

function configurar(env: Partial<Record<(typeof ENVS)[number], string>>) {
  for (const k of ENVS) delete process.env[k]
  process.env.AUTH_SECRET = "segredo-de-teste-unitario-0123456789"
  Object.assign(process.env, env)
}

describe("rotas do SAAS-001B com cadastro desligado", () => {
  it.each([
    ["sem flags", {}],
    ["público ligado sem enforcement efetivo (R-P0-02)", { SAAS_CADASTRO_PUBLICO: "on", SAAS_ENTITLEMENT_ENFORCE: "on", DATABASE_URL: "postgresql://u@ep-x.neon.tech/db" }],
    ["laboratório com banco remoto", { SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: "postgresql://u@ep-x.neon.tech/db" }],
    ["laboratório em Production", { SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: "postgresql://u@127.0.0.1/db", VERCEL_ENV: "production" }],
  ])("%s → 503 em todas as rotas, sem consulta ao banco, sem cache", async (_, env) => {
    configurar(env)
    for (const [nome, rota] of Object.entries(ROTAS)) {
      const r = await rota(req())
      expect({ nome, status: r.status }).toEqual({ nome, status: 503 })
      expect(r.headers.get("cache-control")).toContain("no-store")
      expect(await r.json()).toMatchObject({ ok: false, codigo: "INDISPONIVEL" })
    }
    expect(h.tocou).not.toHaveBeenCalled()
  })

  it("laboratório sem AUTH_SECRET também fica indisponível", async () => {
    configurar({ SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: "postgresql://u@127.0.0.1/db" })
    delete process.env.AUTH_SECRET
    expect((await cadastro(req())).status).toBe(503)
    expect(h.tocou).not.toHaveBeenCalled()
  })
})
