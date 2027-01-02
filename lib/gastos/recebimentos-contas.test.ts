import { describe, expect, it } from "vitest"
import {
  contaServeParaForma, distribuirRecebimentos, formaRecebimento, lerConfigRecebimentos, lerVendaRecebida, preservarRecebimentos, proximaConfig,
  semRecebimentos, taxaCentavos, vinculoLigado, type ConfigRecebimentos, type MovimentoLido, type RegraRecebimento, type VersaoRecebimentos,
} from "./recebimentos-contas"

const c = (n: number) => BigInt(n)
const inicio = new Date("2026-12-10T12:00:00.000Z")
const dia = (n: number, h = 15) => new Date(Date.UTC(2026, 11, n, h))
const regra = (contaId: string | null, taxas: number[] = [0], prazoDias = 0): RegraRecebimento => ({ contaId, taxas, prazoDias })
const FORMAS: VersaoRecebimentos["formas"] = {
  dinheiro: regra("caixa"), pix: regra("pag", [99]), cartaoDebito: regra("pag", [199]), cartaoCredito: regra("pag", [300, 450, 520]),
}
const config = (formas = FORMAS): ConfigRecebimentos => ({ v: 1, categoriaTaxaId: null, versoes: [{ desde: inicio.toISOString(), formas }] })
const contas = new Map([["pag", { criadaEm: inicio }], ["caixa", { criadaEm: inicio }]])
const mov = (p: Partial<MovimentoLido> & { valor: bigint }): MovimentoLido => ({
  id: "m", tipo: "entrada", origem: "venda", referenciaId: "V1", receberTituloId: null, carteiraId: null, formaPagamento: null, instante: dia(12), ...p,
})
const venda = (breakdown: Record<string, number>, total: number, at = dia(12), parcelas?: unknown) => lerVendaRecebida({ at, total, breakdown, parcelas })!
const rodar = (p: Partial<Parameters<typeof distribuirRecebimentos>[0]>) => distribuirRecebimentos({
  config: config(), contas, movimentos: [], vendas: new Map(), devolucoes: new Map(), recibos: new Map(), ...p,
})
/** Efeito no saldo da conta até uma data, como a consulta soma. */
const saldo = (movimentos: MovimentoLido[], r: ReturnType<typeof rodar>, conta: string, ate = dia(28)) => movimentos.reduce((s, m) => s
  + (r.get(m.id) ?? []).filter(p => p.carteiraId === conta && p.caiEm <= ate).reduce((x, p) => x + (m.tipo === "entrada" ? p.valor - p.taxa : p.taxa - p.valor), c(0)), c(0))

