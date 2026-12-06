/**
 * GOAL GESTOR-MONEY-FINANCIAL-WABA-READINESS-006 — canal WhatsApp exclusivo do perfil EMPRESA.
 *
 * A restrição vive na porta de autorização do canal (`autorizacaoVinculo`, origem BINDING_G007), no servidor.
 * A porta Web/Mobile (`autorizacaoSessaoWeb`, origem SESSAO_WEB) continua listando e autorizando o PESSOAL.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
// vi.mock é içado: os módulos abaixo já carregam com os mocks.
import { autorizacaoVinculo, PERFIS_CANAL_WHATSAPP } from "./gateway"
import { autorizacaoSessaoWeb } from "../adaptador-servidor"

vi.mock("server-only", () => ({}))
// Prisma falso: o usuário u1 tem um PESSOAL e uma EMPRESA (loja legada, moduleAccess NULL = todos os módulos).
// A listagem REAL (`listarPerfisDoUsuario`) é exercitada tanto pela porta WhatsApp quanto pela porta Web.
const findMany = vi.fn(async (_args: unknown) => [{ id: "pf_loja_u1", storeId: "loja-a", store: { name: "Loja A", moduleAccess: null } }])
const findFirst = vi.fn(async (_args: unknown) => ({ id: "pf_pessoal_u1" }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    financeiroPerfil: { findMany: (a: unknown) => findMany(a) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn({ $queryRaw: async () => [], financeiroPerfil: { findFirst: (a: unknown) => findFirst(a) } }),
  },
}))
const requireFinanceiroPerfilAccessPorPrincipal = vi.fn()
const requireFinanceiroPerfilAccess = vi.fn()

vi.mock("@/lib/gastos/access", () => ({
  requireFinanceiroPerfilAccessPorPrincipal: (...a: unknown[]) => requireFinanceiroPerfilAccessPorPrincipal(...a),
  requireFinanceiroPerfilAccess: (...a: unknown[]) => requireFinanceiroPerfilAccess(...a),
}))
vi.mock("./persistencia", async (importOriginal) => {
  const real = await importOriginal<typeof import("./persistencia")>()
  return { ...real, vinculoDoPrincipal: () => ({ id: "vinc-1", versao: 1 }), verificadorDoPrincipal: () => async () => ({ userId: "u1" }) }
})


const binding = Object.freeze({ userId: "u1", origem: "BINDING_G007" as const })
const web = Object.freeze({ userId: "u1", origem: "SESSAO_WEB" as const })
const app = {} as Parameters<typeof autorizacaoVinculo>[0]

function ctx(tipo: "EMPRESA" | "PESSOAL") {
  return tipo === "EMPRESA"
    ? { ok: true, contexto: { userId: "u1", tipo: "EMPRESA", perfilId: "pf_loja_u1", storeId: "loja-a" } }
    : { ok: true, contexto: { userId: "u1", tipo: "PESSOAL", perfilId: "pf_pessoal_u1" } }
}

beforeEach(() => {
  requireFinanceiroPerfilAccessPorPrincipal.mockReset()
  requireFinanceiroPerfilAccess.mockReset()
})

describe("canal WhatsApp — somente perfil EMPRESA", () => {
  it("padrão de produção é só EMPRESA", () => {
    expect(PERFIS_CANAL_WHATSAPP).toEqual(["EMPRESA"])
    expect(Object.isFrozen(PERFIS_CANAL_WHATSAPP)).toBe(true)
  })

  it("positivo: lista e autoriza o perfil EMPRESA (view e edit)", async () => {
    const porta = autorizacaoVinculo(app)
    expect((await porta.listarPerfis(binding)).map(p => p.ref.tipo)).toEqual(["EMPRESA"])
    requireFinanceiroPerfilAccessPorPrincipal.mockResolvedValue(ctx("EMPRESA"))
    for (const acao of ["view", "edit"] as const) {
      const r = await porta.contexto(binding, { tipo: "EMPRESA", perfilId: "pf_loja_u1", storeId: "loja-a" }, acao)
      expect(r.ok).toBe(true)
    }
    expect(requireFinanceiroPerfilAccessPorPrincipal).toHaveBeenCalledWith(expect.any(Function),
      { tipo: "EMPRESA", perfilId: "pf_loja_u1", storeId: "loja-a" }, "edit")
  })

  it("negativo: PESSOAL não é oferecido para seleção pelo WhatsApp", async () => {
    const perfis = await autorizacaoVinculo(app).listarPerfis(binding)
    expect(perfis.some(p => p.ref.tipo === "PESSOAL")).toBe(false)
  })

  it("negativo: consulta (view) e lançamento (edit) no PESSOAL são recusados sem tocar a autorização G001", async () => {
    const porta = autorizacaoVinculo(app)
    requireFinanceiroPerfilAccessPorPrincipal.mockResolvedValue(ctx("PESSOAL"))
    for (const acao of ["view", "edit"] as const) {
      expect(await porta.contexto(binding, { tipo: "PESSOAL", perfilId: "pf_pessoal_u1" }, acao)).toEqual({ ok: false })
    }
    expect(requireFinanceiroPerfilAccessPorPrincipal).not.toHaveBeenCalled()
  })

  it("negativo: ref EMPRESA forjada que resolve num contexto PESSOAL é recusada", async () => {
    requireFinanceiroPerfilAccessPorPrincipal.mockResolvedValue(ctx("PESSOAL"))
    const r = await autorizacaoVinculo(app).contexto(binding, { tipo: "EMPRESA", perfilId: "pf_pessoal_u1", storeId: "loja-a" }, "edit")
    expect(r).toEqual({ ok: false })
  })

  it("multi-tenant: EMPRESA de outro usuário (userId divergente) continua recusada", async () => {
    requireFinanceiroPerfilAccessPorPrincipal.mockResolvedValue({ ok: true, contexto: { ...ctx("EMPRESA").contexto, userId: "u2" } })
    const r = await autorizacaoVinculo(app).contexto(binding, { tipo: "EMPRESA", perfilId: "pf_loja_u1", storeId: "loja-a" }, "view")
    expect(r).toEqual({ ok: false })
  })

  it("multi-tenant: loja sem acesso (G001 recusa) continua recusada", async () => {
    requireFinanceiroPerfilAccessPorPrincipal.mockResolvedValue({ ok: false })
    const r = await autorizacaoVinculo(app).contexto(binding, { tipo: "EMPRESA", perfilId: "pf_loja_b", storeId: "loja-b" }, "view")
    expect(r).toEqual({ ok: false })
  })

  it("origem diferente de BINDING_G007 (ex.: sessão web) não usa a porta do WhatsApp", async () => {
    const porta = autorizacaoVinculo(app)
    expect(await porta.listarPerfis(web)).toEqual([])
    expect(await porta.contexto(web, { tipo: "EMPRESA", perfilId: "pf_loja_u1", storeId: "loja-a" }, "view")).toEqual({ ok: false })
  })
})

describe("perfil PESSOAL preservado na Web e no Mobile (porta SESSAO_WEB)", () => {
  it("a porta web continua listando PESSOAL e EMPRESA", async () => {
    const perfis = await autorizacaoSessaoWeb.listarPerfis(web)
    expect(perfis.map(p => p.ref.tipo).sort()).toEqual(["EMPRESA", "PESSOAL"])
  })

  it("a porta web continua autorizando consulta e lançamento no PESSOAL", async () => {
    requireFinanceiroPerfilAccess.mockResolvedValue(ctx("PESSOAL"))
    for (const acao of ["view", "edit"] as const) {
      const r = await autorizacaoSessaoWeb.contexto(web, { tipo: "PESSOAL", perfilId: "pf_pessoal_u1" }, acao)
      expect(r.ok).toBe(true)
    }
  })
})
