/**
 * Omni Loyalty — contratos compartilhados (GOAL 003 · C0). Ponto ÚNICO de import para quem consome
 * (Codex: HUB, Configurações, simulador, OS, portal). Dono: Claude Code. Mudança aqui = combinar antes.
 */
export * from "./rules"
export * from "./errors"
export * from "./ledger"
export * from "./quote"
export * from "./campaigns"
export * from "./member"
export * from "./hub"
export * from "./permissions"

export { computeQuote, marginCapBp } from "../engine/quote"
export { evaluateTier, tierProgress, reviewTierAtExpiry } from "../engine/tiers"
export { walletSummary, redeemCaps, lotTiming, lotDates } from "../engine/wallet"
export { perksForTier, nextTierPerkTeaser, type PerkView, type PerkSurface } from "../engine/perks"
export { rulesDiff, versionAt, rulesChecksum, type RulesChange } from "../engine/versions"
export { applyBpHalfUp, applyBpFloor, apportion, formatBRL } from "../engine/money"
export { dayKey, formatDateBR } from "../engine/time"
