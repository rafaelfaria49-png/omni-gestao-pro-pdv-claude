import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { LoyaltyError } from "@/lib/loyalty/contracts"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { cancelScheduled, getProgram, publishDraft } from "@/lib/loyalty/server/program"

const publishBodySchema = z.object({
  versionId: z.string().min(1),
  effectiveFrom: z.string().datetime().optional(),
})

const cancelBodySchema = z.object({
  versionId: z.string().min(1),
  reason: z.string().trim().min(3).max(200).default("Cancelamento de versão agendada no HUB"),
})

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.publishRules })
  if (!guard.ok) return guard.response
  try {
    const body = publishBodySchema.parse(await req.json())
    const program = await getProgram(prisma, guard.ctx.storeId)
    if (!program || !program.enabled) return loyaltyErrorResponse(new LoyaltyError("LOYALTY_DISABLED"))
    const published = await publishDraft(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      versionId: body.versionId,
      effectiveFrom: body.effectiveFrom ? new Date(body.effectiveFrom) : undefined,
      now: new Date(),
      actorUserId: guard.ctx.userId,
    })
    return jsonOk({
      versionId: published.id,
      number: published.number,
      effectiveFrom: published.effectiveFrom?.toISOString() ?? null,
      publishedAt: published.publishedAt?.toISOString() ?? null,
    })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

export async function DELETE(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.publishRules })
  if (!guard.ok) return guard.response
  try {
    const body = cancelBodySchema.parse(await req.json())
    const program = await getProgram(prisma, guard.ctx.storeId)
    if (!program || !program.enabled) return loyaltyErrorResponse(new LoyaltyError("LOYALTY_DISABLED"))
    await cancelScheduled(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      versionId: body.versionId,
      now: new Date(),
      actorUserId: guard.ctx.userId,
      reason: body.reason,
    })
    return jsonOk({ versionId: body.versionId, canceled: true })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
