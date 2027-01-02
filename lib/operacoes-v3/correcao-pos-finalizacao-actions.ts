"use server";

// ============================================================================
// Operações V3 — Central de Correção Pós-Finalização (BE-02, BE-03, BE-04, BE-05)
// C6 (OPS-V3-PREMIUM-FINAL-CLOSURE-C6-001): os writers COMPÕEM os serviços oficiais —
// nenhum motor financeiro ou de estoque paralelo:
//   • Ledger do título: `estornarContaReceber` (identidade = índice do pagamento no
//     `historico`) + `liquidarContaReceber` / `registrarPagamentoParcial`.
//   • Movimentação: `estornarMovimentacaoDePagamentoReceber` / `createMovimentacaoEntradaFromReceber`.
//   • Caixa: só `estorno_recebimento_cr` (com `refCaixaOperacaoId` da entrada original,
//     localizada por `localizarEntradaCaixaDoPagamento`) e `recebimento_cr` — os tipos que o
//     fechamento agrega por forma. Nunca `devolucao`; sessão fechada nunca é editada: a
//     compensação vai para a sessão ABERTA informada (travada FOR SHARE).
//   • Estoque: delta oficial `applyEstoqueDeltaTx` sobre `OrdemServicoItem` (mesma fonte de
//     peças do consumo na entrega) — nunca baixa direta em `Produto`.
// Ordem de travas (igual aos writers de pagamento da V3): consultiva por OS → sessão de caixa
// → OS (FOR UPDATE) → título (FOR UPDATE).
// Idempotência: `operacaoId` gravado em `payload.correcoesPosFinalizacaoV3` com o fingerprint
// do conteúdo (o mesmo recurso assinado pelo PIN). Mesma chave + mesmo conteúdo = replay sem
// escrita; mesma chave + outro conteúdo = recusa.
// Escrita DESLIGADA por padrão (`assertEscritaCorrecaoPosFinalizacaoV3`).
// ============================================================================

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma";
import type { EventoTimeline, OrdemServico } from "@/types/os";
import { prisma } from "@/lib/prisma";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { getSessionEntitlement } from "@/lib/auth/session-entitlement";
import { verifyScopedSupervisorAuthorization, type SupervisorRef } from "@/lib/auth/supervisor-authorization";
import { revalidarSupervisor } from "@/lib/auth/supervisor-credentials";
import { sessaoCaixaPropriaAberta } from "@/lib/caixa/sessao-caixa-autorizada";
import { exigirSessaoCaixaAutorizadaV3 } from "./caixa-sessao-autorizacao";
import {
  estornarContaReceber,
  getContaReceberByLocalKey,
  liquidarContaReceber,
  pagamentosAtivosDoHistorico,
  registrarPagamentoParcial,
  sumPagamentosFromHistoricoPayload,
} from "@/lib/financeiro/services/contas-receber-service";
import {
  lerOperacoesCaixaDoTitulo,
  localizarEntradaCaixaDoPagamento,
  type OperacaoCaixaTitulo,
} from "@/lib/financeiro/services/estorno-recebimento-service";
import {
  createMovimentacaoEntradaFromReceber,
  estornarMovimentacaoDePagamentoReceber,
} from "@/lib/financeiro/services/movimentacoes-service";
import { verificarPeriodoFechado } from "@/lib/financeiro/services/fechamento-service";
import { recebimentoLoteAdvisoryLock } from "@/lib/financeiro/services/recebimento-lote-service";
import { dadosFinanceirosEmpresa } from "@/lib/gastos/financeiro-scope";
import { applyEstoqueDeltaTx } from "@/lib/operacoes/adapters/os-estoque";
import { selectEstoquePecaSource } from "@/lib/operacoes/services/orcamento-builder";
import { lerOSTravadaV3, TX_PAYLOAD_OS_V3, type OSPayloadV3 } from "./os-payload-lock";
import {
  chaveLockRecebimentoMistoV3,
  conferirPendenciaFinanceiraV3,
  travarSessaoCaixa,
  travarTitulo,
} from "./recebimento-misto-service";
import {
  formaLabelRecebimentoV3,
  localKeyContaReceberOSV3,
  montarPagamentoMirrorV3,
  totalCobravelV3,
  type FormaRecebimentoV3,
} from "./payment-model";
import { computeTotaisV3, orcamentoRealV3, type OrcamentoV3, type PecaV3 } from "./orcamento-model";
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
  FORMAS_CORRECAO_V3,
  planejarDeltaEstoquePosEntregaV3,
  planejarRegularizacaoDiferencaV3,
  type DestinoDiferencaPosPagamentoV3,
} from "./correcao-pos-finalizacao-model";

type Tx = Prisma.TransactionClient;

const EPS = 0.009;
const opIdSchema = z.string().trim().min(8).max(80);
const motivoSchema = z.string().trim().min(10).max(500);
const pagamentoIdSchema = z.string().trim().regex(/^idx:\d{1,6}$/, "Recebimento inválido.");
const formaSchema = z.enum(FORMAS_CORRECAO_V3 as [FormaRecebimentoV3, ...FormaRecebimentoV3[]]);

function hashRecurso(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40);
}
function asJson(v: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
}
function money(n: unknown): number {
  const v = typeof n === "number" ? n : parseFloat(String(n ?? "0"));
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}
function nowIso(): string {
  return new Date().toISOString();
}
function revalidar() {
  revalidatePath("/dashboard/operacoes-v3");
  revalidatePath("/dashboard/operacoes-v4-preview");
}
function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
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
function indiceDoPagamentoId(id: string): number {
  return Number(pagamentoIdSchema.parse(id).slice(4));
}

type SessaoUsuarioV3 = Parameters<typeof verifyScopedSupervisorAuthorization>[0]["session"];
type PinCorrecaoV3 = { ref: SupervisorRef; action: string };

/**
 * Contrato canônico do supervisor (SECURITY-004 · integração V3 Premium): token escopado à ação e
 * ao recurso, supervisor individual pelo vínculo com a loja ou PIN global só em loja LISTADA
 * (ação nova que move dinheiro/estoque ⇒ `exigirLojaListada`). Revalidado de novo na transação.
 */
async function exigirSupervisorPin(session: SessaoUsuarioV3, storeId: string, action: string, resource: string): Promise<PinCorrecaoV3> {
  const pin = await verifyScopedSupervisorAuthorization({ session, storeId, action, resource, exigirLojaListada: true });
  if (!pin.ok) {
    throw new Error("Autorização específica de supervisor obrigatória. Solicite o PIN novamente.");
  }
  return { ref: pin.ref, action };
}

/**
 * C6 (P2-6): retentativa após resposta perdida. A MESMA operação (chave + impressão digital) do
 * MESMO operador já gravada é devolvida sem novo PIN — o replay não escreve nada. Operação nova
 * (ou de outro operador) continua exigindo o PIN vinculado ao recurso.
 */
async function pinOuReplaySemEscrita(session: SessaoUsuarioV3, storeId: string, action: string, osId: string, operacaoId: string, fingerprint: string): Promise<PinCorrecaoV3 | null> {
  try {
    return await exigirSupervisorPin(session, storeId, action, `${osId}:${fingerprint}`);
  } catch (erroPin) {
    const row = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
    const { replay } = lerCorrecoes(row?.payload, operacaoId, fingerprint);
    if (replay && rec(replay).operadorId === session?.user?.id) return null;
    throw erroPin;
  }
}

