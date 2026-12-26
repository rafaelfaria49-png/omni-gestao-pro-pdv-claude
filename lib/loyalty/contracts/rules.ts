/**
 * Omni Loyalty — contrato das REGRAS versionadas do programa (GOAL 003 · C0).
 *
 * Convenções do módulo inteiro:
 * - dinheiro sempre em CENTAVOS inteiros (`Centavos`);
 * - taxas em BASIS POINTS inteiros (`BasisPoints`: 1500 = 15%);
 * - pontos são inteiros e nunca valem dinheiro;
 * - uma versão de regras publicada é IMUTÁVEL; editar gera rascunho novo.
 *
 * Nada aqui toca banco, PDV ou Financeiro. O schema (C1) e o core do PDV (C4) têm gates próprios.
 */
import { z } from "zod"

export type Centavos = number
export type BasisPoints = number
export type TierCode = string
export type CategoryCode = string

const centavos = z.number().int().nonnegative()
const bp = z.number().int().min(0).max(10_000)

/** Código de nível: maiúsculas, estável entre versões (o rótulo é editável). */
export const TIER_CODE_RE = /^[A-Z][A-Z0-9_]{0,15}$/
export const tierCodeSchema = z.string().regex(TIER_CODE_RE, "código de nível inválido")
const slugSchema = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, "código inválido (minúsculas, dígitos e _)")

/** Níveis em quantidade livre (não fixo em 4). Ordem = ordem de progressão. */
export const tierDefSchema = z.object({
  code: tierCodeSchema,
  label: z.string().trim().min(1).max(40),
  /** Pontos nos últimos `tierPolicy.statusMonths` meses. O primeiro nível é sempre 0. */
  minPoints: z.number().int().min(0),
  /** Dias distintos com compra pontuada na mesma janela (trava contra compra fracionada). */
  minPurchaseDays: z.number().int().min(0),
})
export type TierDef = z.infer<typeof tierDefSchema>

/** Natureza da categoria do Clube. D4 (V1): resgate só em MERCADORIA. */
export const categoryKindSchema = z.enum(["MERCADORIA", "SERVICO", "APARELHO_NOVO", "APARELHO_SEMINOVO", "LIQUIDACAO"])
export type CategoryKind = z.infer<typeof categoryKindSchema>

export const categoryDefSchema = z.object({
  code: slugSchema,
  label: z.string().trim().min(1).max(60),
  kind: categoryKindSchema,
  /** Cashback por nível. Toda chave de nível precisa existir (validado no superRefine). */
  ratesBp: z.record(tierCodeSchema, bp),
  /** Pontos por real pago, em milésimos: 1000 = 1 ponto por R$ 1; 500 = 0,5; 100 = 0,1. */
  pointsPerRealMilli: z.number().int().min(0).max(10_000),
  /** Pode receber uso de cashback (resgate). */
  redeemable: z.boolean(),
})
export type CategoryDef = z.infer<typeof categoryDefSchema>

export const productOverrideSchema = z.object({
  produtoId: z.string().trim().min(1),
  categoryCode: slugSchema.optional(),
  /** false = não gera cashback nem pontos e não recebe resgate ("regra do produto"). */
  eligible: z.boolean().optional(),
  /** Taxa própria por nível (substitui a da categoria; ainda passa pelo Margin Guard). */
  ratesBp: z.record(tierCodeSchema, bp).optional(),
  reason: z.string().trim().max(80).optional(),
})
export type ProductOverride = z.infer<typeof productOverrideSchema>

/** Benefícios que podem coexistir numa venda. Combinação é NEGADA por padrão (§2). */
export const benefitKindSchema = z.enum(["CASHBACK", "COUPON", "TRADE_IN", "MANUAL_DISCOUNT", "PERK_DISCOUNT"])
export type BenefitKind = z.infer<typeof benefitKindSchema>

/**
 * Benefício fixo do nível (película, check-up, limpeza, prioridade, ofertas, kit). Configuração
 * simples, SEM motor de automação: aparece no PDV/OS/portal e o atendente registra o uso.
 */
export const perkKindSchema = z.enum([
  "DESCONTO_PERCENTUAL", // ex.: reposição de película 10%
  "DESCONTO_FIXO", //       ex.: kit de proteção R$ 10 off
  "SERVICO_INCLUSO", //     ex.: check-up, limpeza básica (uso registrado na OS)
  "PRIORIDADE", //          selo de atendimento prioritário
  "OFERTA_EXCLUSIVA", //    público de campanha por nível
])
export type PerkKind = z.infer<typeof perkKindSchema>

