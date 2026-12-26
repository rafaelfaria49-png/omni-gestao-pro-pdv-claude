import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { LoyaltyError } from "@/lib/loyalty/contracts"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { getProgram, simulateDraft } from "@/lib/loyalty/server/program"

const simulateBodySchema = z.object({
  versionId: z.string().min(1),
})

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.editRules })
  if (!guard.ok) return guard.response
  try {
    const body = simulateBodySchema.parse(await req.json())
    const program = await getProgram(prisma, guard.ctx.storeId)
    if (!program || !program.enabled) return loyaltyErrorResponse(new LoyaltyError("LOYALTY_DISABLED"))
    const summary = await simulateDraft(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      versionId: body.versionId,
      now: new Date(),
      actorUserId: guard.ctx.userId,
    })
    return jsonOk({ versionId: body.versionId, summary })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
