"use server";

// ============================================================================
// Operações V3 — Fase 3A · ENTREGA da OS (finalização PRONTA/RECEBIDA → ENTREGUE)
// ----------------------------------------------------------------------------
// Registra a entrega formal do equipamento: data/hora + operador + observação +
// quem retirou. Grava SOMENTE o payload (status entregue + entregaV3 + retirada +
// timeline). Sob a trava por OS dos writers de pagamento (advisory + `FOR UPDATE`, ver
// `comOSTravadaV3`), relê o payload MAIS RECENTE + Conta a Receber (no mesmo `tx`) e aplica
// o guard financeiro fail-closed antes do write. Não altera Financeiro/V2/schema; a baixa de estoque
// idempotente continua ocorrendo somente depois da entrega persistida.
//
// Usa a MÁQUINA ÚNICA (status-machine) como fonte das REGRAS de status. A entrega
// aceita "pronta" ou "recebida" e finaliza em "entregue"; quando vem de "pronta",
// registra na timeline a passagem implícita por "recebida" (PRONTA→RECEBIDA→ENTREGUE).
// ============================================================================

import { revalidatePath } from "next/cache";
import { redigirOSDoResultadoV3 } from "./cost-privacy";
import { podeVerCustosV3 } from "./custo-catalogo-server";
import type { Session } from "next-auth";
import type { Prisma } from "@/generated/prisma";
import type { EventoTimeline, OrdemServico } from "@/types/os";
import { prisma } from "@/lib/prisma";
import { registroFinanceiroDaEmpresa } from "@/lib/gastos/financeiro-scope";
import { auth } from "@/auth";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { verifyScopedSupervisorAuthorization } from "@/lib/auth/supervisor-authorization";
import { camposSupervisorRef, legacyGlobalPinAllowedForStore, revalidarSupervisor } from "@/lib/auth/supervisor-credentials";
import { assertActiveStoreId } from "@/lib/operacoes/assert-active-store";
import { operacaoStatusToPrismaStatus } from "@/components/operacoes/lovable/utils/os-status";
import { projetarStatusV2, statusV3FromOS } from "./status-machine";
import { emitirEventoOperacaoV3 } from "./event-publisher";
import { consumirEstoqueOSV3 } from "./estoque-sync";
import { consumeEstoqueFromOSTx } from "@/lib/operacoes/adapters/os-estoque";
import { atomicFixtureConfigured, openOptionalAtomicStockTx } from "@/lib/estoque/position/atomic-stock";
import { bytesDeDataUrlV3, validarAssinaturaV3, validarFotoEntradaV3 } from "./prova-entrada-model";
import { lerFotosSaidaV3, motivoBloqueioGarantiaRetornoV3, type CategoriaFotoSaidaV3, type FotoSaidaV3 } from "./pos-venda-model";
import {
  autorizadaParaEntregaFinanceiraV3,
  criarAutorizacaoEntregaSemCobrancaV3,
  mensagemBloqueioEntregaFinanceiraV3,
  projetarEntregaFinanceiraV3,
  type EntregaSemCobrancaSolicitacaoV3,
  type EntregaSemCobrancaV3,
} from "./delivery-financial-guard";
import { localKeyContaReceberOSV3 } from "./payment-model";
import { orcamentoRealV3 } from "./orcamento-model";
import { finalizarRetornoPorEntregaVinculadaV3 } from "./retorno-auto-close-actions";
import {
  dataRetroativaV3,
  diaNaLojaV3,
  lerDatasOSV3,
  limitarFatoAoAgoraV3,
  validarDataEntregaV3,
  validarEntradaDataV3,
  ROTULO_DATA_ENTREGA_V3,
  TOLERANCIA_RELOGIO_MS_V3,
  formatarDataOperacionalV3,
  type DataOperacionalMetaV3,
} from "./datas-operacionais-model";
import { recebimentoLoteAdvisoryLock } from "@/lib/financeiro/services/recebimento-lote-service";
import { chaveLockRecebimentoMistoV3, travarOS, travarTitulo } from "./recebimento-misto-service";
import { comPadroesGarantiaServicosV3 } from "./garantia-servicos-model";
import { adicionarVersaoTermoGarantiaV3 } from "./garantia-termos-model";
import { lerEmpresaTermoGarantiaV3 } from "./garantia-empresa-server";
import {
  ACAO_ENTREGA_SEM_COBRANCA_V3,
  dispensaPreAutorizadaPorSupervisorV3,
  ORIGEM_PRE_AUTORIZACAO_SUPERVISOR_V3,
  recursoEntregaSemCobrancaV3,
  supervisorRefDaDispensaV3,
} from "./caixa-sessao-autorizacao";
import { syncOsLoyaltyAccrualInTx } from "@/lib/loyalty/server/os-hook";
import { triggerLoyaltyQueueBestEffort } from "@/lib/loyalty/server/queue-trigger";

type OSPayloadFull = OrdemServico & Record<string, unknown>;

