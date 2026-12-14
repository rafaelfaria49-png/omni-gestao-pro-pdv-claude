import { requireModuleApi } from "@/lib/auth/module-access"
import { requireMarketplaceApi } from "@/lib/marketplace/api-gate"
import { commercialRequest, type SyntheticScope } from "@/lib/marketplace/mercado-livre/commercial/contracts"
import { realized } from "@/lib/marketplace/mercado-livre/commercial/realized"
import { catalogContext, draft, history, mutate, overview, quote } from "@/lib/marketplace/mercado-livre/commercial/service"
import { reservedMercadoLivreSeller } from "@/lib/marketplace/mercado-livre/connection-service"
import { MeliFailure } from "@/lib/marketplace/mercado-livre/errors"
import { meliError, meliJson, requireMeliConfig } from "@/lib/marketplace/mercado-livre/http"
import { identifier } from "@/lib/marketplace/mercado-livre/lifecycle/contracts"
import { lifecycleRuntime } from "@/lib/marketplace/mercado-livre/lifecycle/runtime"
import { prisma } from "@/lib/prisma"
import { z } from "zod"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const requestSchema = z.union([commercialRequest, z.object({ action: z.literal("catalog"), productId: identifier }).strict()])
const bodyLimit = 50_000

async function parse(req: Request) {
  if (!req.body || Number(req.headers.get("content-length")) > bodyLimit ||
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null
  const reader = req.body.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let text = ""
  let size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > bodyLimit) return null
      text += decoder.decode(chunk.value, { stream: true })
    }
    return requestSchema.parse(JSON.parse(text + decoder.decode()))
  } catch {
    return null
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

export async function POST(req: Request) {
  try {
    // Falha fechada também no Preview. Nenhum banco, conta de venda ou provedor externo é acessado.
    const lab = await lifecycleRuntime()
    if (lab?.source !== "synthetic") return meliJson({ enabled: false, code: "commercial_lab_only" }, 404)
    const denied = await requireModuleApi(req, "marketplace")
    if (denied) return denied
    const gate = await requireMarketplaceApi(req)
    if (!gate.ok) return gate.response
    const config = requireMeliConfig(req, gate.storeId)
    const input = await parse(req)
    if (!input || new URL(req.url).search) throw new MeliFailure("invalid_request")
    const sellerId = await reservedMercadoLivreSeller(prisma, gate.storeId, config)
    if (!sellerId) throw new MeliFailure("reconnect_required")
    const scope: SyntheticScope = { storeId: gate.storeId, sellerId, appId: config.clientId, source: "synthetic" }
    if ("mutationId" in input) return meliJson(await mutate(scope, gate.userId, input))
    if (input.action === "catalog") return meliJson(await catalogContext(prisma, scope, input.productId))
    if (input.action === "quote") return meliJson({ estimate: await quote(prisma, scope, input.quote) })
    if (input.action === "validate") return meliJson({ validation: await draft(prisma, scope, input.draft) })
    if (input.action === "history") return meliJson(await history(prisma, scope, input.id))
    if (input.action === "realized") {
      const report = await realized(prisma, scope, input.orderId)
      return report ? meliJson({ report }) : meliJson({ code: "order_not_found" }, 404)
    }
    return meliJson({ enabled: true, source: "synthetic", ...await overview(prisma, scope, input.q) })
  } catch (error) {
    return meliError(error)
  }
}
