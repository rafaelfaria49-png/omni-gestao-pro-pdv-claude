"use server";

// ============================================================================
// Operações V3 — C3 · Writers Oficiais da Central de Correção Pós-Finalização
// (BE-02, BE-03, BE-04, BE-05 · ZERO schema novo, 100% auditado e idempotente)
// ----------------------------------------------------------------------------
// Ordem estrita de travas em TODAS as transações Serializable:
//   advisory OS lock → SessaoCaixa → OrdemServico (FOR UPDATE) →
//   ContaReceberTitulo (FOR UPDATE) → MovimentacaoFinanceira / CaixaOperacao /
//   ClienteCredito / MovimentacaoEstoque / AuditoriaFinanceira.
//
// Segurança:
//   • `requireEnterpriseWith` (permissões financeiras / estoque / editarOs)
//   • `ADMIN_AUTHORIZATION_COOKIE` + `verifyPinAuthorizationToken` +
//     `SUPERVISOR_ROLE_FILTER` (autorização específica por operação e recurso)
//   • `operacaoId` idempotente (retry seguro sem duplicar caixa/crédito/estoque)
//   • Timeline compartilhada NUNCA grava custo/margem em texto claro (SEC-02).
// ============================================================================

import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma";
import type { EventoTimeline, OrdemServico } from "@/types/os";
import { prisma } from "@/lib/prisma";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { getSessionEntitlement } from "@/lib/auth/session-entitlement";
import {
  ADMIN_AUTHORIZATION_COOKIE,
  resolvePinAuthorizationSecret,
  verifyPinAuthorizationToken,
} from "@/lib/auth/pin-authorization";
import { SUPERVISOR_ROLE_FILTER } from "@/lib/auth/verify-supervisor-pin";
import {
  getContaReceberByLocalKey,
  pagamentosAtivosDoHistorico,
  travarTituloContaReceber,
} from "@/lib/financeiro/services/contas-receber-service";
import { verificarPeriodoFechado } from "@/lib/financeiro/services/fechamento-service";
import { recebimentoLoteAdvisoryLock } from "@/lib/financeiro/services/recebimento-lote-service";
import { lerOSTravadaV3, TX_PAYLOAD_OS_V3 } from "./os-payload-lock";
import { chaveLockRecebimentoMistoV3 } from "./recebimento-misto-service";
import {
  formaLabelRecebimentoV3,
  localKeyContaReceberOSV3,
  montarPagamentoMirrorV3,
  totalCobravelV3,
  type FormaRecebimentoV3,
} from "./payment-model";
import { computeTotaisV3, type OrcamentoV3, type PecaV3 } from "./orcamento-model";
import { diaNaLojaV3, hojeNaLojaV3 } from "./datas-operacionais-model";
import { redigirCustosOSV3 } from "./cost-privacy";
import type { MovimentaEstoqueV3 } from "./movimenta-estoque-model";
import {
  ACAO_AJUSTE_CAIXA_FECHADO_V3,
  ACAO_CORRECAO_FORMA_V3,
  ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3,
  ACAO_REGULARIZAR_DIFERENCA_V3,
  assertEscritaCorrecaoPosFinalizacaoV3,
  CORRECAO_POS_FINALIZACAO_ESCRITA_V3,
  planejarCorrecaoFormaV3,
  planejarDeltaEstoquePosEntregaV3,
  planejarRegularizacaoDiferencaV3,
  type DestinoDiferencaPosPagamentoV3,
} from "./correcao-pos-finalizacao-model";

const opIdSchema = z.string().trim().min(8).max(80);
const motivoSchema = z.string().trim().min(10).max(500);

