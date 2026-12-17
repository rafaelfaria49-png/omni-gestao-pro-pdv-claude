/** Travas do Omni Loyalty: combinações, autobenefício de funcionário, estado do programa e quote. Puro. */
import type { BenefitKind, LoyaltyProgramStatus, LoyaltyRulesV1 } from "../contracts/rules"
import type { QuoteResult } from "../contracts/quote"
import { LoyaltyError } from "../contracts/errors"

const pairKey = (a: BenefitKind, b: BenefitKind) => [a, b].sort().join("+")

/** Combinação NEGADA por padrão: todo par presente precisa estar em `allowedPairs`. */
export function assertCombinable(kinds: readonly BenefitKind[], combinations: LoyaltyRulesV1["combinations"]): void {
  const present = [...new Set(kinds)]
  const allowed = new Set(combinations.allowedPairs.map(([a, b]) => pairKey(a, b)))
  for (let i = 0; i < present.length; i++) {
    for (let j = i + 1; j < present.length; j++) {
      if (!allowed.has(pairKey(present[i], present[j]))) {
        throw new LoyaltyError("BENEFIT_NOT_COMBINABLE", { pair: [present[i], present[j]] })
      }
    }
  }
}

/**
 * Funcionário pode ser membro, mas nunca concede nem aprova benefício para a própria carteira.
 * Quando o operador é o próprio membro, um aprovador DIFERENTE (PIN individual) é obrigatório.
 */
export function assertNoSelfBenefit(args: { memberStaffUserId: string | null; actorUserId: string; approverUserId?: string | null; grantsBenefit: boolean }): void {
  const staff = args.memberStaffUserId
  if (!staff || !args.grantsBenefit) return
  if (args.approverUserId && args.approverUserId === staff) throw new LoyaltyError("SELF_BENEFIT_FORBIDDEN", { reason: "APROVADOR_E_O_MEMBRO" })
  if (args.actorUserId === staff && !args.approverUserId) throw new LoyaltyError("SELF_BENEFIT_FORBIDDEN", { reason: "OPERADOR_E_O_MEMBRO" })
}

export type ProgramAction = "ENROLL" | "EARN" | "REDEEM"

/** Pausar o acúmulo mantém o resgate de saldo existente (sem novas adesões ou acúmulos); encerrando: só resgate até a data; encerrado: nada. */
export function programAllows(status: LoyaltyProgramStatus, action: ProgramAction): boolean {
  switch (status) {
    case "ATIVO": return true
    case "ACUMULO_PAUSADO": return action === "REDEEM"
    case "ENCERRANDO": return action === "REDEEM"
    case "ENCERRADO": return false
  }
}

/**
 * Commit da venda contra o quote mostrado ao operador. O servidor recalcula; se o máximo caiu abaixo
 * do que o operador confirmou, QUOTE_STALE com o novo máximo. Nunca ajusta em silêncio.
 */
export function assertQuoteStillValid(shown: Pick<QuoteResult, "validUntil" | "redeem">, recomputed: Pick<QuoteResult, "redeem">, now: Date): void {
  if (now.getTime() > Date.parse(shown.validUntil)) throw new LoyaltyError("QUOTE_EXPIRED")
  if (recomputed.redeem.maxCentavos < shown.redeem.appliedCentavos) {
    throw new LoyaltyError("QUOTE_STALE", { previousCentavos: shown.redeem.appliedCentavos, maxCentavos: recomputed.redeem.maxCentavos })
  }
}
