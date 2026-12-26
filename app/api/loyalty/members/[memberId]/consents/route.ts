import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { consentKindSchema, enrollmentChannelSchema } from "@/lib/loyalty/contracts"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { setConsent } from "@/lib/loyalty/server/members"
import { getProgram } from "@/lib/loyalty/server/program"

const consentBodySchema = z.object({
  kind: consentKindSchema,
  granted: z.boolean(),
  textVersion: z.string().trim().min(1).max(40).optional(),
  channel: enrollmentChannelSchema.default("PDV"),
})

export async function POST(req: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.useAtCounter || p.editRules })
  if (!guard.ok) return guard.response
  try {
    const { memberId } = await params
    const body = consentBodySchema.parse(await req.json())
    const program = await getProgram(prisma, guard.ctx.storeId)
    const c = await setConsent(prisma, {
      storeId: guard.ctx.storeId,
      memberId,
      kind: body.kind,
      granted: body.granted,
      textVersion: body.textVersion ?? program?.regulamentoVersion ?? "v1",
      channel: body.channel,
      actorUserId: guard.ctx.userId,
      now: new Date(),
    })
    return jsonOk({ consentId: c.id, kind: c.kind, granted: c.granted, at: c.at.toISOString() })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