/** Revalidação CENTRAL na transação (vínculo, pertença à loja, papel, versão do PIN; strict). */
async function supervisorAutorizado(tx: Tx, pin: PinCorrecaoV3 | null, storeId: string) {
  // Sem PIN só chega aqui o replay que sumiu entre a leitura e a trava: recusa.
  if (!pin) throw new Error("Autorização específica de supervisor obrigatória. Solicite o PIN novamente.");
  const ok = await revalidarSupervisor(tx, pin.ref, { storeId, action: pin.action, strict: true, travarVinculo: true });
  if (!ok) throw new Error("Supervisor não autorizado.");
  return { id: pin.ref.supervisorId, name: ok.name };
}

/**
 * Posse da sessão de caixa (A3 · B-2): a Central só lança no caixa PRÓPRIO do operador. O token de
 * supervisor da correção não é co-assinatura da gaveta (escopo diferente) — sessão de outro
 * operador ou legada é recusada (fail-closed).
 */
async function exigirCaixaProprio(tx: Tx, storeId: string, sessaoId: string, usuarioId: string) {
  await exigirSessaoCaixaAutorizadaV3(tx, { storeId, sessaoId, usuarioId, supervisorDoToken: null });
}

type RegistroCorrecaoV3 = Record<string, unknown> & { operacaoId: string; fingerprint: string };

/** Replay da MESMA operação (mesma chave e conteúdo) ou recusa de chave reaproveitada. */
function lerCorrecoes(payload: unknown, operacaoId: string, fingerprint: string): {
  correcoes: RegistroCorrecaoV3[];
  replay: RegistroCorrecaoV3 | null;
} {
  const lista = rec(payload).correcoesPosFinalizacaoV3;
  const correcoes = (Array.isArray(lista) ? lista : []) as RegistroCorrecaoV3[];
  const replay = correcoes.find((c) => rec(c).operacaoId === operacaoId) ?? null;
  if (replay && replay.fingerprint !== fingerprint) {
    throw new Error("Esta operação de correção já foi usada com outro conteúdo. Recarregue a Central e refaça.");
  }
  return { correcoes, replay };
}

async function lerCorrecoesSemTrava(tx: Tx, sid: string, osId: string, operacaoId: string, fingerprint: string) {
  const row = await tx.ordemServico.findFirst({ where: { id: osId, storeId: sid }, select: { payload: true } });
  if (!row) throw new Error("OS não encontrada nesta loja.");
  return { payload: row.payload, ...lerCorrecoes(row.payload, operacaoId, fingerprint) };
}

function formaDaOperacao(op: OperacaoCaixaTitulo): string {
  const f = rec(op.payload).formaPagamento;
  return typeof f === "string" ? f.trim().toLowerCase() : "";
}

function dataDoPagamento(historico: unknown, index: number): string {
  const item = rec(Array.isArray(historico) ? historico[index] : null);
  for (const k of ["at", "data", "criadoEm"]) {
    const v = item[k];
    if (typeof v === "string" && v) return v;
  }
  return "";
}

// ─── Leitura ──────────────────────────────────────────────────────────────────

export interface PagamentoAtivoCorrecaoV3 {
  /** `idx:<índice no historico do título>` — identidade canônica do pagamento (#384). */
  id: string;
  index: number;
  valor: number;
  /** Forma única da entrada de caixa; `null` quando dividida, sem caixa ou não identificável. */
  forma: FormaRecebimentoV3 | null;
  formaLabel: string;
  dataIso: string;
  caixa: "encontrada" | "sem_caixa" | "ambigua";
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
  escritaHabilitada: boolean;
  escritaBloqueadaMotivo: string | null;
}

function descreverFormas(ops: OperacaoCaixaTitulo[]): { forma: FormaRecebimentoV3 | null; label: string } {
  const formas = [...new Set(ops.map(formaDaOperacao).filter(Boolean))];
  if (formas.length === 1 && (FORMAS_CORRECAO_V3 as string[]).includes(formas[0]!)) {
    return { forma: formas[0] as FormaRecebimentoV3, label: formaLabelRecebimentoV3(formas[0]!) };
  }
  if (formas.length > 1) return { forma: null, label: formas.map((f) => formaLabelRecebimentoV3(f)).join(" + ") };
  return { forma: null, label: formas[0] ? formaLabelRecebimentoV3(formas[0]) : "Forma não identificada" };
}

export async function carregarCentralCorrecaoOSV3(storeId: string, osId: string): Promise<CentralCorrecaoSnapshotV3> {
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

  // A3 · B-2: o caixa sugerido é o PRÓPRIO do operador — nunca "a sessão aberta mais recente da loja".
  const sessaoAtual = await sessaoCaixaPropriaAberta(sid, guard.session.user.id);

  const localKey = localKeyContaReceberOSV3(sid, id);
  const titulo = await getContaReceberByLocalKey(sid, localKey);
  const historico = rec(titulo?.payload).historico;
  const ledger = pagamentosAtivosDoHistorico(historico);
  const operacoes = titulo ? await lerOperacoesCaixaDoTitulo(prisma as unknown as Tx, sid, titulo) : [];

  const pagamentosAtivos: PagamentoAtivoCorrecaoV3[] = [];
  for (const a of ledger.ativos) {
    const dataIso = dataDoPagamento(historico, a.index);
    const periodo = await verificarPeriodoFechado(sid, diaNaLojaV3(dataIso) || hojeNaLojaV3());
    const entrada = titulo && !ledger.ambiguo
      ? localizarEntradaCaixaDoPagamento({ tituloId: titulo.id, pagamento: a, ativos: ledger.ativos, operacoes })
      : ({ kind: "ambigua", motivo: "historico_ambiguo" } as const);
    const ops = entrada.kind === "encontrada" ? entrada.parcelas.map((p) => p.operacao) : [];
    const { forma, label } = entrada.kind === "sem_caixa" ? { forma: null, label: "Sem entrada de caixa" } : descreverFormas(ops);
    pagamentosAtivos.push({
      id: `idx:${a.index}`,
      index: a.index,
      valor: a.valor,
      forma,
      formaLabel: label,
      dataIso,
      caixa: entrada.kind,
      sessaoId: ops[0]?.sessaoId ?? null,
      sessaoAberta: ops.length > 0 && ops.every((o) => o.sessaoStatus === "ABERTA"),
      periodoFechado: Boolean(periodo.fechado),
    });
  }

  const orc = orcamentoRealV3(os);
  const custo = orc ? computeTotaisV3(orc).custo : 0;

  return {
    osId: id,
    codigo: row.numero || os.codigo || id,
    status: os.status || "aberta",
    clienteId: os.clienteId || os.cliente?.id || "",
    clienteNome: os.cliente?.nome || "Cliente",
    totalOS: money(titulo?.valor ?? (totalCobravelV3(os) || row.valorTotal)),
    totalRecebido: money(sumPagamentosFromHistoricoPayload(titulo?.payload)),
    custoTotal: podeVerCustos ? money(custo) : null,
    estoqueConsumido: Boolean(os.estoqueConsumido),
    podeVerCustos,
    caixaAtualAberto: Boolean(sessaoAtual),
    caixaAtualSessaoId: sessaoAtual?.id ?? null,
    pagamentosAtivos,
    escritaHabilitada: CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada,
    escritaBloqueadaMotivo: CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada ? null : CORRECAO_POS_FINALIZACAO_ESCRITA_V3.motivo,
  };
}

