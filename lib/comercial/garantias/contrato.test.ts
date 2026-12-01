import { describe, expect, it } from "vitest"
import {
  GARANTIA_CONTRATUAL_MAX_DIAS, TEXTO_VICIO_OCULTO, calcularGarantiaItem, lerGarantiasGravadas, tipoItemDaLinha, validarGarantiasPedido,
} from "./contrato"

describe("calculadora de garantia por item (VC-07)", () => {
  it("durável: 90 dias legais da entrega (CDC art. 26, II)", () => {
    const g = calcularGarantiaItem({ inicio: "2026-11-27", duravel: true, contratualDias: 0 })
    expect(g).toMatchObject({ inicio: "2026-11-27", legal: { dias: 90, base: "CDC art. 26, II" }, contratualFim: null, legalFim: "2027-02-25", coberturaFim: "2027-02-25", totalDias: 90 })
  })
  it("não durável: 30 dias legais (CDC art. 26, I)", () => {
    const g = calcularGarantiaItem({ inicio: "2026-11-27", duravel: false, contratualDias: 0 })
    expect(g).toMatchObject({ legal: { dias: 30, base: "CDC art. 26, I" }, legalFim: "2026-12-27", coberturaFim: "2026-12-27", totalDias: 30 })
  })
  it("contratual é ADITIVA: a legal corre após o fim da contratual (soma)", () => {
    const g = calcularGarantiaItem({ inicio: "2026-11-27", duravel: true, contratualDias: 90 })
    expect(g.contratualFim).toBe("2027-02-25")
    expect(g.legalFim).toBe("2027-05-26")
    expect(g.coberturaFim).toBe("2027-05-26")
    expect(g.totalDias).toBe(180)
  })
  it("início é a entrega efetiva informada (retroativa), não o dia do registro", () => {
    const g = calcularGarantiaItem({ inicio: "2026-11-20", duravel: false, contratualDias: 10 })
    expect(g).toMatchObject({ inicio: "2026-11-20", contratualFim: "2026-11-30", coberturaFim: "2026-12-30" })
  })
  it("fabricante e fornecedor são informativos: nunca estendem nem reduzem a legal", () => {
    const base = calcularGarantiaItem({ inicio: "2026-11-27", duravel: true, contratualDias: 0 })
    const comFab = calcularGarantiaItem({
      inicio: "2026-11-27", duravel: true, contratualDias: 0,
      fabricante: { texto: "Garantia Samsung", meses: 12 }, fornecedor: { texto: "Distribuidora X", dias: 365 },
    })
    expect(comFab.legalFim).toBe(base.legalFim)
    expect(comFab.coberturaFim).toBe(base.coberturaFim)
    expect(comFab.totalDias).toBe(90)
    expect(comFab.fabricante).toEqual({ texto: "Garantia Samsung", meses: 12 })
    expect(comFab.textos.join("\n")).toContain("Não substitui nem reduz a garantia legal")
  })
  it("textos imprimíveis sempre ressalvam o vício oculto (art. 26 §3º) e citam a entrega", () => {
    const g = calcularGarantiaItem({ inicio: "2026-11-27", duravel: true, contratualDias: 30, tipo: "servico" })
    expect(g.textos).toContain(TEXTO_VICIO_OCULTO)
    expect(g.textos[0]).toContain("serviço durável")
    expect(g.textos[0]).toContain("27/11/2026")
    expect(g.textos.join(" ")).not.toMatch(/sem garantia|não há garantia/i)
  })
  it("entrada inválida lança (o contrato valida antes)", () => {
    expect(() => calcularGarantiaItem({ inicio: "2026-02-30", duravel: true, contratualDias: 0 })).toThrow()
    expect(() => calcularGarantiaItem({ inicio: "2026-11-27", duravel: true, contratualDias: GARANTIA_CONTRATUAL_MAX_DIAS + 1 })).toThrow()
  })
  it("tipo da linha vem do itemType existente", () => {
    expect(tipoItemDaLinha({ itemType: "servico" })).toBe("servico")
    expect(tipoItemDaLinha({ itemType: "produto" })).toBe("produto")
    expect(tipoItemDaLinha({ serviceId: "s1" })).toBe("servico")
  })
})

