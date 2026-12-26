import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { issuePortalActivationCode, revokeAllPortalSessions } from "@/lib/loyalty/server/portal-auth"

const inviteBodySchema = z.object({ ttlMinutes: z.number().int().min(5).max(60).optional() }).optional()
const revokeBodySchema = z.object({ reason: z.string().trim().min(3).max(200).default("Revogação administrativa no HUB") }).optional()

/** Emite código presencial de uso único para ativação do Portal do Cliente. */
export async function POST(req: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.useAtCounter || p.editRules })
  if (!guard.ok) return guard.response
  try {
    const { memberId } = await params
    const raw = await req.json().catch(() => undefined)
    const body = inviteBodySchema.parse(raw)
    const res = await issuePortalActivationCode(prisma, {
      storeId: guard.ctx.storeId,
      memberId,
      actorUserId: guard.ctx.userId,
      ttlMinutes: body?.ttlMinutes,
      now: new Date(),
    })
    return jsonOk(res, 201)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

/** Revoga todas as sessões ativas do Portal deste membro (ação de segurança no HUB). */
export async function DELETE(req: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.editRules || p.adjustBalance })
  if (!guard.ok) return guard.response
  try {
    const { memberId } = await params
    const raw = await req.json().catch(() => undefined)
    const body = revokeBodySchema.parse(raw)
    const res = await revokeAllPortalSessions(prisma, {
      storeId: guard.ctx.storeId,
      memberId,
      actorUserId: guard.ctx.userId,
      reason: body?.reason ?? "Revogação administrativa no HUB",
      now: new Date(),
    })
    return jsonOk(res)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
