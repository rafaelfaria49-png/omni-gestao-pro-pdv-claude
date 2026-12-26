/** Foto na lista de produtos: só quando a tela pede, sem derrubar a lista e sem cobrar loja que não usa fotos. */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ midias: vi.fn(), fotos: vi.fn(), acesso: vi.fn(async (storeId: string) => ({ storeId })) }))
const linha = (id: string) => ({ id, name: `Produto ${id}`, sku: id, barcode: null, category: "Capas", brand: null, supplierName: null, stock: 1, precoCusto: 5, price: 10, warrantyDays: 0, active: true, metadata: null })
vi.mock("@/auth", () => ({ auth: async () => null }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/lib/auth/module-access", async (original) => ({ ...(await original<object>()), requireModuleAction: vi.fn(async () => {}) }))
vi.mock("@/lib/cadastros/cadastros-action-access", async (original) => ({ ...(await original<object>()), requireCadastrosActionAccess: h.acesso }))
vi.mock("@/lib/cadastros/produtos-listagem-sql", async (original) => ({ ...(await original<object>()), consultarProdutosSql: async () => ({ ok: true, rows: [linha("p1"), linha("p2")], total: 2 }) }))
vi.mock("@/lib/cadastros/produto-ficha/fotos-storage", () => ({ lerFotosConfig: h.fotos }))
vi.mock("@/lib/prisma", () => {
  const prisma = { productMedia: { findMany: h.midias } }
  return { prisma, withPrismaSafe: async (fn: (db: unknown) => unknown, reserva: unknown) => { try { return await fn(prisma) } catch { return reserva } } }
})

import { listProdutosPaginado } from "./cadastros"

const foto = { productId: "p1", url: "https://fotos.example.invalid/p1.webp", isPrimary: true, type: "image", createdAt: new Date() }
const fotos = async (comFoto = true) => (await listProdutosPaginado("loja-a", { comFoto })).produtos.map((p) => p.foto)

beforeEach(() => { vi.clearAllMocks(); h.midias.mockResolvedValue([foto]); h.fotos.mockReturnValue({}) })

describe("listProdutosPaginado com foto", () => {
  it("loja com fotos: capa de quem tem e null para quem falta, só da própria loja", async () => {
    expect(await fotos()).toEqual([foto.url, null])
    expect(h.midias).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ where: { storeId: "loja-a", productId: { in: ["p1", "p2"] } } }))
  })
  it("loja sem fotos ligadas: campo ausente, para não cobrar foto", async () => {
    h.fotos.mockReturnValue(null); h.midias.mockResolvedValue([])
    expect(await fotos()).toEqual([undefined, undefined])
  })
  it("exportação não consulta fotos e falha na leitura não derruba a lista", async () => {
    expect(await fotos(false)).toEqual([undefined, undefined]); expect(h.midias).not.toHaveBeenCalled()
    h.midias.mockRejectedValue(new Error("banco"))
    expect(await fotos()).toEqual([undefined, undefined])
  })
})
