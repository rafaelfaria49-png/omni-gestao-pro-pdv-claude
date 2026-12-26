import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { LoyaltyError, enrollRequestSchema, memberStatusSchema } from "@/lib/loyalty/contracts"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { queryMembers } from "@/lib/loyalty/server/hub-queries"
import { enrollMember } from "@/lib/loyalty/server/members"

const enrollBodySchema = enrollRequestSchema.extend({
  staffUserId: z.string().min(1).nullable().optional(),
})

export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.viewHub })
  if (!guard.ok) return guard.response
  try {
    const url = new URL(req.url)
    const rawStatus = url.searchParams.get("status")
    const status = rawStatus ? memberStatusSchema.parse(rawStatus) : undefined
    const limitParam = url.searchParams.get("limit")
    const limit = limitParam ? Number(limitParam) : undefined
    const data = await queryMembers(
      prisma,
      guard.ctx.storeId,
      {
        search: url.searchParams.get("search") || undefined,
        tierCode: url.searchParams.get("tierCode") || undefined,
        status,
        limit: Number.isFinite(limit) ? limit : undefined,
      },
      new Date(),
    )
    if (!data) return jsonOk({ status: "INDISPONIVEL" as const })
    return jsonOk({ status: "REAL" as const, data })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.useAtCounter || p.editRules })
  if (!guard.ok) return guard.response
  try {
    const body = enrollBodySchema.parse(await req.json())
    let verifiedStaffUserId: string | null = null
    if (body.staffUserId) {
      if (!guard.ctx.permissions.editRules) {
        return loyaltyErrorResponse(new LoyaltyError("SUPERVISOR_REQUIRED", { reason: "VINCULO_FUNCIONARIO_RESTRITO" }))
      }
      const staffUser = await prisma.adminUser.findFirst({
        where: {
          id: body.staffUserId,
          active: true,
          OR: [{ lojaId: guard.ctx.storeId }, { adminUserStores: { some: { storeId: guard.ctx.storeId } } }],
        },
        select: { id: true },
      })
      if (!staffUser) {
        return loyaltyErrorResponse(new LoyaltyError("RULES_INVALID", { reason: "FUNCIONARIO_NAO_VINCULADO_A_LOJA" }))
      }
      verifiedStaffUserId = staffUser.id
    }
    const res = await enrollMember(prisma, {
      ...body,
      staffUserId: verifiedStaffUserId,
      storeId: guard.ctx.storeId,
      actorUserId: guard.ctx.userId,
      now: new Date(),
    })
    return jsonOk({ memberId: res.member.id, created: res.created, referralCode: res.member.referralCode }, res.created ? 201 : 200)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
