"use server";

// ============================================================================
// A2-001 · F13 — Versões com RESULTADO DEVOLVIDO das ações em que o motivo da recusa é
// operacional (status, cancelamento, entrega, Atendimento Rápido). Mesma action, mesma
// autorização e mesmas regras: só a forma do erro muda (ver `resultado-acao.ts`).
// ============================================================================

import type { OrdemServico } from "@/types/os";
import { prisma } from "@/lib/prisma";
import { comResultadoV3, type ResultadoAcaoV3 } from "./resultado-acao";
import { aplicarTransicaoStatusV3, type AplicarTransicaoStatusOptsV3 } from "./status-actions";
import {
  autorizarEntregaSemCobrancaV3,
  entregarOSNoCaixaV3,
  registrarEntregaV3,
  revogarEntregaSemCobrancaV3,
  type AutorizarEntregaSemCobrancaResultV3,
  type RevogarEntregaSemCobrancaResultV3,
  type EntregarOSNoCaixaInputV3,
  type EntregarOSNoCaixaResultV3,
  type RegistrarEntregaInputV3,
} from "./entrega-actions";
import { receberOSNoCaixaV3, type ReceberOSNoCaixaResultV3 } from "./pdv-servico-actions";
import type { EntregaSemCobrancaSolicitacaoV3 } from "./delivery-financial-guard";
import {
  finalizarAtendimentoRapidoV3,
  type FinalizarAtendimentoRapidoResultV3,
} from "./atendimento-rapido-actions";
import type { OperacaoStatusV3 } from "./status-machine";
import { consumirEstoqueOSActionV3, type ConsumirEstoqueOSActionV3Result } from "./estoque-actions";

const AVISO_BAIXA_PENDENTE_V3 =
  "Entrega registrada, mas a baixa das peças no estoque falhou (registrada na linha do tempo da OS). Refaça a baixa em “Baixar peças do estoque”, na execução da OS.";

/**
 * F11c — a baixa de estoque da entrega é best-effort (não desfaz a entrega). Se o último
 * evento de estoque da OS é `estoque_sync_erro` e a OS não consumiu, o operador é avisado
 * (em vez de só ver "Entrega registrada"). Leitura escopada pela loja, depois do sucesso.
 */
async function avisoBaixaEstoquePendenteV3(storeId: string, osId: string): Promise<string | undefined> {
  const row = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
  const p = row?.payload as { estoqueConsumido?: unknown; timeline?: unknown } | null | undefined;
  if (!p || typeof p !== "object" || p.estoqueConsumido === true) return undefined;
  const timeline = Array.isArray(p.timeline) ? (p.timeline as Array<{ tipo?: unknown }>) : [];
  const ultimo = [...timeline].reverse().find((e) => typeof e?.tipo === "string" && e.tipo.startsWith("estoque_"));
  return ultimo?.tipo === "estoque_sync_erro" ? AVISO_BAIXA_PENDENTE_V3 : undefined;
}

export async function mudarStatusOSV3ComResultado(
  storeId: string,
  osId: string,
  to: OperacaoStatusV3,
  opts?: AplicarTransicaoStatusOptsV3,
): Promise<ResultadoAcaoV3> {
  return comResultadoV3(
    async () => {
      await aplicarTransicaoStatusV3(storeId, osId, to, opts);
    },
    "Não foi possível alterar o status agora. Atualize a OS e tente de novo.",
    "status",
  );
}

export async function registrarEntregaV3ComResultado(
  storeId: string,
  osId: string,
  input: RegistrarEntregaInputV3 = {},
): Promise<ResultadoAcaoV3<OrdemServico>> {
  const r = await comResultadoV3(
    () => registrarEntregaV3(storeId, osId, input),
    "Não foi possível registrar a entrega agora. Atualize a OS e confira o status antes de tentar de novo.",
    "entrega",
  );
  if (!r.ok) return r;
  const aviso = await avisoBaixaEstoquePendenteV3((storeId ?? "").trim(), (osId ?? "").trim()).catch(() => undefined);
  return aviso ? { ...r, aviso } : r;
}

