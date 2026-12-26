/**
 * Omni Loyalty — campanhas, cupons e indicações (GOAL 003 · C0). As 5 campanhas do piloto.
 * Toda campanha tem orçamento; acabou o orçamento, ela pausa sozinha e o cashback do nível continua.
 * Combinação: a matriz global decide; `combinableWith` da campanha só pode RESTRINGIR mais.
 */
import { z } from "zod"
import { benefitKindSchema, tierCodeSchema } from "./rules"

const centavos = z.number().int().nonnegative()
const bp = z.number().int().min(0).max(10_000)

export const campaignKindSchema = z.enum(["TROCA_CAPINHA", "BOAS_VINDAS_OS", "CASHBACK_ESPECIAL", "CUPOM", "INDICACAO"])
export type CampaignKind = z.infer<typeof campaignKindSchema>

export const campaignStatusSchema = z.enum(["RASCUNHO", "AGENDADA", "ATIVA", "PAUSADA", "ESGOTADA", "ENCERRADA"])
export type CampaignStatus = z.infer<typeof campaignStatusSchema>

const limitSchema = z.object({ uses: z.number().int().min(1).max(100), periodMonths: z.number().int().min(1).max(24) })

export const campaignParamsSchema = z.discriminatedUnion("kind", [
  /** Traga a capinha velha: desconto fixo na nova (TRADE_IN). Cliente novo pode aderir e usar na mesma visita. */
  z.object({
    kind: z.literal("TROCA_CAPINHA"),
    discountCentavos: centavos,
    minPurchaseCentavos: centavos.optional(),
    categoryCodes: z.array(z.string()).min(1),
    perMember: limitSchema,
  }),
  /** Bônus pós-assistência: lote de CAMPANHA liberado na entrega da OS quitada. */
  z.object({ kind: z.literal("BOAS_VINDAS_OS"), bonusCentavos: centavos, minOsCentavos: centavos, firstOsOnly: z.boolean() }),
  /** Cashback especial: taxa que SUBSTITUI a do nível quando maior (nunca soma); ≤ caps.maxCampaignRateBp. */
  z.object({ kind: z.literal("CASHBACK_ESPECIAL"), rateBp: bp, categoryCodes: z.array(z.string()).min(1) }),
  /** Cupom (ex.: Instagram): código público, sem dado pessoal. */
  z.object({
    kind: z.literal("CUPOM"),
    code: z.string().trim().regex(/^[A-Z0-9]{4,16}$/, "código: 4 a 16 letras maiúsculas ou dígitos"),
    discountBp: bp.optional(),
    discountCentavos: centavos.optional(),
    minPurchaseCentavos: centavos,
    maxUses: z.number().int().min(1),
    perMember: limitSchema,
    categoryCodes: z.array(z.string()).default([]),
  }),
  /** Indique um amigo: indicador ganha quando o indicado tem a 1ª compra LIBERADA (+ releaseDays.referral). */
  z.object({ kind: z.literal("INDICACAO"), referrerBonusCentavos: centavos, referrerPoints: z.number().int().min(0), refereeDiscountCentavos: centavos, maxPerReferrerPerMonth: z.number().int().min(1).max(50) }),
])
export type CampaignParams = z.infer<typeof campaignParamsSchema>

export const campaignDefSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(60),
  status: campaignStatusSchema,
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable(),
  budgetCentavos: centavos,
  audience: z.object({ tierCodes: z.array(tierCodeSchema).default([]), newMembersOnly: z.boolean().default(false) }),
  combinableWith: z.array(benefitKindSchema).default([]),
  /** Texto pronto para o PDV/portal; mensagem de WhatsApp só depois da homologação. */
  customerText: z.string().trim().max(160),
  params: campaignParamsSchema,
})
export type CampaignDef = z.infer<typeof campaignDefSchema>

/** Contadores mantidos pelo servidor (C2). A UI só lê. */
export type CampaignUsage = {
  campaignId: string
  grantedCentavos: number
  usedCentavos: number
  grants: number
  /** Venda atribuída à campanha (receita), para retorno estimado. */
  attributedRevenueCentavos: number
}

export const referralStatusSchema = z.enum(["CONVIDADO", "ADERIU", "COMPRA_PENDENTE", "CONVERTIDA", "CANCELADA", "BLOQUEADA_FRAUDE"])
export type ReferralStatus = z.infer<typeof referralStatusSchema>

/**
 * Antifraude da indicação (V1): mesmo telefone/CPF/aparelho não indica a si mesmo; funcionário não
 * indica; bônus só após a liberação da 1ª compra do indicado; limite mensal por indicador.
 */
export type ReferralRecord = {
  referralId: string
  referrerMemberId: string
  refereeMemberId: string | null
  code: string
  status: ReferralStatus
  createdAt: string
  convertedAt: string | null
  blockedReason: string | null
}

/** Pedido de registro de uso de benefício fixo do nível (OS/PDV). */
export const perkUsageRequestSchema = z.object({
  memberId: z.string().min(1),
  perkCode: z.string().min(1),
  usoId: z.string().min(1).max(80),
  centavos: centavos.default(0),
  approverUserId: z.string().min(1).nullable().optional(),
})
export type PerkUsageRequest = z.infer<typeof perkUsageRequestSchema>