function nowIso(): string {
  return new Date().toISOString();
}
function eventId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ev_${Date.now()}`;
}
function operadorLabel(session: Session | null): string {
  const u = session?.user;
  return (u?.name || u?.email || "Você").trim() || "Você";
}
function makeEvento(tipo: EventoTimeline["tipo"], autor: string, conteudo: string, metadata?: Record<string, unknown>): EventoTimeline {
  return { id: eventId(), tipo, autor, autorTipo: "usuario", conteudo, metadata, criadoEm: nowIso() };
}

type LinhaOSTravadaV3 = { id: string; payload: OSPayloadFull; valorTotal: number | null };

/**
 * Janela em que uma entrega recém-efetivada ainda está disparando os próprios
 * efeitos (estoque, evento, fechamento do retorno): a confirmação concorrente que
 * perdeu a corrida não os repete. Retentativas posteriores voltam a tentar o
 * fechamento de um retorno que tenha ficado pendente.
 */
const JANELA_EFEITOS_ENTREGA_MS = 2 * 60_000;

/**
 * Lê e grava a OS sob a MESMA trava por OS dos writers de pagamento e da correção
 * de datas (advisory lock + `FOR UPDATE` + releitura): a decisão e o patch sempre
 * partem do estado atual — nunca de um snapshot lido antes de outra gravação.
 */
async function comOSTravadaV3<T>(sid: string, id: string, fn: (tx: Prisma.TransactionClient, row: LinhaOSTravadaV3) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await openOptionalAtomicStockTx(tx, sid);
      await recebimentoLoteAdvisoryLock(tx, chaveLockRecebimentoMistoV3(sid, id));
      if (!(await travarOS(tx, sid, id))) throw new Error("OS não encontrada.");
      const row = await tx.ordemServico.findFirst({ where: { id, storeId: sid }, select: { id: true, payload: true, valorTotal: true } });
      if (!row) throw new Error("OS não encontrada.");
      const payload = row.payload as unknown as OSPayloadFull | null;
      if (!payload || typeof payload !== "object") throw new Error("OS sem payload compatível.");
      return fn(tx, { id: row.id, payload, valorTotal: row.valorTotal === null ? null : Number(row.valorTotal) });
    },
    { maxWait: 5_000, timeout: 15_000 },
  );
}

export interface RegistrarEntregaInputV3 {
  /** Quem retirou o aparelho (cliente/portador). Default: nome do cliente. */
  recebidoPor?: string;
  observacao?: string;
  /** Assinatura digital de retirada (data URL PNG) — SPRINT_3E.2. */
  assinaturaRetirada?: string;
  /** Solicitação do operador; ator, loja e horário são sempre derivados no servidor. */
  semCobranca?: EntregaSemCobrancaSolicitacaoV3;
  /**
   * Data EFETIVA da entrega (quando o aparelho saiu de fato). Pode ser anterior
   * ao registro, nunca no futuro nem antes da entrada. Ausente = agora. NÃO
   * dispensa saldo, prontidão, autorização a prazo nem regra de entrega.
   */
  dataEntrega?: { iso: string; meta?: DataOperacionalMetaV3 | null };
}

type ResultadoEntregaV3 =
  | { jaEntregue: true; os: OrdemServico }
  | {
      jaEntregue: false;
      next: OSPayloadFull;
      from: ReturnType<typeof statusV3FromOS>;
      recebidoPor: string;
      projecaoFinanceira: ReturnType<typeof projetarEntregaFinanceiraV3>;
      autorizacaoSemCobranca: EntregaSemCobrancaV3 | null;
    };

export async function registrarEntregaV3(storeId: string, osId: string, input: RegistrarEntregaInputV3 = {}): Promise<OrdemServico> {
  return registrarEntregaInternaV3(storeId, osId, input, "operacoes");
}

/** A3 · D-CAIXA-2: entrada aceita do caixa — sem data retroativa e sem pedir dispensa de cobrança. */
export interface EntregarOSNoCaixaInputV3 {
  recebidoPor?: string;
  observacao?: string;
  assinaturaRetirada?: string;
}
export type EntregarOSNoCaixaResultV3 = { osId: string; entregue: true; entregueEm: string | null };

/**
 * A3 · D-CAIXA-2: o perfil Caixa registra a entrega pelo MESMO caminho oficial (mesma trava,
 * idempotência, guarda financeira refeita no servidor, garantia, estoque e evento), com gate
 * próprio `pdv.entregarOs`. Só OS tecnicamente liberada (Pronta/Recebida) e aprovada pela guarda
 * financeira oficial: o caixa não pede entrega sem cobrança nem data retroativa — uma dispensa
 * já autorizada por quem pode (gerente) continua valendo, porque é a guarda oficial que decide.
 * Resultado sem o payload da OS.
 */
export async function entregarOSNoCaixaV3(storeId: string, osId: string, input: EntregarOSNoCaixaInputV3 = {}): Promise<EntregarOSNoCaixaResultV3> {
  const os = await registrarEntregaInternaV3(
    storeId,
    osId,
    { recebidoPor: input?.recebidoPor, observacao: input?.observacao, assinaturaRetirada: input?.assinaturaRetirada },
    "caixa",
  );
  const entregueEm = (os as unknown as { entregueEm?: unknown }).entregueEm;
  return { osId: (osId ?? "").trim(), entregue: true, entregueEm: typeof entregueEm === "string" ? entregueEm : null };
}

export type AutorizarEntregaSemCobrancaResultV3 = { osId: string; autorizacao: EntregaSemCobrancaV3; jaAutorizada: boolean };

/**
 * A3 · D-CAIXA-2: o GERENTE pré-autoriza a entrega sem cobrança de UMA OS (Pronta/Recebida),
 * para o Caixa poder entregá-la depois. Prova = token de PIN de supervisor escopado a esta OS
 * desta loja (mesmo mecanismo do estorno de venda e da Edição completa), com o supervisor
 * revalidado na transação. Só vale para OS sem valor a cobrar: com cobrança, a guarda oficial
 * continua exigindo o pagamento (a dispensa não "perdoa" saldo). Não entrega a OS.
 */
export async function autorizarEntregaSemCobrancaV3(
  storeId: string,
  osId: string,
  solicitacao: EntregaSemCobrancaSolicitacaoV3,
): Promise<AutorizarEntregaSemCobrancaResultV3> {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  if (!id) throw new Error("OS não informada.");
  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para autorizar a entrega sem cobrança.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.entregarOs, "Sem permissão para autorizar entrega sem cobrança.");
  if (!guard.ok) throw new Error(guard.error);
  // SECURITY-CLOSURE-003: consumo CENTRAL do token (escopo exato, lojas do PIN global,
  // supervisor revalidado) — e, de novo, dentro da transação.
  const pin = await verifyScopedSupervisorAuthorization({
    session,
    storeId: sid,
    action: ACAO_ENTREGA_SEM_COBRANCA_V3,
    resource: recursoEntregaSemCobrancaV3(sid, id),
    // Ação nova sob o PIN global: só em loja LISTADA (revisão independente, B-1).
    exigirLojaListada: true,
  });
  if (!pin.ok) throw new Error("Autorização do gerente (PIN de supervisor) obrigatória para dispensar a cobrança.");
  const solicitante = operadorLabel(session);

  const resultado = await comOSTravadaV3(sid, id, async (tx, row) => {
    // SECURITY-004: revalidação central na transação (individual: vínculo/pertença/papel/versão; global: lista+política).
    const revalidado = await revalidarSupervisor(tx, pin.ref, { storeId: sid, action: ACAO_ENTREGA_SEM_COBRANCA_V3, strict: true, travarVinculo: true });
    if (!revalidado) throw new Error("Supervisor não está mais autorizado.");
    const supervisor = { id: pin.ref.supervisorId, name: revalidado.name };
    const payload = row.payload;
    const from = statusV3FromOS(payload);
    if (from !== "pronta" && from !== "recebida") throw new Error("A dispensa só pode ser autorizada para OS Pronta ou Recebida, antes da entrega.");

    const now = nowIso();
    const supervisorNome = supervisor.name.trim() || supervisor.id;
    const autorizacao: EntregaSemCobrancaV3 = {
      ...criarAutorizacaoEntregaSemCobrancaV3({ solicitacao, storeId: sid, autorizadoPorId: supervisor.id, autorizadoPorNome: supervisorNome, autorizadoEm: now }),
      origem: ORIGEM_PRE_AUTORIZACAO_SUPERVISOR_V3,
      supervisorId: supervisor.id,
      ...camposSupervisorRef(pin.ref),
      solicitadoPorId: session.user.id,
      solicitadoPorNome: solicitante,
    };
    const atual = payload.entregaSemCobrancaV3 as Partial<EntregaSemCobrancaV3> | undefined;
    if (atual && typeof atual === "object" && atual.status === "ativo") {
      // Repetição da MESMA autorização é idempotente; outra dispensa ativa não é sobrescrita.
      if (dispensaPreAutorizadaPorSupervisorV3(atual, sid) && atual.categoria === autorizacao.categoria && atual.motivo === autorizacao.motivo) {
        return { autorizacao: atual as EntregaSemCobrancaV3, jaAutorizada: true };
      }
      throw new Error("Esta OS já tem uma dispensa de cobrança ativa.");
    }

    // A dispensa só é gravada se a guarda OFICIAL, com ela, liberaria a entrega sem cobrança.
    let titulo: (NonNullable<Awaited<ReturnType<typeof prisma.contaReceberTitulo.findUnique>>> & { storeId: string }) | null = null;
    let falhaLeituraTitulo = false;
    try {
      const tituloLido = await tx.contaReceberTitulo.findUnique({ where: { storeId_localKey: { storeId: sid, localKey: localKeyContaReceberOSV3(sid, id) } } });
      titulo = tituloLido ? registroFinanceiroDaEmpresa(tituloLido, sid) : null;
    } catch {
      falhaLeituraTitulo = true;
    }
    const projecao = projetarEntregaFinanceiraV3({
      storeId: sid,
      osId: id,
      payload: { ...payload, entregaSemCobrancaV3: autorizacao },
      prismaValorTotal: Number(row.valorTotal ?? 0),
      titulo,
      falhaLeituraTitulo,
    });
    if (projecao.decisao !== "ALLOW_AUTHORIZED_NO_CHARGE") {
      throw new Error(
        projecao.decisao === "BLOCK_PENDING_BALANCE" || projecao.decisao === "ALLOW_PAID" || projecao.decisao === "ALLOW_AUTHORIZED_CREDIT"
          ? "Esta OS tem valor a cobrar: a dispensa de cobrança não se aplica. Receba o valor ou revise o orçamento."
          : mensagemBloqueioEntregaFinanceiraV3(projecao.decisao),
      );
    }

    const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
    const evento = makeEvento("observacao", solicitante, `Entrega sem cobrança pré-autorizada por ${supervisorNome} (${autorizacao.categoria}): ${autorizacao.motivo}`, {
      evento: "entrega_sem_cobranca_pre_autorizada",
      categoria: autorizacao.categoria,
      motivo: autorizacao.motivo,
      supervisorId: supervisor.id,
      solicitadoPorId: session.user.id,
      autorizadoEm: now,
    });
    const next = { ...payload, entregaSemCobrancaV3: autorizacao, timeline: [...timeline, evento], atualizadoEm: now } as OSPayloadFull;
    await tx.ordemServico.update({ where: { id: row.id }, data: { payload: next as unknown as Prisma.InputJsonValue } });
    return { autorizacao, jaAutorizada: false };
  });
  if (!resultado.jaAutorizada) {
    revalidatePath("/dashboard/operacoes-v3");
    revalidatePath("/dashboard/operacoes-v4-preview");
  }
  return { osId: id, ...resultado };
}

export type RevogarEntregaSemCobrancaResultV3 = { osId: string; autorizacao: EntregaSemCobrancaV3; jaRevogada: boolean };

/**
 * SECURITY-CLOSURE-003 · revogação da dispensa de cobrança AINDA NÃO USADA.
 *
 * - Sob a MESMA trava por OS da entrega (`comOSTravadaV3`): ou a entrega vence e a revogação é
 *   recusada (a dispensa já foi usada — nada retroativo), ou a revogação vence e a entrega relê a
 *   dispensa `revogado`, que a guarda oficial não aceita (`status === "ativo"`).
 * - Nunca apaga: a dispensa fica gravada com `status: "revogado"` + quem/quando/motivo, e uma cópia
 *   vai para `entregaSemCobrancaHistoricoV3` (uma nova autorização posterior não a sobrescreve).
 * - Revogar só RESTRINGE (a OS volta a exigir cobrança): gate de quem autoriza/entrega pela
 *   Operações (`operacoes.entregarOs`), motivo obrigatório, sem PIN.
 */
export async function revogarEntregaSemCobrancaV3(storeId: string, osId: string, input: { motivo: string }): Promise<RevogarEntregaSemCobrancaResultV3> {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  if (!id) throw new Error("OS não informada.");
  const motivo = (input?.motivo ?? "").trim();
  if (motivo.length < 3) throw new Error("Informe o motivo da revogação.");
  if (motivo.length > 500) throw new Error("Motivo da revogação muito longo.");
  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para revogar a dispensa de cobrança.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.entregarOs, "Sem permissão para revogar a dispensa de cobrança.");
  if (!guard.ok) throw new Error(guard.error);
  const revogadoPorId = session.user.id;
  const revogadoPorNome = operadorLabel(session);

  const resultado = await comOSTravadaV3(sid, id, async (tx, row) => {
    const payload = row.payload;
    const atual = payload.entregaSemCobrancaV3 as (Partial<EntregaSemCobrancaV3> & Record<string, unknown>) | undefined;
    if (!atual || typeof atual !== "object" || Array.isArray(atual) || atual.storeId !== sid) {
      throw new Error("Esta OS não tem dispensa de cobrança.");
    }
    if (atual.status === "revogado") return { autorizacao: atual as EntregaSemCobrancaV3, jaRevogada: true };
    if (atual.status !== "ativo") throw new Error("Esta OS não tem dispensa de cobrança ativa.");
    // Já USADA (entrega gravou o snapshot financeiro nela) ou OS entregue: é registro do fato.
    if (statusV3FromOS(payload) === "entregue" || atual.snapshotFinanceiro) {
      throw new Error("A OS já foi entregue com esta dispensa: ela não pode ser revogada retroativamente. Use a correção financeira auditada.");
    }

    const now = nowIso();
    const revogada = { ...atual, status: "revogado", revogadoPorId, revogadoPorNome, revogadoEm: now, motivoRevogacao: motivo } as EntregaSemCobrancaV3;
    const historico = Array.isArray(payload.entregaSemCobrancaHistoricoV3) ? (payload.entregaSemCobrancaHistoricoV3 as unknown[]) : [];
    const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
    const evento = makeEvento("observacao", revogadoPorNome, `Dispensa de cobrança revogada: ${motivo}`, {
      evento: "entrega_sem_cobranca_revogada",
      categoria: atual.categoria,
      motivoOriginal: atual.motivo,
      autorizadoPorId: atual.autorizadoPorId,
      autorizadoEm: atual.autorizadoEm,
      revogadoPorId,
      revogadoEm: now,
      motivoRevogacao: motivo,
    });
    const next = {
      ...payload,
      entregaSemCobrancaV3: revogada,
      entregaSemCobrancaHistoricoV3: [...historico, revogada],
      timeline: [...timeline, evento],
      atualizadoEm: now,
    } as OSPayloadFull;
    await tx.ordemServico.update({ where: { id: row.id }, data: { payload: next as unknown as Prisma.InputJsonValue } });
    return { autorizacao: revogada, jaRevogada: false };
  });
  if (!resultado.jaRevogada) {
    revalidatePath("/dashboard/operacoes-v3");
    revalidatePath("/dashboard/operacoes-v4-preview");
  }
  return { osId: id, ...resultado };
}

async function registrarEntregaInternaV3(storeId: string, osId: string, input: RegistrarEntregaInputV3, perfil: "operacoes" | "caixa"): Promise<OrdemServico> {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  if (!id) throw new Error("OS não informada.");

  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para registrar a entrega.");
  const guard =
    perfil === "caixa"
      ? await requireEnterpriseWith(sid, (p) => p.pdv.entregarOs, "Seu perfil não pode entregar OS no caixa.")
      : await requireEnterpriseWith(sid, (p) => p.operacoes.entregarOs, "Sem permissão para entregar esta OS.");
  if (!guard.ok) throw new Error(guard.error);
  if (perfil === "caixa" && (input.semCobranca || input.dataEntrega)) {
    throw new Error("No caixa a entrega é registrada agora e só com a cobrança em dia. Peça ao gerente para autorizar exceções.");
  }

  const operador = operadorLabel(session);
  const recebidoPorInformado = (input.recebidoPor ?? "").trim();
  const observacao = (input.observacao ?? "").trim() || undefined;
  // Formato da data efetiva validado antes de qualquer efeito; a regra que
  // depende da entrada é revalidada sob a trava, contra o estado atual.
  const dataValidada = input.dataEntrega
    ? validarEntradaDataV3(input.dataEntrega.iso, input.dataEntrega.meta, ROTULO_DATA_ENTREGA_V3)
    : null;
  if (dataValidada && !dataValidada.ok) throw new Error(dataValidada.mensagem);

  // Decisão + gravação sob a MESMA trava por OS dos writers de pagamento: duas
  // confirmações concorrentes não passam ambas por "pronta" — a segunda relê a
  // OS já entregue e cai na idempotência abaixo.
  const resultado = await comOSTravadaV3(sid, id, async (tx, row) => {
    const payload = row.payload;
    const from = statusV3FromOS(payload);
    // Idempotência (SPRINT_3D.2): entrega já registrada → NO-OP. Não re-executa
    // entrega/garantia/estoque/evento; devolve o estado atual. Isso torna seguro o
    // caminho unificado (Kanban/Command Bar/PDV/PosVenda) contra duplo-clique e
    // chamadas concorrentes de superfícies diferentes — efeitos rodam UMA vez.
    if (from === "entregue") {
      // Outra data efetiva para uma entrega já registrada não vira sucesso
      // silencioso: ajustar a data é a correção auditada ("Corrigir datas").
      if (dataValidada?.ok) {
        const gravada = lerDatasOSV3(payload).entrega;
        const pedidaMs = Date.parse(dataValidada.data.iso);
        const gravadaMs = gravada ? Date.parse(gravada.iso) : NaN;
        // A vencedora concorrente que limitou o pedido ao relógio grava a entrega
        // no próprio instante do registro; só nesse caso, e com registro recente,
        // o mesmo pedido "à frente" (dentro da folga) é a mesma entrega.
        const registro = (payload.entregaV3 ?? {}) as { registradoEm?: unknown };
        const registradoMs = Date.parse(typeof registro.registradoEm === "string" ? registro.registradoEm : "");
        const limitadaNoRegistroRecente =
          Number.isFinite(registradoMs) && gravadaMs === registradoMs && Date.now() - registradoMs < JANELA_EFEITOS_ENTREGA_MS;
        const mesma =
          !!gravada &&
          gravada.precisao === dataValidada.data.precisao &&
          (gravada.precisao === "dia"
            ? gravada.dia === dataValidada.data.dia
            : pedidaMs === gravadaMs ||
              (limitadaNoRegistroRecente && pedidaMs > gravadaMs && pedidaMs - gravadaMs <= TOLERANCIA_RELOGIO_MS_V3));
        if (!mesma) {
          throw new Error(`Esta OS já foi entregue${gravada ? ` em ${formatarDataOperacionalV3(gravada)}` : ""}. Para ajustar a data, use "Corrigir datas".`);
        }
      }
      return { entregou: false as const, payload };
    }
    // Orçamento recusado: o aparelho volta sem conserto, então não passa por "Pronta". Só pela
    // Operações e com o motivo escrito; a guarda financeira abaixo decide como em toda entrega.
    const orcamentoRecusado = orcamentoRealV3(payload as unknown as OrdemServico)?.status === "recusado";
    const devolucaoSemConserto = orcamentoRecusado && perfil !== "caixa" && !!input.semCobranca && from !== "cancelada";
    if (from !== "pronta" && from !== "recebida" && !devolucaoSemConserto) {
      throw new Error("A OS precisa estar Pronta ou Recebida para registrar a entrega.");
    }

    const recebidoPor = recebidoPorInformado || (payload as unknown as OrdemServico).cliente?.nome || "Cliente";
    // `now` = momento REAL do registro (auditoria, eventos, assinatura). A data
    // efetiva da entrega pode ser anterior; é validada antes de qualquer efeito.
    const now = nowIso();
    let entregueEm = now;
    let entregueEmMeta: DataOperacionalMetaV3 | null = null;
    let entregaRetroativa = false;
    const agoraEntrega = new Date(now);
    const entradaOS = lerDatasOSV3(payload).entrada;
    if (dataValidada?.ok) {
      const erros = validarDataEntregaV3({ entrega: dataValidada.data, entrada: entradaOS }, agoraEntrega);
      if (erros.length > 0) throw new Error(erros[0]!.mensagem);
      // Dentro da folga do relógio, a entrega é gravada no "agora" do servidor.
      const gravada = limitarFatoAoAgoraV3({ iso: dataValidada.data.iso, meta: dataValidada.meta }, agoraEntrega);
      entregueEm = gravada.iso;
      entregueEmMeta = gravada.meta;
      entregaRetroativa = dataRetroativaV3(dataValidada.data, agoraEntrega);
    } else {
      // Sem data informada a entrega é AGORA — que também nunca fica antes da entrada.
      const erros = validarDataEntregaV3({ entrega: { iso: now, precisao: "data_hora", dia: diaNaLojaV3(now) }, entrada: entradaOS }, agoraEntrega);
      if (erros.length > 0) throw new Error(erros[0]!.mensagem);
    }

    // P0: a decisão financeira é refeita no servidor imediatamente antes do
    // primeiro efeito de entrega. Ator, loja e horário nunca vêm do navegador.
    const autorizacaoSolicitada = input.semCobranca
      ? criarAutorizacaoEntregaSemCobrancaV3({
          solicitacao: input.semCobranca,
          storeId: sid,
          autorizadoPorId: session.user.id,
          autorizadoPorNome: operador,
          autorizadoEm: now,
        })
      : null;
    const payloadParaGuard: OSPayloadFull = autorizacaoSolicitada
      ? { ...payload, entregaSemCobrancaV3: autorizacaoSolicitada }
      : payload;

    // O Financeiro também altera títulos sem a trava da OS. No Caixa, trave a linha do título
    // antes de ler para decidir sobre o saldo vigente, na ordem OS → título.
    let titulo: (NonNullable<Awaited<ReturnType<typeof prisma.contaReceberTitulo.findUnique>>> & { storeId: string }) | null = null;
    let falhaLeituraTitulo = false;
    try {
      const localKey = localKeyContaReceberOSV3(sid, id);
      if (perfil === "caixa") await travarTitulo(tx, sid, localKey);
      const tituloLido = await tx.contaReceberTitulo.findUnique({
        where: { storeId_localKey: { storeId: sid, localKey } },
      });
      titulo = tituloLido ? registroFinanceiroDaEmpresa(tituloLido, sid) : null;
    } catch {
      falhaLeituraTitulo = true;
    }

    const projecaoFinanceira = projetarEntregaFinanceiraV3({
      storeId: sid,
      osId: id,
      payload: payloadParaGuard,
      prismaValorTotal: Number(row.valorTotal ?? 0),
      titulo,
      falhaLeituraTitulo,
    });
    if (!autorizadaParaEntregaFinanceiraV3(projecaoFinanceira.decisao)) {
      throw new Error(mensagemBloqueioEntregaFinanceiraV3(projecaoFinanceira.decisao));
    }
    // A3 · D-CAIXA-2: no caixa, "sem cobrança" só com a dispensa PRÉ-autorizada pelo gerente
    // (supervisor por PIN, gravada antes da entrega). Nenhuma outra origem de dispensa serve.
    if (
      perfil === "caixa" &&
      projecaoFinanceira.decisao === "ALLOW_AUTHORIZED_NO_CHARGE" &&
      !dispensaPreAutorizadaPorSupervisorV3(payload.entregaSemCobrancaV3, sid)
    ) {
      throw new Error("Entrega sem cobrança no caixa só com a dispensa autorizada pelo gerente.");
    }
    // O supervisor da dispensa pré-autorizada é revalidado AGORA (papel canônico): a gravação no
    // payload não é a prova sozinha — quem perdeu o papel não sustenta mais a dispensa no caixa.
    if (perfil === "caixa" && projecaoFinanceira.decisao === "ALLOW_AUTHORIZED_NO_CHARGE") {
      // SECURITY-004: supervisor da dispensa revalidado AGORA pelo tipo gravado — individual (vínculo,
      // pertença, papel; rotação de PIN não revoga) ou PIN global (só loja listada + política da loja).
      const refDispensa = supervisorRefDaDispensaV3(payload.entregaSemCobrancaV3);
      // Motivo próprio (contrato da 003): dispensa do PIN global em loja que não o aceita.
      if (refDispensa?.kind === "legacy_global" && !(await legacyGlobalPinAllowedForStore(tx, sid, { strict: true }))) {
        throw new Error("A dispensa de cobrança desta OS não pode ser usada nesta loja. Peça ao gerente para entregar pela Operações.");
      }
      const ativo = refDispensa ? await revalidarSupervisor(tx, refDispensa, { storeId: sid, action: ACAO_ENTREGA_SEM_COBRANCA_V3, strict: true, travarVinculo: true }) : null;
      if (!ativo) throw new Error("A dispensa de cobrança desta OS não tem mais um gerente autorizado nesta loja. Peça nova autorização ou entregue pela Operações.");
    }
    // OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004 · AUTHORIZED_CREDIT_DELIVERY=APPROVED (Founder):
    // o Caixa ENTREGA OS cujo saldo JÁ foi formalizado a prazo por quem pode conceder crédito
    // (`lancarOSAPrazoV3` / recebimento misto: `operacoes.editarOs && gerarCobranca` — o perfil
    // Caixa não tem). Nada aqui concede, amplia ou dispensa crédito: a decisão é a da guarda
    // oficial recalculada AGORA, sob a trava da OS (autorização `pendente`, título da própria OS,
    // valor ≥ saldo atual e ≤ título, marcador `a_prazo_autorizado` gravado pelo servidor no
    // ledger). Estorno/baixa concorrente que invalide a formalização cai em BLOCK_PENDING_BALANCE.
    // O caixa não envia `semCobranca` nem `dataEntrega` (recusado acima) e não toca em `aPrazoV3`.
    const entregaAPrazo =
      projecaoFinanceira.decisao === "ALLOW_AUTHORIZED_CREDIT" && payload.aPrazoV3 && typeof payload.aPrazoV3 === "object"
        ? (() => {
            const a = payload.aPrazoV3 as Record<string, unknown>;
            return {
              saldo: projecaoFinanceira.saldo,
              valorAutorizado: a.valor,
              vencimento: a.vencimento,
              autorizadoPor: a.autorizadoPor,
              autorizadoEm: a.autorizadoEm,
              tituloLocalKey: a.tituloLocalKey,
            };
          })()
        : null;

    // Revisão B-5: uma dispensa ATIVA substituída pela dispensa pedida nesta entrega (Operações) vai
    // para o histórico — quem pré-autorizou, quando e por quê não somem do registro.
    const dispensaAnterior = payload.entregaSemCobrancaV3 as (EntregaSemCobrancaV3 & Record<string, unknown>) | undefined;
    const historicoSubstituida =
      autorizacaoSolicitada && dispensaAnterior && typeof dispensaAnterior === "object" && dispensaAnterior.status === "ativo"
        ? [
            ...(Array.isArray(payload.entregaSemCobrancaHistoricoV3) ? (payload.entregaSemCobrancaHistoricoV3 as unknown[]) : []),
            { ...dispensaAnterior, substituidaEm: now, substituidaPorId: session.user.id },
          ]
        : null;
    // BE-06: atendimento de retorno só sai grátis com parecer técnico na origem — "garantia"
    // exige "Garantia procedente"; cortesia/sem valor exigem ao menos a análise concluída.
    // Vale para a autorização EFETIVA (pedida agora OU já presente no payload), mas SÓ quando a
    // entrega sai de fato sem cobrança — autorização antiga numa OS depois cobrada e paga não
    // bloqueia (revisão final C6, P2-2).
    const vinculoRetorno = (payload as { vinculoRetornoV3?: { osOrigemId?: unknown; retornoId?: unknown } }).vinculoRetornoV3;
    const autorizacaoEfetiva = autorizacaoSolicitada ?? (payload as { entregaSemCobrancaV3?: { categoria?: unknown } }).entregaSemCobrancaV3 ?? null;
    if (autorizacaoEfetiva && vinculoRetorno && projecaoFinanceira.decisao === "ALLOW_AUTHORIZED_NO_CHARGE") {
      const osOrigemId = typeof vinculoRetorno.osOrigemId === "string" ? vinculoRetorno.osOrigemId : "";
      const origem = osOrigemId ? await tx.ordemServico.findFirst({ where: { id: osOrigemId, storeId: sid }, select: { payload: true } }) : null;
      const retornoId = String(vinculoRetorno.retornoId ?? "");
      const bloqueio = motivoBloqueioGarantiaRetornoV3((origem?.payload ?? null) as OrdemServico | null, retornoId, String(autorizacaoEfetiva.categoria ?? ""));
      if (bloqueio) throw new Error(bloqueio);
      // C6 (P2-5): um parecer de retorno libera UMA entrega sem cobrança. Serializado pela chave do
      // retorno; não escreve na OS de origem (sem nova ordem de travas).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`retorno-sem-cobranca:${sid}:${retornoId}`}))`;
      const irmas = await tx.ordemServico.findMany({
        where: { storeId: sid, id: { not: id }, payload: { path: ["vinculoRetornoV3", "retornoId"], equals: retornoId } },
        select: { numero: true, payload: true },
      });
      const usada = irmas.find((o) => {
        const p = (o.payload ?? {}) as { operacaoStatusV3?: unknown; entregaSemCobrancaV3?: { snapshotFinanceiro?: { decisao?: unknown } } };
        return p.operacaoStatusV3 === "entregue" && p.entregaSemCobrancaV3?.snapshotFinanceiro?.decisao === "ALLOW_AUTHORIZED_NO_CHARGE";
      });
      if (usada) throw new Error(`Este retorno já teve um atendimento entregue sem cobrança (${usada.numero || "outra OS"}). Cobre este atendimento ou abra um novo retorno.`);
    }

    const autorizacaoSemCobranca =
      projecaoFinanceira.decisao === "ALLOW_AUTHORIZED_NO_CHARGE"
        ? ({
            ...((autorizacaoSolicitada ?? payload.entregaSemCobrancaV3) as EntregaSemCobrancaV3),
            snapshotFinanceiro: {
              totalEsperado: projecaoFinanceira.totalEsperado,
              origensTotal: projecaoFinanceira.origensTotal,
              tituloEncontrado: projecaoFinanceira.tituloEncontrado,
              tituloLocalKey: titulo?.localKey ?? undefined,
              valorTitulo: projecaoFinanceira.valorTitulo,
              totalRecebido: projecaoFinanceira.totalRecebido,
              saldo: projecaoFinanceira.saldo,
              decisao: "ALLOW_AUTHORIZED_NO_CHARGE",
            },
          } satisfies EntregaSemCobrancaV3)
        : null;

    // Assinatura de retirada (opcional) — validada e embarcada no entregaV3.
    const assinaturaInput = (input.assinaturaRetirada ?? "").trim();
    const assinaturaRetirada = assinaturaInput && validarAssinaturaV3(assinaturaInput).ok ? assinaturaInput : undefined;

    const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
    const eventos: EventoTimeline[] = [];
    // Passagem implícita por RECEBIDA quando a entrega parte de PRONTA (auditável).
    if (from === "pronta") {
      eventos.push(makeEvento("mudanca_status", operador, 'Status alterado para "Recebida".', { de: "pronta", para: "recebida", engine: "operacoes-v3", origem: "entrega" }));
    }
    if (autorizacaoSemCobranca) {
      eventos.push(
        makeEvento("observacao", operador, `Entrega sem cobrança autorizada (${autorizacaoSemCobranca.categoria}): ${autorizacaoSemCobranca.motivo}`, {
          evento: "entrega_sem_cobranca_autorizada",
          categoria: autorizacaoSemCobranca.categoria,
          motivo: autorizacaoSemCobranca.motivo,
          autorizadoPorId: autorizacaoSemCobranca.autorizadoPorId,
          autorizadoEm: autorizacaoSemCobranca.autorizadoEm,
          entregaSemCobranca: true,
        }),
      );
    }
    eventos.push(
      makeEvento("entrega_cliente", operador, `Equipamento entregue a ${recebidoPor}.${observacao ? " Obs.: " + observacao : ""}`, {
        de: from === "pronta" ? "recebida" : from,
        para: "entregue",
        recebidoPor,
        observacao,
        decisaoFinanceira: projecaoFinanceira.decisao,
        entregaSemCobranca: !!autorizacaoSemCobranca,
        // SECURITY-004: canal da entrega e, com crédito, o snapshot da formalização usada (auditoria).
        canalEntrega: perfil,
        ...(entregaAPrazo ? { entregaAPrazo } : {}),
        // Data efetiva em campo próprio; o evento continua com o horário real do registro.
        ...(input.dataEntrega ? { entregueEm } : {}),
        ...(entregaRetroativa ? { entregaRetroativa: true } : {}),
        ...(entregueEmMeta ? { precisao: entregueEmMeta.precisao } : {}),
      }),
    );
    if (assinaturaRetirada) {
      eventos.push(makeEvento("observacao", operador, "Assinatura de retirada capturada.", { evento: "assinatura_retirada_capturada" }));
    }

    const valorZerado = orcamentoRecusado && !!autorizacaoSemCobranca;
    const prevEntrega =
      payload.entregaV3 && typeof payload.entregaV3 === "object" ? (payload.entregaV3 as Record<string, unknown>) : {};
    let next: OSPayloadFull = {
      ...payload,
      operacaoStatusV3: "entregue",
      operacaoStatus: projetarStatusV2("entregue"),
      status: projetarStatusV2("entregue"),
      entregueEm,
      retirada: { confirmado: true, retiradoPor: recebidoPor, retiradoEm: entregueEm, observacao },
      entregaV3: {
        ...prevEntrega,
        entregueEm,
        ...(entregueEmMeta ? { entregueEmMeta } : {}),
        // Momento real do registro (servidor) — nunca a data efetiva escolhida.
        registradoEm: now,
        entreguePor: operador,
        recebidoPor,
        observacao,
        // A captura da assinatura é um fato de AGORA (nunca retrodatada).
        ...(assinaturaRetirada ? { assinaturaRetirada: { dataUrl: assinaturaRetirada, criadoEm: now, por: recebidoPor } } : {}),
      },
      ...(autorizacaoSemCobranca ? { entregaSemCobrancaV3: autorizacaoSemCobranca } : {}),
      // O preço recusado continua no orçamento; a O.S. entregue sem cobrar não soma como venda.
      ...(valorZerado && Object.prototype.hasOwnProperty.call(payload, "valorTotal") ? { valorTotal: 0 } : {}),
      ...(autorizacaoSemCobranca && historicoSubstituida ? { entregaSemCobrancaHistoricoV3: historicoSubstituida } : {}),
      timeline: [...timeline, ...eventos],
      atualizadoEm: now,
    } as OSPayloadFull;

    // Emissão v1 e entrega são um único UPDATE sob a trava; retry não reemite.
    next = adicionarVersaoTermoGarantiaV3(comPadroesGarantiaServicosV3(next), {
      tipo: "original", agora: now, operadorId: session.user.id, operador,
      motivo: "Entrega confirmada", origem: "registrarEntregaV3", empresa: await lerEmpresaTermoGarantiaV3(tx, sid),
    }) as OSPayloadFull;
    await tx.ordemServico.update({
      where: { id },
      data: {
        status: operacaoStatusToPrismaStatus(projetarStatusV2("entregue")),
        ...(valorZerado ? { valorTotal: 0 } : {}),
        payload: next as unknown as Prisma.InputJsonValue,
      },
    });
    let protectedStock: { status: string; itens: number } | undefined;
    if (atomicFixtureConfigured()) {
      const result = await consumeEstoqueFromOSTx(tx, { storeId: sid, osId: id, operador });
      if (!result.ok) throw new Error(result.error);
      const current = await tx.ordemServico.findUniqueOrThrow({ where: { id }, select: { payload: true } });
      next = current.payload as unknown as OSPayloadFull;
      protectedStock = { status: result.status, itens: result.movimentos.length };
    }
    // Omni Loyalty (C8): enfileira acúmulo da OS na entrega somente se quitada integralmente (deduped por os:{id}).
    const loyaltyOs = await syncOsLoyaltyAccrualInTx(tx, {
      storeId: sid,
      osId: id,
      osPayload: next,
      titulo,
      actorUserId: session.user.id,
      now: agoraEntrega,
    });
    return {
      entregou: true as const,
      next,
      from,
      recebidoPor,
      projecaoFinanceira,
      autorizacaoSemCobranca,
      protectedStock,
      loyaltyEnqueued: loyaltyOs.enqueued,
    };
  });

  if (!resultado.entregou) {
    // Retentativa de uma entrega já registrada: fecha o retorno vinculado que tenha
    // ficado pendente. Se a entrega acabou de ser efetivada por OUTRA chamada
    // (concorrente), quem a efetivou já dispara esse efeito — não repetir aqui.
    const entregaGravada = (resultado.payload.entregaV3 ?? {}) as { registradoEm?: unknown };
    const registradoMs = Date.parse(typeof entregaGravada.registradoEm === "string" ? entregaGravada.registradoEm : "");
    const efetivadaAgoraPorOutra = Number.isFinite(registradoMs) && Date.now() - registradoMs < JANELA_EFEITOS_ENTREGA_MS;
    if (!efetivadaAgoraPorOutra) {
      await finalizarRetornoPorEntregaVinculadaV3({
        storeId: sid,
        osFilha: { ...(resultado.payload as unknown as OrdemServico), id },
        operador,
      });
    }
    return redigirOSDoResultadoV3(resultado.payload as unknown as OrdemServico, await podeVerCustosV3(storeId));
  }
  // Só quem efetivou a entrega (vencedor sob a trava) dispara os efeitos.
  const { next, from, recebidoPor, projecaoFinanceira, autorizacaoSemCobranca } = resultado;

  // SPRINT_3D.1 — baixa REAL de estoque ao entregar, via adapter oficial
  // (`consumeEstoqueFromOS`). Idempotente (não baixa a mesma OS duas vezes) e
  // best-effort: uma falha NÃO desfaz a entrega — vira `estoque_sync_erro` na
  // timeline. Passa o payload pós-entrega (com id/storeId garantidos) para o
  // adapter resolver as peças do orçamento/`payload.pecas`.
  const estoque = resultado.protectedStock ?? await consumirEstoqueOSV3({
    storeId: sid,
    osId: id,
    osPayload: { ...(next as unknown as OrdemServico), id, storeId: sid },
    operador,
  });

  // Espinha de eventos (3C.0): entrega formal do equipamento. Este é o ÚNICO
  // caminho canônico de "entregue" (SPRINT_3D.2) — a máquina de status delega a
  // transição "entregue" para cá, então `os_entregue` é emitido uma única vez.
  emitirEventoOperacaoV3({
    tipo: "os_entregue",
    os: next as unknown as OrdemServico,
    storeId: sid,
    origem: "entrega",
    metadata: {
      de: from,
      recebidoPor,
      viaEntregaFormal: true,
      decisaoFinanceira: projecaoFinanceira.decisao,
      entregaSemCobranca: !!autorizacaoSemCobranca,
      estoque: estoque.status,
      estoqueItens: estoque.itens,
    },
  });

  revalidatePath("/dashboard/operacoes-v3");
  revalidatePath("/dashboard/operacoes-v4-preview");

  await finalizarRetornoPorEntregaVinculadaV3({
    storeId: sid,
    osFilha: { ...(next as unknown as OrdemServico), id, storeId: sid },
    operador,
  });

  if (resultado.loyaltyEnqueued) {
    await triggerLoyaltyQueueBestEffort(sid, { workerTag: "os-entrega" });
  }

  return redigirOSDoResultadoV3(next as unknown as OrdemServico, await podeVerCustosV3(storeId));
}