/** Retry da baixa de estoque (mesma action) com o motivo da recusa legível em produção. */
export async function consumirEstoqueOSV3ComResultado(
  storeId: string,
  osId: string,
): Promise<ResultadoAcaoV3<ConsumirEstoqueOSActionV3Result>> {
  return comResultadoV3(
    () => consumirEstoqueOSActionV3(storeId, osId),
    "Não foi possível baixar o estoque desta OS agora. A falha ficou registrada; tente de novo em instantes.",
    "estoque",
  );
}

export async function finalizarAtendimentoRapidoV3ComResultado(
  storeId: string,
  input: Parameters<typeof finalizarAtendimentoRapidoV3>[1],
): Promise<ResultadoAcaoV3<FinalizarAtendimentoRapidoResultV3>> {
  return comResultadoV3(
    () => finalizarAtendimentoRapidoV3(storeId, input),
    "Não foi possível confirmar o atendimento agora. Finalize novamente: o mesmo atendimento não é cobrado duas vezes.",
    "atendimento-rapido",
  );
}

// ── A3 · D-CAIXA (OPS-V3-A3-FINAL-RECONCILIATION-002): telas do Caixa usam ESTAS versões. ──

export async function receberOSNoCaixaV3ComResultado(
  storeId: string,
  osId: string,
  input: Parameters<typeof receberOSNoCaixaV3>[2],
): Promise<ResultadoAcaoV3<ReceberOSNoCaixaResultV3>> {
  return comResultadoV3(
    () => receberOSNoCaixaV3(storeId, osId, input),
    "Não foi possível registrar o recebimento agora. Confira o saldo da OS antes de tentar de novo: o mesmo recebimento não é cobrado duas vezes.",
    "caixa-receber",
  );
}

export async function entregarOSNoCaixaV3ComResultado(
  storeId: string,
  osId: string,
  input: EntregarOSNoCaixaInputV3 = {},
): Promise<ResultadoAcaoV3<EntregarOSNoCaixaResultV3>> {
  const r = await comResultadoV3(
    () => entregarOSNoCaixaV3(storeId, osId, input),
    "Não foi possível registrar a entrega agora. Atualize a OS e confira o status antes de tentar de novo.",
    "caixa-entrega",
  );
  if (!r.ok) return r;
  const aviso = await avisoBaixaEstoquePendenteV3((storeId ?? "").trim(), (osId ?? "").trim()).catch(() => undefined);
  return aviso ? { ...r, aviso } : r;
}

/** Gerente pré-autoriza a entrega sem cobrança (PIN de supervisor escopado à OS). */
export async function autorizarEntregaSemCobrancaV3ComResultado(
  storeId: string,
  osId: string,
  solicitacao: EntregaSemCobrancaSolicitacaoV3,
): Promise<ResultadoAcaoV3<AutorizarEntregaSemCobrancaResultV3>> {
  return comResultadoV3(
    () => autorizarEntregaSemCobrancaV3(storeId, osId, solicitacao),
    "Não foi possível registrar a autorização agora. Atualize a OS e tente de novo.",
    "dispensa-cobranca",
  );
}

/** SECURITY-CLOSURE-003: revoga a dispensa ainda não usada (motivo obrigatório; trilha preservada). */
export async function revogarEntregaSemCobrancaV3ComResultado(
  storeId: string,
  osId: string,
  input: { motivo: string },
): Promise<ResultadoAcaoV3<RevogarEntregaSemCobrancaResultV3>> {
  return comResultadoV3(
    () => revogarEntregaSemCobrancaV3(storeId, osId, input),
    "Não foi possível revogar a dispensa agora. Atualize a OS e tente de novo.",
    "dispensa-cobranca-revogacao",
  );
}
