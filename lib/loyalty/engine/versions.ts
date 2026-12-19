/**
 * Versões de regras: checksum, escolha da versão vigente num instante e diff para o rascunho
 * ("ALTERADO" na matriz). Puro. Versão publicada é imutável; editar gera rascunho novo.
 */
import type { LoyaltyRulesV1, LoyaltyRulesVersion } from "../contracts/rules"
import { stableHash } from "./hash"

export function rulesChecksum(rules: LoyaltyRulesV1): string {
  return stableHash(rules)
}

/**
 * Versão que vale no instante `at` (commit da venda pelo servidor; OS: maior entre quitação e
 * entrega). Só AGENDADA/VIGENTE/SUPERADA com `effectiveFrom` ≤ at; a mais recente vence.
 */
export function versionAt(versions: readonly LoyaltyRulesVersion[], at: Date): LoyaltyRulesVersion | null {
  let best: LoyaltyRulesVersion | null = null
  for (const v of versions) {
    if (v.status === "RASCUNHO" || !v.effectiveFrom) continue
    if (Date.parse(v.effectiveFrom) > at.getTime()) continue
    if (!best || Date.parse(v.effectiveFrom) > Date.parse(best.effectiveFrom!) || (v.effectiveFrom === best.effectiveFrom && v.number > best.number)) best = v
  }
  return best
}

export type RulesChange = { path: string; from: unknown; to: unknown }

/** Diferenças folha a folha (arrays por índice; categorias e níveis por código). */
export function rulesDiff(prev: LoyaltyRulesV1, next: LoyaltyRulesV1): RulesChange[] {
  const out: RulesChange[] = []
  const keyed = (path: string, v: unknown): unknown => {
    if (!Array.isArray(v)) return v
    if ((path === "tiers" || path === "categories" || path === "perks") && v.every((x) => x && typeof x === "object" && "code" in x)) {
      return Object.fromEntries(v.map((x: { code: string }) => [x.code, x]))
    }
    return v
  }
  const walk = (a: unknown, b: unknown, path: string) => {
    const A = keyed(path, a), B = keyed(path, b)
    if (A && B && typeof A === "object" && typeof B === "object") {
      const keys = new Set([...Object.keys(A as object), ...Object.keys(B as object)])
      for (const k of keys) walk((A as Record<string, unknown>)[k], (B as Record<string, unknown>)[k], path ? `${path}.${k}` : k)
      return
    }
    if (JSON.stringify(A) !== JSON.stringify(B)) out.push({ path, from: A, to: B })
  }
  walk(prev, next, "")
  return out
}
