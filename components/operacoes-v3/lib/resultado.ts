import type { ResultadoAcaoV3 } from "@/lib/operacoes-v3/resultado-acao";

/** Abre o resultado de uma ação: a recusa devolvida pelo servidor vira um erro com o motivo legível. */
export function valorOuErroV3<T>(r: ResultadoAcaoV3<T>): T {
  if (!r.ok) throw new Error(r.mensagem);
  return r.valor;
}
