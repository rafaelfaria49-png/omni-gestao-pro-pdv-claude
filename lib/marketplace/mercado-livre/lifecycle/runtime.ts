import "server-only"
import { deploymentEnvironment, isSelfhostRequested } from "@/lib/deploy/deployment-runtime.mjs"
import { mercadoLivreConfig } from "../config"
import type { ReadContext } from "./contracts"

// O aceite M01/M02 e a autorização de capacidades exigem uma futura revisão de código.
const OFFICIAL_ACCEPTANCE = false

export function isolatedLifecycleDatabase(env: Readonly<Record<string, string | undefined>> = process.env) {
  // Laboratório nunca roda em servidor hospedado: nem Vercel, nem self-host.
  if (isSelfhostRequested(env) || env.VERCEL_ENV === "production" || env.VERCEL === "1") return false
  try {
    const url = new URL(env.DATABASE_URL ?? "")
    return env.DIRECT_URL === env.DATABASE_URL && url.protocol === "postgresql:" && url.hostname === "127.0.0.1" &&
      /^\/omni_meli_(?:e2e|lifecycle)(?:_[a-z0-9]{1,20})?$/.test(url.pathname) &&
      !url.search && !url.hash
  } catch {
    return false
  }
}

export function lifecycleRuntime() {
  const config = mercadoLivreConfig()
  if (!config || deploymentEnvironment() === "production") return null
  if (isolatedLifecycleDatabase() && config.testSellersOnly && !config.qaSellerId &&
      config.clientId === "99990001" && config.origin.startsWith("https://127.0.0.1:") &&
      process.env.MELI_E2E_PROVIDER_EVENTS && Reflect.get(globalThis, Symbol.for("omni.meli.fixture-transport")) === true) {
    return { config, source: "synthetic" as const }
  }
  if (OFFICIAL_ACCEPTANCE) return { config, source: "official" as const }
  return null
}

/**
 * Consulta de pedidos reais, só no servidor de teste: `qaSellerId` existe apenas no host QA, com uma loja e um
 * vendedor autorizado, e a chave própria nasce desligada. Só a tela de pedidos usa esta porta. Notificações,
 * worker, sombra, política, recebimento e estoque seguem em `lifecycleRuntime`, fechados para dados oficiais.
 */
export function orderReadRuntime() {
  const laboratory = lifecycleRuntime()
  if (laboratory) return laboratory
  // `qaSellerId` já exige VERCEL_ENV=preview e VERCEL=0. O servidor próprio (produção e staging) fica sempre de fora.
  const config = isSelfhostRequested(process.env) ? null : mercadoLivreConfig()
  if (!config?.qaSellerId || process.env.MELI_QA_ORDER_READ_ENABLED !== "1") return null
  return { config, source: "official" as const }
}

export function requireSyntheticStock(scope: ReadContext) {
  if (scope.source !== "synthetic" || !isolatedLifecycleDatabase()) throw new Error("marketplace_stock_blocked")
}
