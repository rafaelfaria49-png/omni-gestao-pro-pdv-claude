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

const ENVS = ["SAAS_CADASTRO_PUBLICO", "SAAS_CADASTRO_LABORATORIO", "SAAS_ENTITLEMENT_ENFORCE", "SAAS_LABORATORIO_ID", "DATABASE_URL", "DIRECT_URL", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "AUTH_SECRET", "TURNSTILE_SECRET_KEY"] as const
const LAB_URL = "postgresql://u@127.0.0.1:55491/saas_lab_e2e"
const LAB = { SAAS_CADASTRO_LABORATORIO: "on", SAAS_LABORATORIO_ID: "lab-0123456789abcdef", DATABASE_URL: LAB_URL, DIRECT_URL: LAB_URL }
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
    ["laboratório em Production", { ...LAB, VERCEL_ENV: "production" }],
    ["laboratório em Preview da Vercel", { ...LAB, VERCEL: "1", VERCEL_ENV: "preview" }],
    ["laboratório só com loopback (sem identidade explícita)", { SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: LAB_URL, DIRECT_URL: LAB_URL }],
    ["laboratório com DIRECT_URL remota", { ...LAB, DIRECT_URL: "postgresql://u@ep-x.neon.tech/db" }],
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
    configurar(LAB)
    delete process.env.AUTH_SECRET
    expect((await cadastro(req())).status).toBe(503)
    expect(h.tocou).not.toHaveBeenCalled()
  })
})

describe("IP de origem confiável (R-02)", () => {
  it("fora da Vercel nenhum cabeçalho é aceito (forjável no next start)", async () => {
    const { ipDaRequisicao, ORIGEM_SEM_PROXY_CONFIAVEL } = await import("@/lib/saas/cadastro/http")
    const h = new Headers({ "x-forwarded-for": "198.51.100.7", "x-real-ip": "198.51.100.8" })
    expect(ipDaRequisicao(h, {})).toBe(ORIGEM_SEM_PROXY_CONFIAVEL)
    expect(ipDaRequisicao(h, { VERCEL: "0" })).toBe(ORIGEM_SEM_PROXY_CONFIAVEL)
  })
  it("na Vercel usa o IP reescrito pela borda e recusa lixo", async () => {
    const { ipDaRequisicao } = await import("@/lib/saas/cadastro/http")
    expect(ipDaRequisicao(new Headers({ "x-real-ip": "203.0.113.5", "x-forwarded-for": "1.1.1.1" }), { VERCEL: "1" })).toBe("203.0.113.5")
    // F-05: IPv6 vira o /64 (o cliente controla o /64 inteiro); IPv4 mapeado vira o IPv4.
    expect(ipDaRequisicao(new Headers({ "x-forwarded-for": "2001:db8::1, 10.0.0.1" }), { VERCEL: "1" })).toBe("2001:db8:0:0::/64")
    expect(ipDaRequisicao(new Headers({ "x-real-ip": "2001:db8:aa:bb:1:2:3:4" }), { VERCEL: "1" })).toBe("2001:db8:aa:bb::/64")
    expect(ipDaRequisicao(new Headers({ "x-real-ip": "2001:db8:aa:bb:ffff::9" }), { VERCEL: "1" })).toBe("2001:db8:aa:bb::/64")
    expect(ipDaRequisicao(new Headers({ "x-real-ip": "::ffff:203.0.113.9" }), { VERCEL: "1" })).toBe("203.0.113.9")
    expect(ipDaRequisicao(new Headers({ "x-forwarded-for": "nao-e-ip" }), { VERCEL: "1" })).toBe("desconhecido")
    expect(ipDaRequisicao(new Headers(), { VERCEL: "1" })).toBe("desconhecido")
  })
})

describe("laboratório sem atestação do banco", () => {
  it("variáveis certas mas banco sem a marca → 503 sem gravar", async () => {
    configurar(LAB)
    // O proxy do prisma lança ao primeiro acesso: a atestação falha FECHADA e nada mais é tocado.
    const r = await cadastro(req())
    expect(r.status).toBe(503)
    expect(await r.json()).toMatchObject({ ok: false, codigo: "INDISPONIVEL" })
    expect(h.tocou).toHaveBeenCalledTimes(1)
  })
})