function hashRecurso(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40);
}
function asJson(v: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function nowIso(): string {
  return new Date().toISOString();
}
function revalidar() {
  revalidatePath("/dashboard/operacoes-v3");
  revalidatePath("/dashboard/operacoes-v4-preview");
}
function timelineEvento(autor: string, conteudo: string, metadata?: Record<string, unknown>): EventoTimeline {
  return {
    id: crypto.randomUUID(),
    tipo: "observacao",
    autor,
    autorTipo: "usuario",
    conteudo,
    metadata,
    criadoEm: nowIso(),
  };
}

async function exigirSupervisorPin(
  userId: string,
  storeId: string,
  action: string,
  resource: string,
) {
  const jar = await cookies();
  const pin = await verifyPinAuthorizationToken(
    jar.get(ADMIN_AUTHORIZATION_COOKIE)?.value,
    resolvePinAuthorizationSecret(),
    { userId, storeId, action, resource },
  );
  if (!pin.ok) {
    throw new Error("Autorização específica de supervisor obrigatória. Solicite o PIN novamente.");
  }
  return pin.payload;
}

export interface PagamentoAtivoCorrecaoV3 {
  id: string;
  valor: number;
  forma: FormaRecebimentoV3;
  dataIso: string;
  sessaoId: string | null;
  sessaoAberta: boolean;
  periodoFechado: boolean;
}

export interface CentralCorrecaoSnapshotV3 {
  osId: string;
  codigo: string;
  status: string;
  clienteId: string;
  clienteNome: string;
  totalOS: number;
  totalRecebido: number;
  custoTotal: number | null;
  estoqueConsumido: boolean;
  podeVerCustos: boolean;
  caixaAtualAberto: boolean;
  caixaAtualSessaoId: string | null;
  pagamentosAtivos: PagamentoAtivoCorrecaoV3[];
  /** C5: escrita fail-closed até os writers comporem os serviços canônicos. */
  escritaHabilitada: boolean;
  escritaBloqueadaMotivo: string | null;
}

function lerHistoricoTitulo(payload: unknown): Array<Record<string, unknown>> {
  if (!payload || typeof payload !== "object") return [];
  const hist = (payload as Record<string, unknown>).historico;
  return Array.isArray(hist) ? (hist as Array<Record<string, unknown>>) : [];
}

function extrairPagamentosAtivosTitulo(payload: unknown): Array<{
  id: string;
  index: number;
  valor: number;
  forma: FormaRecebimentoV3;
  dataIso: string;
}> {
  const hist = lerHistoricoTitulo(payload);
  const { ativos } = pagamentosAtivosDoHistorico(hist);
  return ativos.map((a) => {
    const item = hist[a.index] ?? {};
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `idx:${a.index}`;
    const formaRaw = String(item.formaPagamento ?? item.forma ?? "dinheiro").toLowerCase();
    const forma = (formaRaw === "pix" || formaRaw === "debito" || formaRaw === "credito" ? formaRaw : "dinheiro") as FormaRecebimentoV3;
    const dataIso = typeof item.data === "string" && item.data ? item.data : typeof item.criadoEm === "string" && item.criadoEm ? item.criadoEm : nowIso();
    return { id, index: a.index, valor: round2(a.valor), forma, dataIso };
  });
}

export async function carregarCentralCorrecaoOSV3(
  storeId: string,
  osId: string,
): Promise<CentralCorrecaoSnapshotV3> {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  if (!sid || !id) throw new Error("Loja e OS são obrigatórias.");

  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.operacoes.editarOs || p.financeiro.edit,
    "Sem permissão para acessar a Central de Correção desta OS.",
  );
  if (!guard.ok) throw new Error(guard.error);

  const row = await prisma.ordemServico.findFirst({
    where: { id, storeId: sid },
    select: { id: true, numero: true, valorTotal: true, payload: true },
  });
  if (!row || !row.payload || typeof row.payload !== "object") {
    throw new Error("OS não encontrada nesta loja.");
  }
  const os = row.payload as unknown as OrdemServico & Record<string, unknown>;
  const podeVerCustos = guard.permissions.operacoes.verCustos;

  const sessaoAtual = await prisma.sessaoCaixa.findFirst({
    where: { storeId: sid, status: "ABERTA" },
    orderBy: { abertaEm: "desc" },
    select: { id: true },
  });

  const localKey = localKeyContaReceberOSV3(sid, id);
  const titulo = await getContaReceberByLocalKey(sid, localKey);
  const ativos = titulo ? extrairPagamentosAtivosTitulo(titulo.payload) : [];

  const caixaOps = titulo
    ? await prisma.caixaOperacao.findMany({
        where: {
          storeId: sid,
          OR: [
            { payload: { path: ["ordemServicoId"], equals: id } },
            { payload: { path: ["tituloId"], equals: titulo.id } },
          ],
        },
        include: { sessao: { select: { id: true, status: true } } },
        orderBy: { at: "desc" },
      })
    : [];

  const pagamentosAtivos: PagamentoAtivoCorrecaoV3[] = [];
  for (const p of ativos) {
    const dia = diaNaLojaV3(p.dataIso) || hojeNaLojaV3();
    const periodo = await verificarPeriodoFechado(sid, dia);
    const opMatch = caixaOps.find((op) => {
      const pl = (op.payload ?? {}) as Record<string, unknown>;
      return pl.pagamentoId === p.id || Math.abs(op.valor - p.valor) < 0.01;
    });
    pagamentosAtivos.push({
      id: p.id,
      valor: p.valor,
      forma: p.forma,
      dataIso: p.dataIso,
      sessaoId: opMatch?.sessao?.id ?? null,
      sessaoAberta: opMatch?.sessao?.status === "ABERTA",
      periodoFechado: Boolean(periodo.fechado),
    });
  }

  const orc = os.orcamento as OrcamentoV3 | undefined;
  const totais = orc ? computeTotaisV3(orc) : { total: row.valorTotal, custo: 0, lucro: 0, subtotal: row.valorTotal, desconto: 0 };
  const totalRecebido = round2(
    ativos.reduce((acc, a) => acc + Number(a.valor || 0), 0),
  );

  return {
    osId: id,
    codigo: row.numero || os.codigo || id,
    status: os.status || "aberta",
    clienteId: os.clienteId || os.cliente?.id || "",
    clienteNome: os.cliente?.nome || "Cliente",
    totalOS: round2(totalCobravelV3(os) || row.valorTotal),
    totalRecebido,
    custoTotal: podeVerCustos ? round2(totais.custo) : null,
    estoqueConsumido: Boolean(os.estoqueConsumido),
    podeVerCustos,
    caixaAtualAberto: Boolean(sessaoAtual),
    caixaAtualSessaoId: sessaoAtual?.id ?? null,
    pagamentosAtivos,
    escritaHabilitada: CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada,
    escritaBloqueadaMotivo: CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada ? null : CORRECAO_POS_FINALIZACAO_ESCRITA_V3.motivo,
  };
}

/**
 * BE-02: Corrige forma de pagamento em sessão de caixa ABERTA e período ABERTO.
 * Preserva integralmente o histórico original e cria par auditado (estorno de
 * reclassificação + nova classificação) com impacto líquido R$ 0 no total recebido.
 */