export const perkTierValueSchema = z.object({
  enabled: z.boolean(),
  discountBp: bp.optional(),
  discountCentavos: centavos.optional(),
  /** Limite de uso: `uses` vezes a cada `periodMonths` meses. Ausente = sem limite (ex.: prioridade). */
  allowance: z.object({ uses: z.number().int().min(1).max(52), periodMonths: z.number().int().min(1).max(24) }).optional(),
})
export type PerkTierValue = z.infer<typeof perkTierValueSchema>

export const perkDefSchema = z.object({
  code: slugSchema,
  label: z.string().trim().min(1).max(60),
  kind: perkKindSchema,
  surfaces: z.array(z.enum(["PDV", "OS", "PORTAL"])).min(1),
  /** Para descontos: categorias onde vale. Vazio = o atendente escolhe o item. */
  categoryCodes: z.array(slugSchema).default([]),
  customerText: z.string().trim().max(140),
  byTier: z.record(tierCodeSchema, perkTierValueSchema),
})
export type PerkDef = z.infer<typeof perkDefSchema>

/** Identidade visual do Clube (opcional nas regras versionadas; retrocompatível com C0–C3). */
export const clubIdentitySchema = z.object({
  clubName: z.string().trim().min(1).max(60),
  shortName: z.string().trim().min(1).max(24).optional(),
  accent: z.enum(["primary", "purple", "info"]).default("primary"),
})
export type ClubIdentity = z.infer<typeof clubIdentitySchema>

/** Elegibilidade de serviços da OS para bônus pós-assistência e pontuação. */
export const osServiceEligibilitySchema = z.object({
  eligibleServiceKeywords: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
  excludedServiceKeywords: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
})
export type OsServiceEligibility = z.infer<typeof osServiceEligibilitySchema>

const pairSchema = z.tuple([benefitKindSchema, benefitKindSchema])

