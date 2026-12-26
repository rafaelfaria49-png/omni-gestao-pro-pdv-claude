import { describe, expect, it, vi } from "vitest"
import { extrairTokenDispositivo } from "./codigo"
import { ipDaRequisicao, tentativaPermitida } from "./http"

// vi.mock é içado acima dos imports. Só as funções puras de IP/limite são exercitadas; sessão, banco e fronteira não entram.
vi.mock("server-only", () => ({}))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/auth/guard-enterprise", () => ({ requireEnterpriseSession: vi.fn() }))
vi.mock("@/lib/gestor-money/server/auth-boundary", () => ({ listarPerfisAutorizadosServidor: vi.fn(), respostaPrivadaJson: vi.fn() }))

const req = (h: Record<string, string>) => ({ headers: new Headers(h) })

describe("token do aparelho", () => {
  const t = "gmd_" + "A".repeat(43)
  it("lê X-Gm-Dispositivo e deixa o Authorization para o basic auth do staging", () => {
    expect(extrairTokenDispositivo(new Headers({ "x-gm-dispositivo": t, authorization: "Basic dXNlcjpwYXNz" }))).toBe(t)
  })
  it("continua aceitando Bearer", () => {
    expect(extrairTokenDispositivo(new Headers({ authorization: `Bearer ${t}` }))).toBe(t)
  })
  it("cabeçalho próprio malformado não cai para o Bearer", () => {
    expect(extrairTokenDispositivo(new Headers({ "x-gm-dispositivo": "lixo", authorization: `Bearer ${t}` }))).toBeNull()
    expect(extrairTokenDispositivo(new Headers({ authorization: "Basic dXNlcjpwYXNz" }))).toBeNull()
  })
})

describe("ipDaRequisicao", () => {
  it("ignora o 1º item de X-Forwarded-For quando o proxy grava X-Real-IP", () => {
    expect(ipDaRequisicao(req({ "x-forwarded-for": "6.6.6.6, 200.1.2.3", "x-real-ip": "200.1.2.3" }))).toBe("200.1.2.3")
  })
  it("sem X-Real-IP usa o salto acrescentado pelo proxy (último), não o informado pelo cliente", () => {
    expect(ipDaRequisicao(req({ "x-forwarded-for": "6.6.6.6, 7.7.7.7, 200.1.2.3" }))).toBe("200.1.2.3")
  })
  it("na Vercel vale o cabeçalho da própria Vercel", () => {
    expect(ipDaRequisicao(req({ "x-vercel-forwarded-for": "200.9.9.9", "x-forwarded-for": "6.6.6.6", "x-real-ip": "10.0.0.1" }))).toBe("200.9.9.9")
  })
  it("trocar o X-Forwarded-For a cada tentativa não fura o limite", () => {
    const agora = Date.now()
    const r = Array.from({ length: 12 }, (_, i) =>
      tentativaPermitida(ipDaRequisicao(req({ "x-forwarded-for": `9.9.9.${i}, 201.0.0.1`, "x-real-ip": "201.0.0.1" })), agora))
    expect(r.filter(Boolean).length).toBe(10)
  })
})