export async function corrigirFormaRecebimentoOSV3(input: {
  storeId: string;
  osId: string;
  pagamentoId: string;
  formaNova: FormaRecebimentoV3;
  motivo: string;
  operacaoId: string;
}): Promise<{ os: OrdemServico; valorPreservado: number; formaAnterior: FormaRecebimentoV3; formaNova: FormaRecebimentoV3 }> {
  assertEscritaCorrecaoPosFinalizacaoV3();
  const sid = (input.storeId ?? "").trim();
  const osId = (input.osId ?? "").trim();
  const operacaoId = opIdSchema.parse(input.operacaoId);
  const motivo = motivoSchema.parse(input.motivo);

  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.financeiro.edit,
    "Sem permissão financeira para corrigir forma de recebimento.",
  );
  if (!guard.ok) throw new Error(guard.error);
  const ent = await getSessionEntitlement();
  if (!ent.ok) throw new Error("Sessão inválida. Entre novamente.");

  const resource = `${osId}:${hashRecurso([sid, osId, input.pagamentoId, input.formaNova, operacaoId])}`;
  const pin = await exigirSupervisorPin(guard.session.user.id, sid, ACAO_CORRECAO_FORMA_V3, resource);

  const res = await prisma.$transaction(
    async (tx) => {
      await recebimentoLoteAdvisoryLock(tx, chaveLockRecebimentoMistoV3(sid, osId));

      const supervisor = await tx.user.findFirst({
        where: { id: pin.supervisorId, ...SUPERVISOR_ROLE_FILTER },
        select: { id: true, name: true },
      });
      if (!supervisor) throw new Error("Supervisor não autorizado.");

      const sessaoAberta = await tx.sessaoCaixa.findFirst({
        where: { storeId: sid, status: "ABERTA" },
        orderBy: { abertaEm: "desc" },
        select: { id: true, status: true },
      });

      const row = await lerOSTravadaV3(tx, sid, osId);
      if (!row?.payloadValido) throw new Error("OS não encontrada nesta loja.");

      const correcoes = Array.isArray(row.payload.correcoesPosFinalizacaoV3)
        ? (row.payload.correcoesPosFinalizacaoV3 as Array<Record<string, unknown>>)
        : [];
      const replay = correcoes.find((c) => c.operacaoId === operacaoId);
      if (replay) {
        return {
          os: row.payload,
          valorPreservado: Number(replay.valorPreservado ?? 0),
          formaAnterior: String(replay.formaAnterior ?? "dinheiro") as FormaRecebimentoV3,
          formaNova: String(replay.formaNova ?? input.formaNova) as FormaRecebimentoV3,
        };
      }

      const localKey = localKeyContaReceberOSV3(sid, osId);
      await travarTituloContaReceber(tx, sid, { localKey });
      const titulo = await getContaReceberByLocalKey(sid, localKey, tx);
      if (!titulo) throw new Error("Título financeiro da OS não encontrado.");

      const ativos = extrairPagamentosAtivosTitulo(titulo.payload);
      const alvo = ativos.find((a) => a.id === input.pagamentoId);
      if (!alvo) throw new Error("Recebimento alvo não encontrado ou já estornado.");

      const dia = diaNaLojaV3(alvo.dataIso) || hojeNaLojaV3();
      const periodo = await verificarPeriodoFechado(sid, dia);

      const caixaOrig = await tx.caixaOperacao.findFirst({
        where: {
          storeId: sid,
          payload: { path: ["pagamentoId"], equals: alvo.id },
        },
        include: { sessao: { select: { id: true, status: true } } },
      });
      const sessaoOrigAberta = caixaOrig ? caixaOrig.sessao.status === "ABERTA" : Boolean(sessaoAberta);
      const sessaoAlvoId = caixaOrig?.sessao.id ?? sessaoAberta?.id ?? null;

      const plano = planejarCorrecaoFormaV3({
        valor: alvo.valor,
        formaAnterior: alvo.forma,
        formaNova: input.formaNova,
        motivo,
        sessaoOriginalAberta: sessaoOrigAberta && Boolean(sessaoAlvoId),
        periodoOriginalFechado: Boolean(periodo.fechado),
      });
      if (!plano.ok) throw new Error(plano.mensagem);

      const agora = nowIso();
      const autor = guard.session.user.name || guard.session.user.email || "Operador";

      // 1. Atualiza o histórico do título preservando `formaAnterior` para trilha auditável
      const tituloPayload = (titulo.payload && typeof titulo.payload === "object"
        ? { ...(titulo.payload as Record<string, unknown>) }
        : {}) as Record<string, unknown>;
      const hist = lerHistoricoTitulo(titulo.payload).map((h, idx) =>
        idx === alvo.index
          ? {
              ...h,
              forma: plano.formaNova,
              formaPagamento: plano.formaNova,
              reclassificadoDe: plano.formaAnterior,
              reclassificadoEm: agora,
              reclassificadoPor: supervisor.id,
              reclassificacaoMotivo: motivo,
            }
          : h,
      );
      tituloPayload.historico = hist;

      await tx.contaReceberTitulo.update({
        where: { id: titulo.id },
        data: { payload: asJson(tituloPayload) },
      });

      // 2. Par compensatório no CaixaOperacao (impacto líquido R$ 0 no total, ajusta forma)
      if (sessaoAlvoId) {
        await tx.caixaOperacao.create({
          data: {
            sessaoId: sessaoAlvoId,
            storeId: sid,
            tipo: "devolucao",
            valor: plano.valorPreservado,
            motivo: `Reclassificação de forma OS ${row.numero || osId}: saída ${formaLabelRecebimentoV3(plano.formaAnterior)} → ${formaLabelRecebimentoV3(plano.formaNova)} (${motivo})`,
            operador: autor,
            payload: asJson({
              ordemServicoId: osId,
              tituloId: titulo.id,
              pagamentoId: alvo.id,
              formaPagamento: plano.formaAnterior,
              tipoReclassificacao: "saida_forma_anterior",
              operacaoId,
              supervisorId: supervisor.id,
            }),
          },
        });
        await tx.caixaOperacao.create({
          data: {
            sessaoId: sessaoAlvoId,
            storeId: sid,
            tipo: "recebimento_cr",
            valor: plano.valorPreservado,
            motivo: `Reclassificação de forma OS ${row.numero || osId}: entrada ${formaLabelRecebimentoV3(plano.formaNova)} (${motivo})`,
            operador: autor,
            payload: asJson({
              ordemServicoId: osId,
              tituloId: titulo.id,
              pagamentoId: alvo.id,
              formaPagamento: plano.formaNova,
              tipoReclassificacao: "entrada_forma_nova",
              operacaoId,
              supervisorId: supervisor.id,
            }),
          },
        });
      }

      // 3. Auditoria financeira oficial
      await tx.auditoriaFinanceira.create({
        data: {
          storeId: sid,
          entidade: "receber",
          entidadeId: titulo.id,
          acao: "reclassificar_forma",
          usuarioId: guard.session.user.id,
          antes: asJson({ pagamentoId: alvo.id, forma: plano.formaAnterior, valor: plano.valorPreservado }),
          depois: asJson({
            pagamentoId: alvo.id,
            forma: plano.formaNova,
            valor: plano.valorPreservado,
            motivo,
            supervisorId: supervisor.id,
            operacaoId,
          }),
        },
      });

      // 4. Espelho e timeline na OS (sem dados de custo!)
      const timeline = Array.isArray(row.payload.timeline) ? [...row.payload.timeline] : [];
      timeline.push(
        timelineEvento(
          autor,
          `Forma de pagamento reclassificada: ${formaLabelRecebimentoV3(plano.formaAnterior)} → ${formaLabelRecebimentoV3(plano.formaNova)} (valor preservado R$ ${plano.valorPreservado.toFixed(2)}). Motivo: ${motivo}`,
          { tipo: "correcao_forma_v3", operacaoId, supervisorId: supervisor.id },
        ),
      );
      const nextPayload = {
        ...row.payload,
        correcoesPosFinalizacaoV3: [
          ...correcoes,
          {
            tipo: "correcao_forma",
            operacaoId,
            pagamentoId: alvo.id,
            formaAnterior: plano.formaAnterior,
            formaNova: plano.formaNova,
            valorPreservado: plano.valorPreservado,
            motivo,
            operadorId: guard.session.user.id,
            supervisorId: supervisor.id,
            em: agora,
          },
        ],
        timeline,
        atualizadoEm: agora,
      };
      await tx.ordemServico.update({
        where: { id: osId },
        data: { payload: asJson(nextPayload) },
      });

      return {
        os: nextPayload as OrdemServico,
        valorPreservado: plano.valorPreservado,
        formaAnterior: plano.formaAnterior,
        formaNova: plano.formaNova,
      };
    },
    { ...TX_PAYLOAD_OS_V3, isolationLevel: "Serializable" },
  );

  revalidar();
  return {
    ...res,
    os: redigirCustosOSV3(res.os, guard.permissions.operacoes.verCustos),
  };
}