describe("vendas da loja nas contas", () => {
  it("crédito de R$ 100 com 3% cai R$ 97 e guarda R$ 3 de taxa", () => {
    const m = [mov({ valor: c(10000) })]
    const r = rodar({ movimentos: m, vendas: new Map([["V1", venda({ cartaoCredito: 100 }, 100)]]) })
    expect(r.get("m")).toMatchObject([{ carteiraId: "pag", valor: c(10000), taxa: c(300) }])
    expect(saldo(m, r, "pag")).toBe(c(9700))
  })

  it("separa a venda paga de duas formas e usa a taxa de cada parcelamento", () => {
    const m = [mov({ valor: c(30000) })]
    const v = venda({ dinheiro: 50, cartaoCredito: 250 }, 300, dia(12), [{ valor: 150, parcelas: 3 }])
    const r = rodar({ movimentos: m, vendas: new Map([["V1", v]]) })
    expect(saldo(m, r, "caixa")).toBe(c(5000))
    // R$ 100 à vista (3%) e R$ 150 em 3x (5,2%).
    expect(saldo(m, r, "pag")).toBe(c(10000 - 300 + 15000 - 780))
  })

  it("venda cancelada volta a zero, com a taxa devolvida", () => {
    const m = [mov({ valor: c(10000) }), mov({ id: "x", tipo: "saida", origem: "cancelamento_pdv", valor: c(10000), instante: dia(13) })]
    const r = rodar({ movimentos: m, vendas: new Map([["V1", venda({ cartaoCredito: 100 }, 100)]]) })
    expect(saldo(m, r, "pag")).toBe(c(0))
  })

  it("com prazo de 14 dias o dinheiro só entra no dia em que cai, e o cancelamento espera junto", () => {
    const prazo = config({ ...FORMAS, cartaoCredito: regra("pag", [300], 14) })
    const vendas = new Map([["V1", venda({ cartaoCredito: 100 }, 100)]])
    const m = [mov({ valor: c(10000) })]
    const r = rodar({ config: prazo, movimentos: m, vendas })
    expect(saldo(m, r, "pag", dia(20))).toBe(c(0))
    expect(saldo(m, r, "pag", dia(27))).toBe(c(9700))
    const comCancelamento = [...m, mov({ id: "x", tipo: "saida", origem: "cancelamento_pdv", valor: c(10000), instante: dia(13) })]
    const r2 = rodar({ config: prazo, movimentos: comCancelamento, vendas })
    expect(saldo(comCancelamento, r2, "pag", dia(20))).toBe(c(0))
    expect(saldo(comCancelamento, r2, "pag", dia(27))).toBe(c(0))
  })

  it("não soma o que já estava no saldo digitado, mas conta o que ainda ia cair", () => {
    const antes = dia(9)
    const vendas = new Map([["V1", venda({ cartaoCredito: 100 }, 100, antes)]])
    const m = [mov({ valor: c(10000), instante: antes })]
    expect(rodar({ movimentos: m, vendas }).size).toBe(0)
    const r = rodar({ config: config({ ...FORMAS, cartaoCredito: regra("pag", [300], 14) }), movimentos: m, vendas })
    expect(saldo(m, r, "pag")).toBe(c(9700))
  })

  it("não conta venda anterior ao cadastro da própria conta", () => {
    const m = [mov({ valor: c(5000) })]
    const r = rodar({ contas: new Map([["caixa", { criadaEm: dia(20) }]]), movimentos: m, vendas: new Map([["V1", venda({ dinheiro: 50 }, 50)]]) })
    expect(r.size).toBe(0)
  })

  it("devolução sai da forma escolhida; sem forma registrada não é suposta", () => {
    const dev = (id: string, forma: "dinheiro" | "estorno_cartao" | null) => ({ m: mov({ id, tipo: "saida", origem: "devolucao_pdv", referenciaId: id, valor: c(4000), instante: dia(14) }), d: [id, { vendaRef: "V1", forma }] as const })
    const vendas = new Map([["V1", venda({ cartaoCredito: 100 }, 100)]])
    const [a, b, x] = [dev("d1", "dinheiro"), dev("d2", "estorno_cartao"), dev("d3", null)]
    const m = [mov({ valor: c(10000) }), a.m, b.m, x.m]
    const r = rodar({ movimentos: m, vendas, devolucoes: new Map([a.d, b.d, x.d]) })
    expect(saldo(m, r, "caixa")).toBe(c(-4000))
    expect(saldo(m, r, "pag")).toBe(c(9700 - 4000 + 120))
    expect(r.has("d3")).toBe(false)
  })

  it("devolver depois do vínculo uma venda de antes tira o dinheiro da conta de agora", () => {
    const vendas = new Map([["V1", venda({ dinheiro: 80 }, 80, dia(1))]])
    const m = [mov({ valor: c(8000), instante: dia(1) }), mov({ id: "x", tipo: "saida", origem: "cancelamento_pdv", valor: c(8000), instante: dia(15) })]
    expect(saldo(m, rodar({ movimentos: m, vendas }), "caixa")).toBe(c(-8000))
  })

  it("O.S. e fiado recebidos entram pela forma, e o estorno desfaz", () => {
    const m = [
      mov({ id: "r1", origem: "receber", referenciaId: "T1", receberTituloId: "T1", valor: c(15000) }),
      mov({ id: "r2", origem: "receber_parcial", referenciaId: "T2", receberTituloId: "T2", formaPagamento: "pix", valor: c(10000) }),
      mov({ id: "e1", tipo: "saida", origem: "estorno_receber", referenciaId: "T1", valor: c(15000), instante: dia(16) }),
    ]
    const recibos = new Map([["T1", [
      { em: dia(12), formas: [{ forma: null, valor: c(15000) }] },
      { em: dia(12), formas: [{ forma: formaRecebimento("dinheiro"), valor: c(5000) }, { forma: formaRecebimento("debito"), valor: c(10000) }] },
    ]]])
    const antes = rodar({ movimentos: m.slice(0, 2), recibos })
    expect(saldo(m.slice(0, 2), antes, "caixa")).toBe(c(5000))
    expect(saldo(m.slice(0, 2), antes, "pag")).toBe(c(10000 - 199 + 10000 - 99))
    const depois = rodar({ movimentos: m, recibos })
    expect(saldo(m, depois, "caixa")).toBe(c(0))
    expect(saldo(m, depois, "pag")).toBe(c(10000 - 99))
  })

  it("dívida paga no crédito parcelado usa a taxa do número de parcelas", () => {
    const m = [mov({ id: "r1", origem: "receber", referenciaId: "T1", receberTituloId: "T1", valor: c(10000) })]
    const credito = formaRecebimento("cartao_credito")
    const com = (parcelas?: number) =>
      saldo(m, rodar({ movimentos: m, recibos: new Map([["T1", [{ em: dia(12), formas: [{ forma: credito, valor: c(10000), parcelas }] }]]]) }), "pag")
    const aVista = venda({ cartaoCredito: 100 }, 100), em3 = venda({ cartaoCredito: 100 }, 100, dia(12), [{ valor: 100, parcelas: 3 }])
    const daVenda = (v: typeof aVista) => saldo([mov({ valor: c(10000) })], rodar({ movimentos: [mov({ valor: c(10000) })], vendas: new Map([["V1", v]]) }), "pag")
    expect(com()).toBe(daVenda(aVista))
    expect(com(3)).toBe(daVenda(em3))
    expect(com(3)).not.toBe(com())
  })

  it("lançamento que já tem conta escolhida à mão não é tocado", () => {
    expect(rodar({ movimentos: [mov({ valor: c(10000), carteiraId: "outra" })], vendas: new Map([["V1", venda({ pix: 100 }, 100)]]) }).size).toBe(0)
  })

  it("mudar a taxa vale das próximas vendas em diante; corrigir tudo refaz desde o início", () => {
    const novas = { ...FORMAS, pix: regra("pag", [200]) }
    const base = { formas: novas, categoriaTaxaId: null, agora: dia(15), contas }
    const vendas = new Map([["V1", venda({ pix: 100 }, 100)], ["V2", venda({ pix: 100 }, 100, dia(16))]])
    const m = [mov({ valor: c(10000) }), mov({ id: "n", referenciaId: "V2", valor: c(10000), instante: dia(16) })]
    const seguinte = proximaConfig(config(), { ...base, corrigirTudo: false })
    expect(saldo(m, rodar({ config: seguinte, movimentos: m, vendas }), "pag")).toBe(c(20000 - 99 - 200))
    const refeita = proximaConfig(seguinte, { ...base, corrigirTudo: true })
    expect(refeita.versoes).toHaveLength(1)
    expect(saldo(m, rodar({ config: refeita, movimentos: m, vendas }), "pag")).toBe(c(20000 - 400))
    const desligada = proximaConfig(config(), { ...base, formas: { dinheiro: regra(null), pix: regra(null), cartaoDebito: regra(null), cartaoCredito: regra(null) }, corrigirTudo: false })
    expect(vinculoLigado(desligada)).toBe(false)
    expect(saldo(m, rodar({ config: desligada, movimentos: m, vendas }), "pag")).toBe(c(10000 - 99))
  })

  it("a contagem começa no cadastro da conta, também para a forma ligada depois", () => {
    const semCaixa = { ...FORMAS, dinheiro: regra(null) }
    const criadas = new Map([["pag", { criadaEm: inicio }], ["caixa", { criadaEm: dia(11) }]])
    const primeira = proximaConfig(null, { formas: semCaixa, categoriaTaxaId: null, agora: dia(14), contas: criadas, corrigirTudo: false })
    expect(primeira.versoes.map(v => v.desde)).toEqual([inicio.toISOString()])
    const vendas = new Map([["V1", venda({ dinheiro: 40 }, 40)]]), m = [mov({ valor: c(4000) })]
    expect(rodar({ config: primeira, contas: criadas, movimentos: m, vendas }).get("m")).toBeUndefined()
    const comCaixa = proximaConfig(primeira, { formas: FORMAS, categoriaTaxaId: null, agora: dia(16), contas: criadas, corrigirTudo: false })
    expect(saldo(m, rodar({ config: comCaixa, contas: criadas, movimentos: m, vendas }), "caixa")).toBe(c(4000))
  })

  it("dinheiro vivo só vai para caixa; Pix e cartão, não", () => {
    expect(["dinheiro", "caixa", "banco", "credito"].map(t => contaServeParaForma(t, "dinheiro"))).toEqual([true, true, false, false])
    expect(["dinheiro", "banco", "debito", "credito"].map(t => contaServeParaForma(t, "pix"))).toEqual([false, true, true, false])
  })
})

