import { z } from "zod"
import { requireModuleApi } from "@/lib/auth/module-access"
import { requireMarketplaceApi } from "@/lib/marketplace/api-gate"
import { MeliFailure } from "@/lib/marketplace/mercado-livre/errors"
import { meliError, meliJson, requireMeliConfig } from "@/lib/marketplace/mercado-livre/http"
import {
  confirmMercadoLivreLink, listMercadoLivreListings, removeMercadoLivreLink, searchMercadoLivreLinkTargets,
} from "@/lib/marketplace/mercado-livre/link-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    view: z.enum(["all", "unlinked", "linked", "not_seen"]),
    q: z.string().max(120),
    page: z.number().int().min(0).max(10_000),
  }).strict(),
  z.object({ action: z.literal("search"), q: z.string().max(120) }).strict(),
  z.object({
    action: z.literal("confirm"),
    externalListingId: id,
    expectedVersion: z.number().int().min(1),
    produtoId: id,
    varianteId: id.nullable(),
    acknowledgeExistingLinks: z.boolean(),
  }).strict(),
  z.object({ action: z.literal("remove"), externalListingId: id, linkId: id }).strict(),
])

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
    const input = body.data
    switch (input.action) {
      case "list":
        return meliJson(await listMercadoLivreListings(config, gate.storeId, input.view, input.q, input.page))
      case "search":
        return meliJson({ targets: await searchMercadoLivreLinkTargets(gate.storeId, input.q) })
      case "confirm":
        return meliJson(await confirmMercadoLivreLink(config, actor, {
          externalListingId: input.externalListingId, expectedVersion: input.expectedVersion, produtoId: input.produtoId,
          varianteId: input.varianteId, acknowledgeExistingLinks: input.acknowledgeExistingLinks,
        }))
      case "remove":
        return meliJson(await removeMercadoLivreLink(config, actor, input.externalListingId, input.linkId))
    }
  } catch (error) {
    return meliError(error)
  }
}
