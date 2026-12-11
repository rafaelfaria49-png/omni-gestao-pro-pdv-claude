/**
 * Padaria KG × motor de trocas #401 — matemática e validação de linhas vendidas por peso.
 * Contrato do proprietário: mínimo 0,001 kg (3 casas); nunca acima do vendido; crédito
 * proporcional aos centavos pagos, última devolução absorve o arredondamento; venda mista
 * KG+UN; política KG desligada nunca bloqueia UN; condição da mercadoria é explícita.
 */
import { describe, expect, it } from "vitest"
import {
  TROCA_PAYLOAD_SCHEMA,
  gramasExatas,
  liquidosPorLinha,
  linhasComDisponibilidade,
  linhasDaVenda,
  statusVendaAposDevolucoes,
  validarLinhasDevolucao,
  valorDevolucaoLinha,
  verificarLinhasKg,
  type DevolucaoPersistida,
  type PoliticaKgDevolucao,
} from "./troca-disponibilidade"

const PERMITIDO: PoliticaKgDevolucao = { permitido: true }
const DESATIVADO: PoliticaKgDevolucao = { permitido: false, code: "TROCA_KG_DESATIVADA_LOJA", message: "desativada" }

/** Venda manual KG mista: pão 0,350 kg × R$ 20/kg = R$ 7,00 + 2 refrigerantes UN. */
const payload = {
  manualKgSale: "classic-manual-kg-v1",
  lines: [
    { inventoryId: "pao", produtoId: "pao", itemId: "iv-pao", name: "Pão francês", quantity: 0.35, quantityUnit: "KG", unitPrice: 20, lineTotal: 7 },
    { inventoryId: "refri", produtoId: "refri", itemId: "iv-refri", name: "Refrigerante", quantity: 2, unitPrice: 6, lineTotal: 12 },
  ],
}
const itensBanco = [
  { id: "iv-pao", inventoryId: "pao", quantidade: null, quantidadeKg: "0.350000000000000000000000000000" },
  { id: "iv-refri", inventoryId: "refri", quantidade: 2, quantidadeKg: null },
]

function linhas(devs: DevolucaoPersistida[] = [], p: unknown = payload, itens = itensBanco, manual = true) {
  const base = verificarLinhasKg(linhasDaVenda(p, []), { vendaManualKg: manual, itens })
  return linhasComDisponibilidade(base, devs).linhas
}

function devKg(localId: string, gramas: number, at: string, lineIndex = 0): DevolucaoPersistida {
  return {
    id: localId,
    localId,
    tipo: "troca",
    at,
    payload: { schema: TROCA_PAYLOAD_SCHEMA, linhas: [{ lineIndex, quantidade: gramas / 1000, gramas }] },
    itens: [{ inventoryId: "pao", nome: "Pão francês", quantidade: null, quantidadeKg: (gramas / 1000).toFixed(3) }],
  }
}

describe("gramasExatas", () => {
  it("aceita até 3 casas e mínimo 1 g; recusa 4 casas, zero, negativo e notação", () => {
    expect(gramasExatas("0.001")).toBe(1)
    expect(gramasExatas("0.350")).toBe(350)
    expect(gramasExatas("0.35")).toBe(350)
    expect(gramasExatas(5)).toBe(5000)
    expect(gramasExatas("0.0005")).toBeNull()
    expect(gramasExatas("0")).toBeNull()
    expect(gramasExatas("-1")).toBeNull()
    expect(gramasExatas("1e3")).toBeNull()
    expect(gramasExatas("0,350")).toBeNull()
  })
})

describe("verificarLinhasKg — identidade contra venda_itens", () => {
  it("linha KG confirmada pelo ItemVenda (peso idêntico) vira devolvível em gramas", () => {
    const [pao, refri] = linhas()
    expect(pao).toMatchObject({ kgGramas: 350, itemInventoryId: "pao", destino: "venda_por_peso", disponivel: 0.35 })
    expect(refri).toMatchObject({ kgGramas: null, porPeso: false, disponivel: 2 })
  })

  it("fail-closed: sem marcador manual KG, peso divergente ou itemId desconhecido", () => {
    expect(linhas([], payload, itensBanco, false)[0]!.kgGramas).toBeNull()
    expect(linhas([], payload, [{ ...itensBanco[0]!, quantidadeKg: "0.351" } as never, itensBanco[1]!])[0]!.kgGramas).toBeNull()
    expect(linhas([], payload, [{ ...itensBanco[0]!, id: "outro" }, itensBanco[1]!])[0]!.kgGramas).toBeNull()
    expect(linhas([], payload, [{ ...itensBanco[0]!, quantidade: 1 } as never, itensBanco[1]!])[0]!.kgGramas).toBeNull()
  })

  it("peso legado sem quantityUnit KG nunca vira gramas", () => {
    const legado = { manualKgSale: "classic-manual-kg-v1", lines: [{ ...payload.lines[0]!, quantityUnit: undefined, vendaPorPeso: true }] }
    expect(linhas([], legado)[0]!.kgGramas).toBeNull()
  })
})

