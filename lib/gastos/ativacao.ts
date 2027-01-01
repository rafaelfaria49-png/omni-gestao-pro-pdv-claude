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
 * - `GESTOR_MONEY_PILOT_STORE_IDS` definido → vale para os storeIds listados e para as lojas liberadas na tela da
 *   plataforma (`gm_liberacoes`), que cada processo mantém em memória (`lib/gestor-money/liberacao/lojas.ts`).
 */
export function gestorMoneyAtivoParaLoja(
  storeId: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return liberadaPeloServidor(storeId, env)
    || (gestorMoneyAtivo(env) && typeof storeId === "string" && Boolean(globalLiberacoes[LOJAS_LIBERADAS]?.has(storeId.trim())))
}

/** Liberada pelas variáveis do servidor: a tela da plataforma não desliga. */
export function liberadaPeloServidor(storeId: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  if (!gestorMoneyAtivo(env)) return false
  const raw = env.GESTOR_MONEY_PILOT_STORE_IDS?.trim()
  if (!raw) return true
  const sid = typeof storeId === "string" ? storeId.trim() : ""
  return Boolean(sid) && raw.split(",").some((s) => s.trim() === sid)
}

/** Uma lista por processo, mesmo quando o Next carrega este arquivo em mais de um pacote. */
const LOJAS_LIBERADAS = Symbol.for("omni.gestor-money.lojas-liberadas")
const globalLiberacoes = globalThis as { [LOJAS_LIBERADAS]?: ReadonlySet<string> }

export function registrarLojasLiberadas(storeIds: Iterable<string>): void {
  globalLiberacoes[LOJAS_LIBERADAS] = new Set(storeIds)
}
