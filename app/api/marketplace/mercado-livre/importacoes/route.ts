import { z } from "zod"
import { requireModuleApi } from "@/lib/auth/module-access"
import { requireMarketplaceApi } from "@/lib/marketplace/api-gate"
import { MercadoLivreAdapter } from "@/lib/marketplace/mercado-livre/adapter"
import { MeliFailure } from "@/lib/marketplace/mercado-livre/errors"
import { meliError, meliJson, requireMeliConfig } from "@/lib/marketplace/mercado-livre/http"
import {
  continueMercadoLivreImport, mercadoLivreImportOverview, startMercadoLivreImport,
} from "@/lib/marketplace/mercado-livre/import-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status") }).strict(),
  z.object({ action: z.literal("start") }).strict(),
  z.object({
    action: z.literal("continue"),
    importId: z.string().min(1).max(64).regex(/^[a-z0-9]+$/),
    page: z.number().int().min(0).max(100_000),
  }).strict(),
])

// POST mantém estado e progresso fora do cache GET do service worker.
export async function POST(req: Request) {
  try {
    const denied = await requireModuleApi(req, "marketplace")
    if (denied) return denied
    const gate = await requireMarketplaceApi(req)
    if (!gate.ok) return gate.response
    const config = requireMeliConfig(req, gate.storeId)
    const body = bodySchema.safeParse(await req.json().catch(() => null))
    if (!body.success || new URL(req.url).search) throw new MeliFailure("invalid_request")
    const actor = { storeId: gate.storeId, userId: gate.userId }
    if (body.data.action === "status") return meliJson(await mercadoLivreImportOverview(config, gate.storeId))
    if (body.data.action === "start") return meliJson({ import: await startMercadoLivreImport(config, actor) })
    const progress = await continueMercadoLivreImport(
      config, new MercadoLivreAdapter(config), actor, body.data.importId, body.data.page,
    )
    return meliJson({ import: progress })
  } catch (error) {
    return meliError(error)
  }
}