export const loyaltyRulesV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    /** Fuso do programa: dia civil de tetos diários e datas de liberação/validade (hora do SERVIDOR). */
    timezone: z.string().trim().min(3).default("America/Sao_Paulo"),
    tiers: z.array(tierDefSchema).min(1).max(8),
    categories: z.array(categoryDefSchema).min(1).max(60),
    productOverrides: z.array(productOverrideSchema).max(2000).default([]),
    caps: z.object({
      pointsPerDay: z.number().int().min(0),
      /** Teto do saldo NORMAL de cashback por venda (máx. 2500 = 25% da base resgatável). */
      redeemPctBp: bp.max(2500),
      /** Teto dos lotes de CAMPANHA/bônus (D5: máx. 5000 = 50%). */
      campaignRedeemPctBp: bp.max(5000),
      /** Teto COMBINADO normal + campanha (máx. 5000 = 50%). Nunca a soma dos dois (§2). */
      combinedRedeemCapBp: bp.max(5000),
      /** Taxa máxima de uma campanha de cashback especial (máx. 2000 = 20%; substitui a do nível). */
      maxCampaignRateBp: bp.max(2000),
    }),
    validityDays: z.object({
      cashback: z.number().int().min(1).max(730),
      campaignBonus: z.number().int().min(1).max(730),
      /** Lote devolvido à carteira em reembolso: prazo mínimo… */
      restoredMin: z.number().int().min(1).max(365),
      /** …aplicado quando faltam menos que isto para vencer. */
      restoreThreshold: z.number().int().min(0).max(365),
    }),
    releaseDays: z.object({
      venda: z.number().int().min(0).max(90),
      /** Bônus pós-assistência: 0 = libera na entrega (após quitação e elegibilidade). */
      osBonus: z.number().int().min(0).max(90),
      referral: z.number().int().min(0).max(90),
    }),
    tierPolicy: z.object({
      statusMonths: z.number().int().min(1).max(36),
      maxDropPerReview: z.number().int().min(1).max(8),
      warnDays: z.array(z.number().int().min(1).max(90)).max(4),
      undoPromotionWithinDays: z.number().int().min(0).max(90),
    }),
    marginGuard: z.object({
      /** Margem mínima depois dos benefícios NOVOS da venda (cashback ganho + descontos de campanha). */
      minMarginBp: bp.min(500),
      /** A taxa limitada é arredondada PARA BAIXO neste passo (100 = 1 ponto percentual). */
      rateStepBp: z.number().int().min(1).max(1000),
      unknownCost: z.literal("INELIGIBLE"),
    }),
    budget: z.object({
      monthlyCentavos: centavos,
      warnAtBp: bp,
      onExhausted: z.enum(["PAUSAR_CAMPANHAS"]),
    }),
    /** Pares que PODEM andar juntos. Fora desta lista: BENEFIT_NOT_COMBINABLE. */
    combinations: z.object({ allowedPairs: z.array(pairSchema).max(15) }),
    staff: z.object({
      allowStaffMembers: z.boolean(),
      /** Fixo: funcionário nunca concede nem aprova benefício para a própria carteira. */
      selfBenefitRequiresOtherApprover: z.literal(true),
    }),
    quote: z.object({ ttlMinutes: z.number().int().min(1).max(60) }),
    perks: z.array(perkDefSchema).max(30).default([]),
    /** Identidade visual opcional do Clube (nome, nome curto, acento semântico). */
    identity: clubIdentitySchema.optional(),
    /** Mapeamento categoria do estoque (normalizada) → código da categoria do Clube. */
    categoryMapping: z.record(z.string().trim().min(1).max(80), slugSchema).optional(),
    /** Elegibilidade de serviços da OS para bônus de boas-vindas. */
    osEligibility: osServiceEligibilitySchema.optional(),
  })
  .superRefine((r, ctx) => {
    const codes = r.tiers.map((t) => t.code)
    if (new Set(codes).size !== codes.length) ctx.addIssue({ code: "custom", path: ["tiers"], message: "códigos de nível repetidos" })
    if (r.tiers[0]?.minPoints !== 0) ctx.addIssue({ code: "custom", path: ["tiers", 0, "minPoints"], message: "o primeiro nível começa em 0 ponto" })
    for (let i = 1; i < r.tiers.length; i++) {
      if (r.tiers[i].minPoints <= r.tiers[i - 1].minPoints) {
        ctx.addIssue({ code: "custom", path: ["tiers", i, "minPoints"], message: "metas de pontos precisam crescer" })
      }
    }
    const tierSet = new Set(codes)
    const checkRates = (rates: Record<string, number> | undefined, path: (string | number)[], requireAll: boolean) => {
      if (!rates) return
      for (const k of Object.keys(rates)) if (!tierSet.has(k)) ctx.addIssue({ code: "custom", path, message: `nível desconhecido: ${k}` })
      if (requireAll) for (const c of codes) if (!(c in rates)) ctx.addIssue({ code: "custom", path, message: `falta taxa do nível ${c}` })
    }
    const catCodes = r.categories.map((c) => c.code)
    if (new Set(catCodes).size !== catCodes.length) ctx.addIssue({ code: "custom", path: ["categories"], message: "categorias repetidas" })
    r.categories.forEach((c, i) => checkRates(c.ratesBp, ["categories", i, "ratesBp"], true))
    const catSet = new Set(catCodes)
    const seen = new Set<string>()
    r.productOverrides.forEach((o, i) => {
      if (seen.has(o.produtoId)) ctx.addIssue({ code: "custom", path: ["productOverrides", i], message: "produto repetido" })
      seen.add(o.produtoId)
      if (o.categoryCode && !catSet.has(o.categoryCode)) ctx.addIssue({ code: "custom", path: ["productOverrides", i, "categoryCode"], message: "categoria desconhecida" })
      checkRates(o.ratesBp, ["productOverrides", i, "ratesBp"], false)
    })
    if (r.caps.combinedRedeemCapBp < r.caps.redeemPctBp) {
      ctx.addIssue({ code: "custom", path: ["caps", "combinedRedeemCapBp"], message: "o teto combinado não pode ser menor que o teto normal" })
    }
    if (r.caps.campaignRedeemPctBp > r.caps.combinedRedeemCapBp) {
      ctx.addIssue({ code: "custom", path: ["caps", "campaignRedeemPctBp"], message: "o teto de campanha não pode passar do teto combinado" })
    }
    r.perks.forEach((p, i) => {
      for (const k of Object.keys(p.byTier)) if (!tierSet.has(k)) ctx.addIssue({ code: "custom", path: ["perks", i, "byTier"], message: `nível desconhecido: ${k}` })
      for (const c of p.categoryCodes) if (!catSet.has(c)) ctx.addIssue({ code: "custom", path: ["perks", i, "categoryCodes"], message: `categoria desconhecida: ${c}` })
    })
    if (r.categoryMapping) {
      for (const [stockCat, clubCat] of Object.entries(r.categoryMapping)) {
        if (!catSet.has(clubCat)) {
          ctx.addIssue({ code: "custom", path: ["categoryMapping", stockCat], message: `categoria do Clube desconhecida: ${clubCat}` })
        }
      }
    }
  })
