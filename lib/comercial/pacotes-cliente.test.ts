import { describe, expect, it } from "vitest"
import { BASIC_MODULE_ACCESS, MODULES } from "@/lib/auth/access-policy"
import { modulosDoPacote, pacoteDosModulos, PACOTES_CLIENTE, pacoteSugerido } from "./pacotes-cliente"

describe("pacotes de cliente", () => {
  it("Vendas é o acesso básico; Assistência acrescenta só O.S. e Compat", () => {
    expect(modulosDoPacote("vendas")).toEqual(BASIC_MODULE_ACCESS.modules)
    expect(modulosDoPacote("assistencia")).toEqual([...BASIC_MODULE_ACCESS.modules, "service", "deviceCatalog"])
    for (const p of PACOTES_CLIENTE) for (const m of p.modules) expect(MODULES).toContain(m)
  })
  it("nenhum pacote leva módulo que ainda não está pronto para vender", () => {
    const fora = ["ai", "agent", "marketing", "marketplace", "fiscal", "experiments", "whatsapp"]
    for (const p of PACOTES_CLIENTE) expect(p.modules.filter((m) => fora.includes(m))).toEqual([])
  })
  it("o ramo só sugere; a lista diz qual pacote está em uso", () => {
    expect(pacoteSugerido("assistencia")).toBe("assistencia")
    expect(pacoteSugerido("padaria")).toBe("vendas")
    expect(pacoteDosModulos([...modulosDoPacote("assistencia")].reverse())).toBe("assistencia")
    expect(pacoteDosModulos([...BASIC_MODULE_ACCESS.modules, "finance"])).toBeNull()
  })
})