/**
 * BE-03: Regulariza diferença financeira após desconto posterior em OS já paga.
 * Ex.: OS R$ 300 já paga → desconto R$ 10 → novo total R$ 290 → devolve R$ 10
 * no caixa aberto atual OU gera `ClienteCredito` auditado.
 */
export async function regularizarDiferencaPosPagamentoOSV3(input: {
  storeId: string;
  osId: string;
  descontoAdicional: number;
  destino: DestinoDiferencaPosPagamentoV3;
  motivo: string;
  operacaoId: string;
}): Promise<{ os: OrdemServico; novoTotal: number; valorDiferenca: number; destino: DestinoDiferencaPosPagamentoV3; creditoId?: string }> {
  assertEscritaCorrecaoPosFinalizacaoV3();
  const sid = (input.storeId ?? "").trim();
  const osId = (input.osId ?? "").trim();
  const operacaoId = opIdSchema.parse(input.operacaoId);
  const motivo = motivoSchema.parse(input.motivo);

  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.financeiro.edit,
    "Sem permissão financeira para regularizar desconto pós-pagamento.",
  );
  if (!guard.ok) throw new Error(guard.error);
  const ent = await getSessionEntitlement();
  if (!ent.ok) throw new Error("Sessão inválida. Entre novamente.");

  const resource = `${osId}:${hashRecurso([sid, osId, input.descontoAdicional, input.destino, operacaoId])}`;
  const pin = await exigirSupervisorPin(guard.session.user.id, sid, ACAO_REGULARIZAR_DIFERENCA_V3, resource);

  const res = await prisma.$transaction(
    async (tx) => {
      await recebimentoLoteAdvisoryLock(tx, chaveLockRecebimentoMistoV3(sid, osId));
      const supervisor = await tx.user.findFirst({
        where: { id: pin.supervisorId, ...SUPERVISOR_ROLE_FILTER },
        select: { id: true, name: true },
      });
      if (!supervisor) throw new Error("Supervisor não autorizado.");

      const sessaoAtual = await tx.sessaoCaixa.findFirst({
        where: { storeId: sid, status: "ABERTA" },
        orderBy: { abertaEm: "desc" },
        select: { id: true },
      });

      const row = await lerOSTravadaV3(tx, sid, osId);
      if (!row?.payloadValido) throw new Error("OS não encontrada nesta loja.");

      const correcoes = Array.isArray(row.payload.correcoesPosFinalizacaoV3)
        ? (row.payload.correcoesPosFinalizacaoV3 as Array<Record<string, unknown>>)
        : [];
      const replay = correcoes.find((c) => c.operacaoId === operacaoId);
      if (replay) {
        return {
          os: row.payload,
          novoTotal: Number(replay.novoTotal ?? row.valorTotal),
          valorDiferenca: Number(replay.valorDiferenca ?? 0),
          destino: String(replay.destino ?? input.destino) as DestinoDiferencaPosPagamentoV3,
          creditoId: typeof replay.creditoId === "string" ? replay.creditoId : undefined,
        };
      }

      const localKey = localKeyContaReceberOSV3(sid, osId);
      await travarTituloContaReceber(tx, sid, { localKey });
      const titulo = await getContaReceberByLocalKey(sid, localKey, tx);
      const ativos = titulo ? extrairPagamentosAtivosTitulo(titulo.payload) : [];
      const totalRecebido = round2(ativos.reduce((acc, a) => acc + Number(a.valor || 0), 0));

      const plano = planejarRegularizacaoDiferencaV3({
        totalAnterior: row.valorTotal,
        descontoAdicional: input.descontoAdicional,
        totalRecebido,
        destino: input.destino,
        motivo,
        caixaAtualAberto: Boolean(sessaoAtual),
      });
      if (!plano.ok) throw new Error(plano.mensagem);

      const agora = nowIso();
      const autor = guard.session.user.name || guard.session.user.email || "Operador";
      let creditoId: string | undefined;

      if (plano.destino === "estorno_caixa") {
        if (!sessaoAtual) throw new Error("Sessão de caixa aberta obrigatória para estorno em caixa.");
        await tx.caixaOperacao.create({
          data: {
            sessaoId: sessaoAtual.id,
            storeId: sid,
            tipo: "devolucao",
            valor: plano.valorDiferenca,
            motivo: `Devolução de diferença comercial OS ${row.numero || osId} (${motivo})`,
            operador: autor,
            payload: asJson({
              ordemServicoId: osId,
              tituloId: titulo?.id ?? null,
              tipoRegularizacao: "desconto_pos_pagamento",
              operacaoId,
              supervisorId: supervisor.id,
            }),
          },
        });
      } else {
        const clienteDoc = (row.payload.cliente?.documento || row.payload.clienteId || osId)
          .replace(/\D+/g, "")
          .slice(0, 20) || osId.slice(0, 20);
        const credito = await tx.clienteCredito.create({
          data: {
            storeId: sid,
            clienteDoc,
            clienteNome: row.payload.cliente?.nome || "Cliente",
            clienteId: row.payload.clienteId || null,
            vendaOrigemId: `OS:${osId}`,
            valorOriginal: plano.valorDiferenca,
            saldoAtual: plano.valorDiferenca,
            status: "ativo",
          },
        });
        creditoId = credito.id;
      }

      // Atualiza orçamento da OS (desconto adicional) + preserva versão anterior
      const orcAtual = (row.payload.orcamento ?? {
        id: `orc_${osId}`,
        status: "aprovado",
        servicos: [],
        pecas: [],
        desconto: 0,
        total: row.valorTotal,
      }) as OrcamentoV3;
      const novoDesconto = round2((orcAtual.desconto ?? 0) + input.descontoAdicional);
      const orcAtualizado: OrcamentoV3 = {
        ...orcAtual,
        desconto: novoDesconto,
        total: plano.novoTotal,
        atualizadoEm: agora,
      };

      const totalEfetivoAposRegularizacao =
        plano.destino === "estorno_caixa" ? round2(totalRecebido - plano.valorDiferenca) : totalRecebido;

      await tx.auditoriaFinanceira.create({
        data: {
          storeId: sid,
          entidade: "ordem_servico",
          entidadeId: osId,
          acao: "regularizar_diferenca_pos_pagamento",
          usuarioId: guard.session.user.id,
          antes: asJson({ total: row.valorTotal, recebido: totalRecebido }),
          depois: asJson({
            novoTotal: plano.novoTotal,
            valorDiferenca: plano.valorDiferenca,
            destino: plano.destino,
            creditoId,
            motivo,
            supervisorId: supervisor.id,
            operacaoId,
          }),
        },
      });

      const timeline = Array.isArray(row.payload.timeline) ? [...row.payload.timeline] : [];
      timeline.push(
        timelineEvento(
          autor,
          `Desconto pós-pagamento regularizado: total ${row.valorTotal.toFixed(2)} → ${plano.novoTotal.toFixed(2)}; diferença R$ ${plano.valorDiferenca.toFixed(2)} via ${plano.destino === "estorno_caixa" ? "estorno no caixa aberto" : "crédito para o cliente"}. Motivo: ${motivo}`,
          { tipo: "regularizacao_pos_pagamento_v3", operacaoId, destino: plano.destino, creditoId },
        ),
      );

      const nextPayload = {
        ...row.payload,
        orcamento: orcAtualizado,
        orcamentoVersoesV3: [
          ...(Array.isArray(row.payload.orcamentoVersoesV3) ? row.payload.orcamentoVersoesV3 : []),
          { snapshot: row.payload.orcamento ?? null, registradoEm: agora, registradoPor: guard.session.user.id },
        ],
        pagamentoV3: montarPagamentoMirrorV3({
          total: plano.novoTotal,
          recebido: Math.min(plano.novoTotal, totalEfetivoAposRegularizacao),
          tituloLocalKey: localKey,
          now: agora,
        }),
        correcoesPosFinalizacaoV3: [
          ...correcoes,
          {
            tipo: "regularizacao_diferenca",
            operacaoId,
            totalAnterior: row.valorTotal,
            novoTotal: plano.novoTotal,
            valorDiferenca: plano.valorDiferenca,
            destino: plano.destino,
            creditoId,
            motivo,
            operadorId: guard.session.user.id,
            supervisorId: supervisor.id,
            em: agora,
          },
        ],
        timeline,
        atualizadoEm: agora,
      };

      await tx.ordemServico.update({
        where: { id: osId },
        data: { valorTotal: plano.novoTotal, payload: asJson(nextPayload) },
      });

      return {
        os: nextPayload as OrdemServico,
        novoTotal: plano.novoTotal,
        valorDiferenca: plano.valorDiferenca,
        destino: plano.destino,
        creditoId,
      };
    },
    { ...TX_PAYLOAD_OS_V3, isolationLevel: "Serializable" },
  );

  revalidar();
  return {
    ...res,
    os: redigirCustosOSV3(res.os, guard.permissions.operacoes.verCustos),
  };
}

