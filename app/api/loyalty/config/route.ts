import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { LoyaltyError, programStatusSchema } from "@/lib/loyalty/contracts"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { queryConfig } from "@/lib/loyalty/server/hub-queries"
import { getProgram, setProgramState } from "@/lib/loyalty/server/program"

const patchProgramSchema = z.object({
  status: programStatusSchema.optional(),
  regulamentoVersion: z.string().trim().min(1).max(40).optional(),
  reason: z.string().trim().min(3).max(200),
})

export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.viewHub })
  if (!guard.ok) return guard.response
  try {
    const data = await queryConfig(prisma, guard.ctx.storeId, new Date())
    if (!data) return jsonOk({ status: "INDISPONIVEL" as const })
    return jsonOk({ status: "REAL" as const, data })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

export async function PATCH(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.publishRules })
  if (!guard.ok) return guard.response
  try {
    const body = patchProgramSchema.parse(await req.json())
    const program = await getProgram(prisma, guard.ctx.storeId)
    if (!program || !program.enabled) return loyaltyErrorResponse(new LoyaltyError("LOYALTY_DISABLED"))
    const updated = await setProgramState(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      status: body.status,
      regulamentoVersion: body.regulamentoVersion,
      actorUserId: guard.ctx.userId,
      reason: body.reason,
    })
    return jsonOk({ programId: updated.id, status: updated.status, regulamentoVersion: updated.regulamentoVersion })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