/** A tela só oferece a Central quando ela pode mesmo corrigir (env ligada). */
export async function centralCorrecaoLigadaV3(): Promise<boolean> {
  return CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada;
}

// ─── BE-02 / BE-05: reclassificar a forma de um pagamento ────────────────────

export interface ReclassificarPagamentoInputV3 {
  storeId: string;
  osId: string;
  /** `idx:<n>` do snapshot. */
  pagamentoId: string;
  formaNova: FormaRecebimentoV3;
  motivo: string;
  operacaoId: string;
  /** Sessão de caixa ABERTA onde estorno + nova entrada são lançados. */
  sessaoId: string;
  /** Total recebido que o operador viu (concorrência otimista). */
  recebidoEsperado: number;
}

export interface ReclassificarPagamentoResultV3 {
  os: OrdemServico;
  valorPreservado: number;
  formaAnterior: string;
  formaNova: FormaRecebimentoV3;
  jaRegistrado?: boolean;
}

type ModoReclassificacaoV3 = "caixa_aberto" | "caixa_fechado";

async function reclassificarPagamentoV3(modo: ModoReclassificacaoV3, input: ReclassificarPagamentoInputV3): Promise<ReclassificarPagamentoResultV3> {
  assertEscritaCorrecaoPosFinalizacaoV3();
  const sid = (input.storeId ?? "").trim();
  const osId = (input.osId ?? "").trim();
  if (!sid || !osId) throw new Error("Loja e OS são obrigatórias.");
  const operacaoId = opIdSchema.parse(input.operacaoId);
  const motivo = motivoSchema.parse(input.motivo);
  const pagamentoIndex = indiceDoPagamentoId(input.pagamentoId);
  const formaNova = formaSchema.parse(input.formaNova);
  const sessaoId = z.string().trim().min(1, "Abra o caixa e informe a sessão atual.").parse(input.sessaoId ?? "");
  const recebidoEsperado = money(input.recebidoEsperado);

  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.financeiro.edit,
    "Sem permissão financeira para corrigir forma de recebimento.",
  );
  if (!guard.ok) throw new Error(guard.error);
  const ent = await getSessionEntitlement();
  if (!ent.ok) throw new Error("Sessão inválida. Entre novamente.");

  const acao = modo === "caixa_aberto" ? ACAO_CORRECAO_FORMA_V3 : ACAO_AJUSTE_CAIXA_FECHADO_V3;
  const fingerprint = hashRecurso([sid, osId, input.pagamentoId, formaNova, operacaoId]);
  const pin = await pinOuReplaySemEscrita(guard.session, sid, acao, osId, operacaoId, fingerprint);
  // Fora da transação (o cliente global não entra nela). Só barra operação NOVA: replay vale.
  const periodoHoje = await verificarPeriodoFechado(sid, new Date());
  const operador = guard.session.user.name || guard.session.user.email || "Operador";

  const res = await prisma.$transaction(async (tx): Promise<ReclassificarPagamentoResultV3> => {
    await recebimentoLoteAdvisoryLock(tx, chaveLockRecebimentoMistoV3(sid, osId));
    const previo = await lerCorrecoesSemTrava(tx, sid, osId, operacaoId, fingerprint);
    if (previo.replay) {
      return {
        os: previo.payload as unknown as OrdemServico,
        valorPreservado: money(previo.replay.valorPreservado),
        formaAnterior: String(previo.replay.formaAnterior ?? ""),
        formaNova,
        jaRegistrado: true,
      };
    }
    await conferirPendenciaFinanceiraV3(tx, sid, osId, "", "outro");
    if (periodoHoje.fechado) throw new Error("Período financeiro de hoje está fechado. Reabra o fechamento antes de corrigir.");

    const sessao = await travarSessaoCaixa(tx, sid, sessaoId);
    if (!sessao || sessao.status !== "ABERTA") throw new Error("Caixa fechado: abra o caixa para lançar a correção.");
    await exigirCaixaProprio(tx, sid, sessao.id, guard.session.user.id);

    const row = await lerOSTravadaV3(tx, sid, osId);
    if (!row?.payloadValido) throw new Error("OS não encontrada nesta loja.");
    // Mesma ordem de travas dos demais writers da OS (entrega, edição): OS → supervisor.
    const supervisor = await supervisorAutorizado(tx, pin, sid);
    const { correcoes } = lerCorrecoes(row.payload, operacaoId, fingerprint);

    const localKey = localKeyContaReceberOSV3(sid, osId);
    await travarTitulo(tx, sid, localKey);
    const titulo = await getContaReceberByLocalKey(sid, localKey, tx);
    if (!titulo) throw new Error("Título financeiro da OS não encontrado.");
    const recebidoAntes = money(sumPagamentosFromHistoricoPayload(titulo.payload));
    if (Math.abs(recebidoAntes - recebidoEsperado) > EPS) {
      throw new Error("Os recebimentos desta OS mudaram desde que a Central carregou. Recarregue e confira.");
    }
    const historico = rec(titulo.payload).historico;
    const ledger = pagamentosAtivosDoHistorico(historico);
    if (ledger.ambiguo) throw new Error("O histórico deste título tem estornos sem identificação do pagamento. Requer conciliação manual no Financeiro.");
    const alvo = ledger.ativos.find((a) => a.index === pagamentoIndex);
    if (!alvo) throw new Error("Recebimento alvo não encontrado ou já estornado.");

    const entrada = localizarEntradaCaixaDoPagamento({
      tituloId: titulo.id,
      pagamento: alvo,
      ativos: ledger.ativos,
      operacoes: await lerOperacoesCaixaDoTitulo(tx, sid, titulo),
    });
    if (entrada.kind === "sem_caixa") throw new Error("Este recebimento não passou pelo caixa. Corrija a forma pelo Financeiro.");
    if (entrada.kind === "ambigua") throw new Error("Não foi possível identificar com segurança a entrada de caixa deste recebimento. Correção bloqueada para não divergir Financeiro e Caixa.");
    const formasAnteriores = [...new Set(entrada.parcelas.map((p) => formaDaOperacao(p.operacao)))];
    if (formasAnteriores.some((f) => !f)) throw new Error("A entrada de caixa deste recebimento não registra a forma. Correção bloqueada.");
    if (formasAnteriores.length === 1 && formasAnteriores[0] === formaNova) throw new Error("Selecione uma forma de pagamento diferente da atual.");
    const formaAnterior = formasAnteriores.map((f) => formaLabelRecebimentoV3(f)).join(" + ");

    const sessoesFechadas = entrada.parcelas.some((p) => p.operacao.sessaoStatus !== "ABERTA");
    const dataOriginal = dataDoPagamento(historico, alvo.index);
    const periodoOriginal = await verificarPeriodoFechado(sid, diaNaLojaV3(dataOriginal) || hojeNaLojaV3());
    const exigeCompensacao = sessoesFechadas || Boolean(periodoOriginal.fechado);
    if (modo === "caixa_aberto" && exigeCompensacao) {
      throw new Error("Este recebimento pertence a um caixa ou competência já fechados. Use a aba 'Caixa fechado' (ajuste compensatório).");
    }
    if (modo === "caixa_fechado" && !exigeCompensacao) {
      throw new Error("O caixa deste recebimento ainda está aberto. Use a aba 'Forma de pagamento'.");
    }
    // C6 (revisão independente P1-2): a compensação nunca mexe em DINHEIRO FÍSICO de outra gaveta.
    // Caixa aberto: só na MESMA sessão do recebimento. Caixa fechado: só entre formas não-dinheiro
    // (dinheiro de gaveta já fechada regulariza-se no Financeiro, não na gaveta de hoje).
    if (modo === "caixa_aberto" && entrada.parcelas.some((p) => p.operacao.sessaoId !== sessao.id)) {
      throw new Error("Este recebimento foi lançado em outro caixa aberto. Faça a correção no caixa de origem.");
    }
    if (modo === "caixa_fechado" && (formaNova === "dinheiro" || formasAnteriores.includes("dinheiro"))) {
      throw new Error("Ajuste de caixa já fechado não move dinheiro físico para a gaveta atual. Regularize pelo Financeiro.");
    }

    // 1) Ledger: estorna EXATAMENTE este pagamento (identidade) e recebe o mesmo valor na forma nova.
    const est = await estornarContaReceber({
      storeId: sid,
      localKey,
      modo: "ultimo_pagamento",
      pagamentoIndex: alvo.index,
      motivo: `Reclassificação de forma (${formaAnterior} → ${formaLabelRecebimentoV3(formaNova)}): ${motivo}`,
      userLabel: operador,
      db: tx,
    });
    if (!est.ok) throw new Error(`Não foi possível estornar o recebimento original (${est.reason}).`);
    const recebidoAposEstorno = money(sumPagamentosFromHistoricoPayload(est.data.payload));
    const saldo = money(est.data.valor - recebidoAposEstorno);
    const quitar = Math.abs(saldo - alvo.valor) <= EPS;
    const obs = `OS ${row.numero || osId} · Reclassificação de forma (${formaLabelRecebimentoV3(formaNova)}) · correção ${operacaoId}`;
    const baixa = quitar
      ? await liquidarContaReceber({ storeId: sid, localKey, observacao: obs, formaPagamento: formaNova, userLabel: operador, loteId: operacaoId, db: tx })
      : await registrarPagamentoParcial({ storeId: sid, localKey, valorPago: alvo.valor, observacao: obs, formaPagamento: formaNova, userLabel: operador, loteId: operacaoId, db: tx });
    if (!baixa.ok) throw new Error(`Não foi possível registrar o recebimento na forma nova (${baixa.reason}).`);
    const histNovo = rec(baixa.data.payload).historico;
    const novoIndex = Array.isArray(histNovo) ? histNovo.length - 1 : -1;
    const recebidoDepois = money(sumPagamentosFromHistoricoPayload(baixa.data.payload));
    if (Math.abs(recebidoDepois - recebidoAntes) > EPS) throw new Error("Reclassificação alteraria o total recebido. Operação abortada.");

    // 2) Movimentação financeira: saída do pagamento original + entrada na forma nova (líquido 0).
    await estornarMovimentacaoDePagamentoReceber(tx, {
      storeId: sid,
      tituloId: titulo.id,
      valor: alvo.valor,
      recebidoRestante: recebidoAposEstorno,
      historico: rec(est.data.payload).historico,
    });
    const mov = await createMovimentacaoEntradaFromReceber(
      { id: baixa.data.id, storeId: baixa.data.storeId, descricao: baixa.data.descricao, cliente: baixa.data.cliente },
      alvo.valor,
      { parcial: !quitar, db: tx, idempotenciaDoChamador: true },
    );
    if (!mov.ok) throw new Error(`Falha ao lançar a movimentação financeira (${mov.reason}).`);

    // 3) Caixa: estorno da entrada original por forma + entrada na forma nova, na sessão ABERTA.
    const correcaoTipo = modo === "caixa_aberto" ? "reclassificar_forma" : "ajuste_compensatorio_caixa_fechado";
    for (const parcela of entrada.parcelas) {
      const forma = formaDaOperacao(parcela.operacao);
      await tx.caixaOperacao.create({
        data: {
          sessaoId: sessao.id,
          storeId: sid,
          tipo: "estorno_recebimento_cr",
          valor: money(parcela.valor),
          motivo: `Reclassificação OS ${row.numero || osId}: saída ${formaLabelRecebimentoV3(forma)} (${motivo})`,
          operador,
          payload: asJson({
            origem: "operacoes-v3-correcao",
            ordemServicoId: osId,
            tituloId: titulo.id,
            localKey,
            formaPagamento: forma,
            refCaixaOperacaoId: parcela.operacao.id,
            historicoIndex: alvo.index,
            operacaoId,
            correcao: correcaoTipo,
            supervisorId: supervisor.id,
            localId: `ops-v3-correcao:${sid}:${osId}:${operacaoId}:estorno:${parcela.operacao.id}`,
          }),
        },
      });
    }
    await tx.caixaOperacao.create({
      data: {
        sessaoId: sessao.id,
        storeId: sid,
        tipo: "recebimento_cr",
        valor: alvo.valor,
        motivo: `Reclassificação OS ${row.numero || osId}: entrada ${formaLabelRecebimentoV3(formaNova)} (${motivo})`,
        operador,
        payload: asJson({
          origem: "operacoes-v3-correcao",
          ordemServicoId: osId,
          tituloId: titulo.id,
          localKey,
          formaPagamento: formaNova,
          historicoIndex: novoIndex,
          operacaoId,
          correcao: correcaoTipo,
          supervisorId: supervisor.id,
          localId: `ops-v3-correcao:${sid}:${osId}:${operacaoId}:entrada`,
        }),
      },
    });

    // 4) Auditoria oficial.
    const agora = nowIso();
    await tx.auditoriaFinanceira.create({
      data: {
        storeId: sid,
        entidade: "receber",
        entidadeId: titulo.id,
        acao: correcaoTipo,
        usuarioId: guard.session.user.id,
        antes: asJson({ pagamentoIndex: alvo.index, formas: formasAnteriores, valor: alvo.valor, recebido: recebidoAntes, sessoes: entrada.parcelas.map((p) => p.operacao.sessaoId) }),
        depois: asJson({ pagamentoIndex: novoIndex, forma: formaNova, valor: alvo.valor, recebido: recebidoDepois, sessaoCompensacaoId: sessao.id, motivo, operadorId: guard.session.user.id, supervisorId: supervisor.id, operacaoId }),
      },
    });

    // 5) Espelho + timeline + registro idempotente na OS (sem custo).
    const timeline = Array.isArray(row.payload.timeline) ? [...(row.payload.timeline as EventoTimeline[])] : [];
    timeline.push(
      timelineEvento(
        operador,
        `${modo === "caixa_aberto" ? "Forma de pagamento reclassificada" : "Ajuste compensatório (caixa fechado preservado)"}: ${formaAnterior} → ${formaLabelRecebimentoV3(formaNova)} · R$ ${alvo.valor.toFixed(2)} (total recebido preservado). Motivo: ${motivo}`,
        { tipo: modo === "caixa_aberto" ? "correcao_forma_v3" : "ajuste_compensatorio_caixa_fechado_v3", operacaoId, supervisorId: supervisor.id, sessaoId: sessao.id },
      ),
    );
    const nextPayload = {
      ...row.payload,
      pagamentoV3: montarPagamentoMirrorV3({ total: money(baixa.data.valor), recebido: recebidoDepois, ultimaForma: formaLabelRecebimentoV3(formaNova), tituloLocalKey: localKey, now: agora }),
      correcoesPosFinalizacaoV3: [
        ...correcoes,
        {
          tipo: modo === "caixa_aberto" ? "correcao_forma" : "ajuste_compensatorio_caixa_fechado",
          operacaoId,
          fingerprint,
          pagamentoIndex: alvo.index,
          novoPagamentoIndex: novoIndex,
          formaAnterior,
          formaNova,
          valorPreservado: alvo.valor,
          sessaoCompensacaoId: sessao.id,
          motivo,
          operadorId: guard.session.user.id,
          supervisorId: supervisor.id,
          em: agora,
        },
      ],
      timeline,
      atualizadoEm: agora,
    };
    await tx.ordemServico.update({ where: { id: row.id }, data: { payload: asJson(nextPayload) } });
    return { os: nextPayload as unknown as OrdemServico, valorPreservado: alvo.valor, formaAnterior, formaNova };
  }, TX_PAYLOAD_OS_V3);

  revalidar();
  return { ...res, os: redigirCustosOSV3(res.os, guard.permissions.operacoes.verCustos) };
}

