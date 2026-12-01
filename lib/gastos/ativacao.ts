/**
 * OMNI-GESTOR-MONEY-MAIN-RECONCILIATION-001 — ativação controlada do Gestor Money.
 *
 * Desligado por padrão: somente o valor exato "true" em GESTOR_MONEY_ENABLED liga.
 * Desligado, a fundação G001–G006 fica inerte para as lojas existentes:
 * - writers canônicos (G002) NÃO criam FinanceiroPerfil nem adotam histórico;
 * - readers (G003) mantêm a autorização legada enquanto a loja não tem perfil;
 * - rotas novas do Gestor Money respondem 404;
 * - nenhum worker/fila é iniciado por este código.
 * Ligar exige a migration aplicada E a concessão governada de PerfilMembro (ver docs).
 * Não é autorização: apenas seleciona se o módulo existe para o runtime.
 */
export function gestorMoneyAtivo(env: Record<string, string | undefined> = process.env): boolean {
  return env.GESTOR_MONEY_ENABLED === "true"
}

/**
 * Permite ativação piloto restrita por loja (`GESTOR_MONEY_PILOT_STORE_IDS`, ex.: "loja-1")
 * sem ativar/auto-criar `FinanceiroPerfil` nem alterar o fluxo legado das demais lojas.
 * - `GESTOR_MONEY_ENABLED !== "true"` → sempre false.
 * - `GESTOR_MONEY_PILOT_STORE_IDS` ausente/vazio → vale para todas as lojas.
 * - `GESTOR_MONEY_PILOT_STORE_IDS` definido → vale SOMENTE para os storeIds listados.
 */
export function gestorMoneyAtivoParaLoja(
  storeId: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!gestorMoneyAtivo(env)) return false
  const raw = env.GESTOR_MONEY_PILOT_STORE_IDS?.trim()
  if (!raw) return true
  const sid = typeof storeId === "string" ? storeId.trim() : ""
  if (!sid) return false
  const permitidas = new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))
  return permitidas.has(sid)
}
