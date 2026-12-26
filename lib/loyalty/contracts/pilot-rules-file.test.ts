import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { parseLoyaltyRules } from "./rules"

// Regras recomendadas do piloto loja-1 (docs/modules/FIDELIZACAO_PILOTO_LOJA1.md): o arquivo
// é usado na ativação (POST /api/loyalty/config) e precisa continuar válido no schema do Clube.
describe("regras do piloto loja-1", () => {
  const raw = JSON.parse(readFileSync(join(process.cwd(), "docs/modules/fidelizacao-piloto-loja-1.rules.json"), "utf8"))
  const rules = parseLoyaltyRules(raw)

  it("valida no schema e usa níveis em português", () => {
    expect(rules.tiers.map((t) => t.label)).toEqual(["Essencial", "Plus", "Premium", "VIP"])
  })

  it("mapeia categorias do estoque só para categorias existentes do Clube", () => {
    const codes = new Set(rules.categories.map((c) => c.code))
    const targets = Object.values(rules.categoryMapping ?? {})
    expect(targets.length).toBeGreaterThan(0)
    for (const t of targets) expect(codes.has(t)).toBe(true)
  })

  it("começa sem benefícios e com orçamento de R$ 500", () => {
    expect(rules.perks).toEqual([])
    expect(rules.budget.monthlyCentavos).toBe(50_000)
  })
})