/**
 * BE-04: Inclui brinde/peça pós-entrega com delta físico auditado de estoque
 * respeitando o triestado PR #437 (`sim` baixa saldo; `nao` só contabiliza custo).
 */
export async function registrarDeltaEstoquePosEntregaOSV3(input: {
  storeId: string;
  osId: string;
  produtoId?: string | null;
  nome: string;
  sku?: string;
  quantidade: number;
  custoUnitario: number;
  kind: "brinde" | "interno" | "cobrado";
  movimentaEstoque: MovimentaEstoqueV3;
  motivo: string;
  operacaoId: string;
}): Promise<{ os: OrdemServico; baixouEstoque: boolean; estoqueDepois?: number }> {
  assertEscritaCorrecaoPosFinalizacaoV3();
  const sid = (input.storeId ?? "").trim();
  const osId = (input.osId ?? "").trim();
  const operacaoId = opIdSchema.parse(input.operacaoId);
  const motivo = motivoSchema.parse(input.motivo);

  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.operacoes.editarOs,
    "Sem permissão para lançar brinde ou ajuste de estoque pós-entrega.",
  );
  if (!guard.ok) throw new Error(guard.error);
  const ent = await getSessionEntitlement();
  if (!ent.ok) throw new Error("Sessão inválida. Entre novamente.");

  const plano = planejarDeltaEstoquePosEntregaV3({
    produtoId: input.produtoId,
    quantidade: input.quantidade,
    movimentaEstoque: input.movimentaEstoque,
    motivo,
  });
  if (!plano.ok) throw new Error(plano.mensagem);

  const resource = `${osId}:${hashRecurso([sid, osId, input.produtoId ?? null, plano.quantidade, input.movimentaEstoque, operacaoId])}`;
  const pin = await exigirSupervisorPin(guard.session.user.id, sid, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, resource);

  const res = await prisma.$transaction(
    async (tx) => {
      await recebimentoLoteAdvisoryLock(tx, chaveLockRecebimentoMistoV3(sid, osId));
      const supervisor = await tx.user.findFirst({
        where: { id: pin.supervisorId, ...SUPERVISOR_ROLE_FILTER },
        select: { id: true, name: true },
      });
      if (!supervisor) throw new Error("Supervisor não autorizado.");

      const row = await lerOSTravadaV3(tx, sid, osId);
      if (!row?.payloadValido) throw new Error("OS não encontrada nesta loja.");

      const correcoes = Array.isArray(row.payload.correcoesPosFinalizacaoV3)
        ? (row.payload.correcoesPosFinalizacaoV3 as Array<Record<string, unknown>>)
        : [];
      const replay = correcoes.find((c) => c.operacaoId === operacaoId);
      if (replay) {
        return {
          os: row.payload,
          baixouEstoque: Boolean(replay.baixouEstoque),
          estoqueDepois: typeof replay.estoqueDepois === "number" ? replay.estoqueDepois : undefined,
        };
      }

      let estoqueDepois: number | undefined;
      let custoEfetivo = Math.max(0, round2(input.custoUnitario));
      let nomeEfetivo = input.nome.trim() || "Brinde";
      let skuEfetivo = input.sku;

      if (plano.deveBaixarEstoqueFisico && input.produtoId) {
        const prod = await tx.produto.findFirst({
          where: { id: input.produtoId, storeId: sid },
          select: { id: true, name: true, sku: true, stock: true, precoCusto: true },
        });
        if (!prod) throw new Error("Produto vinculado não encontrado nesta unidade.");
        if (prod.stock < plano.quantidade) {
          throw new Error(`Estoque insuficiente para '${prod.name}' (disponível: ${prod.stock}, solicitado: ${plano.quantidade}).`);
        }
        const antes = prod.stock;
        const depois = antes - plano.quantidade;
        custoEfetivo = guard.permissions.operacoes.verCustos ? custoEfetivo : Number(prod.precoCusto ?? 0);
        nomeEfetivo = prod.name;
        skuEfetivo = prod.sku ?? skuEfetivo;

        await tx.produto.update({
          where: { id: prod.id },
          data: { stock: depois },
        });
        await tx.movimentacaoEstoque.create({
          data: {
            storeId: sid,
            produtoId: prod.id,
            produtoSku: prod.sku,
            produtoNome: prod.name,
            tipo: "saida",
            origem: "os",
            quantidade: -plano.quantidade,
            estoqueAntes: antes,
            estoqueDepois: depois,
            custoUnitario: custoEfetivo,
            custoMedioAntes: Number(prod.precoCusto ?? 0),
            custoMedioDepois: Number(prod.precoCusto ?? 0),
            valorTotal: round2(plano.quantidade * custoEfetivo),
            documento: row.numero || osId,
            motivo: `Delta pós-entrega OS ${row.numero || osId}: ${motivo}`,
            usuario: guard.session.user.name || guard.session.user.email || "Operador",
            idempotencyKey: `os_pos_entrega:${osId}:${operacaoId}`,
          },
        });
        estoqueDepois = depois;
      }

      const agora = nowIso();
      const autor = guard.session.user.name || guard.session.user.email || "Operador";
      const novaPeca: PecaV3 = {
        id: `pos_${crypto.randomUUID()}`,
        nome: nomeEfetivo,
        quantidade: plano.quantidade,
        valorUnitario: 0,
        custoUnitario: custoEfetivo,
        kindV3: input.kind,
        movimentaEstoqueV3: input.movimentaEstoque,
        produtoId: input.produtoId || undefined,
        sku: skuEfetivo || undefined,
        produtoOrigem: input.produtoId ? "prisma" : "manual",
      };

      const orc = (row.payload.orcamento ?? {
        id: `orc_${osId}`,
        status: "aprovado",
        servicos: [],
        pecas: [],
        desconto: 0,
        total: row.valorTotal,
      }) as OrcamentoV3;
      const pecasAtualizadas = [...(orc.pecas ?? []), novaPeca];
      const orcAtualizado: OrcamentoV3 = { ...orc, pecas: pecasAtualizadas, atualizadoEm: agora };

      // Timeline NUNCA expõe custo interno (SEC-02)!
      const timeline = Array.isArray(row.payload.timeline) ? [...row.payload.timeline] : [];
      timeline.push(
        timelineEvento(
          autor,
          `Item pós-entrega registrado (${input.kind === "brinde" ? "brinde" : input.kind}): ${plano.quantidade}× ${nomeEfetivo}${plano.deveBaixarEstoqueFisico ? " com baixa física no estoque" : " sem movimentação física de estoque"}. Motivo: ${motivo}`,
          { tipo: "delta_estoque_pos_entrega_v3", operacaoId, baixouEstoque: plano.deveBaixarEstoqueFisico },
        ),
      );

      const nextPayload = {
        ...row.payload,
        orcamento: orcAtualizado,
        pecas: [...(row.payload.pecas ?? []), novaPeca],
        correcoesPosFinalizacaoV3: [
          ...correcoes,
          {
            tipo: "delta_estoque_pos_entrega",
            operacaoId,
            produtoId: input.produtoId ?? null,
            nome: nomeEfetivo,
            quantidade: plano.quantidade,
            movimentaEstoque: input.movimentaEstoque,
            baixouEstoque: plano.deveBaixarEstoqueFisico,
            estoqueDepois,
            motivo,
            operadorId: guard.session.user.id,
            supervisorId: supervisor.id,
            em: agora,
          },
        ],
        timeline,
        atualizadoEm: agora,
      };

      await tx.ordemServico.update({
        where: { id: osId },
        data: { payload: asJson(nextPayload) },
      });

      return {
        os: nextPayload as OrdemServico,
        baixouEstoque: plano.deveBaixarEstoqueFisico,
        estoqueDepois,
      };
    },
    { ...TX_PAYLOAD_OS_V3, isolationLevel: "Serializable" },
  );

  revalidar();
  return {
    ...res,
    os: redigirCustosOSV3(res.os, guard.permissions.operacoes.verCustos),
  };
}

