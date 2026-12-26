/**
 * Transição de domínio do Desktop (INFRA-OMNI-PRODUCTION-CUTOVER-007).
 *
 * Vendas feitas sem rede ficam no localStorage da ORIGEM em que foram feitas
 * (`assistec-pro-ops-v1[-<loja>]`, `sales[].syncPending === true`). Ao trocar a origem de Produção,
 * as pendentes da origem anterior ficariam presas. Regra: se a origem anterior ainda tiver venda
 * pendente neste perfil, o app abre a origem anterior (que continua no ar durante a transição)
 * até elas sincronizarem; sem pendência, abre a origem nova. Funções puras, sem Electron.
 */
import { LEGACY_PRODUCTION_ORIGIN, PRODUCTION_ORIGIN, type DesktopBuildConfig } from "./build-config"

/** Prefixo das chaves do estado operacional por loja (lib/loja-ativa.tsx → opsKeyForLoja). */
export const OPS_STORAGE_PREFIX = "assistec-pro-ops-v1"

/** Cópias de quarentena (`…:quarentena:<ts>`) são arquivo morto, não fila ativa. */
function isActiveOpsKey(key: string): boolean {
  return (key === OPS_STORAGE_PREFIX || key.startsWith(`${OPS_STORAGE_PREFIX}-`)) && !key.includes(":")
}

/**
 * Conta vendas pendentes num dump `{chave: valor}` do localStorage. Valores ilegíveis contam
 * como 1 pendência (na dúvida, não abandona a origem anterior).
 */
export function countLegacyPendingSales(dump: Readonly<Record<string, string>>): number {
  let pending = 0
  for (const [key, raw] of Object.entries(dump)) {
    if (!isActiveOpsKey(key)) continue
    try {
      const parsed = JSON.parse(raw) as { sales?: unknown }
      if (!Array.isArray(parsed?.sales)) continue
      for (const sale of parsed.sales) {
        if (sale && typeof sale === "object" && (sale as { syncPending?: unknown }).syncPending === true) pending++
      }
    } catch {
      pending++
    }
  }
  return pending
}

export type StartOriginDecision =
  | { readonly origin: string; readonly mode: "primary" }
  | { readonly origin: string; readonly mode: "drain-legacy"; readonly pending: number }

/** Só o canal de Produção apontado para a origem nova consulta a origem anterior. */
export function shouldProbeLegacy(config: Pick<DesktopBuildConfig, "channel" | "origin">): boolean {
  return config.channel === "production" && config.origin === PRODUCTION_ORIGIN
}

/**
 * `legacyPending` = resultado da sonda; `null` quando a sonda falhou (origem anterior fora do ar,
 * redirecionando para outra origem ou tempo esgotado): nesse caso segue a origem nova.
 */
export function chooseStartOrigin(
  config: Pick<DesktopBuildConfig, "channel" | "origin">,
  legacyPending: number | null,
): StartOriginDecision {
  if (shouldProbeLegacy(config) && legacyPending !== null && legacyPending > 0) {
    return { origin: LEGACY_PRODUCTION_ORIGIN, mode: "drain-legacy", pending: legacyPending }
  }
  return { origin: config.origin, mode: "primary" }
}
