import { describe, expect, it } from "vitest"
import { parseQuantityBase, stockUnitKey, physicalIdentity, parseDeltaBase } from "./contracts"
import { classifyPositionProduct } from "./profile"

describe("Posição física de estoque · contratos", () => {
  it("converte quilos em gramas exatos e mantém quantidades acima da precisão Number", () => {
    expect(parseQuantityBase("3.250", "KG")).toBe(BigInt(3250))
    expect(parseQuantityBase("0.001", "KG")).toBe(BigInt(1))
    expect(parseQuantityBase("9007199254740993", "G")).toBe(BigInt("9007199254740993"))
    expect(parseDeltaBase("-9007199254740993")).toBe(BigInt("-9007199254740993"))
    for (const bad of ["1.0001", "0.1e3", "1,002", "1\n", "-1", " 5", "9223372036854775808"]) {
      expect(() => parseQuantityBase(bad, "KG")).toThrow("INVALID_QUANTITY")
    }
    expect(() => parseQuantityBase("2.5", "UN")).toThrow("INVALID_QUANTITY")
  })

  it("preserva uma identidade simples explícita e recusa variante e serial na mesma unidade", () => {
    const identity = { productId: "p1", warehouseId: "w1", variantId: null, apparatusId: null }
    expect(stockUnitKey(identity)).toBe("simple")
    expect(stockUnitKey({ ...identity, variantId: "v1" })).toBe("variant:v1")
    expect(physicalIdentity.safeParse({ ...identity, variantId: "v1", apparatusId: "s1" }).success).toBe(false)
  })

  it("usa a grade relacional e põe declarações divergentes em revisão", () => {
    const grade = { gradeId: "g1", grade: { ativo: true } }
    const declaration = { contract: "omni.vestuario.catalog", version: 1, mode: "COM_GRADE", gradeId: "g1" }
    expect(classifyPositionProduct({ metadata: { vestuario: declaration }, vestuarioGrade: grade })).toEqual({ kind: "VARIANT", unit: "UNIT" })
    expect(classifyPositionProduct({ metadata: { vestuario: declaration }, vestuarioGrade: null })).toBeNull()
    expect(classifyPositionProduct({ metadata: { vestuario: { ...declaration, gradeId: "g2" } }, vestuarioGrade: grade })).toBeNull()
    expect(classifyPositionProduct({ metadata: { serializedDevice: { version: 2 } }, vestuarioGrade: null })).toBeNull()
    expect(classifyPositionProduct({
      metadata: { comercial: { version: 1, modoVenda: "peso", unidade: "KG", basePreco: "KG" } }, vestuarioGrade: null,
    })).toEqual({ kind: "SIMPLE", unit: "GRAM" })
  })
})