/** BE-02: corrige a forma de um recebimento cujo caixa e competência ainda estão abertos. */
export async function corrigirFormaRecebimentoOSV3(input: ReclassificarPagamentoInputV3): Promise<ReclassificarPagamentoResultV3> {
  return reclassificarPagamentoV3("caixa_aberto", input);
}

/**
 * BE-05: mesmo recebimento real, mas o caixa (ou a competência) original já fechou. Nada do
 * fechamento anterior é tocado: estorno da entrada original + entrada na forma correta são
 * lançados na sessão ABERTA atual, referenciando a entrada original. Valor e forma de origem
 * vêm do servidor (pagamento identificado), nunca do cliente.
 */
export async function lancarAjusteCompensatorioCaixaFechadoOSV3(input: ReclassificarPagamentoInputV3): Promise<ReclassificarPagamentoResultV3> {
  return reclassificarPagamentoV3("caixa_fechado", input);
}

// ─── BE-03: desconto depois de pago ───────────────────────────────────────────

export interface RegularizarDiferencaInputV3 {
  storeId: string;
  osId: string;
  descontoAdicional: number;
  destino: DestinoDiferencaPosPagamentoV3;
  motivo: string;
  operacaoId: string;
  /** Obrigatória para `estorno_caixa`. */
  sessaoId?: string | null;
  recebidoEsperado: number;
  totalEsperado: number;
}

