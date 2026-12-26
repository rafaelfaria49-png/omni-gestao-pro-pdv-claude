import { routeMercadoLivreNotification } from "@/lib/marketplace/mercado-livre/connection-service"
import { meliJson } from "@/lib/marketplace/mercado-livre/http"
import { readNotification } from "@/lib/marketplace/mercado-livre/lifecycle/ingress"
import { acceptNotification, auditUnroutable } from "@/lib/marketplace/mercado-livre/lifecycle/queue"
import { lifecycleRuntime } from "@/lib/marketplace/mercado-livre/lifecycle/runtime"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const lifecycle = await lifecycleRuntime()
  if (!lifecycle) return meliJson({ code: "not_configured" }, 404)
  const event = await readNotification(request)
  if (!event || event.appId !== lifecycle.config.clientId) return meliJson({ code: "invalid_request" }, 400)
  try {
    const result = await routeMercadoLivreNotification(lifecycle.config, event.sellerId, (tx, storeId) =>
      acceptNotification(tx, { storeId, sellerId: event.sellerId, appId: event.appId, source: lifecycle.source }, event))
    if (result === null) await auditUnroutable(event.appId, lifecycle.source)
    if (result === "limited") return meliJson({ code: "intake_limited" }, 429, 300)
    return meliJson({ received: true })
  } catch {
    return meliJson({ code: "persistence_unavailable" }, 503, 30)
  }
}
