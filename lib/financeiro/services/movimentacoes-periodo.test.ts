import { beforeEach, describe, expect, it, vi } from "vitest"

const findMany = vi.hoisted(() => vi.fn(async (_args: { where: unknown }) => []))
vi.mock("@/lib/prisma", () => ({ prisma: { movimentacaoFinanceira: { findMany } } }))

import { listMovimentacoes } from "./movimentacoes-service"

/** O filtro de datas que chegou ao banco, sem o restante do escopo da loja. */
async function periodo(dataInicial?: string, dataFinal?: string) {
  await listMovimentacoes("loja-1", { dataInicial, dataFinal })
  const where = findMany.mock.calls[0]![0].where as { storeId: string; AND: [{ AND: [unknown, unknown] }, unknown] }
  expect(where.storeId).toBe("loja-1")
  return where.AND[0].AND[1]
}

describe("período das movimentações", () => {
  beforeEach(() => findMany.mockClear())

  it("um dia vale inteiro no horário da loja, até a meia-noite, pelo dia em que o dinheiro andou", async () => {
    const quando = { gte: new Date("2026-12-27T03:00:00.000Z"), lt: new Date("2026-12-28T03:00:00.000Z") }
    expect(await periodo("2026-12-27", "2026-12-27")).toEqual({ OR: [{ ocorridoEm: quando }, { ocorridoEm: null, createdAt: quando }] })
  })

  it("instante exato continua exato, e sem datas não há filtro", async () => {
    const quando = { gte: new Date("2026-12-27T10:00:00.000Z"), lte: new Date("2026-12-27T11:00:00.000Z") }
    expect(await periodo("2026-12-27T10:00:00.000Z", "2026-12-27T11:00:00.000Z")).toEqual({ OR: [{ ocorridoEm: quando }, { ocorridoEm: null, createdAt: quando }] })
    findMany.mockClear()
    expect(await periodo()).toEqual({})
  })
})
