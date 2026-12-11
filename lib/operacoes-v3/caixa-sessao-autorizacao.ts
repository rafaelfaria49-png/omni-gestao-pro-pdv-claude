// ============================================================================
// OPS-V3-A3-FINAL-RECONCILIATION-002 · D-CAIXA-1 — sessão de caixa AUTORIZADA para o Caixa.
// ----------------------------------------------------------------------------
// Contrato canônico reaproveitado (nada inventado):
//   • `SessaoCaixa` (loja + status + terminal) travada FOR SHARE no recebimento;
//   • autoria da abertura gravada pela rota oficial `/api/ops/caixa/abrir` em
//     `payload.aberturaV3.usuarioId` (id da sessão autenticada; nunca do corpo);
//   • autorização de exceção = token de PIN de SUPERVISOR escopado
//     (`lib/auth/pin-authorization.ts`, emitido por `/api/auth/admin`), o mesmo de
//     estorno de venda e da Edição completa. Escopo: ação + sessão desta loja.
// Regra: a sessão é SEMPRE informada pelo cliente (nunca escolhida pelo servidor).
//   própria (aberta por este usuário) ⇒ liberada;
//   de outro operador ou legada (sem autoria) ⇒ só com supervisor autorizando ESTA sessão.
// ============================================================================

import type { Prisma } from "@/generated/prisma";
import { revalidarSupervisor, supervisorRefDe, type SupervisorDb, type SupervisorRef } from "@/lib/auth/supervisor-credentials";

/** Ação do token de supervisor que autoriza usar a sessão de caixa de outro operador. */
export const ACAO_CAIXA_SESSAO_COMPARTILHADA_V3 = "caixa_os_sessao_compartilhada";

/** Recurso do token: a sessão exata, desta loja. */
export function recursoSessaoCaixaV3(storeId: string, sessaoId: string): string {
  return `sessao:${storeId}:${sessaoId}`;
}

/** Autoria da abertura (gravada pela rota oficial). `null` = sessão legada, sem autoria. */
export function lerAberturaSessaoCaixaV3(payload: unknown): { usuarioId: string } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const a = (payload as { aberturaV3?: unknown }).aberturaV3;
  if (!a || typeof a !== "object" || Array.isArray(a)) return null;
  const usuarioId = (a as { usuarioId?: unknown }).usuarioId;
  return typeof usuarioId === "string" && usuarioId.trim() ? { usuarioId: usuarioId.trim() } : null;
}

export type AutorizacaoSessaoCaixaV3 =
  | { tipo: "propria"; sessaoId: string }
  | { tipo: "compartilhada"; sessaoId: string; supervisorId: string; supervisorNome: string; supervisorKind: SupervisorRef["kind"] };

export class SessaoCaixaNaoAutorizadaV3 extends Error {}

/**
 * Decide, DENTRO da transação e depois da trava da sessão, se este usuário pode lançar
 * nesta sessão. `supervisorDoToken` só chega preenchido quando o token escopado
 * (usuário + loja + ação + ESTA sessão) já foi verificado pelo chamador.
 */
export async function exigirSessaoCaixaAutorizadaV3(
  tx: Pick<Prisma.TransactionClient, "sessaoCaixa"> & SupervisorDb,
  p: { storeId: string; sessaoId: string; usuarioId: string; supervisorDoToken?: SupervisorRef | null },
): Promise<AutorizacaoSessaoCaixaV3> {
  const row = await tx.sessaoCaixa.findFirst({
    where: { id: p.sessaoId, storeId: p.storeId },
    select: { id: true, status: true, payload: true },
  });
  if (!row || row.status !== "ABERTA") throw new SessaoCaixaNaoAutorizadaV3("Caixa fechado: abra o caixa no PDV antes de receber.");
  const abertura = lerAberturaSessaoCaixaV3(row.payload);
  if (abertura && abertura.usuarioId === p.usuarioId) return { tipo: "propria", sessaoId: row.id };

  const ref = p.supervisorDoToken ?? null;
  if (ref) {
    // SECURITY-004: revalidação CENTRAL na transação — individual (vínculo/pertença/papel/versão) ou
    // PIN global (só loja listada + política). Ação nova que move dinheiro ⇒ `strict`.
    const supervisor = await revalidarSupervisor(tx, ref, { storeId: p.storeId, action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, strict: true, travarVinculo: true });
    if (supervisor) return { tipo: "compartilhada", sessaoId: row.id, supervisorId: ref.supervisorId, supervisorNome: supervisor.name.trim() || ref.supervisorId, supervisorKind: ref.kind };
  }
  throw new SessaoCaixaNaoAutorizadaV3(
    abertura
      ? "Esta sessão de caixa é de outro operador. Use o seu caixa ou peça a autorização do supervisor para esta sessão."
      : "Esta sessão de caixa não tem operador registrado. Peça a autorização do supervisor para esta sessão ou abra o seu caixa.",
  );
}

// ============================================================================
// D-CAIXA-2 — entrega sem cobrança PRÉ-AUTORIZADA pelo gerente (supervisor por PIN).
// O Caixa nunca dispensa a cobrança: só entrega a OS cuja dispensa já foi gravada por
// `autorizarEntregaSemCobrancaV3`, com o supervisor identificado e revalidado.
// ============================================================================

/** Ação do token de supervisor que pré-autoriza a entrega sem cobrança de UMA OS. */
export const ACAO_ENTREGA_SEM_COBRANCA_V3 = "os_entrega_sem_cobranca";

/** Recurso do token: a OS exata, desta loja. */
export function recursoEntregaSemCobrancaV3(storeId: string, osId: string): string {
  return `os:${storeId}:${osId}`;
}

/** Origem gravada na dispensa pré-autorizada (a dispensa feita na própria entrega não tem). */
export const ORIGEM_PRE_AUTORIZACAO_SUPERVISOR_V3 = "pre_autorizacao_supervisor";

/** SECURITY-004: referência do supervisor gravada na dispensa (sem `supervisorKind` = PIN global legado). */
export function supervisorRefDaDispensaV3(autorizacao: unknown): SupervisorRef | null {
  if (!autorizacao || typeof autorizacao !== "object" || Array.isArray(autorizacao)) return null;
  const a = autorizacao as Record<string, unknown>;
  return supervisorRefDe({ supervisorId: a.supervisorId, supervisorKind: a.supervisorKind, credentialId: a.credentialId, grantVersion: a.grantVersion });
}

/** A dispensa persistida foi pré-autorizada por supervisor (e segue ativa nesta loja)? */
export function dispensaPreAutorizadaPorSupervisorV3(autorizacao: unknown, storeId: string): boolean {
  if (!autorizacao || typeof autorizacao !== "object" || Array.isArray(autorizacao)) return false;
  const a = autorizacao as Record<string, unknown>;
  return (
    a.origem === ORIGEM_PRE_AUTORIZACAO_SUPERVISOR_V3 &&
    a.status === "ativo" &&
    a.storeId === storeId &&
    typeof a.supervisorId === "string" &&
    a.supervisorId.trim().length > 0 &&
    a.supervisorId === a.autorizadoPorId
  );
}
