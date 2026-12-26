import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { enrollRequestSchema } from "@/lib/loyalty/contracts"
import { isLoyaltyEnabledForStore } from "@/lib/loyalty/flags"
import {
  jsonOk,
  loyaltyErrorResponse,
  requireLoyaltyApi,
  resolveSecondSupervisorApprover,
} from "@/lib/loyalty/server/api-auth"
import { enrollMember } from "@/lib/loyalty/server/members"
import { createPendingPdvOffer, getOsLoyaltyPanel, recordOsPerkUse } from "@/lib/loyalty/server/os-service"

const osActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("enroll"),
    payload: enrollRequestSchema,
  }),
  z.object({
    action: z.literal("use-perk"),
    payload: z.object({
      memberId: z.string().min(1),
      perkCode: z.string().min(1),
      osId: z.string().min(1).max(80),
      centavos: z.number().int().nonnegative().default(0),
      supervisorPin: z.string().trim().min(4).max(32).optional(),
      supervisorId: z.string().min(1).nullable().optional(),
    }).strict(),
  }),
  z.object({
    action: z.literal("create-offer"),
    payload: z.object({
      memberId: z.string().min(1),
      osId: z.string().min(1).max(80).nullable(),
      sku: z.string().trim().min(1).max(60),
      label: z.string().trim().min(1).max(120),
      categoryCode: z.string().trim().min(1).max(60),
      priceCentavos: z.number().int().nonnegative(),
      discountCentavos: z.number().int().nonnegative(),
    }),
  }),
])

export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, {
    mode: "read",
    check: (p) => p.useAtCounter || p.viewHub,
    requireStoreEnabled: false,
  })
  if (!guard.ok) return guard.response
  if (!isLoyaltyEnabledForStore(guard.ctx.storeId)) {
    return jsonOk({ enabled: false, panel: null })
  }
  try {
    const url = new URL(req.url)
    const clienteId = url.searchParams.get("clienteId")?.trim() || ""
    const osTotalCentavos = Number(url.searchParams.get("osTotalCentavos") || "0")
    const serviceDescription = url.searchParams.get("serviceDescription")
    if (!clienteId || !Number.isFinite(osTotalCentavos) || osTotalCentavos < 0) {
      return jsonOk({ error: "Parâmetros clienteId e osTotalCentavos são obrigatórios." }, 400)
    }
    const data = await getOsLoyaltyPanel(prisma, {
      storeId: guard.ctx.storeId,
      clienteId,
      osTotalCentavos: Math.round(osTotalCentavos),
      serviceDescription,
      now: new Date(),
    })
    return jsonOk({ enabled: true, ...data })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.useAtCounter || p.editRules })
  if (!guard.ok) return guard.response
  try {
    const body = osActionSchema.parse(await req.json())
    const now = new Date()
    if (body.action === "enroll") {
      const res = await enrollMember(prisma, {
        ...body.payload,
        channel: "OS",
        storeId: guard.ctx.storeId,
        actorUserId: guard.ctx.userId,
        now,
      })
      return jsonOk({ memberId: res.member.id, created: res.created }, res.created ? 201 : 200)
    }
    if (body.action === "use-perk") {
      const approver = body.payload.supervisorPin
        ? await resolveSecondSupervisorApprover(body.payload.supervisorPin, guard.ctx.userId, {
            storeId: guard.ctx.storeId,
            supervisorId: body.payload.supervisorId ?? null,
            acao: "loyalty_os_perk",
          })
        : null
      const res = await recordOsPerkUse(prisma, {
        storeId: guard.ctx.storeId,
        memberId: body.payload.memberId,
        perkCode: body.payload.perkCode,
        osId: body.payload.osId,
        centavos: body.payload.centavos,
        actorUserId: guard.ctx.userId,
        approverUserId: approver?.id ?? null,
        now,
      })
      return jsonOk(res)
    }
    const offer = await createPendingPdvOffer(prisma, {
      storeId: guard.ctx.storeId,
      memberId: body.payload.memberId,
      osId: body.payload.osId,
      sku: body.payload.sku,
      label: body.payload.label,
      categoryCode: body.payload.categoryCode,
      priceCentavos: body.payload.priceCentavos,
      discountCentavos: body.payload.discountCentavos,
      actorUserId: guard.ctx.userId,
      now,
    })
    return jsonOk(offer, 201)
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}
