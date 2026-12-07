// ============================================================================
// Operações V3 — compensação de OS montada pela METADE por um fluxo composto
// (Atendimento Rápido, Orçamento Rápido). OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001.
// ----------------------------------------------------------------------------
// Fluxos compostos criam a OS e depois chamam outras actions (orçamento,
// recebimento, conclusão), cada uma na sua transação. Se um passo falha, a OS
// criada não pode ficar órfã — mas também NUNCA pode ser cancelada com dinheiro
// já baixado (caixa/título) para ela.
//
// Regra (uma transação, ordem OS → título, a mesma de `aplicarTransicaoStatusV3`):
//   1. trava a OS e relê o payload mais recente; OS final (entregue/cancelada) = no-op;
//   2. cancela o título da OS com `exigirSemRecebimento` (ledger autoritativo):
//        - sem título ou título sem recebimento → OS cancelada (payload + coluna);
//        - título com recebimento → OS MANTIDA (nada cancelado), marcada para conclusão;
//        - qualquer outra recusa do título → OS mantida, nada cancelado.
//
// É compensação do SISTEMA sobre a OS que o próprio fluxo acabou de criar, já
// autorizado no início do fluxo: não pede permissão de cancelamento ao operador.
// Por isso este módulo é comum (sem "use server") — nunca exposto como Server Action.
// ============================================================================

import "server-only";
import type { EventoTimeline } from "@/types/os";
import { cancelContaReceber } from "@/lib/financeiro/services/contas-receber-service";
import { operacaoStatusToPrismaStatus } from "@/components/operacoes/lovable/utils/os-status";
import { localKeyContaReceberOSV3 } from "./payment-model";
import { mutarPayloadOSV3, type OSPayloadV3 } from "./os-payload-lock";
import { projetarStatusV2, statusV3FromOS } from "./status-machine";

export type EstadoCompensacaoOSV3 =
  /** OS cancelada (payload + coluna) e título (se havia) cancelado na mesma transação. */
  | "cancelada"
  /** Há recebimento no título: a OS NÃO foi cancelada (dinheiro e OS continuam coerentes). */
  | "mantida_com_recebimento"
  /** O título recusou o cancelamento por outro motivo: nada foi cancelado. */
  | "mantida_titulo_recusado"
  /** A OS já estava entregue/cancelada: nada a fazer. */
  | "ja_final"
  /** A OS não existe nesta loja. */
  | "ausente";

export interface CompensarOSIncompletaParamsV3 {
  storeId: string;
  osId: string;
  operador: string;
  /** Motivo gravado no título e na timeline (mín. sentido humano). */
  motivo: string;
  /**
   * Campos extras do payload gravados junto da decisão (ex.: marcador do fluxo). Recebe o
   * payload travado e o estado decidido; nunca é chamado para "ja_final"/"ausente".
   */
  marcar?: (payload: Record<string, unknown>, estado: "cancelada" | "mantida_com_recebimento" | "mantida_titulo_recusado") => Record<string, unknown>;
}

function eventId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ev_${Date.now()}`;
}

export async function compensarOSIncompletaV3(p: CompensarOSIncompletaParamsV3): Promise<EstadoCompensacaoOSV3> {
  return mutarPayloadOSV3<EstadoCompensacaoOSV3>({
    storeId: p.storeId,
    osId: p.osId,
    aceitarPayloadVazio: true,
    aoAusente: () => "ausente",
    mutate: async ({ payload }, tx) => {
      const from = statusV3FromOS(payload);
      if (from === "entregue" || from === "cancelada") return { payload: null, resultado: "ja_final" };

      const resCr = await cancelContaReceber({
        storeId: p.storeId,
        localKey: localKeyContaReceberOSV3(p.storeId, p.osId),
        motivo: p.motivo,
        userLabel: p.operador,
        exigirSemRecebimento: true,
        db: tx,
      });
      const agora = new Date().toISOString();
      const timeline: EventoTimeline[] = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];

      if (!resCr.ok && resCr.reason !== "not_found") {
        const estado =
          resCr.reason === "titulo_com_recebimento" || resCr.reason === "titulo_pago_nao_cancela_aqui"
            ? ("mantida_com_recebimento" as const)
            : ("mantida_titulo_recusado" as const);
        const evento: EventoTimeline = {
          id: eventId(),
          tipo: "observacao",
          autor: p.operador,
          autorTipo: "sistema",
          conteudo:
            estado === "mantida_com_recebimento"
              ? `Recebimento já registrado nesta OS: ela NÃO foi cancelada. Conclua a OS (ou estorne o recebimento) antes de qualquer novo atendimento. Motivo da interrupção: ${p.motivo}`
              : `Fluxo interrompido; a OS não foi cancelada automaticamente (financeiro: ${resCr.reason}). Motivo: ${p.motivo}`,
          metadata: { compensacao: estado, tituloRecusa: resCr.reason },
          criadoEm: agora,
        };
        const next = { ...payload, ...(p.marcar ? p.marcar(payload, estado) : {}), timeline: [...timeline, evento], atualizadoEm: agora };
        return { payload: next as OSPayloadV3, resultado: estado };
      }

      const statusV2 = projetarStatusV2("cancelada");
      const evento: EventoTimeline = {
        id: eventId(),
        tipo: "mudanca_status",
        autor: p.operador,
        autorTipo: "sistema",
        conteudo: `Status alterado para "Cancelada" automaticamente. Motivo: ${p.motivo}`,
        metadata: { de: from, para: "cancelada", engine: "operacoes-v3", compensacao: "cancelada", motivo: p.motivo },
        criadoEm: agora,
      };
      const next = {
        ...payload,
        ...(p.marcar ? p.marcar(payload, "cancelada") : {}),
        status: statusV2,
        operacaoStatus: statusV2,
        operacaoStatusV3: "cancelada",
        timeline: [...timeline, evento],
        atualizadoEm: agora,
      };
      return { payload: next as OSPayloadV3, colunas: { status: operacaoStatusToPrismaStatus(statusV2) }, resultado: "cancelada" };
    },
  });
}
