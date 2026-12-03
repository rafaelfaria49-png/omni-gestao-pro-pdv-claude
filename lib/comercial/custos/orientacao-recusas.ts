/**
 * Orientação acionável para recusas definitivas de reversão de custo (P3 residual).
 *
 * A recusa continua (fail-closed) e com o MESMO código; só o texto ganha o próximo passo concreto.
 * Fica fora de `service.ts` de propósito: a rota HTTP aplica sobre o resultado do serviço.
 */
export const ORIENTACAO_RECUSA_CUSTO: Readonly<Record<string, string>> = {
  CUSTO_JA_CONGELADO:
    "Nada foi alterado. Próximo passo: a margem desta venda fica com o custo congelado no momento da venda. "
    + "Se o aparelho voltar à loja (PDV → Troca / Devolução ou compra de cliente), o estorno volta a ficar disponível no prontuário da unidade. "
    + "Se o lançamento gerou conta a pagar de uma compra que não ocorreu, cancele-a no Financeiro → Contas a Pagar.",
}

type Resultado = { ok: boolean; code?: string; message?: string }

/** Acrescenta a orientação à mensagem de uma recusa conhecida; qualquer outro resultado passa intacto. */
export function orientarRecusaCusto<T extends Resultado>(r: T): T {
  if (r.ok || !r.code) return r
  const extra = ORIENTACAO_RECUSA_CUSTO[r.code]
  if (!extra || (r.message ?? "").includes(extra)) return r
  return { ...r, message: `${r.message ?? ""} ${extra}`.trim() }
}
