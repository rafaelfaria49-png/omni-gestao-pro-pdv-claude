import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ aggregate: vi.fn(), parciais: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { venda: { aggregate: h.aggregate } } }))
vi.mock("@/lib/vendas/devolvido-parcial", () => ({ devolvidoEmVendasParciais: h.parciais }))

import { ticketMedioDasVendas } from "./ticket-medio"

const at = { gte: new Date("2027-01-01T03:00:00Z"), lt: new Date("2027-02-01T03:00:00Z") }

describe("ticketMedioDasVendas", () => {
  beforeEach(() => vi.clearAllMocks())

  it("desconta a devolução parcial e deixa canceladas e devolvidas de fora", async () => {
    h.aggregate.mockResolvedValue({ _sum: { total: 200 }, _count: { id: 3 } })
    h.parciais.mockResolvedValue([{ at: at.gte, devolvido: 50 }])
    expect(await ticketMedioDasVendas("loja-x", at)).toEqual({ ticketMedio: 50, vendas: 3 })
    expect(h.aggregate.mock.calls[0][0].where).toEqual({ storeId: "loja-x", at, status: { notIn: ["cancelada", "devolvida"] } })
    expect(h.parciais).toHaveBeenCalledWith("loja-x", { at })
  })

  it("sem vendas no período, é zero", async () => {
    h.aggregate.mockResolvedValue({ _sum: { total: null }, _count: { id: 0 } })
    h.parciais.mockResolvedValue([])
    expect(await ticketMedioDasVendas("loja-x", at)).toEqual({ ticketMedio: 0, vendas: 0 })
  })
})
