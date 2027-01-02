import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ os: [] as unknown[], vendas: [] as unknown[], titulos: [] as Record<string, unknown>[], creditos: [] as unknown[], clientes: [] as { id: string }[], tituloWhere: [] as unknown[], clube: vi.fn(), lojaComClube: false }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/prisma", () => ({ prisma: {
  ordemServico: { findMany: vi.fn(async () => h.os) },
  venda: { findMany: vi.fn(async () => h.vendas) },
  contaReceberTitulo: { findMany: vi.fn(async (a: { where: unknown }) => {
    h.tituloWhere.push(a.where)
    const porNome = JSON.stringify(a.where).includes('"insensitive"')
    return h.titulos.filter((t) => (porNome ? t.mesmoNome : t.ligado))
  }) },
  clienteCredito: { findMany: vi.fn(async () => h.creditos) },
  cliente: { findMany: vi.fn(async () => h.clientes) },
} }))
vi.mock("@/lib/loyalty/flags", () => ({ isLoyaltyEnabledForStore: () => h.lojaComClube }))
vi.mock("@/lib/loyalty/server/program", () => ({ loadActiveContext: h.clube }))
vi.mock("@/lib/loyalty/server/members", () => ({ findMemberByCliente: vi.fn(async () => null) }))
vi.mock("@/lib/loyalty/server/wallet", () => ({ loadLots: vi.fn(async () => []) }))

import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model"
import { dataCurta, filtrarHistorico } from "./cliente-ficha-modelo"
import { lerFichaDoCliente } from "./cliente-ficha"

const LOJA = "loja-a"
const AGORA = new Date("2026-12-27T15:00:00Z")
const maria = { id: "c1", name: "Maria Silva", document: "111.444.777-35" }
const os = (id: string, statusV3: string, total: number, over: Record<string, unknown> = {}) => ({
  id, storeId: LOJA, numero: `OS-${id}`, clienteId: "c1", status: "Aberto", valorTotal: total, valorBase: total, equipamento: "Samsung A54", defeito: "Tela quebrada",
  createdAt: new Date("2026-12-26T13:00:00Z"), updatedAt: new Date("2026-12-26T13:00:00Z"), garantiasOperacionais: [],
  payload: { id, storeId: LOJA, status: statusV3, criadoEm: "2026-12-26T13:00:00.000Z", operacaoStatusV3: statusV3, codigo: `OS-${id}`, equipamento: { marca: "Samsung", modelo: "A54" }, orcamento: { servicos: [{ descricao: "Troca de tela", valor: total, quantidade: 1 }], pecas: [] }, ...over },
})
const titulo = (id: string, valor: number, over: Record<string, unknown> = {}) => ({
  id, storeId: LOJA, localKey: `k-${id}`, descricao: `Conta ${id}`, cliente: "Maria Silva", valor, vencimento: "29/12/2026", status: "pendente", payload: {}, createdAt: AGORA, updatedAt: AGORA, ligado: true, mesmoNome: true, ...over,
})
const venda = (id: string, total: number, over: Record<string, unknown> = {}) => ({
  id, pedidoId: `VDA-${id}`, total, at: new Date("2026-12-12T18:00:00Z"), status: "concluida", payload: { paymentBreakdown: { pix: total } }, contaReceberTituloId: null, itens: [{ nome: "Capinha", quantidade: 1 }], ...over,
})
beforeEach(() => { Object.assign(h, { os: [], vendas: [], titulos: [], creditos: [], clientes: [], tituloWhere: [], lojaComClube: false }); h.clube.mockReset() })