describe("validação do pedido de garantias", () => {
  const linhas = [
    { name: "Fone Bluetooth", itemType: "produto" },
    { name: "Troca de tela", itemType: "servico" },
    { name: "iPhone 13", deviceSale: { version: 1, aparelhoId: "a" } },
  ]
  it("calcula por linha e ordena por lineIndex", () => {
    const r = validarGarantiasPedido([
      { lineIndex: 1, duravel: true, contratualDias: 0 },
      { lineIndex: 0, duravel: true, contratualDias: 90, tipo: "peca", fabricante: { texto: "JBL", meses: 12 } },
    ], linhas, "2026-11-27")
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.garantias.map((g) => [g.lineIndex, g.tipo, g.descricao])).toEqual([[0, "peca", "Fone Bluetooth"], [1, "servico", "Troca de tela"]])
    expect(r.garantias[0].coberturaFim).toBe("2027-05-26")
  })
  it("recusa aparelho, linha repetida/inexistente, durável ausente, contratual inválida ou acima do teto", () => {
    expect(validarGarantiasPedido([{ lineIndex: 2, duravel: true, contratualDias: 0 }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_APARELHO" })
    expect(validarGarantiasPedido([{ lineIndex: 0, duravel: true }, { lineIndex: 0, duravel: true }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_LINHA_INVALIDA" })
    expect(validarGarantiasPedido([{ lineIndex: 9, duravel: true }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_LINHA_INVALIDA" })
    expect(validarGarantiasPedido([{ lineIndex: 0 }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_DURAVEL_OBRIGATORIO" })
    expect(validarGarantiasPedido([{ lineIndex: 0, duravel: true, contratualDias: -1 }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_CONTRATUAL_INVALIDA" })
    expect(validarGarantiasPedido([{ lineIndex: 0, duravel: true, contratualDias: 1.5 }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_CONTRATUAL_INVALIDA" })
    expect(validarGarantiasPedido([{ lineIndex: 0, duravel: true, contratualDias: 1826 }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_CONTRATUAL_ACIMA_DO_LIMITE" })
    expect(validarGarantiasPedido([{ lineIndex: 0, duravel: true, contratualDias: 1825 }], linhas, "2026-11-27").ok).toBe(true)
    expect(validarGarantiasPedido([], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIAS_INVALIDAS" })
    expect(validarGarantiasPedido("x", linhas, "2026-11-27")).toMatchObject({ code: "GARANTIAS_INVALIDAS" })
  })
  it("fabricante/fornecedor precisam de texto e prazo coerentes (nunca presumidos)", () => {
    expect(validarGarantiasPedido([{ lineIndex: 0, duravel: true, fabricante: { texto: "JBL" } }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_FABRICANTE_INVALIDA" })
    expect(validarGarantiasPedido([{ lineIndex: 0, duravel: true, fabricante: { texto: "", meses: 12 } }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_FABRICANTE_INVALIDA" })
    expect(validarGarantiasPedido([{ lineIndex: 0, duravel: true, fornecedor: { texto: "Dist", dias: 0 } }], linhas, "2026-11-27")).toMatchObject({ code: "GARANTIA_FORNECEDOR_INVALIDA" })
  })
  it("leitura do gravado ignora lixo e versões desconhecidas", () => {
    const r = validarGarantiasPedido([{ lineIndex: 0, duravel: false }], linhas, "2026-11-27")
    const garantias = r.ok ? r.garantias : []
    expect(lerGarantiasGravadas({ comercial: { versao: 1, garantias } })).toHaveLength(1)
    expect(lerGarantiasGravadas({ comercial: { versao: 1, garantias: [{ lineIndex: 0 }, null] } })).toHaveLength(0)
    expect(lerGarantiasGravadas({ comercial: { versao: 2, garantias } })).toHaveLength(0)
    expect(lerGarantiasGravadas(null)).toHaveLength(0)
  })
})