/**
 * SPRINT_3E.2 — captura/atualiza a assinatura de retirada APÓS a entrega já
 * registrada (caso não tenha sido assinada no momento). Só atualiza `entregaV3`
 * + timeline; não muda status/estoque.
 */
export async function salvarAssinaturaRetiradaV3(storeId: string, osId: string, dataUrl: string, por?: string): Promise<OrdemServico> {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  if (!id) throw new Error("OS não informada.");

  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para registrar a assinatura.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.entregarOs, "Sem permissão para registrar a assinatura de retirada.");
  if (!guard.ok) throw new Error(guard.error);

  const veredito = validarAssinaturaV3(dataUrl ?? "");
  if (!veredito.ok) throw new Error(veredito.motivo ?? "Assinatura inválida.");
  const operador = operadorLabel(session);

  // Leitura, decisão e gravação sob a MESMA trava por OS da entrega, da correção de
  // datas e dos writers de pagamento: o patch parte do estado mais recente — nunca
  // regrava um snapshot antigo por cima de uma correção concorrente.
  const next = await comOSTravadaV3(sid, id, async (tx, row) => {
    const payload = row.payload;
    if (statusV3FromOS(payload) !== "entregue") {
      throw new Error("A assinatura de retirada só pode ser registrada após a entrega.");
    }
    const now = nowIso();
    const entregaV3 = (payload.entregaV3 && typeof payload.entregaV3 === "object" ? payload.entregaV3 : {}) as Record<string, unknown>;
    const recebidoPor =
      (por ?? "").trim() || (typeof entregaV3.recebidoPor === "string" ? entregaV3.recebidoPor : "") || (payload as unknown as OrdemServico).cliente?.nome || "Cliente";
    const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
    const proximo: OSPayloadFull = {
      ...payload,
      entregaV3: { ...entregaV3, assinaturaRetirada: { dataUrl: dataUrl.trim(), criadoEm: now, por: recebidoPor } },
      timeline: [...timeline, makeEvento("observacao", operador, "Assinatura de retirada capturada.", { evento: "assinatura_retirada_capturada" })],
      atualizadoEm: now,
    } as OSPayloadFull;
    await tx.ordemServico.update({ where: { id }, data: { payload: proximo as unknown as Prisma.InputJsonValue } });
    return proximo;
  });
  revalidatePath("/dashboard/operacoes-v3");
  revalidatePath("/dashboard/operacoes-v4-preview");

  return redigirOSDoResultadoV3(next as unknown as OrdemServico, await podeVerCustosV3(storeId));
}

