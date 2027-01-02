import { timingSafeEqual } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { reservedMercadoLivreSeller } from "@/lib/marketplace/mercado-livre/connection-service"
import { meliJson } from "@/lib/marketplace/mercado-livre/http"
import { lifecycleRuntime } from "@/lib/marketplace/mercado-livre/lifecycle/runtime"
import { workLifecycleJob } from "@/lib/marketplace/mercado-livre/lifecycle/worker"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function authorized(authorization: string | null) {
  const key = process.env.MELI_LIFECYCLE_WORKER_KEY
  if (!key || !/^[A-Za-z0-9_-]{43,96}$/.test(key) || !authorization) return false
  const expected = Buffer.from(`Bearer ${key}`)
  const actual = Buffer.from(authorization)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export async function POST(request: Request) {
  const runtime = await lifecycleRuntime()
  if (!runtime || !authorized(request.headers.get("authorization"))) return meliJson({ code: "not_configured" }, 404)
  const storeId = request.headers.get("x-assistec-loja-id")
  if (!storeId || !runtime.config.storeIds.has(storeId) || new URL(request.url).search) {
    return meliJson({ code: "invalid_request" }, 400)
  }
  try {
    const sellerId = await reservedMercadoLivreSeller(prisma, storeId, runtime.config)
    if (!sellerId) return meliJson({ processed: false })
    return meliJson(await workLifecycleJob(runtime.config, {
      storeId, sellerId, appId: runtime.config.clientId, source: runtime.source,
    }))
  } catch {
    return meliJson({ code: "queue_unavailable" }, 503, 30)
  }
}
