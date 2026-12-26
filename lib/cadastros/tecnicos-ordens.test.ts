import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
import { somarOrdensPorTecnico, type GrupoOrdensTecnico } from "./tecnicos-ordens"

const grupo = (over: Partial<GrupoOrdensTecnico>): GrupoOrdensTecnico => ({
  tecnicoId: null, tecnicoNome: null, statusV3: null, operacaoStatus: null, status: null, quantidade: 1, ...over,
})

describe("somarOrdensPorTecnico", () => {
  const tecnicos = [{ id: "t1", name: "José Antônio" }, { id: "t2", name: "Rita" }]

  it("soma pelo id e, na falta, pelo nome; pronta ainda é aberta; cancelada não conta", () => {
    expect(somarOrdensPorTecnico(tecnicos, [
      grupo({ tecnicoId: "t1", tecnicoNome: "Nome antigo", status: "entregue", quantidade: 3 }),
      grupo({ tecnicoId: "tec:jose-antonio", tecnicoNome: "JOSE  ANTONIO", statusV3: "recebida", status: "pronta", quantidade: 2 }),
      grupo({ tecnicoId: "t1", tecnicoNome: "José Antônio", status: "pronta" }),
      grupo({ tecnicoId: "t1", tecnicoNome: "José Antônio", status: "cancelada", quantidade: 9 }),
      grupo({ tecnicoId: "tec:fulano", tecnicoNome: "Fulano", status: "aberta", quantidade: 9 }),
    ])).toEqual({ t1: { abertas: 3, entregues: 3 }, t2: { abertas: 0, entregues: 0 } })
  })
})
