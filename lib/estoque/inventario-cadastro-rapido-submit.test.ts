import { afterEach, describe, expect, it, vi } from "vitest"
import { criarProdutoRapido } from "./inventario-cadastro-rapido-submit"

const FORM = { barcode: "7891000000017", nome: "Capinha sintética", quantidade: 3, precoVenda: 25 }
const criado = { id: "p1", name: "Capinha sintética", sku: null, barcode: "7891000000017", stock: 3 }

afterEach(() => { vi.unstubAllGlobals() })

describe("criarProdutoRapido — número da tentativa", () => {
  it("cada confirmação manda um número próprio, no formato aceito pelo servidor", async () => {
    const enviar = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true, produto: criado }, { status: 201 }))
    vi.stubGlobal("fetch", enviar)
    expect(await criarProdutoRapido("loja-2", FORM)).toMatchObject({ ok: true, produtoId: "p1" })
    await criarProdutoRapido("loja-2", FORM)

    const numeros = enviar.mock.calls.map(([, init]) => new Headers(init.headers).get("Idempotency-Key"))
    for (const numero of numeros) expect(numero).toMatch(/^[A-Za-z0-9.:_-]{8,160}$/)
    expect(new Set(numeros).size).toBe(2)
  })

  it("código que já era de outro produto continua oferecendo o existente", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ type: "DUPLICATE_PRODUCT", field: "barcode", produto: criado }, { status: 409 })))
    expect(await criarProdutoRapido("loja-2", FORM)).toMatchObject({ ok: "duplicate", produto: { id: "p1" } })
  })
})
