import { describe, expect, it, vi } from "vitest"
import { gestorMoneyAtivo, gestorMoneyAtivoParaLoja, liberadaPeloServidor, registrarLojasLiberadas } from "./ativacao"

vi.mock("server-only", () => ({}))

describe("Gestor Money — ativação controlada", () => {
  it.each([undefined, "", "false", "1", "TRUE", "yes", " true"])("desligado por padrão / valor não exato: %j", (v) => {
    expect(gestorMoneyAtivo({ GESTOR_MONEY_ENABLED: v })).toBe(false)
    expect(gestorMoneyAtivoParaLoja("loja-1", { GESTOR_MONEY_ENABLED: v, GESTOR_MONEY_PILOT_STORE_IDS: "loja-1" })).toBe(false)
  })

  it("liga somente com o valor exato \"true\"", () => {
    expect(gestorMoneyAtivo({ GESTOR_MONEY_ENABLED: "true" })).toBe(true)
    expect(gestorMoneyAtivoParaLoja("loja-1", { GESTOR_MONEY_ENABLED: "true" })).toBe(true)
    expect(gestorMoneyAtivoParaLoja("loja-2", { GESTOR_MONEY_ENABLED: "true" })).toBe(true)
  })

  it("com GESTOR_MONEY_PILOT_STORE_IDS definido, restringe ativação estritamente às lojas piloto", () => {
    const env = { GESTOR_MONEY_ENABLED: "true", GESTOR_MONEY_PILOT_STORE_IDS: " loja-1 , loja-piloto " }
    expect(gestorMoneyAtivoParaLoja("loja-1", env)).toBe(true)
    expect(gestorMoneyAtivoParaLoja("loja-piloto", env)).toBe(true)
    expect(gestorMoneyAtivoParaLoja("loja-2", env)).toBe(false)
    expect(gestorMoneyAtivoParaLoja("", env)).toBe(false)
    expect(gestorMoneyAtivoParaLoja(null, env)).toBe(false)
  })
})

describe("Gestor Money — lojas liberadas pela plataforma", () => {
  const env = { GESTOR_MONEY_ENABLED: "true", GESTOR_MONEY_PILOT_STORE_IDS: "loja-1" }

  it("somam às do servidor, saem quando a lista muda e nunca ligam o módulo desligado", () => {
    registrarLojasLiberadas(["cliente-a"])
    expect(gestorMoneyAtivoParaLoja("cliente-a", env)).toBe(true)
    expect(gestorMoneyAtivoParaLoja("cliente-b", env)).toBe(false)
    expect(liberadaPeloServidor("cliente-a", env)).toBe(false)
    expect(gestorMoneyAtivoParaLoja("cliente-a", { ...env, GESTOR_MONEY_ENABLED: "false" })).toBe(false)
    registrarLojasLiberadas([])
    expect(gestorMoneyAtivoParaLoja("cliente-a", env)).toBe(false)
    expect(gestorMoneyAtivoParaLoja("loja-1", env)).toBe(true)
  })
})

describe("Gestor Money desligado — writers canônicos não criam perfil", () => {
  it("dadosFinanceirosEmpresa sem perfil existente: não cria, não trava, só precisão", async () => {
    vi.stubEnv("GESTOR_MONEY_ENABLED", "")
    vi.resetModules()
    vi.doMock("@/lib/prisma", () => ({ prisma: {} }))
    const { dadosFinanceirosEmpresa } = await import("./financeiro-scope")
    const createMany = vi.fn(), queryRaw = vi.fn(), update = vi.fn()
    const db = {
      financeiroPerfil: { findUnique: vi.fn(async () => null), createMany },
      $queryRaw: queryRaw,
      carteiraFinanceira: { findFirst: vi.fn(), update },
      contaPagarTitulo: { findFirst: vi.fn(), update },
      contaReceberTitulo: { findFirst: vi.fn(), update },
    }
    const out = await dadosFinanceirosEmpresa(db as never, "L1", 365.01, { carteiraId: "C1", pagarTituloId: "T1" })
    expect(out).toEqual({ valorCentavos: "36501", valorOriginalLegado: null, precisaoStatus: "CENTAVOS" })
    expect("perfilId" in out).toBe(false)
    expect(createMany).not.toHaveBeenCalled()
    expect(queryRaw).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it("desligado com perfil EMPRESA DESATIVADO de uma ativação anterior: o Financeiro não congela", async () => {
    vi.stubEnv("GESTOR_MONEY_ENABLED", "")
    vi.resetModules()
    vi.doMock("@/lib/prisma", () => ({ prisma: {} }))
    const { dadosFinanceirosEmpresa } = await import("./financeiro-scope")
    const findUnique = vi.fn(async () => ({ id: "P-old", tipo: "EMPRESA", storeId: "L1", ativo: false }))
    const db = { financeiroPerfil: { findUnique, createMany: vi.fn() }, $queryRaw: vi.fn() }
    await expect(dadosFinanceirosEmpresa(db as never, "L1", 10)).resolves.toEqual({ valorCentavos: "1000", valorOriginalLegado: null, precisaoStatus: "CENTAVOS" })
    expect(findUnique).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it("ligado: o mesmo writer provisiona o perfil EMPRESA (contrato G002 preservado)", async () => {
    vi.stubEnv("GESTOR_MONEY_ENABLED", "true")
    vi.resetModules()
    vi.doMock("@/lib/prisma", () => ({ prisma: {} }))
    const { dadosFinanceirosEmpresa } = await import("./financeiro-scope")
    let perfil: { id: string; tipo: string; storeId: string; ativo: boolean } | null = null
    const db = {
      financeiroPerfil: {
        findUnique: vi.fn(async () => perfil),
        createMany: vi.fn(async () => { perfil = { id: "P1", tipo: "EMPRESA", storeId: "L1", ativo: true }; return { count: 1 } }),
      },
      $queryRaw: vi.fn(async () => []),
    }
    const out = await dadosFinanceirosEmpresa(db as never, "L1", 10)
    expect(out).toMatchObject({ perfilId: "P1", valorCentavos: "1000" })
    expect(db.financeiroPerfil.createMany).toHaveBeenCalledOnce()
    vi.unstubAllEnvs()
  })

  it("piloto restrito à loja-1: writer em loja-2 NÃO cria FinanceiroPerfil sem membros", async () => {
    vi.stubEnv("GESTOR_MONEY_ENABLED", "true")
    vi.stubEnv("GESTOR_MONEY_PILOT_STORE_IDS", "loja-1")
    vi.resetModules()
    vi.doMock("@/lib/prisma", () => ({ prisma: {} }))
    const { dadosFinanceirosEmpresa } = await import("./financeiro-scope")
    const createMany = vi.fn()
    const db = {
      financeiroPerfil: { findUnique: vi.fn(async () => null), createMany },
      $queryRaw: vi.fn(),
      contaPagarTitulo: { findFirst: vi.fn(async () => null) },
      contaReceberTitulo: { findFirst: vi.fn(async () => null) },
    }
    const out = await dadosFinanceirosEmpresa(db as never, "loja-2", 42.5)
    expect(out).toEqual({ valorCentavos: "4250", valorOriginalLegado: null, precisaoStatus: "CENTAVOS" })
    expect("perfilId" in out).toBe(false)
    expect(createMany).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })
})