describe("ficha do cliente", () => {
  it("cliente sem movimento: tudo zero, sem Clube quando a loja não usa", async () => {
    const f = await lerFichaDoCliente(LOJA, maria, AGORA)
    expect(f).toMatchObject({ titulos: [], historico: [], aparelhos: [], dinheiro: { deve: 0, naEntrega: 0, credito: 0, ordens: 0, compras: 0, clube: null, semLigacao: { quantas: 0, total: 0 } } })
  })
  it("soma o que deve pelas contas ligadas à O.S. e à venda, cada uma uma vez", async () => {
    h.os = [os("1", "entregue", 380)]
    h.vendas = [venda("9", 120, { contaReceberTituloId: "t2", payload: { paymentBreakdown: { aPrazo: 120 } } })]
    h.titulos = [titulo("t1", 380, { localKey: localKeyContaReceberOSV3(LOJA, "1"), payload: { historico: [{ tipo: "pagamento", valor: 100, at: "2026-12-26T13:00:00Z" }], valorPago: 100 }, status: "parcial" }), titulo("t2", 120)]
    const f = await lerFichaDoCliente(LOJA, maria, AGORA)
    expect(f.dinheiro.deve).toBe(f.titulos.reduce((s, t) => s + t.saldo, 0))
    expect(f.titulos.map((t) => t.chave).sort()).toEqual([localKeyContaReceberOSV3(LOJA, "1"), "k-t2"].sort())
    expect(f.titulos.find((t) => t.osId === "1")).toMatchObject({ descricao: "OS-1" })
    expect(f.historico.map((l) => [l.tipo, l.falta > 0])).toEqual([["os", true], ["compra", true]])
    expect(f.dinheiro.naEntrega).toBe(0)
    expect(filtrarHistorico(f.historico, "falta")).toHaveLength(2)
    expect(JSON.stringify(h.tituloWhere)).toContain(LOJA)
  })
  it("compra parcelada: soma as parcelas em aberto, com a data da próxima, e não mistura pedidos de número parecido", async () => {
    h.vendas = [venda("5", 60, { pedidoId: "VDA-5", contaReceberTituloId: "p1" }), venda("50", 10, { pedidoId: "VDA-50", contaReceberTituloId: "q1" })]
    h.titulos = [
      titulo("p3", 20, { localKey: "pdv-aprazo-VDA-5-3", vencimento: "26/03/2027" }), titulo("p1", 20, { localKey: "pdv-aprazo-VDA-5-1", vencimento: "25/01/2027" }),
      titulo("p2", 20, { localKey: "pdv-aprazo-VDA-5-2", vencimento: "24/02/2027", status: "pago" }), titulo("q1", 10, { localKey: "pdv-aprazo-VDA-50-1", vencimento: "10/01/2027" }),
    ]
    const f = await lerFichaDoCliente(LOJA, maria, AGORA)
    expect(f.titulos).toEqual([
      expect.objectContaining({ descricao: "VDA-50", parcelas: 1, saldo: 10 }),
      expect.objectContaining({ descricao: "VDA-5", parcelas: 2, saldo: 40, vencimento: "25/01/2027", vencido: false }),
    ])
    expect(f.historico.map((l) => [l.codigo, l.falta])).toEqual([["VDA-5", 40], ["VDA-50", 10]])
    expect(f.dinheiro).toMatchObject({ deve: 50, proximoVencimento: "10/01/2027" })
  })
  it("O.S. em andamento sem conta lançada não é dívida: aparece como a pagar na entrega", async () => {
    h.os = [os("1", "em_execucao", 200), os("2", "diagnostico", 90), os("3", "cancelada", 50)]
    const f = await lerFichaDoCliente(LOJA, maria, AGORA)
    expect(f.dinheiro).toMatchObject({ deve: 0, naEntrega: 200, ordens: 2 })
    expect(f.historico.find((l) => l.id === "3")).toMatchObject({ anulada: true, falta: 0, situacao: "Cancelada" })
    expect(f.aparelhos).toEqual([{ nome: "Samsung A54", ordens: 3, ultima: expect.any(String) }])
  })
  it("conta com o mesmo nome e sem ligação avisa, mas não entra na soma; a de outro cadastro vivo nem aparece", async () => {
    h.titulos = [
      titulo("a", 70, { ligado: false }), titulo("b", 30, { ligado: false, payload: { clienteId: "saiu" } }),
      titulo("c", 500, { ligado: false, payload: { clienteId: "outra-maria" } }), titulo("d", 900, { ligado: false, cliente: "Maria Silva Souza" }),
    ]
    h.clientes = [{ id: "outra-maria" }]
    const f = await lerFichaDoCliente(LOJA, maria, AGORA)
    expect(f.dinheiro).toMatchObject({ deve: 0, semLigacao: { quantas: 2, total: 100 } })
  })
  it("venda cancelada ou devolvida fica no histórico e fora da contagem", async () => {
    h.vendas = [venda("1", 75), venda("2", 40, { status: "cancelada" }), venda("3", 60, { status: "parcialmente_devolvida", itens: [{ nome: "A" }, { nome: "B" }, { nome: "C" }] })]
    const f = await lerFichaDoCliente(LOJA, maria, AGORA)
    expect(f.dinheiro.compras).toBe(2)
    expect(f.historico.map((l) => l.situacao)).toEqual(["Pix", "Cancelada", "Devolvida em parte"])
    expect(f.historico[2].titulo).toBe("A e mais 2")
  })
  it("crédito vencido ou zerado não conta", async () => {
    h.creditos = [{ saldoAtual: 25, validoAte: null }, { saldoAtual: 10, validoAte: new Date("2026-01-01") }, { saldoAtual: 5, validoAte: new Date("2027-01-01") }]
    expect((await lerFichaDoCliente(LOJA, maria, AGORA)).dinheiro.credito).toBe(30)
  })
  it("Clube: quem não participa aparece assim; falha na leitura some com o cartão em vez de mostrar zero", async () => {
    h.lojaComClube = true
    h.clube.mockResolvedValueOnce({ program: { name: "Clube da Loja" }, rules: { timezone: "America/Sao_Paulo", identity: { clubName: "Clube RafaCell" } } })
    expect((await lerFichaDoCliente(LOJA, maria, AGORA)).dinheiro.clube).toEqual({ nome: "Clube RafaCell", participa: false, disponivel: 0, aLiberar: 0 })
    h.clube.mockRejectedValueOnce(new Error("sem programa"))
    expect((await lerFichaDoCliente(LOJA, maria, AGORA)).dinheiro.clube).toBeNull()
  })
  it("datas saem no dia da loja", () => {
    expect([dataCurta("2026-12-27T01:30:00.000Z"), dataCurta("1990-04-02"), dataCurta("29/12/2026"), dataCurta("")]).toEqual(["26/12/2026", "02/04/1990", "29/12/2026", ""])
  })
})
