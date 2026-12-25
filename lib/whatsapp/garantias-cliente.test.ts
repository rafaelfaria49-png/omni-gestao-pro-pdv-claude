import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({ conversa: vi.fn(), ordens: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { whatsAppConversation: { findFirst: db.conversa }, ordemServico: { findMany: db.ordens } } }))
import { garantiasDaConversa } from "./garantias-cliente"

const DIA = 86_400_000
const ha = (dias: number) => new Date(Date.now() - dias * DIA)
const linha = (id: string, payload: object | null, extra: object = {}) => ({
  id, storeId: "loja-a", numero: id, clienteId: "cli", defeito: "tela", status: "Entregue", payload, createdAt: ha(60), updatedAt: ha(30),
  equipamento: "Galaxy A54", garantiasOperacionais: [], ...extra,
})
const entregue = (dias: number, garantiaPrevista: object | null) => ({
  id: "x", codigo: "x", storeId: "loja-a", status: "entregue", entregueEm: ha(dias).toISOString(), entregaV3: { entregueEm: ha(dias).toISOString() },
  ...(garantiaPrevista ? { aberturaV3: { garantiaPrevista } } : {}),
})
beforeEach(() => { db.conversa.mockReset().mockResolvedValue({ clienteId: "cli" }); db.ordens.mockReset() })

describe("garantia das OS do cliente da conversa", () => {
  it("usa a regra de Operações: ativa, vencida e sem definição", async () => {
    db.ordens.mockResolvedValue([
      linha("ativa", entregue(20, { modelo: "personalizado", prazoDias: 90 })),
      linha("vencida", entregue(100, { modelo: "personalizado", prazoDias: 90 })),
      linha("indefinida", entregue(5, null)),
      linha("sem-dados", null),
    ])
    const r = await garantiasDaConversa("loja-a", "conv")
    expect(r.map((g) => [g.osId, g.situacao])).toEqual([["ativa", "ativa"], ["vencida", "vencida"], ["indefinida", "nenhuma"], ["sem-dados", "nenhuma"]])
    expect(r[0].ate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(Math.abs(Date.parse(r[0].ate!) - (Date.now() + 70 * DIA))).toBeLessThan(2 * DIA)
    expect(r[2].ate).toBeNull()
  })
  it("mostra cada serviço quando as garantias são diferentes", async () => {
    const os = entregue(100, null)
    const servico = (id: string, descricao: string, dias: number) => ({ id, descricao, garantiaModeloId: "personalizado", prazoGarantiaDias: dias })
    db.ordens.mockResolvedValue([linha("dois", { ...os, orcamento: { status: "aprovado", servicos: [servico("a", "Troca de tela", 365), servico("b", "Bateria", 90)], pecas: [] } })])
    const [g] = await garantiasDaConversa("loja-a", "conv")
    expect(g.situacao).toBe("ativa")
    expect(g.servicos.map((s) => [s.descricao, s.situacao])).toEqual([["Troca de tela", "ativa"], ["Bateria", "vencida"]])
  })
  it("só lê a loja e o cliente da conversa, e não devolve o conteúdo da OS", async () => {
    db.ordens.mockResolvedValue([linha("um", { ...entregue(1, { modelo: "personalizado", prazoDias: 90 }), cliente: { nome: "Fulano", telefone: "1499" }, senhaAparelho: "1234" })])
    const r = await garantiasDaConversa("loja-a", "conv")
    expect(db.conversa.mock.calls[0][0].where).toEqual({ id: "conv", storeId: "loja-a" })
    expect(db.ordens.mock.calls[0][0].where).toMatchObject({ storeId: "loja-a", clienteId: "cli" })
    expect(Object.keys(r[0]).sort()).toEqual(["ate", "osId", "servicos", "situacao"])
    expect(JSON.stringify(r)).not.toMatch(/Fulano|1234/)
  })
  it("conversa sem cliente ligado (ou de outra loja) não procura OS", async () => {
    db.conversa.mockResolvedValue(null)
    expect(await garantiasDaConversa("loja-a", "conv")).toEqual([])
    db.conversa.mockResolvedValue({ clienteId: null })
    expect(await garantiasDaConversa("loja-a", "conv")).toEqual([])
    expect(db.ordens).not.toHaveBeenCalled()
  })
})
