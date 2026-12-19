/**
 * Omni Loyalty — flags FAIL-CLOSED (GOAL 003 · C0).
 *
 * - Sem env = desligado em todas as lojas. Não há "ligado por padrão" em nenhum ambiente.
 * - `LOYALTY_KILL_SWITCH=1` desliga tudo, mesmo com loja na allowlist.
 * - `LOYALTY_ENABLED_STORE_IDS` = lista separada por vírgula de storeIds. Nenhum curinga.
 * - `NEXT_PUBLIC_LOYALTY_HUB_NAV=1` só mostra o atalho no menu (a rota segue protegida por
 *   `canAccessPage`, e as APIs revalidam a loja no servidor).
 *
 * Ligar em loja real é ativação: exige autorização específica (gate de produção).
 */

/** Referência estática: o Next só embute `NEXT_PUBLIC_*` escrito por extenso. */
export const loyaltyHubNavEnabled = process.env.NEXT_PUBLIC_LOYALTY_HUB_NAV === "1"

export function parseStoreAllowlist(raw: string | undefined | null): ReadonlySet<string> {
  if (!raw) return new Set()
  return new Set(raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0 && s !== "*"))
}

export function isLoyaltyEnabledForStore(storeId: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  if (!storeId) return false
  if (env.LOYALTY_KILL_SWITCH === "1") return false
  return parseStoreAllowlist(env.LOYALTY_ENABLED_STORE_IDS).has(storeId)
}
