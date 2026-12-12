import "server-only"
import { mercadoLivreConfig } from "../config"
import type { ReadContext } from "./contracts"

// O aceite M01/M02 e a autorização de capacidades exigem uma futura revisão de código.
const OFFICIAL_ACCEPTANCE = false

export function isolatedLifecycleDatabase(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (env.VERCEL_ENV === "production" || env.VERCEL === "1") return false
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
  if (!config || process.env.VERCEL_ENV === "production") return null
  if (isolatedLifecycleDatabase() && config.testSellersOnly && !config.qaSellerId &&
      config.clientId === "99990001" && config.origin.startsWith("https://127.0.0.1:") &&
      process.env.MELI_E2E_PROVIDER_EVENTS && Reflect.get(globalThis, Symbol.for("omni.meli.fixture-transport")) === true) {
    return { config, source: "synthetic" as const }
  }
  if (OFFICIAL_ACCEPTANCE) return { config, source: "official" as const }
  return null
}

export function requireSyntheticStock(scope: ReadContext) {
  if (scope.source !== "synthetic" || !isolatedLifecycleDatabase()) throw new Error("marketplace_stock_blocked")
}