function fotoSaidaId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? `foto_${crypto.randomUUID()}` : `foto_${Date.now()}`;
}

export interface AdicionarFotoSaidaInputV3 {
  categoria?: CategoriaFotoSaidaV3;
  nome?: string;
  dataUrl: string;
}

/** Persiste foto de saída em `entregaV3.fotosSaida` (mesmo downscale/limites da prova de entrada). */
export async function adicionarFotoSaidaV3(
  storeId: string,
  osId: string,
  input: AdicionarFotoSaidaInputV3,
): Promise<OrdemServico> {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  if (!id) throw new Error("OS não informada.");

  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para registrar a foto de saída.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.editarOs, "Sem permissão para editar esta OS.");
  if (!guard.ok) throw new Error(guard.error);

  const categoria: CategoriaFotoSaidaV3 =
    input?.categoria === "acessorio" || input?.categoria === "outro" || input?.categoria === "reparado"
      ? input.categoria
      : "reparado";
  const operador = operadorLabel(session);

  // Mesma trava por OS da entrega/correção: limite de fotos e patch sobre o estado atual.
  const next = await comOSTravadaV3(sid, id, async (tx, row) => {
    const payload = row.payload;
    if (statusV3FromOS(payload) === "cancelada") {
      throw new Error("Não é possível adicionar foto de saída em OS cancelada.");
    }
    const atuais = lerFotosSaidaV3(payload as unknown as OrdemServico);
    const veredito = validarFotoEntradaV3(input?.dataUrl ?? "", atuais.length);
    if (!veredito.ok) throw new Error(veredito.motivo ?? "Foto inválida.");
    const now = nowIso();
    const foto: FotoSaidaV3 = {
      id: fotoSaidaId(),
      categoria,
      nome: (input?.nome ?? "").trim() || undefined,
      dataUrl: input.dataUrl.trim(),
      tamanho: bytesDeDataUrlV3(input.dataUrl),
      criadoEm: now,
    };
    const entregaV3 = payload.entregaV3 && typeof payload.entregaV3 === "object" ? (payload.entregaV3 as Record<string, unknown>) : {};
    const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
    const proximo: OSPayloadFull = {
      ...payload,
      entregaV3: { ...entregaV3, fotosSaida: [...atuais, foto] },
      timeline: [...timeline, makeEvento("anexo_adicionado", operador, `Foto de saída adicionada (${categoria}).`, { evento: "foto_saida_adicionada", categoria, fotoId: foto.id })],
      atualizadoEm: now,
    } as OSPayloadFull;
    await tx.ordemServico.update({ where: { id }, data: { payload: proximo as unknown as Prisma.InputJsonValue } });
    return proximo;
  });
  revalidatePath("/dashboard/operacoes-v3");
  revalidatePath("/dashboard/operacoes-v4-preview");

  return redigirOSDoResultadoV3(next as unknown as OrdemServico, await podeVerCustosV3(storeId));
}

