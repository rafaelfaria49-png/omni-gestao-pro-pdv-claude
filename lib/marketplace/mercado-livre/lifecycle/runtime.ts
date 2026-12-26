import "server-only"
import type { Prisma } from "@/generated/prisma"
import { atomicFixtureConfigured, openAtomicStockTx } from "@/lib/estoque/position/atomic-stock"
import { attestFoundationFixture, foundationFixtureUrl } from "@/lib/estoque/position/service"
import { prisma } from "@/lib/prisma"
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

export function parityFixtureConfigured() {
  if (!atomicFixtureConfigured() || ["preview", "production"].includes(process.env.VERCEL_ENV ?? "")) return false
  try {
    return /^\/omni_stock_position_meliparity[a-z0-9]{0,12}$/.test(foundationFixtureUrl().url.pathname)
  } catch {
    return false
  }
}

export async function parityStockScope(tx: Prisma.TransactionClient, scope: ReadContext) {
  if (scope.source !== "synthetic" || scope.appId !== "99990001" || !parityFixtureConfigured()) return null
  return openAtomicStockTx(tx, scope.storeId)
}

export async function lifecycleRuntime() {
  const config = mercadoLivreConfig()
  if (!config || deploymentEnvironment() === "production") return null
  if ((isolatedLifecycleDatabase() || parityFixtureConfigured()) && config.testSellersOnly && !config.qaSellerId &&
      config.clientId === "99990001" && config.origin.startsWith("https://127.0.0.1:") &&
      process.env.MELI_E2E_PROVIDER_EVENTS && Reflect.get(globalThis, Symbol.for("omni.meli.fixture-transport")) === true) {
    if (parityFixtureConfigured()) {
      try {
        await attestFoundationFixture(prisma, foundationFixtureUrl())
      } catch {
        return null
      }
    }
    return { config, source: "synthetic" as const }
  }
  if (OFFICIAL_ACCEPTANCE) return { config, source: "official" as const }
  return null
}