export type LoyaltyRulesV1 = z.infer<typeof loyaltyRulesV1Schema>

/** Estado do programa (fora da versão de regras). Pausar o acúmulo mantém o resgate. */
export const programStatusSchema = z.enum(["ATIVO", "ACUMULO_PAUSADO", "ENCERRANDO", "ENCERRADO"])
export type LoyaltyProgramStatus = z.infer<typeof programStatusSchema>

/** Ciclo de vida da versão: rascunho → (simulação/validação) → agendada → vigente → superada. */
export const rulesVersionStatusSchema = z.enum(["RASCUNHO", "AGENDADA", "VIGENTE", "SUPERADA"])
export type RulesVersionStatus = z.infer<typeof rulesVersionStatusSchema>

export type LoyaltyRulesVersion = {
  id: string
  programId: string
  number: number
  status: RulesVersionStatus
  /** Instante (ISO, UTC) em que passa a valer; padrão 00:00 do dia no fuso do programa. */
  effectiveFrom: string | null
  publishedAt: string | null
  publishedByUserId: string | null
  rules: LoyaltyRulesV1
  /** sha256 do JSON canônico das regras: a venda grava a versão e o checksum. */
  checksum: string
}

const allTiers = <T>(codes: readonly string[], value: (code: string, i: number) => T): Record<string, T> =>
  Object.fromEntries(codes.map((c, i) => [c, value(c, i)]))

const PILOT_TIERS = ["T0", "T1", "T2", "T3"] as const
const rates = (...v: [number, number, number, number]) => allTiers(PILOT_TIERS, (_c, i) => v[i])

/**
 * Valores iniciais aprovados no Gate 0 / GOAL 002 (piloto). São só PONTO DE PARTIDA de configuração:
 * tudo é editável, versionado e simulável. Rótulos não usam BRONZE/PRATA/OURO dos planos SaaS como código.
 */