describe("leitura da venda e do cadastro", () => {
  it("absorve até 2 centavos de diferença e recusa o que não fecha", () => {
    expect(venda({ pix: 100 }, 99.99)?.formas.pix).toBe(c(9999))
    expect(venda({ pix: 100 }, 90)).toBeNull()
    expect(lerVendaRecebida({ at: inicio, total: 100, breakdown: undefined, parcelas: undefined })).toBeNull()
  })

  it("fiado e vale ficam fora; carnê fica sem conta", () => {
    const m = [mov({ valor: c(7000) })]
    const r = rodar({ movimentos: m, vendas: new Map([["V1", venda({ pix: 50, carne: 20, aPrazo: 30, creditoVale: 10 }, 110)]]) })
    expect(r.get("m")).toMatchObject([{ carteiraId: "pag", valor: c(5000) }, { carteiraId: null, valor: c(2000) }])
  })

  it("parcelas de um pagamento já corrigido são ignoradas", () => {
    expect(venda({ pix: 50, cartaoCredito: 50 }, 100, dia(12), [{ valor: 100, parcelas: 3 }]).parcelasCredito).toEqual([])
    expect(venda({ cartaoCredito: 100 }, 100, dia(12), [{ valor: 100, parcelas: 99 }, { valor: "100", parcelas: 2 }, null]).parcelasCredito).toEqual([])
  })

  it("reconhece as grafias do sistema e não adivinha as outras", () => {
    expect(["Cartão de Débito", "cartao_credito", "credito", "PIX", "dinheiro"].map(formaRecebimento)).toEqual(["cartaoDebito", "cartaoCredito", "cartaoCredito", "pix", "dinheiro"])
    expect(["misto", "carteira", "boleto", "", null].map(formaRecebimento)).toEqual([null, null, null, null, null])
  })

  it("arredonda meio centavo para cima", () => {
    expect(taxaCentavos(c(1050), 199)).toBe(c(21))
    expect(taxaCentavos(c(100), 50)).toBe(c(1))
  })

  it("o cadastro nunca aparece para a tela de maquininhas nem é apagado por ela", () => {
    const guardado = { recebimentosContas: config() }
    expect(semRecebimentos(guardado)).toBeNull()
    expect(semRecebimentos({ ...guardado, maquininhas: [] })).toEqual({ maquininhas: [] })
    expect(preservarRecebimentos({ maquininhas: [1] }, guardado)).toEqual({ maquininhas: [1], ...guardado })
    expect(preservarRecebimentos({ maquininhas: [1], recebimentosContas: "forjado" }, null)).toEqual({ maquininhas: [1] })
    expect(preservarRecebimentos(null, guardado)).toEqual(guardado)
  })

  it("cadastro ilegível é erro, não saldo errado", () => {
    expect(lerConfigRecebimentos(null)).toBeNull()
    expect(lerConfigRecebimentos({ maquininhas: [] })).toBeNull()
    expect(() => lerConfigRecebimentos({ recebimentosContas: { v: 9 } })).toThrow("recebimentos_config_invalida")
    expect(lerConfigRecebimentos({ recebimentosContas: config() })).toEqual(config())
  })
})