export interface RegularizarDiferencaResultV3 {
  os: OrdemServico;
  novoTotal: number;
  valorDiferenca: number;
  destino: DestinoDiferencaPosPagamentoV3;
  creditoId?: string;
  jaRegistrado?: boolean;
}

/**
 * BE-03: desconto concedido depois do pagamento integral. O título passa ao novo total; o
 * pagamento mais recente que cobre a diferença é estornado no ledger e recebido de novo pelo
 * valor menos a diferença (mesma forma e mesma identidade de lote — a entrada de caixa
 * original continua ligada a ele). A diferença vira:
 *  • `estorno_caixa`: dinheiro devolvido — `estorno_recebimento_cr` da diferença contra a
 *    entrada original (sessão ABERTA) + saída da diferença na movimentação financeira;
 *  • `credito_cliente`: `ClienteCredito` do cliente CADASTRADO da OS (documento do cadastro);
 *    o dinheiro fica na loja, então nem caixa nem movimentação mudam (mesmo contrato do
 *    vale-crédito do PDV).
 */
export async function regularizarDiferencaPosPagamentoOSV3(input: RegularizarDiferencaInputV3): Promise<RegularizarDiferencaResultV3> {
  assertEscritaCorrecaoPosFinalizacaoV3();
  const sid = (input.storeId ?? "").trim();
  const osId = (input.osId ?? "").trim();
  if (!sid || !osId) throw new Error("Loja e OS são obrigatórias.");
  const operacaoId = opIdSchema.parse(input.operacaoId);
  const motivo = motivoSchema.parse(input.motivo);
  const destino = z.enum(["estorno_caixa", "credito_cliente"]).parse(input.destino);
  const desconto = money(input.descontoAdicional);
  if (!(desconto > 0)) throw new Error("Informe um desconto maior que zero.");
  const sessaoId = (input.sessaoId ?? "").trim();
  if (destino === "estorno_caixa" && !sessaoId) throw new Error("Abra o caixa para devolver a diferença.");
  const recebidoEsperado = money(input.recebidoEsperado);
  const totalEsperado = money(input.totalEsperado);

  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.financeiro.edit,
    "Sem permissão financeira para regularizar desconto pós-pagamento.",
  );
  if (!guard.ok) throw new Error(guard.error);
  const ent = await getSessionEntitlement();
  if (!ent.ok) throw new Error("Sessão inválida. Entre novamente.");

  const fingerprint = hashRecurso([sid, osId, desconto, destino, operacaoId]);
  const pin = await pinOuReplaySemEscrita(guard.session, sid, ACAO_REGULARIZAR_DIFERENCA_V3, osId, operacaoId, fingerprint);
  const periodoHoje = await verificarPeriodoFechado(sid, new Date());
  const operador = guard.session.user.name || guard.session.user.email || "Operador";

  const res = await prisma.$transaction(async (tx): Promise<RegularizarDiferencaResultV3> => {
    await recebimentoLoteAdvisoryLock(tx, chaveLockRecebimentoMistoV3(sid, osId));
    const previo = await lerCorrecoesSemTrava(tx, sid, osId, operacaoId, fingerprint);
    if (previo.replay) {
      return {
        os: previo.payload as unknown as OrdemServico,
        novoTotal: money(previo.replay.novoTotal),
        valorDiferenca: money(previo.replay.valorDiferenca),
        destino,
        creditoId: typeof previo.replay.creditoId === "string" ? previo.replay.creditoId : undefined,
        jaRegistrado: true,
      };
    }
    await conferirPendenciaFinanceiraV3(tx, sid, osId, "", "outro");
    if (periodoHoje.fechado) throw new Error("Período financeiro de hoje está fechado. Reabra o fechamento antes de corrigir.");

    const sessao = destino === "estorno_caixa" ? await travarSessaoCaixa(tx, sid, sessaoId) : null;
    if (destino === "estorno_caixa" && (!sessao || sessao.status !== "ABERTA")) {
      throw new Error("Caixa fechado: abra o caixa para devolver a diferença ou converta em Crédito do Cliente.");
    }
    if (sessao) await exigirCaixaProprio(tx, sid, sessao.id, guard.session.user.id);

    const row = await lerOSTravadaV3(tx, sid, osId);
    if (!row?.payloadValido) throw new Error("OS não encontrada nesta loja.");
    // Mesma ordem de travas dos demais writers da OS (entrega, edição): OS → supervisor.
    const supervisor = await supervisorAutorizado(tx, pin, sid);
    const { correcoes } = lerCorrecoes(row.payload, operacaoId, fingerprint);
    if (row.payload.status === "cancelada" || row.payload.operacaoStatusV3 === "cancelada") throw new Error("OS cancelada não recebe desconto.");

    const localKey = localKeyContaReceberOSV3(sid, osId);
    await travarTitulo(tx, sid, localKey);
    const titulo = await getContaReceberByLocalKey(sid, localKey, tx);
    if (!titulo) throw new Error("Título financeiro da OS não encontrado.");
    const vinculados = await tx.contaReceberTitulo.count({ where: { storeId: sid, OR: [{ localKey }, { payload: { path: ["ordemServicoId"], equals: osId } }, { payload: { path: ["osId"], equals: osId } }] } });
    if (vinculados > 1) throw new Error("Mais de um título vinculado à OS. Reconcilie no Financeiro antes do desconto.");
    const tituloPayload = rec(titulo.payload);
    if (Array.isArray(tituloPayload.parcelas) && tituloPayload.parcelas.length > 1) throw new Error("Cobrança parcelada: renegocie no Financeiro.");

    const totalAnterior = money(titulo.valor);
    if (Math.abs(totalAnterior - money(totalCobravelV3(row.payload))) > EPS) throw new Error("Total da OS diverge do título financeiro. Reconcilie no Financeiro antes do desconto.");
    if (Math.abs(totalAnterior - totalEsperado) > EPS) throw new Error("O total desta OS mudou desde que a Central carregou. Recarregue e confira.");
    const recebido = money(sumPagamentosFromHistoricoPayload(titulo.payload));
    if (Math.abs(recebido - recebidoEsperado) > EPS) throw new Error("Os recebimentos desta OS mudaram desde que a Central carregou. Recarregue e confira.");

    const plano = planejarRegularizacaoDiferencaV3({ totalAnterior, descontoAdicional: desconto, totalRecebido: recebido, destino, motivo, caixaAtualAberto: Boolean(sessao) || destino === "credito_cliente" });
    if (!plano.ok) throw new Error(plano.mensagem);
    if (Math.abs(plano.valorDiferenca - desconto) > EPS) {
      throw new Error("O desconto pós-pagamento só vale para OS já quitada. Com saldo em aberto, use a Edição completa.");
    }

    const historico = tituloPayload.historico;
    const ledger = pagamentosAtivosDoHistorico(historico);
    if (ledger.ambiguo) throw new Error("O histórico deste título tem estornos sem identificação do pagamento. Requer conciliação manual no Financeiro.");
    const alvo = [...ledger.ativos].reverse().find((a) => a.valor + EPS >= plano.valorDiferenca);
    if (!alvo) throw new Error("Nenhum recebimento isolado cobre a diferença. Estorne no PDV de Serviços e receba de novo.");
    const entrada = localizarEntradaCaixaDoPagamento({
      tituloId: titulo.id,
      pagamento: alvo,
      ativos: ledger.ativos,
      operacoes: await lerOperacoesCaixaDoTitulo(tx, sid, titulo),
    });
    if (entrada.kind === "ambigua") throw new Error("Não foi possível identificar com segurança a entrada de caixa do recebimento. Regularização bloqueada.");
    const formas = entrada.kind === "encontrada" ? [...new Set(entrada.parcelas.map((p) => formaDaOperacao(p.operacao)))] : [];
    if (destino === "estorno_caixa") {
      if (entrada.kind !== "encontrada") throw new Error("O recebimento não passou pelo caixa: devolva pelo Financeiro ou gere Crédito do Cliente.");
      if (entrada.parcelas.length !== 1 || formas.length !== 1 || !formas[0]) throw new Error("Recebimento dividido em formas: para devolver pelo caixa, estorne no PDV de Serviços e receba de novo.");
      // C6 (P1-2): a devolução sai da MESMA gaveta que recebeu — o fechamento não aceita estorno
      // maior que os recebimentos da sessão (limite ≥ 0 deliberado no agregado do Caixa).
      if (entrada.parcelas[0]!.operacao.sessaoId !== sessaoId) throw new Error("Recebimento de outro caixa: gere Crédito do Cliente ou devolva pelo Financeiro.");
    }
    // C6 (P2-2): recebimento antigo sem identidade (`loteId`) perderia o vínculo com a entrada de
    // caixa ao ser recebido de novo pelo valor ajustado — bloqueia em vez de deixar ambiguidade.
    if (entrada.kind === "encontrada" && !alvo.loteId) {
      throw new Error("Recebimento antigo sem identificação de lote: regularize pelo PDV de Serviços (estorno e novo recebimento).");
    }
    // C6 (revisão final P1-1): entrada de caixa ligada pelo ÍNDICE do histórico (PDV F5 e
    // reclassificações) não acompanha o recebimento refeito com o valor ajustado — o próximo
    // estorno sairia sem caixa. Bloqueia em vez de perder o vínculo.
    if (entrada.kind === "encontrada" && entrada.parcelas.some((p) => typeof rec(p.operacao.payload).historicoIndex === "number")) {
      throw new Error("Este recebimento está vinculado ao caixa pela posição no histórico (PDV/correção anterior): regularize pelo PDV de Serviços (estorno e novo recebimento).");
    }

    // Crédito: cliente CADASTRADO da OS, com o documento do cadastro (nunca derivado do id).
    let cliente: { id: string; name: string; document: string } | null = null;
    if (destino === "credito_cliente") {
      const clienteId = String(row.payload.clienteId ?? row.payload.cliente?.id ?? "").trim();
      const c = clienteId ? await tx.cliente.findFirst({ where: { id: clienteId, storeId: sid }, select: { id: true, name: true, document: true } }) : null;
      const doc = String(c?.document ?? "").replace(/\D+/g, "");
      if (!c || !doc) throw new Error("Crédito exige cliente cadastrado com CPF/CNPJ nesta loja. Atualize o cadastro da OS ou devolva pelo caixa.");
      cliente = { id: c.id, name: c.name, document: doc };
    }

    const agora = nowIso();
    const novoTotal = plano.novoTotal;
    // 1) Título ao novo total (mesmo padrão da correção de preço da Edição completa: escopo
    // empresa + centavos e marcador `correcao_os` no histórico, que não conta como dinheiro).
    const escopo = await dadosFinanceirosEmpresa(tx, sid, novoTotal, { receberTituloId: titulo.id });
    const payloadTitulo = {
      ...tituloPayload,
      valor: novoTotal,
      ...(tituloPayload.total !== undefined ? { total: novoTotal } : {}),
      ...(tituloPayload.total_value !== undefined ? { total_value: novoTotal } : {}),
      historico: [
        ...(Array.isArray(historico) ? historico : []),
        { tipo: "correcao_os", at: agora, operacaoId, motivo, valorAnterior: totalAnterior, valorNovo: novoTotal, desconto, destino, operadorId: guard.session.user.id, supervisorId: supervisor.id },
      ],
    };
    await tx.contaReceberTitulo.update({ where: { id: titulo.id }, data: { ...escopo, valor: novoTotal, payload: asJson(payloadTitulo) } });

    // 2) Ledger: estorna o pagamento e recebe de novo o valor menos a diferença (mesmo lote/forma).
    const est = await estornarContaReceber({
      storeId: sid,
      localKey,
      modo: "ultimo_pagamento",
      pagamentoIndex: alvo.index,
      motivo: `Desconto pós-pagamento R$ ${desconto.toFixed(2)}: ${motivo}`,
      userLabel: operador,
      db: tx,
    });
    if (!est.ok) throw new Error(`Não foi possível ajustar o recebimento (${est.reason}).`);
    const reembolsado = money(alvo.valor - plano.valorDiferenca);
    let tituloFinal = est.data;
    if (reembolsado > EPS) {
      const baixa = await liquidarContaReceber({
        storeId: sid,
        localKey,
        observacao: `OS ${row.numero || osId} · recebimento após desconto pós-pagamento · correção ${operacaoId}`,
        ...(formas.length === 1 && formas[0] ? { formaPagamento: formas[0] } : {}),
        userLabel: operador,
        loteId: alvo.loteId || operacaoId,
        db: tx,
      });
      if (!baixa.ok) throw new Error(`Não foi possível registrar o recebimento ajustado (${baixa.reason}).`);
      tituloFinal = baixa.data;
    }
    const recebidoDepois = money(sumPagamentosFromHistoricoPayload(tituloFinal.payload));
    if (Math.abs(recebidoDepois - novoTotal) > EPS) throw new Error("Regularização não fechou o título no novo total. Operação abortada.");

    let creditoId: string | undefined;
    if (destino === "estorno_caixa" && entrada.kind === "encontrada" && sessao) {
      // 3a) Devolução real: saída na movimentação + compensação de caixa contra a entrada original.
      await estornarMovimentacaoDePagamentoReceber(tx, { storeId: sid, tituloId: titulo.id, valor: plano.valorDiferenca, recebidoRestante: recebidoDepois, historico: rec(tituloFinal.payload).historico });
      const parcela = entrada.parcelas[0]!;
      await tx.caixaOperacao.create({
        data: {
          sessaoId: sessao.id,
          storeId: sid,
          tipo: "estorno_recebimento_cr",
          valor: plano.valorDiferenca,
          motivo: `Devolução de desconto pós-pagamento OS ${row.numero || osId} (${motivo})`,
          operador,
          payload: asJson({
            origem: "operacoes-v3-correcao",
            ordemServicoId: osId,
            tituloId: titulo.id,
            localKey,
            formaPagamento: formas[0],
            refCaixaOperacaoId: parcela.operacao.id,
            historicoIndex: alvo.index,
            operacaoId,
            correcao: "desconto_pos_pagamento",
            supervisorId: supervisor.id,
            localId: `ops-v3-correcao:${sid}:${osId}:${operacaoId}:devolucao:${parcela.operacao.id}`,
          }),
        },
      });
    } else if (cliente) {
      // 3b) Crédito (passivo): sem saída de caixa nem de movimentação.
      const credito = await tx.clienteCredito.create({
        data: {
          storeId: sid,
          clienteDoc: cliente.document,
          clienteNome: cliente.name,
          clienteId: cliente.id,
          vendaOrigemId: `OS:${osId}:${operacaoId}`,
          valorOriginal: plano.valorDiferenca,
          saldoAtual: plano.valorDiferenca,
          status: "ativo",
        },
      });
      creditoId = credito.id;
    }

    await tx.auditoriaFinanceira.create({
      data: {
        storeId: sid,
        entidade: "receber",
        entidadeId: titulo.id,
        acao: "regularizar_diferenca_pos_pagamento",
        usuarioId: guard.session.user.id,
        antes: asJson({ total: totalAnterior, recebido, pagamentoIndex: alvo.index, pagamentoValor: alvo.valor }),
        depois: asJson({ total: novoTotal, recebido: recebidoDepois, desconto, valorDiferenca: plano.valorDiferenca, destino, creditoId, clienteId: cliente?.id, sessaoId: sessao?.id ?? null, motivo, operadorId: guard.session.user.id, supervisorId: supervisor.id, operacaoId }),
      },
    });

    // 4) OS: total comercial corrigido onde ele mora (orçamento real ou total da abertura).
    const orc = orcamentoRealV3(row.payload);
    let next: Record<string, unknown> = { ...row.payload };
    if (orc) {
      const orcNovo = { ...orc, desconto: money((orc.desconto ?? 0) + desconto), total: novoTotal, atualizadoEm: agora } as OrcamentoV3;
      if (Math.abs(computeTotaisV3(orcNovo).total - novoTotal) > EPS) throw new Error("Orçamento da OS não fecha com o novo total. Reconcilie pela Edição completa.");
      next.orcamento = orcNovo;
    } else {
      next.valorTotal = novoTotal;
      if (next.prismaValorTotal !== undefined) next.prismaValorTotal = novoTotal;
    }
    if (next.faturamentoTotal !== undefined) next.faturamentoTotal = novoTotal;
    const timeline = Array.isArray(row.payload.timeline) ? [...(row.payload.timeline as EventoTimeline[])] : [];
    timeline.push(
      timelineEvento(
        operador,
        `Desconto pós-pagamento: total R$ ${totalAnterior.toFixed(2)} → R$ ${novoTotal.toFixed(2)}; diferença R$ ${plano.valorDiferenca.toFixed(2)} ${destino === "estorno_caixa" ? "devolvida pelo caixa" : "convertida em crédito do cliente"}. Motivo: ${motivo}`,
        { tipo: "regularizacao_pos_pagamento_v3", operacaoId, destino, creditoId, supervisorId: supervisor.id },
      ),
    );
    next = {
      ...next,
      pagamentoV3: montarPagamentoMirrorV3({ total: novoTotal, recebido: recebidoDepois, ultimaForma: formas.length === 1 && formas[0] ? formaLabelRecebimentoV3(formas[0]) : undefined, tituloLocalKey: localKey, now: agora }),
      correcoesPosFinalizacaoV3: [
        ...correcoes,
        { tipo: "regularizacao_diferenca", operacaoId, fingerprint, totalAnterior, novoTotal, desconto, valorDiferenca: plano.valorDiferenca, destino, creditoId, clienteId: cliente?.id, pagamentoIndex: alvo.index, motivo, operadorId: guard.session.user.id, supervisorId: supervisor.id, em: agora },
      ],
      timeline,
      atualizadoEm: agora,
    };
    await tx.ordemServico.update({ where: { id: row.id }, data: { valorTotal: novoTotal, payload: asJson(next) } });
    return { os: next as unknown as OrdemServico, novoTotal, valorDiferenca: plano.valorDiferenca, destino, creditoId };
  }, TX_PAYLOAD_OS_V3);

  revalidar();
  return { ...res, os: redigirCustosOSV3(res.os, guard.permissions.operacoes.verCustos) };
}

