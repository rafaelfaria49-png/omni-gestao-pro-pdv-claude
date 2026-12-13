import { describe, expect, it } from "vitest"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"
import { chaveOsAquisicao, identificacaoDaOS } from "./os-aquisicao"

const body = "35678920001234"
const IMEI = body + String(luhnCheckDigit(body))

describe("identificação do aparelho a partir da OS (VC-08a) — nunca inventa", () => {
  it("IMEI válido da prova de entrada + marca/modelo/cor da OS", () => {
    const r = identificacaoDaOS({
      equipamento: { marca: "Samsung", modelo: "A54", numeroSerie: "" },
      provaEntradaV3: { identificacao: { imei: IMEI, modelo: "Galaxy A54", cor: "Preto" } },
    })
    expect(r).toEqual({ marca: "Samsung", modelo: "Galaxy A54", cor: "Preto", imei1: IMEI, serial: null, identificacaoPendente: false, fonte: "imei" })
  })
  it("fallback canônico: `equipamento.numeroSerie` com IMEI válido", () => {
    expect(identificacaoDaOS({ equipamento: { marca: "Apple", modelo: "iPhone 12", numeroSerie: IMEI } })).toMatchObject({ imei1: IMEI, fonte: "imei" })
  })
  it("IMEI com dígito verificador errado não vira IMEI; série alfanumérica vira série", () => {
    const errado = IMEI.slice(0, 14) + String((Number(IMEI[14]) + 1) % 10)
    expect(identificacaoDaOS({ equipamento: { marca: "X", modelo: "Y", numeroSerie: errado } })).toMatchObject({ imei1: null, serial: null, identificacaoPendente: true, fonte: "nenhuma" })
    expect(identificacaoDaOS({ equipamento: { marca: "Apple", modelo: "MacBook", numeroSerie: "c02xk1abjg5h" } })).toMatchObject({ imei1: null, serial: "C02XK1ABJG5H", fonte: "serial" })
    expect(identificacaoDaOS({ provaEntradaV3: { identificacao: { serial: "R58N-123" } } })).toMatchObject({ serial: "R58N-123", fonte: "serial" })
  })
  it("OS sem identificador → identificação pendente (sem valor inventado)", () => {
    expect(identificacaoDaOS({ equipamento: { marca: "Motorola", modelo: "G8" } })).toMatchObject({ imei1: null, serial: null, identificacaoPendente: true, marca: "Motorola", modelo: "G8" })
    expect(identificacaoDaOS(null)).toMatchObject({ marca: "", modelo: "", identificacaoPendente: true })
    expect(identificacaoDaOS({ equipamento: { numeroSerie: "não sei!" } })).toMatchObject({ serial: null, identificacaoPendente: true })
  })
  it("chave de idempotência por OS + operação", () => {
    expect(chaveOsAquisicao("os1", "op_12345678")).toBe("os-aquisicao:os1:op_12345678")
  })
})
