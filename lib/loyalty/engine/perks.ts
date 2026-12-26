/**
 * Benefícios fixos do nível (película, check-up, limpeza, prioridade, ofertas, kit). Configuração
 * simples, sem motor de automação: o motor só diz o que o nível tem e quanto ainda pode usar; o
 * atendente registra o uso. Benefício manual nunca vira saldo nem dinheiro.
 */
import type { LoyaltyRulesV1, PerkDef, PerkTierValue } from "../contracts/rules"
import { formatBRL } from "./money"

export type PerkSurface = PerkDef["surfaces"][number]

export type PerkView = {
  code: string
  label: string
  kind: PerkDef["kind"]
  /** Texto curto pronto para PDV/OS/portal: "10% off", "1 por ano", "Sim", "R$ 10,00 off". */
  valueText: string
  customerText: string
  usesLeft: number | null
  available: boolean
}

function valueText(kind: PerkDef["kind"], v: PerkTierValue): string {
  if (kind === "DESCONTO_PERCENTUAL" && v.discountBp) return `${(v.discountBp / 100).toLocaleString("pt-BR")}% off`
  if (kind === "DESCONTO_FIXO" && v.discountCentavos) return `${formatBRL(v.discountCentavos)} off`
  if (v.allowance) {
    const per = v.allowance.periodMonths === 12 ? "por ano" : `a cada ${v.allowance.periodMonths} meses`
    return `${v.allowance.uses} ${per}`
  }
  return "Sim"
}

/** Benefícios ativos do nível numa superfície. `usedInPeriod`: usos já registrados na janela de cada benefício. */
export function perksForTier(rules: LoyaltyRulesV1, tierCode: string, surface: PerkSurface, usedInPeriod: Record<string, number> = {}): PerkView[] {
  return rules.perks.flatMap((p) => {
    const v = p.byTier[tierCode]
    if (!v?.enabled || !p.surfaces.includes(surface)) return []
    const usesLeft = v.allowance ? Math.max(0, v.allowance.uses - (usedInPeriod[p.code] ?? 0)) : null
    return [{ code: p.code, label: p.label, kind: p.kind, valueText: valueText(p.kind, v), customerText: p.customerText, usesLeft, available: usesLeft === null || usesLeft > 0 }]
  })
}

/** Primeiro nível ACIMA do atual que libera algo novo (para "No Silver: check-up gratuito…"). */
export function nextTierPerkTeaser(rules: LoyaltyRulesV1, tierCode: string): { tierCode: string; tierLabel: string; perkLabels: string[] } | null {
  const idx = rules.tiers.findIndex((t) => t.code === tierCode)
  for (let i = idx + 1; i < rules.tiers.length; i++) {
    const next = rules.tiers[i]
    const gained = rules.perks.filter((p) => p.byTier[next.code]?.enabled && !p.byTier[tierCode]?.enabled).map((p) => p.label)
    if (gained.length) return { tierCode: next.code, tierLabel: next.label, perkLabels: gained }
  }
  return null
}
