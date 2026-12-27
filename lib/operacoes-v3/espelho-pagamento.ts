// O espelho `payload.pagamentoV3` só é gravado pelos recebimentos da V3. Baixa feita no F9 ou no
// Financeiro muda o título e não o espelho: a lista mostrava "em aberto" uma OS já paga.
// Aqui a leitura usa o título, a mesma fonte da tela de recebimento. Nada é gravado.

import type { OrdemServico } from "@/types/os";
import { sumPagamentosFromHistoricoPayload } from "@/lib/financeiro/services/contas-receber-service";
import { localKeyContaReceberOSV3, montarPagamentoMirrorV3, type PagamentoV3 } from "./payment-model";

export interface TituloEspelhoV3 {
  localKey: string | null;
  valor: number;
  payload: unknown;
}

export function chavesTituloDasOrdensV3(storeId: string, ordens: readonly { id: string }[]): string[] {
  return ordens.map((o) => localKeyContaReceberOSV3(storeId, o.id));
}

export function comPagamentoDoTituloV3<T extends OrdemServico>(storeId: string, ordens: T[], titulos: readonly TituloEspelhoV3[]): T[] {
  const porChave = new Map(titulos.map((t) => [t.localKey, t]));
  return ordens.map((o) => {
    const titulo = porChave.get(localKeyContaReceberOSV3(storeId, o.id));
    if (!titulo) return o;
    const gravado = (o as { pagamentoV3?: Partial<PagamentoV3> }).pagamentoV3;
    const recebido = sumPagamentosFromHistoricoPayload(titulo.payload);
    if (!gravado && !(recebido > 0)) return o;
    const pagamentoV3 = montarPagamentoMirrorV3({
      total: titulo.valor,
      recebido,
      ultimaForma: gravado?.ultimaForma,
      tituloLocalKey: titulo.localKey ?? undefined,
      now: gravado?.atualizadoEm,
    });
    return { ...o, pagamentoV3 };
  });
}