// ─── BE-04: brinde/peça depois da entrega ─────────────────────────────────────

export interface DeltaEstoquePosEntregaInputV3 {
  storeId: string;
  osId: string;
  produtoId?: string | null;
  nome: string;
  sku?: string;
  quantidade: number;
  /** Só vale para item SEM produto e para quem vê custos; com produto, o custo vem do cadastro. */
  custoUnitario: number;
  kind: "brinde" | "interno";
  movimentaEstoque: MovimentaEstoqueV3;
  motivo: string;
  operacaoId: string;
}

export interface DeltaEstoquePosEntregaResultV3 {
  os: OrdemServico;
  baixouEstoque: boolean;
  jaRegistrado?: boolean;
}

/**
 * BE-04: inclui brinde/peça interna (valor ao cliente R$ 0) numa OS. A peça entra na MESMA
 * fonte de peças que o consumo da entrega lê (`selectEstoquePecaSource`); se o estoque da OS
 * já foi consumido, o delta oficial (`applyEstoqueDeltaTx`) baixa só a diferença e registra
 * o `OrdemServicoItem` — o cancelamento restaura pelo mesmo ledger. Se ainda não foi
 * consumido, a entrega baixa normalmente (sem movimento duplo). Tri-estado: `nao` nunca baixa.
 */
