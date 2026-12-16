import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { LoyaltyError, loyaltyRulesV1Schema, programStatusSchema } from "@/lib/loyalty/contracts"
import { DEMO_RULES_V3 } from "@/lib/loyalty/fixtures/demo"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { queryConfig } from "@/lib/loyalty/server/hub-queries"
import {
  createDraft,
  createProgram,
  getProgram,
  publishDraft,
  setProgramState,
  simulateDraft,
} from "@/lib/loyalty/server/program"

const patchProgramSchema = z.object({
  status: programStatusSchema.optional(),
  regulamentoVersion: z.string().trim().min(1).max(40).optional(),
  reason: z.string().trim().min(3).max(200),
})

const bootstrapProgramSchema = z.object({
  name: z.string().trim().min(2).max(80),
  regulamentoVersion: z.string().trim().min(1).max(40).default("v1"),
  timezone: z.string().trim().min(3).max(60).default("America/Sao_Paulo"),
  rules: loyaltyRulesV1Schema.optional(),
})

export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.viewHub })
  if (!guard.ok) return guard.response
  try {
    const data = await queryConfig(prisma, guard.ctx.storeId, new Date())
    if (!data) return jsonOk({ status: "SEM_PROGRAMA" as const })
    return jsonOk({ status: "REAL" as const, data })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

/**
 * POST: criação inicial EXPLÍCITA do programa para uma loja já liberada por flag (`LOYALTY_ENABLED_STORE_IDS`).
 * NUNCA executado automaticamente para lojas existentes.
 */
export async function POST(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "write", check: (p) => p.publishRules })
  if (!guard.ok) return guard.response
  try {
    const body = bootstrapProgramSchema.parse(await req.json())
    const existing = await getProgram(prisma, guard.ctx.storeId)
    if (existing) {
      return jsonOk({ programId: existing.id, alreadyExists: true })
    }
    const now = new Date()
    const baseRules = body.rules ?? {
      ...DEMO_RULES_V3,
      timezone: body.timezone,
      identity: { clubName: body.name, shortName: body.name.slice(0, 20), accent: "primary" as const },
    }
    const program = await createProgram(prisma, {
      storeId: guard.ctx.storeId,
      name: body.name,
      timezone: body.timezone,
      regulamentoVersion: body.regulamentoVersion,
      actorUserId: guard.ctx.userId,
    })
    const draft = await createDraft(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      rules: baseRules,
      actorUserId: guard.ctx.userId,
    })
    await simulateDraft(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      versionId: draft.id,
      now,
      actorUserId: guard.ctx.userId,
    })
    await publishDraft(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      versionId: draft.id,
      effectiveFrom: now,
      now,
      actorUserId: guard.ctx.userId,
    })
    const enabled = await setProgramState(prisma, {
      storeId: guard.ctx.storeId,
      programId: program.id,
      enabled: true,
      status: "ATIVO",
      actorUserId: guard.ctx.userId,
      reason: "Configuração inicial explícita do Clube no HUB",
    })
    return jsonOk({ programId: enabled.id, versionId: draft.id, alreadyExists: false }, 201)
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
