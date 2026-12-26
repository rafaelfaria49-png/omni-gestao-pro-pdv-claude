import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  ordem: [] as string[],
  modulo: vi.fn(async (_loja: string, _modulo: string) => { h.ordem.push("modulo") }),
  acesso: vi.fn(async (loja: string, _perfil: string) => { h.ordem.push("acesso"); return { storeId: loja, session: { user: { id: "u1" } } } }),
  sql: vi.fn(async (_input: Record<string, unknown>): Promise<unknown> => ({ ok: true, rows: [], total: 0 })),
}))
vi.mock("@/lib/auth/module-access", () => ({ requireModuleAction: h.modulo, requirePlatformAction: vi.fn() }))
vi.mock("@/lib/cadastros/cadastros-action-access", () => ({
  requireCadastrosActionAccess: h.acesso, requireCadastrosActionSession: vi.fn(), requireCadastrosStoreAccess: vi.fn(),
}))
vi.mock("@/lib/cadastros/clientes-listagem-sql", () => ({ consultarClientesSql: h.sql, consultarEtiquetasClientes: vi.fn(async () => []), MENSAGEM_ERRO_LISTA_CLIENTES: "erro" }))
vi.mock("@/lib/prisma", () => ({ prisma: {}, withPrismaSafe: vi.fn() }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), unstable_noStore: vi.fn() }))

import { buscarEmpresaPorCnpj, buscarEnderecoPorCep } from "./cadastro-consultas"
import { conferirTelefoneCliente } from "./cadastros"

const buscar = vi.fn(async () => new Response(JSON.stringify({ logradouro: "Praça da Sé", bairro: "Sé", localidade: "São Paulo", uf: "SP" })))
const linha = (id: string, phone: string | null, tags: unknown = null) => ({
  id, name: "Mariana de Teste", phone, email: null, document: "", kind: "PF", city: "Itaí", tags, active: true,
  totalGasto: 1240.5, ultimaCompra: new Date("2026-12-12T15:00:00Z"),
})

beforeEach(() => { vi.clearAllMocks(); h.ordem.length = 0; h.sql.mockResolvedValue({ ok: true, rows: [], total: 0 }); vi.stubGlobal("fetch", buscar) })
afterEach(() => vi.unstubAllGlobals())

describe("CEP e CNPJ nas fichas", () => {
  it("confere módulo e loja antes de consultar fora", async () => {
    expect(await buscarEnderecoPorCep("loja-a", "01001-000")).toMatchObject({ ok: true, endereco: { rua: "Praça da Sé" } })
    expect(h.ordem).toEqual(["modulo", "acesso"])
    expect(h.modulo).toHaveBeenCalledWith("loja-a", "catalog"); expect(h.acesso).toHaveBeenCalledWith("loja-a", "hub")
    expect(buscar).toHaveBeenCalledOnce()
  })
  it("sem permissão, nada sai do sistema", async () => {
    for (const portao of [h.modulo, h.acesso]) {
      portao.mockRejectedValueOnce(new Error("Sem permissão"))
      await expect(buscarEnderecoPorCep("loja-b", "01001000")).rejects.toThrow("Sem permissão")
      portao.mockRejectedValueOnce(new Error("Sem permissão"))
      await expect(buscarEmpresaPorCnpj("loja-b", "11222333000181")).rejects.toThrow("Sem permissão")
    }
    expect(buscar).not.toHaveBeenCalled()
  })
})

describe("Telefone já cadastrado", () => {
  it("acha o dono do número só na loja pedida, com ou sem máscara e 55", async () => {
    h.sql.mockResolvedValue({ ok: true, total: 3, rows: [linha("parecido", "149999910019"), linha("dono", "+55 (14) 99999-1001", { address: { street: "Rua A, 45", number: "45", neighborhood: "Centro", cep: "18730-000", state: "SP" } }), linha("vazio", null)] })
    const r = await conferirTelefoneCliente("loja-a", "(14) 99999-1001")
    expect(h.sql).toHaveBeenCalledWith({ storeId: "loja-a", q: "14999991001", page: 1, pageSize: 20 })
    expect(r).toMatchObject({ ok: true, cliente: {
      id: "dono", ultimaCompra: "12/12/2026", totalGasto: 1240.5, endereco: "Rua A, 45",
      enderecoPartes: { rua: "Rua A", numero: "45", bairro: "Centro", cep: "18730-000" },
    } })
  })
  it("editando, não acusa a própria pessoa", async () => {
    h.sql.mockResolvedValue({ ok: true, total: 1, rows: [linha("dono", "14999991001")] })
    expect(await conferirTelefoneCliente("loja-a", "14999991001", "dono")).toEqual({ ok: true, cliente: null })
  })
  it("número incompleto não consulta; falha não vira “telefone novo”", async () => {
    expect(await conferirTelefoneCliente("loja-a", "99999-10")).toEqual({ ok: true, cliente: null })
    expect(h.sql).not.toHaveBeenCalled()
    h.sql.mockResolvedValue({ ok: false })
    expect(await conferirTelefoneCliente("loja-a", "14999991001")).toEqual({ ok: false })
  })
  it("sem permissão, não olha o cadastro", async () => {
    h.acesso.mockRejectedValueOnce(new Error("Sem permissão"))
    await expect(conferirTelefoneCliente("loja-b", "14999991001")).rejects.toThrow("Sem permissão")
    expect(h.sql).not.toHaveBeenCalled()
  })
})
