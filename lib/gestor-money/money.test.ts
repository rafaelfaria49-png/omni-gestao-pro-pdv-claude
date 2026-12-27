import { describe, expect, it } from "vitest"
import {
  meioDoRotulo,
  centavosParaReais,
  contaParaMeio,
  diasEntreDatasCivil,
  formatarCentavosBRL,
  formatarDataBR,
  hojeSaoPaulo,
  inicioDiaSaoPauloIso,
  meioParaConta,
  normalizarNomeCategoria,
  parseBRLParaCentavos,
  percentualCentavos,
  somarCentavos,
  subtrairCentavos,
  variacaoPercentual,
} from "@/lib/gestor-money/money"

describe("forma escrita no cadastro da conta", () => {
  it("vira meio de pagamento só quando não há dúvida", () => {
    expect(["Dinheiro à Vista", "PIX", "Cartão de Débito", "Boleto", "transferencia"].map(meioDoRotulo)).toEqual(["dinheiro", "pix", "debito", "boleto", "transferencia"])
    expect(["Cartão de Crédito", "A Combinar", "", null, undefined].map(meioDoRotulo)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })
})

describe("conta e meio de pagamento andam juntos", () => {
  const contas = [{ id: "banco", tipo: "banco" }, { id: "gaveta", tipo: "dinheiro" }]

  it("a conta escolhida ajusta o meio", () => {
    expect(meioParaConta(contas, "gaveta", "pix")).toBe("dinheiro")
    expect(meioParaConta(contas, "banco", "dinheiro")).toBe("pix")
    expect(meioParaConta(contas, "banco", "boleto")).toBe("boleto")
  })

  it("o meio escolhido ajusta a conta, e sem conta do tipo certo nada muda", () => {
    expect(contaParaMeio(contas, "banco", "dinheiro")).toBe("gaveta")
    expect(contaParaMeio(contas, "gaveta", "pix")).toBe("banco")
    expect(contaParaMeio(contas, "banco", "debito")).toBe("banco")
    expect(contaParaMeio([contas[0]], "banco", "dinheiro")).toBe("banco")
  })
})

describe("lib/gestor-money/money (precisão exata em centavos)", () => {
  it("soma e subtrai centavos sem erro de ponto flutuante", () => {
    expect(somarCentavos(["10", "20"])).toBe("30")
    expect(somarCentavos(["1999", "2501", "5000"])).toBe("9500")
    expect(subtrairCentavos("10000", "3333")).toBe("6667")
    expect(centavosParaReais("123456")).toBe(1234.56)
  })

  it("converte strings BRL pt-BR para centavos inteiros", () => {
    expect(parseBRLParaCentavos("1.250,90")).toBe("125090")
    expect(parseBRLParaCentavos("R$ 45,5")).toBe("4550")
    expect(parseBRLParaCentavos("120")).toBe("12000")
    expect(parseBRLParaCentavos("0,01")).toBe("1")
    expect(parseBRLParaCentavos("")).toBeNull()
    expect(parseBRLParaCentavos("abc")).toBeNull()
    expect(parseBRLParaCentavos("-10,00")).toBeNull()
  })

  it("formata moeda BRL e datas civis corretamente", () => {
    expect(formatarCentavosBRL("123456").replace(/\u00a0/g, " ")).toBe("R$ 1.234,56")
    expect(formatarDataBR("2026-11-27")).toBe("27/11/2026")
    expect(diasEntreDatasCivil("2026-11-27", "2026-12-02")).toBe(5)
    expect(diasEntreDatasCivil("2026-11-27", "2026-11-25")).toBe(-2)
  })

  it("normaliza nomes de categoria seguindo regra NFKC pt-BR (G002)", () => {
    expect(normalizarNomeCategoria("  Alimentação   Diária ")).toBe("alimentação diária")
    expect(normalizarNomeCategoria("SUPERMERCADO")).toBe("supermercado")
  })

  it("calcula percentuais e variações com segurança", () => {
    expect(percentualCentavos("2500", "10000")).toBe(25)
    expect(percentualCentavos("0", "0")).toBe(0)
    expect(variacaoPercentual("12000", "10000")).toBe(20)
    expect(variacaoPercentual("8000", "10000")).toBe(-20)
    expect(variacaoPercentual("5000", "0")).toBeNull()
  })
})

describe("inicioDiaSaoPauloIso (contrato temporal G004/G005 — regressão CI 07:59 BRT)", () => {
  it("mapeia a data civil para 00:00 em America/Sao_Paulo (03:00Z)", () => {
    expect(inicioDiaSaoPauloIso("2026-11-28")).toBe("2026-11-28T03:00:00.000Z")
    expect(inicioDiaSaoPauloIso("2026-01-01")).toBe("2026-01-01T03:00:00.000Z")
    expect(inicioDiaSaoPauloIso("2024-02-29")).toBe("2024-02-29T03:00:00.000Z")
  })

  it.each([
    ["00:00Z (21:00 BRT do dia anterior)", "2026-11-28T00:00:00.000Z"],
    ["02:59Z (23:59 BRT do dia anterior)", "2026-11-28T02:59:59.000Z"],
    ["03:00Z (00:00 BRT — virada do dia brasileiro)", "2026-11-28T03:00:00.000Z"],
    ["10:59Z (07:59 BRT — horário da falha no CI)", "2026-11-28T10:59:00.000Z"],
    ["11:59Z (08:59 BRT — antes do antigo corte T12:00Z)", "2026-11-28T11:59:59.000Z"],
    ["23:59Z (20:59 BRT)", "2026-11-28T23:59:59.000Z"],
  ])("lançamento de HOJE às %s é elegível na consulta (ocorridoEm <= asOf) e cai no mesmo dia civil", (_rotulo, agoraIso) => {
    const agora = new Date(agoraIso)
    const hoje = hojeSaoPaulo(agora)
    const ocorridoEm = new Date(inicioDiaSaoPauloIso(hoje))
    expect(ocorridoEm.getTime()).toBeLessThanOrEqual(agora.getTime())
    expect(hojeSaoPaulo(ocorridoEm)).toBe(hoje)
  })

  it("data futura permanece fora do saldo até o seu dia começar em São Paulo", () => {
    const agora = new Date("2026-11-28T10:59:00.000Z")
    const amanha = new Date(inicioDiaSaoPauloIso("2026-11-29"))
    expect(amanha.getTime()).toBeGreaterThan(agora.getTime())
    expect(hojeSaoPaulo(amanha)).toBe("2026-11-29")
  })

  it("é determinístico (replay idempotente gera payload idêntico) e rejeita entrada inválida", () => {
    expect(inicioDiaSaoPauloIso("2026-11-28")).toBe(inicioDiaSaoPauloIso("2026-11-28"))
    expect(() => inicioDiaSaoPauloIso("28/11/2026")).toThrow(RangeError)
    expect(() => inicioDiaSaoPauloIso("2026-02-31")).toThrow(RangeError)
  })

  it("dias históricos de horário de verão continuam no mesmo dia civil", () => {
    // 2018-11-04: início do horário de verão (00:00 local não existe)
    const inicioDst = inicioDiaSaoPauloIso("2018-11-04")
    expect(inicioDst).toBe("2018-11-04T03:00:00.000Z")
    expect(hojeSaoPaulo(new Date(inicioDst))).toBe("2018-11-04")
    // 2019-01-15: em horário de verão (UTC-2)
    expect(inicioDiaSaoPauloIso("2019-01-15")).toBe("2019-01-15T02:00:00.000Z")
  })
})