/**
 * BE-05: Ajuste compensatório em caixa/período fechado.
 * NUNCA reabre nem altera sessão/fechamento anterior — lança compensação
 * explicitamente auditada na sessão de caixa ABERTA atual referenciando a OS.
 */
export async function lancarAjusteCompensatorioCaixaFechadoOSV3(input: {
  storeId: string;
  osId: string;
  formaAnterior: FormaRecebimentoV3;
  formaNova: FormaRecebimentoV3;
  valor: number;
  motivo: string;
  operacaoId: string;
}): Promise<{ os: OrdemServico; sessaoCompensatoriaId: string; valor: number }> {
  assertEscritaCorrecaoPosFinalizacaoV3();
  const sid = (input.storeId ?? "").trim();
  const osId = (input.osId ?? "").trim();
  const operacaoId = opIdSchema.parse(input.operacaoId);
  const motivo = motivoSchema.parse(input.motivo);
  const valor = round2(Number(input.valor));
  if (!Number.isFinite(valor) || valor <= 0) throw new Error("Valor do ajuste compensatório deve ser maior que zero.");
  if (input.formaAnterior === input.formaNova) throw new Error("Selecione formas diferentes para a compensação.");

  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.financeiro.edit,
    "Sem permissão financeira para lançar ajuste compensatório.",
  );
  if (!guard.ok) throw new Error(guard.error);
  const ent = await getSessionEntitlement();
  if (!ent.ok) throw new Error("Sessão inválida. Entre novamente.");

  const resource = `${osId}:${hashRecurso([sid, osId, input.formaAnterior, input.formaNova, valor, operacaoId])}`;
  const pin = await exigirSupervisorPin(guard.session.user.id, sid, ACAO_AJUSTE_CAIXA_FECHADO_V3, resource);

  const res = await prisma.$transaction(
    async (tx) => {
      await recebimentoLoteAdvisoryLock(tx, chaveLockRecebimentoMistoV3(sid, osId));
      const supervisor = await tx.user.findFirst({
        where: { id: pin.supervisorId, ...SUPERVISOR_ROLE_FILTER },
        select: { id: true, name: true },
      });
      if (!supervisor) throw new Error("Supervisor não autorizado.");

      const sessaoAtual = await tx.sessaoCaixa.findFirst({
        where: { storeId: sid, status: "ABERTA" },
        orderBy: { abertaEm: "desc" },
        select: { id: true },
      });
      if (!sessaoAtual) {
        throw new Error("Abra uma sessão de caixa atual para lançar o ajuste compensatório (caixas fechados nunca são reabertos).");
      }

      const row = await lerOSTravadaV3(tx, sid, osId);
      if (!row?.payloadValido) throw new Error("OS não encontrada nesta loja.");

      const correcoes = Array.isArray(row.payload.correcoesPosFinalizacaoV3)
        ? (row.payload.correcoesPosFinalizacaoV3 as Array<Record<string, unknown>>)
        : [];
      const replay = correcoes.find((c) => c.operacaoId === operacaoId);
      if (replay) {
        return {
          os: row.payload,
          sessaoCompensatoriaId: String(replay.sessaoCompensatoriaId ?? sessaoAtual.id),
          valor: Number(replay.valor ?? valor),
        };
      }

      const agora = nowIso();
      const autor = guard.session.user.name || guard.session.user.email || "Operador";

      // Lança par compensatório exclusivamente na sessão ABERTA atual (sessão fechada 100% intacta!)
      await tx.caixaOperacao.create({
        data: {
          sessaoId: sessaoAtual.id,
          storeId: sid,
          tipo: "devolucao",
          valor,
          motivo: `Compensação caixa fechado OS ${row.numero || osId}: estorno contábil ${formaLabelRecebimentoV3(input.formaAnterior)} (${motivo})`,
          operador: autor,
          payload: asJson({
            ordemServicoId: osId,
            formaPagamento: input.formaAnterior,
            ajusteCompensatorioCaixaFechado: true,
            operacaoId,
            supervisorId: supervisor.id,
          }),
        },
      });
      await tx.caixaOperacao.create({
        data: {
          sessaoId: sessaoAtual.id,
          storeId: sid,
          tipo: "recebimento_cr",
          valor,
          motivo: `Compensação caixa fechado OS ${row.numero || osId}: entrada ${formaLabelRecebimentoV3(input.formaNova)} (${motivo})`,
          operador: autor,
          payload: asJson({
            ordemServicoId: osId,
            formaPagamento: input.formaNova,
            ajusteCompensatorioCaixaFechado: true,
            operacaoId,
            supervisorId: supervisor.id,
          }),
        },
      });

      await tx.auditoriaFinanceira.create({
        data: {
          storeId: sid,
          entidade: "ordem_servico",
          entidadeId: osId,
          acao: "ajuste_compensatorio_caixa_fechado",
          usuarioId: guard.session.user.id,
          antes: asJson({ formaOriginal: input.formaAnterior, valor }),
          depois: asJson({
            formaNova: input.formaNova,
            valor,
            sessaoCompensatoriaId: sessaoAtual.id,
            motivo,
            supervisorId: supervisor.id,
            operacaoId,
          }),
        },
      });

      const timeline = Array.isArray(row.payload.timeline) ? [...row.payload.timeline] : [];
      timeline.push(
        timelineEvento(
          autor,
          `Ajuste compensatório lançado no caixa aberto atual (sem reabrir caixa fechado): ${formaLabelRecebimentoV3(input.formaAnterior)} → ${formaLabelRecebimentoV3(input.formaNova)} (R$ ${valor.toFixed(2)}). Motivo: ${motivo}`,
          { tipo: "ajuste_compensatorio_caixa_fechado_v3", operacaoId, sessaoCompensatoriaId: sessaoAtual.id },
        ),
      );

      const nextPayload = {
        ...row.payload,
        correcoesPosFinalizacaoV3: [
          ...correcoes,
          {
            tipo: "ajuste_compensatorio_caixa_fechado",
            operacaoId,
            sessaoCompensatoriaId: sessaoAtual.id,
            formaAnterior: input.formaAnterior,
            formaNova: input.formaNova,
            valor,
            motivo,
            operadorId: guard.session.user.id,
            supervisorId: supervisor.id,
            em: agora,
          },
        ],
        timeline,
        atualizadoEm: agora,
      };

      await tx.ordemServico.update({
        where: { id: osId },
        data: { payload: asJson(nextPayload) },
      });

      return { os: nextPayload as OrdemServico, sessaoCompensatoriaId: sessaoAtual.id, valor };
    },
    { ...TX_PAYLOAD_OS_V3, isolationLevel: "Serializable" },
  );

  revalidar();
  return {
    ...res,
    os: redigirCustosOSV3(res.os, guard.permissions.operacoes.verCustos),
  };
}