export const PILOT_DEFAULT_RULES: LoyaltyRulesV1 = {
  schemaVersion: 1,
  timezone: "America/Sao_Paulo",
  tiers: [
    { code: "T0", label: "Member", minPoints: 0, minPurchaseDays: 0 },
    { code: "T1", label: "Bronze", minPoints: 100, minPurchaseDays: 0 },
    { code: "T2", label: "Silver", minPoints: 300, minPurchaseDays: 2 },
    { code: "T3", label: "Gold VIP", minPoints: 500, minPurchaseDays: 3 },
  ],
  categories: [
    { code: "capinhas_peliculas", label: "Capinhas, películas e hidrogel", kind: "MERCADORIA", ratesBp: rates(500, 1000, 1200, 1500), pointsPerRealMilli: 1000, redeemable: true },
    { code: "cabos", label: "Cabos", kind: "MERCADORIA", ratesBp: rates(300, 400, 500, 700), pointsPerRealMilli: 1000, redeemable: true },
    { code: "carregadores_fones", label: "Carregadores e fones", kind: "MERCADORIA", ratesBp: rates(200, 300, 400, 500), pointsPerRealMilli: 1000, redeemable: true },
    { code: "caixas_som", label: "Caixas de som", kind: "MERCADORIA", ratesBp: rates(100, 200, 300, 400), pointsPerRealMilli: 1000, redeemable: true },
    { code: "assistencia", label: "Assistência técnica", kind: "SERVICO", ratesBp: rates(0, 0, 0, 0), pointsPerRealMilli: 500, redeemable: false },
    { code: "celular_novo", label: "Celulares novos", kind: "APARELHO_NOVO", ratesBp: rates(0, 0, 0, 0), pointsPerRealMilli: 100, redeemable: false },
    { code: "celular_seminovo", label: "Celulares seminovos", kind: "APARELHO_SEMINOVO", ratesBp: rates(0, 0, 0, 0), pointsPerRealMilli: 200, redeemable: false },
    { code: "liquidacao", label: "Liquidação", kind: "LIQUIDACAO", ratesBp: rates(0, 0, 0, 0), pointsPerRealMilli: 0, redeemable: false },
  ],
  productOverrides: [],
  caps: { pointsPerDay: 150, redeemPctBp: 2500, campaignRedeemPctBp: 5000, combinedRedeemCapBp: 5000, maxCampaignRateBp: 2000 },
  validityDays: { cashback: 90, campaignBonus: 45, restoredMin: 30, restoreThreshold: 15 },
  releaseDays: { venda: 7, osBonus: 0, referral: 7 },
  tierPolicy: { statusMonths: 12, maxDropPerReview: 1, warnDays: [30, 7], undoPromotionWithinDays: 7 },
  marginGuard: { minMarginBp: 3500, rateStepBp: 100, unknownCost: "INELIGIBLE" },
  budget: { monthlyCentavos: 250_000, warnAtBp: 8000, onExhausted: "PAUSAR_CAMPANHAS" },
  combinations: {
    allowedPairs: [
      ["CASHBACK", "COUPON"],
      ["CASHBACK", "TRADE_IN"],
      ["CASHBACK", "MANUAL_DISCOUNT"],
      ["CASHBACK", "PERK_DISCOUNT"],
    ],
  },
  staff: { allowStaffMembers: true, selfBenefitRequiresOtherApprover: true },
  quote: { ttlMinutes: 10 },
  perks: [
    { code: "reposicao_pelicula", label: "Reposição de película", kind: "DESCONTO_PERCENTUAL", surfaces: ["PDV", "PORTAL"], categoryCodes: ["capinhas_peliculas"], customerText: "Desconto na troca da película.",
      byTier: { T0: { enabled: false }, T1: { enabled: true, discountBp: 1000 }, T2: { enabled: true, discountBp: 1500 }, T3: { enabled: true, discountBp: 2000 } } },
    { code: "checkup", label: "Check-up gratuito", kind: "SERVICO_INCLUSO", surfaces: ["OS", "PORTAL"], categoryCodes: [], customerText: "Check-up do aparelho sem custo.",
      byTier: { T0: { enabled: false }, T1: { enabled: false }, T2: { enabled: true, allowance: { uses: 1, periodMonths: 12 } }, T3: { enabled: true, allowance: { uses: 2, periodMonths: 12 } } } },
    { code: "limpeza_basica", label: "Limpeza básica", kind: "SERVICO_INCLUSO", surfaces: ["OS", "PORTAL"], categoryCodes: [], customerText: "Limpeza básica do aparelho.",
      byTier: { T0: { enabled: false }, T1: { enabled: true, allowance: { uses: 1, periodMonths: 12 } }, T2: { enabled: true, allowance: { uses: 2, periodMonths: 12 } }, T3: { enabled: true, allowance: { uses: 4, periodMonths: 12 } } } },
    { code: "atendimento_prioritario", label: "Atendimento prioritário", kind: "PRIORIDADE", surfaces: ["PDV", "OS", "PORTAL"], categoryCodes: [], customerText: "Você é atendido primeiro.",
      byTier: { T0: { enabled: false }, T1: { enabled: false }, T2: { enabled: false }, T3: { enabled: true } } },
    { code: "ofertas_exclusivas", label: "Ofertas exclusivas", kind: "OFERTA_EXCLUSIVA", surfaces: ["PORTAL"], categoryCodes: [], customerText: "Ofertas só para o seu nível.",
      byTier: { T0: { enabled: false }, T1: { enabled: true }, T2: { enabled: true }, T3: { enabled: true } } },
    { code: "kit_protecao", label: "Kit de proteção", kind: "DESCONTO_FIXO", surfaces: ["PDV", "PORTAL"], categoryCodes: ["capinhas_peliculas"], customerText: "Preço especial no kit capinha + película.",
      byTier: { T0: { enabled: false }, T1: { enabled: false }, T2: { enabled: true, discountCentavos: 1000 }, T3: { enabled: true, discountCentavos: 2000 } } },
  ],
}

/** Valida e normaliza regras vindas de rascunho/editor. Lança ZodError com caminhos legíveis. */
export function parseLoyaltyRules(input: unknown): LoyaltyRulesV1 {
  return loyaltyRulesV1Schema.parse(input)
}
