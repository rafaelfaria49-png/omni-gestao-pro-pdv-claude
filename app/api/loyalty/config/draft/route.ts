import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { LoyaltyError, loyaltyRulesV1Schema } from "@/lib/loyalty/contracts"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { createDraft, getProgram, updateDraft } from "@/lib/loyalty/server/program"

const draftBodySchema = z.object({
  versionId: z.string().min(1).optional(),
  rules: loyaltyRulesV1Schema,
})

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.editRules })
  if (!guard.ok) return guard.response
  try {
    const body = draftBodySchema.parse(await req.json())
    const program = await getProgram(prisma, guard.ctx.storeId)
    if (!program || !program.enabled) return loyaltyErrorResponse(new LoyaltyError("LOYALTY_DISABLED"))

    if (body.versionId) {
      await updateDraft(prisma, {
        storeId: guard.ctx.storeId,
        programId: program.id,
        versionId: body.versionId,
        rules: body.rules,
      })
      return jsonOk({ versionId: body.versionId, updated: true })
    }

    const created = await createDraft(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      rules: body.rules,
      actorUserId: guard.ctx.userId,
    })
    return jsonOk({ versionId: created.id, number: created.number, checksum: created.checksum }, 201)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
