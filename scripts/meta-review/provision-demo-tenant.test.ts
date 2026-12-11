import { describe, expect, it } from "vitest"
import { caminhoForaDoRepo, DEMO_MODULES, nomeDeBancoPermitido } from "./provision-demo-tenant"

describe("travas do ambiente demo do App Review", () => {
  it.each(["omnigestao_meta_review_demo", "demo", "app_review"])("aceita banco de demonstração %s", (n) => {
    expect(nomeDeBancoPermitido(n)).toBe(true)
  })
  it.each(["omnigestao_prod", "omnigestao_prod_candidate", "neondb", "postgres", "demo_prod", "PROD_review"])("recusa %s", (n) => {
    expect(nomeDeBancoPermitido(n)).toBe(false)
  })
  it("credenciais só fora do repositório", () => {
    expect(caminhoForaDoRepo("C:/repo/cred.env", "C:/repo")).toBe(false)
    expect(caminhoForaDoRepo("C:/repo/sub/cred.env", "C:/repo")).toBe(false)
    expect(caminhoForaDoRepo("C:/ProgramData/OmniGestao/cred.env", "C:/repo")).toBe(true)
  })
  it("módulos mínimos: sem marketplace, contador, fiscal, IA ou plataforma", () => {
    for (const m of ["marketplace", "accountant", "fiscal", "ai", "agent", "experiments", "pdv", "cash"]) {
      expect(DEMO_MODULES as readonly string[]).not.toContain(m)
    }
    expect(DEMO_MODULES).toContain("whatsapp")
  })
})
