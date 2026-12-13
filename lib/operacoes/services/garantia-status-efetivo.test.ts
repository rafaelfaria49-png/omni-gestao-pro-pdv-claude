// OPS-V3-A3 · P-4 — status efetivo da garantia operacional na LEITURA (sem escrita).
import { describe, expect, it } from "vitest"
import { statusEfetivoGarantiaOperacional } from "./hydration-service"

const agora = new Date("2026-12-07T12:00:00.000Z")

describe("statusEfetivoGarantiaOperacional", () => {
  it("ativa com fim no passado é lida como expirada", () => {
    expect(statusEfetivoGarantiaOperacional("ativa", new Date("2026-12-07T11:59:59.999Z"), agora)).toBe("expirada")
  })
  it("ativa dentro do prazo (inclusive o instante final) continua ativa", () => {
    expect(statusEfetivoGarantiaOperacional("ativa", new Date("2026-12-07T12:00:00.000Z"), agora)).toBe("ativa")
    expect(statusEfetivoGarantiaOperacional("ativa", new Date("2027-03-07T12:00:00.000Z"), agora)).toBe("ativa")
  })
  it("cancelada e expirada persistidas nunca mudam", () => {
    expect(statusEfetivoGarantiaOperacional("cancelada", new Date("2020-01-01T00:00:00.000Z"), agora)).toBe("cancelada")
    expect(statusEfetivoGarantiaOperacional("expirada", new Date("2030-01-01T00:00:00.000Z"), agora)).toBe("expirada")
  })
})