export async function removerFotoSaidaV3(storeId: string, osId: string, fotoId: string): Promise<OrdemServico> {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  if (!id) throw new Error("OS não informada.");

  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para remover a foto de saída.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.editarOs, "Sem permissão para editar esta OS.");
  if (!guard.ok) throw new Error(guard.error);

  const fid = (fotoId ?? "").trim();
  const operador = operadorLabel(session);

  // Mesma trava por OS da entrega/correção: remove só a foto pedida do estado atual.
  const next = await comOSTravadaV3(sid, id, async (tx, row) => {
    const payload = row.payload;
    const atuais = lerFotosSaidaV3(payload as unknown as OrdemServico);
    const alvo = atuais.find((f) => f.id === fid);
    if (!alvo) throw new Error("Foto de saída não encontrada nesta OS.");
    const now = nowIso();
    const entregaV3 = payload.entregaV3 && typeof payload.entregaV3 === "object" ? (payload.entregaV3 as Record<string, unknown>) : {};
    const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
    const proximo: OSPayloadFull = {
      ...payload,
      entregaV3: { ...entregaV3, fotosSaida: atuais.filter((f) => f.id !== fid) },
      timeline: [...timeline, makeEvento("anexo_removido", operador, `Foto de saída removida (${alvo.categoria}).`, { evento: "foto_saida_removida", categoria: alvo.categoria, fotoId: fid })],
      atualizadoEm: now,
    } as OSPayloadFull;
    await tx.ordemServico.update({ where: { id }, data: { payload: proximo as unknown as Prisma.InputJsonValue } });
    return proximo;
  });
  revalidatePath("/dashboard/operacoes-v3");
  revalidatePath("/dashboard/operacoes-v4-preview");

  return redigirOSDoResultadoV3(next as unknown as OrdemServico, await podeVerCustosV3(storeId));
}
