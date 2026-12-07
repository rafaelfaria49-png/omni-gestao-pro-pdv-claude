// ============================================================================
// A2-001 · F13 — Lado cliente do contrato `ResultadoAcaoV3` (ver `resultado-acao.ts`):
// converte a recusa devolvida pelo servidor de volta em `Error` para os fluxos que já
// tratam falha por exceção (toasts, estado de erro), com a mensagem real da regra.
// ============================================================================

import type { ResultadoAcaoV3 } from "./resultado-acao";

export function valorOuErroV3<T>(r: ResultadoAcaoV3<T>): T {
  if (!r.ok) throw new Error(r.mensagem);
  return r.valor;
}
