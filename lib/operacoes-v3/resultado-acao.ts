import "server-only";

// ============================================================================
// A2-001 · F13 — Resultado discriminado das Server Actions da V3
// ----------------------------------------------------------------------------
// Em build de produção, a mensagem de um erro LANÇADO numa Server Action não chega ao
// navegador (vira texto genérico + digest). Recusas de regra de negócio ("Estorne o
// recebimento antes de cancelar", "O pagamento foi registrado na OS X…") precisam chegar
// ao operador. Mesmo contrato já usado por `aprovarOrcamentoParaReceberV3`:
//   • `Error` SIMPLES com mensagem → recusa da própria regra, devolvida como está;
//   • qualquer outra falha (Prisma, rede, bug) → texto genérico, sem detalhe interno
//     (o detalhe fica só no log do servidor);
//   • controle interno do Next (erro com `digest`: redirect/notFound) → segue lançado.
// ============================================================================

/** `aviso`: a ação valeu, mas há um efeito secundário pendente que o operador precisa ver. */
export type ResultadoAcaoV3<T = void> = { ok: true; valor: T; aviso?: string } | { ok: false; mensagem: string };

export function mensagemRecusaV3(e: unknown): string | null {
  if (e instanceof Error && Object.getPrototypeOf(e) === Error.prototype && e.message.trim()) return e.message;
  return null;
}

export async function comResultadoV3<T>(fn: () => Promise<T>, mensagemGenerica: string, rotulo: string): Promise<ResultadoAcaoV3<T>> {
  try {
    return { ok: true, valor: await fn() };
  } catch (e) {
    if (typeof (e as { digest?: unknown } | null)?.digest === "string") throw e;
    const recusa = mensagemRecusaV3(e);
    if (recusa) return { ok: false, mensagem: recusa };
    console.error(`[operacoes-v3] ${rotulo} falhou`, e);
    return { ok: false, mensagem: mensagemGenerica };
  }
}