export async function registrarDeltaEstoquePosEntregaOSV3(input: DeltaEstoquePosEntregaInputV3): Promise<DeltaEstoquePosEntregaResultV3> {
  assertEscritaCorrecaoPosFinalizacaoV3();
  const sid = (input.storeId ?? "").trim();
  const osId = (input.osId ?? "").trim();
  if (!sid || !osId) throw new Error("Loja e OS são obrigatórias.");
  const operacaoId = opIdSchema.parse(input.operacaoId);
  const motivo = motivoSchema.parse(input.motivo);
  const kind = z.enum(["brinde", "interno"]).parse(input.kind);
  const movimentaEstoque = z.enum(["sim", "nao"]).parse(input.movimentaEstoque);
  const produtoId = (input.produtoId ?? "").trim() || null;

  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.operacoes.editarOs,
    "Sem permissão para lançar brinde ou ajuste de estoque pós-entrega.",
  );
  if (!guard.ok) throw new Error(guard.error);
  const ent = await getSessionEntitlement();
  if (!ent.ok) throw new Error("Sessão inválida. Entre novamente.");

  const plano = planejarDeltaEstoquePosEntregaV3({ produtoId, quantidade: input.quantidade, movimentaEstoque, motivo });
  if (!plano.ok) throw new Error(plano.mensagem);

  // C6 (P2-3): o PIN cobre TUDO o que o supervisor viu — tipo, nome e custo informados inclusive.
  const fingerprint = hashRecurso([sid, osId, produtoId, plano.quantidade, movimentaEstoque, kind, (input.nome ?? "").trim(), money(Number(input.custoUnitario) || 0), operacaoId]);
  const pin = await pinOuReplaySemEscrita(guard.session, sid, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, osId, operacaoId, fingerprint);
  const operador = guard.session.user.name || guard.session.user.email || "Operador";
  const podeVerCustos = guard.permissions.operacoes.verCustos;

  const res = await prisma.$transaction(async (tx): Promise<DeltaEstoquePosEntregaResultV3> => {
    await recebimentoLoteAdvisoryLock(tx, chaveLockRecebimentoMistoV3(sid, osId));
    const row = await lerOSTravadaV3(tx, sid, osId);
    if (!row?.payloadValido) throw new Error("OS não encontrada nesta loja.");
    const { correcoes, replay } = lerCorrecoes(row.payload, operacaoId, fingerprint);
    if (replay) return { os: row.payload as unknown as OrdemServico, baixouEstoque: Boolean(replay.baixouEstoque), jaRegistrado: true };
    const supervisor = await supervisorAutorizado(tx, pin, sid);
    if (row.payload.status === "cancelada" || row.payload.operacaoStatusV3 === "cancelada" || row.payload.estoqueRestaurado === true) {
      throw new Error("OS cancelada (estoque restaurado): não recebe itens pós-entrega.");
    }

    // Nome, SKU e custo do cadastro (fonte de verdade); custo manual só sem produto e com permissão.
    const prod = produtoId
      ? await tx.produto.findFirst({ where: { id: produtoId, storeId: sid }, select: { id: true, name: true, sku: true, precoCusto: true } })
      : null;
    if (produtoId && !prod) throw new Error("Produto vinculado não encontrado nesta loja.");
    const custoUnitario = prod ? money(prod.precoCusto ?? 0) : podeVerCustos ? Math.max(0, money(input.custoUnitario)) : 0;
    const nome = prod?.name ?? (input.nome.trim() || "Brinde");
    const agora = nowIso();
    const peca = {
      id: `pos_${operacaoId}`,
      nome,
      quantidade: plano.quantidade,
      valorUnitario: 0,
      custoUnitario,
      kindV3: kind,
      movimentaEstoqueV3: movimentaEstoque,
      ...(prod ? { produtoId: prod.id, sku: prod.sku ?? undefined, produtoOrigem: "prisma" } : { produtoOrigem: "manual" }),
    } as unknown as PecaV3;

    const aplicar = (base: OSPayloadV3, baixouEstoque: boolean): Record<string, unknown> => {
      const orc = rec(base.orcamento);
      const orcPecas = Array.isArray(orc.pecas) ? (orc.pecas as never[]) : [];
      const diretas = Array.isArray(base.pecas) ? (base.pecas as never[]) : [];
      // Mesma regra do consumo/delta: orçamento com peças é a fonte; senão `payload.pecas`.
      const usaOrcamento = selectEstoquePecaSource(diretas, orcPecas).source === "payload.orcamento.pecas";
      const timeline = Array.isArray(base.timeline) ? [...(base.timeline as EventoTimeline[])] : [];
      timeline.push(
        timelineEvento(
          operador,
          `Item pós-entrega (${kind === "brinde" ? "brinde" : "uso interno"}): ${plano.quantidade}× ${nome}${plano.deveBaixarEstoqueFisico ? (baixouEstoque ? " com baixa de estoque" : " — baixa de estoque na entrega") : " sem movimentação física de estoque"}. Motivo: ${motivo}`,
          { tipo: "delta_estoque_pos_entrega_v3", operacaoId, baixouEstoque, supervisorId: supervisor.id },
        ),
      );
      return {
        ...base,
        ...(usaOrcamento ? { orcamento: { ...orc, pecas: [...orcPecas, peca], atualizadoEm: agora } } : { pecas: [...diretas, peca] }),
        correcoesPosFinalizacaoV3: [
          ...correcoes,
          { tipo: "delta_estoque_pos_entrega", operacaoId, fingerprint, pecaId: peca.id, produtoId: prod?.id ?? null, nome, quantidade: plano.quantidade, movimentaEstoque, kind, baixouEstoque, motivo, operadorId: guard.session.user.id, supervisorId: supervisor.id, em: agora },
        ],
        timeline,
        atualizadoEm: agora,
      };
    };

    let baixouEstoque = false;
    let base: OSPayloadV3 = row.payload;
    // C6 (revisão final P1-2): OS JÁ entregue sem baixa registrada (ex.: só serviço) não tem
    // entrega futura que baixe o item — recusa em vez de anunciar uma baixa que não acontece.
    const jaEntregue = row.payload.operacaoStatusV3 === "entregue" || row.payload.status === "entregue" || rec(rec(row.payload).entregaV3).entregue === true;
    if (plano.deveBaixarEstoqueFisico && prod && row.payload.estoqueConsumido !== true && jaEntregue) {
      throw new Error("Esta OS foi entregue sem baixa de estoque registrada: lance o item sem movimentação física e ajuste o estoque pelo HUB de Estoque.");
    }
    if (plano.deveBaixarEstoqueFisico && prod && row.payload.estoqueConsumido === true) {
      const desejado = { ...aplicar(row.payload, true), storeId: sid } as unknown as OrdemServico;
      const delta = await applyEstoqueDeltaTx(tx, { storeId: sid, osId, osPayload: desejado, revisaoKey: `correcao-pos-entrega:${operacaoId}`, operador });
      const itens = delta.delta ?? [];
      const soEste = itens.length === 1 && itens[0]!.produtoId === prod.id && itens[0]!.diferenca === plano.quantidade;
      if (delta.status !== "applied" || !soEste) {
        throw new Error("O estoque consumido desta OS diverge das peças registradas. Reconcilie o estoque da OS antes de lançar o item pós-entrega.");
      }
      baixouEstoque = true;
      const relida = await lerOSTravadaV3(tx, sid, osId);
      if (!relida?.payloadValido) throw new Error("OS não encontrada nesta loja.");
      base = relida.payload;
    }
    const final = aplicar(base, baixouEstoque);
    await tx.ordemServico.update({ where: { id: row.id }, data: { payload: asJson(final) } });
    return { os: final as unknown as OrdemServico, baixouEstoque };
  }, TX_PAYLOAD_OS_V3);

  revalidar();
  return { ...res, os: redigirCustosOSV3(res.os, podeVerCustos) };
}