describe("valor proporcional ao pago (centavos × gramas)", () => {
  const [pao] = linhas()
  it("exemplo do proprietário: 0,350 kg a R$ 20/kg devolvido inteiro = R$ 7,00", () => {
    expect(valorDevolucaoLinha(pao!, 7, 0, 0.35)).toBe(7)
  })

  it("parciais somam exatamente o líquido; a última absorve o arredondamento", () => {
    const linha = { ...pao!, kgGramas: 3, quantity: 0.003 }
    const v1 = valorDevolucaoLinha(linha, 0.1, 0, 0.001)
    const v2 = valorDevolucaoLinha(linha, 0.1, 0.001, 0.001)
    const v3 = valorDevolucaoLinha(linha, 0.1, 0.002, 0.001)
    expect(Math.round((v1 + v2 + v3) * 100)).toBe(10)
    expect([v1, v2, v3].every((v) => v >= 0.03 && v <= 0.04)).toBe(true)
  })

  it("desconto global rateado: crédito usa o líquido da linha, não o bruto", () => {
    const base = verificarLinhasKg(linhasDaVenda(payload, []), { vendaManualKg: true, itens: itensBanco })
    const liq = liquidosPorLinha(17, base) // R$ 2,00 de desconto em 19,00
    expect(Math.round((liq[0]! + liq[1]!) * 100)).toBe(1700)
    expect(valorDevolucaoLinha(base[0]!, liq[0]!, 0, 0.35)).toBe(liq[0])
  })
})

describe("validarLinhasDevolucao — KG", () => {
  const liq = [7, 12]
  it("0,100 kg apto volta ao estoque com valor proporcional (R$ 2,00)", () => {
    const r = validarLinhasDevolucao(linhas(), [{ lineIndex: 0, quantidadeKg: "0.100", naoRevendavel: false }], liq, PERMITIDO)
    expect(r).toMatchObject({ ok: true, valorTotal: 2 })
    if (r.ok) expect(r.linhas[0]).toMatchObject({ gramas: 100, quantidade: 0.1, naoRevendavel: false })
  })

  it("nunca acima do vendido, considerando devoluções anteriores", () => {
    const devs = [devKg("D1", 300, "2026-12-01T10:00:00Z")]
    const l = linhas(devs)
    expect(l[0]).toMatchObject({ devolvido: 0.3, disponivel: 0.05 })
    const r = validarLinhasDevolucao(l, [{ lineIndex: 0, quantidadeKg: "0.051", naoRevendavel: false }], liq, PERMITIDO)
    expect(r).toMatchObject({ ok: false, code: "DEVOLUCAO_ACIMA_DO_DISPONIVEL" })
    const ok = validarLinhasDevolucao(l, [{ lineIndex: 0, quantidadeKg: "0.050", naoRevendavel: true }], liq, PERMITIDO)
    // 300 g já devolvidos = R$ 6,00; o restante (50 g) recebe exatamente R$ 1,00.
    expect(ok).toMatchObject({ ok: true, valorTotal: 1 })
  })

  it("exige peso válido (até 3 casas) e condição explícita", () => {
    const l = linhas()
    for (const kg of ["0", "0.0001", "abc", ""]) {
      expect(validarLinhasDevolucao(l, [{ lineIndex: 0, quantidadeKg: kg, naoRevendavel: false }], liq, PERMITIDO)).toMatchObject({ ok: false, code: "QUANTIDADE_KG_INVALIDA" })
    }
    expect(validarLinhasDevolucao(l, [{ lineIndex: 0, quantidade: 1, naoRevendavel: false }], liq, PERMITIDO)).toMatchObject({ ok: false, code: "QUANTIDADE_KG_INVALIDA" })
    expect(validarLinhasDevolucao(l, [{ lineIndex: 0, quantidadeKg: "0.100" }], liq, PERMITIDO)).toMatchObject({ ok: false, code: "CONDICAO_MERCADORIA_OBRIGATORIA_KG" })
  })

  it("política da loja desligada recusa KG mas NÃO bloqueia a linha UN da mesma venda", () => {
    const l = linhas()
    expect(validarLinhasDevolucao(l, [{ lineIndex: 0, quantidadeKg: "0.100", naoRevendavel: false }], liq, DESATIVADO)).toMatchObject({ ok: false, code: "TROCA_KG_DESATIVADA_LOJA" })
    const un = validarLinhasDevolucao(l, [{ lineIndex: 1, quantidade: 1 }], liq, DESATIVADO)
    expect(un).toMatchObject({ ok: true, valorTotal: 6 })
  })

  it("venda mista KG+UN no mesmo pedido; UN recusa quantidadeKg", () => {
    const l = linhas()
    const r = validarLinhasDevolucao(l, [{ lineIndex: 0, quantidadeKg: "0.350", naoRevendavel: false }, { lineIndex: 1, quantidade: 2 }], liq, PERMITIDO)
    expect(r).toMatchObject({ ok: true, valorTotal: 19 })
    expect(validarLinhasDevolucao(l, [{ lineIndex: 1, quantidadeKg: "1" }], liq, PERMITIDO)).toMatchObject({ ok: false, code: "QUANTIDADE_INVALIDA" })
  })

  it("linha por peso fora do contrato continua recusada mesmo com política permitida", () => {
    const l = linhas([], payload, itensBanco, false)
    expect(validarLinhasDevolucao(l, [{ lineIndex: 0, quantidadeKg: "0.100", naoRevendavel: false }], liq, PERMITIDO)).toMatchObject({ ok: false, code: "DEVOLUCAO_POR_PESO_NAO_SUPORTADA" })
  })

  it("status: devolução total em gramas fecha a venda como devolvida", () => {
    const l = linhas([devKg("D1", 350, "2026-12-01T10:00:00Z")])
    expect(l[0]!.disponivel).toBe(0)
    expect(statusVendaAposDevolucoes("concluida", l)).not.toBe(statusVendaAposDevolucoes("concluida", linhas()))
  })
})
