import { describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ queryRaw: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: h.queryRaw } }))
import { consultarClientesSql, resolverConsultaClientes } from "./clientes-listagem-sql"

describe("resolverConsultaClientes", () => {
  it("limita página e tamanho e ignora ordem, tipo e status desconhecidos", () => {
    expect(resolverConsultaClientes({ storeId: " a ", page: -3, pageSize: 9999, orderBy: { field: "document; drop", direction: "asc" }, filters: { tipo: "X", status: "todos", etiqueta: "todos" } }))
      .toMatchObject({ storeId: "a", limit: 200, offset: 0, campo: "", asc: false, desc: false, tipo: "", usarStatus: false, usarEtiqueta: false })
    expect(resolverConsultaClientes({ storeId: "a", page: 3, pageSize: 50 })).toMatchObject({ limit: 50, offset: 100 })
    expect(resolverConsultaClientes({ storeId: "a", page: Number.NaN, pageSize: Number.NaN })).toMatchObject({ limit: 100, offset: 0 })
  })
  it("números soltos casam com telefone e documento; número junto de nome não", () => {
    expect(resolverConsultaClientes({ storeId: "a", q: "(14) 999" })).toMatchObject({ usarDigitos: true, digitos: "14999" })
    expect(resolverConsultaClientes({ storeId: "a", q: "João 1195" })).toMatchObject({ usarDigitos: false, chave: "joao 1195" })
    expect(resolverConsultaClientes({ storeId: "a", q: "14" })).toMatchObject({ usarDigitos: false })
  })
})

describe("consultarClientesSql", () => {
  it("falha vira erro explícito, sem lista e sem o termo digitado no registro", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    h.queryRaw.mockRejectedValueOnce(new Error("detalhe com João 11999"))
    expect(await consultarClientesSql({ storeId: "a", q: "João" })).toEqual({ ok: false })
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/João|11999/)
    log.mockRestore()
  })
  it("loja vazia não consulta o banco", async () => {
    h.queryRaw.mockClear()
    expect(await consultarClientesSql({ storeId: "" })).toEqual({ ok: true, rows: [], total: 0 })
    expect(h.queryRaw).not.toHaveBeenCalled()
  })
})
