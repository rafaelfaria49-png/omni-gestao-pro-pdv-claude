/**
 * Omni Loyalty — erros tipados (GOAL 003 · C0). Toda recusa do motor usa um destes códigos;
 * a mensagem ao operador diz o que fazer (nunca só "erro").
 */
export const LOYALTY_ERROR_CODES = [
  "LOYALTY_DISABLED",
  "PROGRAM_NOT_ACTIVE",
  "MEMBER_NOT_FOUND",
  "MEMBER_BLOCKED",
  "CONSENT_REQUIRED",
  "OFFLINE_BLOCKED",
  "QUOTE_STALE",
  "QUOTE_EXPIRED",
  "INSUFFICIENT_BALANCE",
  "REDEEM_CAP_EXCEEDED",
  "BENEFIT_NOT_COMBINABLE",
  "SELF_BENEFIT_FORBIDDEN",
  "SUPERVISOR_REQUIRED",
  "COUPON_INVALID",
  "COUPON_EXHAUSTED",
  "CAMPAIGN_BUDGET_EXHAUSTED",
  "ALREADY_CLAIMED",
  "IDEMPOTENCY_CONFLICT",
  "RULES_INVALID",
  "PORTAL_ACCESS_DENIED",
] as const
export type LoyaltyErrorCode = (typeof LOYALTY_ERROR_CODES)[number]

export const LOYALTY_ERROR_MESSAGES_PT: Record<LoyaltyErrorCode, string> = {
  LOYALTY_DISABLED: "O Clube está desligado nesta loja. A venda segue normalmente, sem cashback.",
  PROGRAM_NOT_ACTIVE: "O Clube não aceita esta operação no estado atual do programa.",
  MEMBER_NOT_FOUND: "Cliente não encontrado no Clube. Confira o cadastro ou faça a adesão.",
  MEMBER_BLOCKED: "A carteira deste cliente está bloqueada. Fale com o gerente.",
  CONSENT_REQUIRED: "Para entrar no Clube o cliente precisa aceitar o regulamento.",
  OFFLINE_BLOCKED: "Sem conexão: uso de cashback e cupons fica indisponível. A pontuação é calculada ao sincronizar.",
  QUOTE_STALE: "Os valores do Clube mudaram. Confirme o novo máximo com o cliente antes de pagar.",
  QUOTE_EXPIRED: "A consulta do Clube expirou. Abra o painel do Clube de novo.",
  INSUFFICIENT_BALANCE: "Saldo de cashback insuficiente para este valor.",
  REDEEM_CAP_EXCEEDED: "O valor passa do limite de uso de cashback desta compra. Use o máximo mostrado.",
  BENEFIT_NOT_COMBINABLE: "Estes benefícios não podem ser usados juntos. Escolha um.",
  SELF_BENEFIT_FORBIDDEN: "Venda para a própria carteira: outro supervisor precisa aprovar com o PIN dele.",
  SUPERVISOR_REQUIRED: "Esta ação precisa do PIN individual de um supervisor e de um motivo.",
  COUPON_INVALID: "Cupom inválido ou fora da validade.",
  COUPON_EXHAUSTED: "Este cupom já atingiu o limite de usos.",
  CAMPAIGN_BUDGET_EXHAUSTED: "O orçamento desta campanha acabou. O cashback do nível continua valendo.",
  ALREADY_CLAIMED: "Este benefício já foi concedido.",
  IDEMPOTENCY_CONFLICT: "Esta operação já foi registrada com dados diferentes. Recarregue e confira.",
  RULES_INVALID: "As regras têm erros. Corrija os itens destacados antes de publicar.",
  PORTAL_ACCESS_DENIED: "Para ver sua carteira, ative o acesso no balcão da loja.",
}

export class LoyaltyError extends Error {
  readonly code: LoyaltyErrorCode
  readonly details?: Record<string, unknown>
  constructor(code: LoyaltyErrorCode, details?: Record<string, unknown>, message?: string) {
    super(message ?? LOYALTY_ERROR_MESSAGES_PT[code])
    this.name = "LoyaltyError"
    this.code = code
    this.details = details
  }
}

/** Mapear por `code`, nunca por instanceof (o bundle do Next pode duplicar a classe). */
export function isLoyaltyError(e: unknown): e is LoyaltyError {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "LoyaltyError" &&
    typeof (e as { code?: unknown }).code === "string" && (LOYALTY_ERROR_CODES as readonly string[]).includes((e as { code: string }).code)
}
