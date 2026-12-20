"use server";
import { requireModuleAction, requirePlatformAction } from "@/lib/auth/module-access"

import { prisma, withPrismaSafe } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma";
import type {
  ChecklistTecnicoItem,
  EventoTimeline,
  Garantia,
  GarantiaOperacionalModo,
  Orcamento,
  OrdemServico,
  OSStatus,
  ObservacaoTecnica,
  PecaUsada,
  RetiradaCliente,
  Servico,
} from "@/types/os";
import type { Venda, VendaStatus, VendaOrigem } from "@/types/venda";
import { snapshotGarantia, snapshotGarantiaOperacional } from "@/lib/os/garantia";
import { cancelContaReceberFromOS, upsertContaReceberFromOS } from "@/lib/financeiro/adapters/os-faturamento";
import { asOperacoesPayload, nowIso } from "@/lib/operacoes/services/os-helpers";
import { listOrdens as listOrdensRead } from "@/app/actions/ordens";
import { mergePayload, computeEffectiveOperacaoStatus, validatePatchIdentifiers } from "@/lib/operacoes/services/payload-service";
import {
  syncFinanceiroAfterOSPayloadUpdate,
  shouldSyncFinanceiroFromPatch,
  type OperacoesSyncPatch,
} from "@/lib/operacoes/services/financeiro-sync-service";
import { verificarPeriodoFechado } from "@/lib/financeiro/services/fechamento-service";
import { appendTimelineEvent, makeTimelineEvent } from "@/lib/operacoes/services/timeline-service";
import { toPrismaStatus } from "@/lib/operacoes/services/status-service";
import { applyApprovedBudgetPolicy } from "@/lib/operacoes/services/orcamento-policy-service";
import { applyEstoqueDelta, buildEstoqueMovimentosFromOS, restoreEstoqueFromOS } from "@/lib/operacoes/adapters/os-estoque";
import { CAMPOS_FINANCEIROS_SERVIDOR_V3, mutarPayloadOSV3, semCamposFinanceirosDoServidorV3, TX_PAYLOAD_OS_V3, type OSPayloadV3 } from "@/lib/operacoes-v3/os-payload-lock";
import { completarCustosDoCatalogoV3, pecaSemCustoV3, podeVerCustosV3 } from "@/lib/operacoes-v3/custo-catalogo-server";
import { redigirCustosOSV3 } from "@/lib/operacoes-v3/cost-privacy";
import {
  normalizeOperacaoStatus,
  prismaStatusToOperacaoStatus,
} from "@/components/operacoes/lovable/utils/os-status";
import { emitOsFinalizadaOmniEvent } from "@/lib/omni-agent/domain-events";
import { registrarEntregaV3 } from "@/lib/operacoes-v3/entrega-actions";
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model";
import {
  cancelContaReceber,
  sumPagamentosFromHistoricoPayload,
  travarTituloContaReceber,
} from "@/lib/financeiro/services/contas-receber-service";
import { normalizeReceberStatus } from "@/lib/financeiro/contracts/status";
import {
  assertOperacaoStatusTransition,
  type OperacaoTransitionOptions,
  assertOrcamentoAprovavel,
  assertOrcamentoRecusavel,
  assertPodeAguardarPeca,
  assertPodeEnviarOrcamento,
  assertPodeIniciarDiagnostico,
  assertPodeMarcarPronta,
  readTimelinePayload,
} from "@/lib/operacoes/services/operacao-hub-flow";
import { buildFaturamentoFromOrcamento, buildFaturamentoRecusadoOrcamento } from "@/lib/os/faturamento";
import { buildOrcamentoRascunhoFromOS } from "@/lib/operacoes/services/orcamento-builder";
import { hydrateOSRows } from "@/lib/operacoes/services/hydration-service";
import { uid as uidLovable } from "@/components/operacoes/lovable/api/_helpers";
import { syncOrdemServicoDraftItensFromOrcamento } from "@/lib/operacoes/services/os-prisma-itens-sync";
import {
  cancelarGarantiasAtivasOrdem,
  criarGarantiaOrdemServicoDb,
  expirarGarantiasVencidas,
  possuiGarantiaAtiva,
} from "@/lib/operacoes/services/garantia-operacional-service"
import { auth } from "@/auth"
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise"
import type { EnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator";
import { registrarAuditoriaFinanceira } from "@/lib/financeiro/services/auditoria-financeira-service";
import { assertActiveStoreId } from "@/lib/operacoes/assert-active-store";
import { resolveSaleNumberingWriter } from "@/lib/vendas/sale-numbering-runtime-gate"
import { SALE_WRITER_FLOW } from "@/lib/vendas/sale-identity-contracts"
import { allocateSaleNumberForWriter } from "@/lib/vendas/sale-writer-v2"

export type OSPrioridade = "baixa" | "media" | "alta" | "critica";

export type OperacoesClienteSnapshot = {
  id: string;
  nome: string;
  documento?: string;
  telefone?: string;
  email?: string;
  whatsapp?: string;
  cidade?: string;
};

export type OperacoesTecnicoSnapshot = {
  id: string;
  nome: string;
  especialidades?: string[];
  cargo?: string;
};

export type OperacoesEquipamentoSnapshot = {
  id: string;
  tipo: string;
  marca: string;
  modelo: string;
  numeroSerie?: string;
  acessorios?: string[];
  defeitoRelatado: string;
  defeitosComuns?: string[];
  checklistRecomendado?: string[];
};

export type OperacoesServicoLinha = {
  servicoId: string;
  descricao: string;
  custoInterno: number;
  valorVenda: number;
  prazoGarantiaDias: number;
  termoGarantia: string;
  /** Snapshot textual do prazo/tempo estimado (ex.: "2 horas"). Nunca vira SLA. */
  prazoTexto?: string;
  /** Rastreabilidade opcional ao `Servico` de catálogo. Snapshot textual/comercial continua autoritativo. */
  catalogoServicoId?: string;
};

export type OperacoesOSPayload = OrdemServico & {
  /**
   * Status granular do Operações HUB (preservado no payload).
   * `status` continua sendo o status operacional do hub; `ordens_servico.status` (Prisma enum) permanece colapsado.
   */
  operacaoStatus?: OSStatus;
};

const CAMPOS_POS_ABERTURA_V3 = new Set<string>([
  ...CAMPOS_FINANCEIROS_SERVIDOR_V3,
  "entregaSemCobrancaV3",
  "entregaV3",
  "correcoesPosFinalizacaoV3",
  "retornosV3",
  "termosGarantiaV3",
  "edicoesCompletasV3",
  "aditivosEdicaoOSV3",
]);

function semEstadoPosAberturaV3<T extends object>(input: T): T {
  const limpo = { ...input } as Record<string, unknown>;
  for (const campo of Object.keys(limpo)) {
    if (CAMPOS_POS_ABERTURA_V3.has(campo) || /^estoque[A-Z]/.test(campo)) delete limpo[campo];
  }
  return limpo as T;
}

/** Chave de idempotência da abertura (V3) gravada no payload pelo writer da Nova OS. */
function chaveAberturaOSV3(payload: unknown): { operacaoId: string; fingerprint: string } | null {
  const a = (payload as { aberturaIdempotenciaV3?: { operacaoId?: unknown; fingerprint?: unknown } } | null)?.aberturaIdempotenciaV3;
  if (!a || typeof a.operacaoId !== "string" || !a.operacaoId.trim() || typeof a.fingerprint !== "string") return null;
  return { operacaoId: a.operacaoId.trim(), fingerprint: a.fingerprint };
}

async function nextCodigo(storeId: string): Promise<string> {
  const year = new Date().getFullYear();
  const count = await withPrismaSafe(
    (db) => db.ordemServico.count({ where: { storeId } }),
    0
  );
  const seq = String(count + 1).padStart(5, "0");
  return `OS-${year}-${seq}`;
}

async function requireOperacaoAuth(
  storeId: string,
  check: (p: EnterprisePermissions) => boolean,
  message: string,
): Promise<EnterprisePermissions> {
  assertActiveStoreId(storeId, "Operações");
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Faça login para acessar o módulo de Operações.");
  }
  const g = await requireEnterpriseWith(storeId, check, message);
  if (!g.ok) throw new Error(g.error);
  return g.permissions;
}

/** SEC-02 (C6): custos do patch de quem não vê custos — persistido por id, senão cadastro; nunca da tela. */
async function custosDoServidorNoPatchV3<T extends { pecas?: unknown; orcamento?: unknown }>(
  tx: Prisma.TransactionClient,
  storeId: string,
  patch: T,
  current: { pecas?: unknown; orcamento?: unknown },
): Promise<T> {
  type Linha = { id?: unknown; produtoId?: unknown; custoUnitario?: unknown; custoV3?: unknown };
  const lista = (v: unknown): Linha[] => (Array.isArray(v) ? (v as Linha[]) : []);
  const orcAtual = (current.orcamento ?? {}) as { pecas?: unknown; servicos?: unknown };
  const custoPeca = new Map<unknown, unknown>([...lista(current.pecas), ...lista(orcAtual.pecas)].filter((p) => p.custoUnitario !== undefined).map((p) => [p.id, p.custoUnitario]));
  const custoServ = new Map<unknown, unknown>(lista(orcAtual.servicos).filter((s) => s.custoV3 !== undefined).map((s) => [s.id, s.custoV3]));
  const pecas = async (v: unknown) => {
    if (!Array.isArray(v)) return v;
    const base = lista(v).map(({ custoUnitario: _c, ...rest }) => (custoPeca.has(rest.id) ? { ...rest, custoUnitario: custoPeca.get(rest.id) } : rest));
    return completarCustosDoCatalogoV3(tx, storeId, base, (p) => !custoPeca.has(p.id));
  };
  const servicos = (v: unknown) =>
    Array.isArray(v) ? lista(v).map(({ custoV3: _c, ...rest }) => (custoServ.has(rest.id) ? { ...rest, custoV3: custoServ.get(rest.id) } : rest)) : v;
  const out: Record<string, unknown> = { ...patch };
  if ("pecas" in out) out.pecas = await pecas(out.pecas);
  const orc = out.orcamento as { pecas?: unknown; servicos?: unknown } | null | undefined;
  if (orc && typeof orc === "object") out.orcamento = { ...orc, ...("pecas" in orc ? { pecas: await pecas(orc.pecas) } : {}), ...("servicos" in orc ? { servicos: servicos(orc.servicos) } : {}) };
  return out as T;
}

/**
 * SEC-02 (C6): sem `verCustos` o catálogo chega à tela sem custo; a peça de catálogo grava o
 * custo do CADASTRO da loja. `sempre` = abertura (nada do cliente sobre custo vale); senão só
 * completa a peça que chegou sem custo (as já persistidas mantêm o custo pelo merge do payload).
 */
async function custosDoCatalogoSemVerCustos<T extends { pecas?: unknown; orcamento?: unknown }>(
  storeId: string,
  alvo: T,
  sempre: boolean,
): Promise<T> {
  const precisa = sempre ? () => true : pecaSemCustoV3;
  const completar = async (lista: unknown) =>
    Array.isArray(lista) ? completarCustosDoCatalogoV3(prisma, storeId, lista as Array<{ produtoId?: unknown; custoUnitario?: unknown }>, precisa) : lista;
  const out: Record<string, unknown> = { ...alvo };
  if (Array.isArray(alvo.pecas)) out.pecas = await completar(alvo.pecas);
  const orc = alvo.orcamento as { pecas?: unknown } | null | undefined;
  if (orc && typeof orc === "object" && Array.isArray(orc.pecas)) out.orcamento = { ...orc, pecas: await completar(orc.pecas) };
  return out as T;
}

async function resolveOperador(autor?: string): Promise<string> {
  const t = autor?.trim();
  if (t && t !== "Operador") return t;
  return getOperatorLabelFromSession(await auth());
}

/**
 * Helper interno: registra auditoria operacional/financeira a partir da sessão NextAuth.
 * Falha-silenciosa (`registrarAuditoriaFinanceira` já é safe).
 */
async function auditOS(params: {
  storeId: string;
  osId: string;
  acao: "criar" | "editar" | "liquidar" | "estornar" | "cancelar";
  antes?: unknown;
  depois?: unknown;
}): Promise<void> {
  const session = await auth();
  await registrarAuditoriaFinanceira({
    storeId: params.storeId,
    entidade: "os",
    entidadeId: params.osId,
    acao: params.acao,
    antes: params.antes,
    depois: params.depois,
    usuarioId: session?.user?.id?.trim() || undefined,
    usuarioNome: getOperatorLabelFromSession(session),
  });
}

async function listOSSemRedacaoV3(storeId: string): Promise<OperacoesOSPayload[]> {
  await requireModuleAction(storeId, "service", "leitura")

  await requireOperacaoAuth(
    storeId,
    (p) => p.hubs.operacoes,
    "Sem permissão para listar ordens de serviço.",
  );
  const rows = await listOrdensRead(storeId);
  return rows as OperacoesOSPayload[];
}

export async function createOS(
  storeId: string,
  input: Omit<OperacoesOSPayload, "id" | "codigo" | "criadoEm" | "atualizadoEm">
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  const permissoes = await requireOperacaoAuth(storeId, (p) => p.operacoes.criarOs, "Sem permissão para criar OS.");
  // C6 (revisão P1-3b): estado posterior à abertura nunca vem de fora na criação — entrega,
  // autorização sem cobrança, financeiro do servidor, retornos, correções, termos e marcadores
  // de estoque só nascem nas actions dedicadas.
  input = semEstadoPosAberturaV3(input);
  if (!permissoes.operacoes.verCustos) input = await custosDoCatalogoSemVerCustos(storeId, input, true);
  if (input.clienteId && !await prisma.cliente.findFirst({ where: { id: input.clienteId, storeId }, select: { id: true } })) {
    throw new Error("Cliente não encontrado nesta unidade.");
  }
  const codigo = await nextCodigo(storeId);
  const createdAtIso = nowIso();
  const payload: OperacoesOSPayload = {
    ...(input as unknown as OperacoesOSPayload),
    operacaoStatus: normalizeOperacaoStatus((input as unknown as OperacoesOSPayload).operacaoStatus ?? input.status),
    id: "", // preenchido após create
    codigo,
    storeId,
    criadoEm: createdAtIso,
    atualizadoEm: createdAtIso,
  };

  // C6 · idempotência da abertura: a mesma chave de abertura (retentativa após resposta perdida
  // ou duplo envio) devolve a OS já criada — sob advisory lock da chave, na MESMA transação.
  const abertura = chaveAberturaOSV3(payload);
  let existente = null as OperacoesOSPayload | null;

  // Criação + payload definitivo na MESMA transação: nenhum outro writer vê (nem grava em)
  // a OS com o payload provisório `{}` antes desta gravação.
  const created = await prisma.$transaction(async (tx) => {
    if (abertura) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`os-abertura:${storeId}:${abertura.operacaoId}`}))`;
      const ja = await tx.ordemServico.findFirst({
        where: { storeId, payload: { path: ["aberturaIdempotenciaV3", "operacaoId"], equals: abertura.operacaoId } },
        select: { id: true, createdAt: true, updatedAt: true, payload: true },
      });
      if (ja) {
        const anterior = chaveAberturaOSV3(ja.payload);
        if (anterior?.fingerprint !== abertura.fingerprint) throw new Error("Esta abertura de OS já foi registrada com outros dados. Reabra a Nova OS.");
        existente = ja.payload as unknown as OperacoesOSPayload;
        return { id: ja.id, createdAt: ja.createdAt, updatedAt: ja.updatedAt };
      }
    }
    if (input.clienteId && !await tx.cliente.findFirst({ where: { id: input.clienteId, storeId }, select: { id: true } })) {
      throw new Error("Cliente não encontrado nesta unidade.");
    }
    const row = await tx.ordemServico.create({
      data: {
        storeId,
        numero: codigo,
        clienteId: input.clienteId || null,
        equipamento: `${input.equipamento.marca} ${input.equipamento.modelo}`.trim(),
        defeito: input.equipamento.defeitoRelatado,
        valorBase: 0,
        valorTotal: Number(
          (input.servicosCatalogo ?? []).reduce((acc, s) => acc + Number(s.valorVenda || 0), 0)
        ),
        status: toPrismaStatus(input.status),
        payload: {} as Prisma.InputJsonValue, // atualizado abaixo com id
      },
      select: { id: true, createdAt: true, updatedAt: true },
    });

    payload.id = row.id;
    payload.criadoEm = row.createdAt.toISOString();
    payload.atualizadoEm = row.updatedAt.toISOString();

    await tx.ordemServico.update({
      where: { id: row.id },
      data: { payload: payload as unknown as Prisma.InputJsonValue },
    });
    return row;
  }, TX_PAYLOAD_OS_V3);
  if (existente) return redigirCustosOSV3(existente, permissoes.operacoes.verCustos);

  void auditOS({
    storeId,
    osId: created.id,
    acao: "criar",
    depois: {
      codigo,
      clienteId: input.clienteId || null,
      equipamento: payload.equipamento ? `${payload.equipamento.marca} ${payload.equipamento.modelo}`.trim() : null,
      status: input.status,
    },
  });

  revalidatePath("/dashboard/operacoes-v2");
  return redigirCustosOSV3(payload, permissoes.operacoes.verCustos);
}

async function updateOSStatusSemRedacaoV3(
  storeId: string,
  osId: string,
  status: OSStatus,
  options?: OperacaoTransitionOptions & { appendTimeline?: EventoTimeline[] },
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  const effective = normalizeOperacaoStatus(status);
  let statusPerm: (p: EnterprisePermissions) => boolean;
  if (effective === "entregue") statusPerm = (p) => p.operacoes.entregarOs;
  else if (effective === "cancelada") statusPerm = (p) => p.operacoes.cancelarOs;
  else statusPerm = (p) => p.operacoes.editarOs;
  await requireOperacaoAuth(storeId, statusPerm, "Sem permissão para alterar o status desta OS.");

  // A2-001 · N03: "entregue" tem UM caminho — o contrato oficial `registrarEntregaV3` (guarda
  // financeira sob a trava, garantia, estoque, evento). O Kanban/HUB legado não finaliza mais
  // a entrega "status-only" (que liberava OS com saldo pendente).
  if (effective === "entregue") return entregarPeloContratoOficial(storeId, osId);

  const operadorCancelamento = effective === "cancelada" ? getOperatorLabelFromSession(await auth()) : undefined;

  // Transição decidida e gravada sobre o payload MAIS RECENTE, sob a trava da linha da OS
  // (nenhum writer de payload — recebimento, recusa terminal, operacional — grava no meio).
  const { current, next } = await mutarPayloadOSV3({
    storeId,
    osId,
    aceitarPayloadVazio: true,
    aoAusente: () => {
      throw new Error("OS não encontrada");
    },
    mutate: async ({ payload }, tx) => {
      const current = asOperacoesPayload<OperacoesOSPayload>(payload as unknown);
      if (!current) throw new Error("OS sem payload (incompatível)");

      const currentEff = normalizeOperacaoStatus((current as OperacoesOSPayload).status);
      assertOperacaoStatusTransition(currentEff, effective, options);

      // A2-001: cancelamento pelo caminho legado segue o contrato da V3 — título lido e
      // TRAVADO nesta transação (OS → título); com recebimento, recusa (nunca OS cancelada
      // com dinheiro no caixa); sem recebimento, o título pendente é cancelado junto.
      if (effective === "cancelada" && currentEff !== "cancelada") {
        const resCr = await cancelContaReceber({
          storeId,
          localKey: localKeyContaReceberOSV3(storeId, osId),
          motivo: "OS cancelada.",
          userLabel: operadorCancelamento,
          exigirSemRecebimento: true,
          db: tx,
        });
        if (!resCr.ok && resCr.reason !== "not_found") {
          throw new Error(
            resCr.reason === "titulo_pago_nao_cancela_aqui" || resCr.reason === "titulo_com_recebimento"
              ? "Esta OS possui pagamento recebido. Estorne o recebimento antes de cancelar."
              : `Não foi possível cancelar o financeiro desta OS (${resCr.reason}). Cancelamento abortado.`,
          );
        }
      }

      const next: OperacoesOSPayload = {
        ...(current as OperacoesOSPayload),
        status: effective,
        operacaoStatus: effective,
        atualizadoEm: nowIso(),
      };
      if (options?.appendTimeline?.length) {
        next.timeline = [...(next.timeline ?? []), ...options.appendTimeline];
      }

      // (`effective` nunca é "entregue" aqui: a entrega saiu antes, pelo contrato oficial.)
      if (currentEff === "entregue") {
        await cancelarGarantiasAtivasOrdem(tx, { storeId, ordemServicoId: osId });
      }

      return { payload: next as unknown as OSPayloadV3, colunas: { status: toPrismaStatus(effective) }, resultado: { current, next } };
    },
  });
  const currentEff = normalizeOperacaoStatus((current as OperacoesOSPayload).status);

  if (currentEff !== effective) {
    void auditOS({
      storeId,
      osId,
      acao: effective === "cancelada" ? "cancelar" : "editar",
      antes: { status: currentEff },
      depois: { status: effective },
    });
  }

  // Operador da sessão — fonte única para auditoria das movimentações de estoque desta transição.
  const operadorEstoque = getOperatorLabelFromSession(await auth());

  // Restauração automática do estoque quando a OS sai de "entregue" ou é cancelada.
  // Importante: falhas NÃO podem quebrar a transição de status.
  if (normalizeOperacaoStatus((current as OperacoesOSPayload).status) === "entregue") {
    const r = await restoreEstoqueFromOS({ storeId, osId, motivo: "automatico", operador: operadorEstoque });
    if (!r.ok) {
      await appendTimelineEvent<OperacoesOSPayload>(prisma, {
        storeId,
        osId,
        ev: makeTimelineEvent("estoque_sync_erro", "Falha ao restaurar estoque automaticamente ao reabrir/cancelar a OS.", { error: r.error }),
      });
    }
  } else if (effective === "cancelada") {
    const r = await restoreEstoqueFromOS({ storeId, osId, motivo: "automatico", operador: operadorEstoque });
    if (!r.ok) {
      await appendTimelineEvent<OperacoesOSPayload>(prisma, {
        storeId,
        osId,
        ev: makeTimelineEvent("estoque_sync_erro", "Falha ao restaurar estoque automaticamente ao cancelar a OS.", { error: r.error }),
      });
    }
  }

  revalidatePath("/dashboard/operacoes-v2");
  return next as unknown as OperacoesOSPayload;
}

/**
 * A2-001 · N03 — entrega do Kanban/HUB legado pelo contrato oficial (`registrarEntregaV3`):
 * guarda financeira sob a trava (quitada, a prazo autorizado, sem cobrança autorizada),
 * estoque, termo de garantia e evento `os_entregue`. Os efeitos que só o caminho legado
 * tinha — linha de garantia operacional (`GarantiaOrdemServico`) e automação do Omni Agent
 * — rodam UMA vez, para quem efetivou a entrega (marcador gravado sob a trava da OS).
 */
async function entregarPeloContratoOficial(storeId: string, osId: string): Promise<OperacoesOSPayload> {
  const antes = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
  if (!antes?.payload) throw new Error("OS não encontrada");
  const jaEntregue = normalizeOperacaoStatus((antes.payload as { status?: unknown }).status) === "entregue";

  const entregue = (await registrarEntregaV3(storeId, osId)) as unknown as OperacoesOSPayload;
  if (jaEntregue) return entregue;

  const efeitos = await mutarPayloadOSV3({
    storeId,
    osId,
    aceitarPayloadVazio: true,
    mutate: async ({ payload }) => {
      const atual = asOperacoesPayload<OperacoesOSPayload>(payload as unknown) as (OperacoesOSPayload & { efeitosEntregaLegadoEm?: string }) | null;
      if (!atual || atual.efeitosEntregaLegadoEm || normalizeOperacaoStatus(atual.status) !== "entregue") {
        return { payload: null, resultado: null };
      }
      const prox: OperacoesOSPayload & { efeitosEntregaLegadoEm?: string } = { ...atual, efeitosEntregaLegadoEm: nowIso() };
      if (!prox.garantia) {
        const snap = snapshotGarantiaOperacional(prox, prox.entregueEm ?? nowIso());
        if (snap?.prazoDias && snap.prazoDias > 0) prox.garantia = snap;
      }
      return { payload: prox as unknown as OSPayloadV3, resultado: prox };
    },
  });
  if (!efeitos) return entregue;

  if (efeitos.garantia?.ativa && (efeitos.garantia.prazoDias ?? 0) > 0) {
    try {
      await expirarGarantiasVencidas(prisma, { storeId, ordemServicoId: osId });
      const created = await criarGarantiaOrdemServicoDb(prisma, {
        storeId,
        ordemServicoId: osId,
        garantia: efeitos.garantia as Garantia,
      });
      if (created) {
        await appendTimelineEvent<OperacoesOSPayload>(prisma, {
          storeId,
          osId,
          ev: makeTimelineEvent(
            "garantia_gerada",
            `Garantia operacional registrada (${created.prazoDias} dias).`,
            { garantiaId: created.id },
          ),
        });
      }
    } catch {
      // Não quebra a entrega se a persistência da garantia falhar.
    }
  }

  // Automações Omni Agent: OS entregue (API legada PATCH está desativada — fonte única aqui).
  const phoneDigits = String(efeitos.cliente?.telefone ?? efeitos.cliente?.whatsapp ?? "").replace(/\D/g, "");
  const orcTotal = efeitos.orcamento?.total;
  const valorTotal = typeof orcTotal === "number" && Number.isFinite(orcTotal) ? orcTotal : undefined;
  void emitOsFinalizadaOmniEvent(storeId, osId, { status: "entregue", phoneDigits, valorTotal });

  revalidatePath("/dashboard/operacoes-v2");
  return efeitos;
}

/**
 * `patch.timeline` montado pelo chamador a partir de uma leitura ANTERIOR: os eventos do
 * payload atual são preservados e só os eventos novos (por id, ou conteúdo sem id) entram.
 */
function mesclarTimelineDoPatch(current: OperacoesOSPayload, patch: Partial<OperacoesOSPayload>): Partial<OperacoesOSPayload> {
  if (!Array.isArray(patch.timeline)) return patch;
  const atual = Array.isArray(current.timeline) ? current.timeline : [];
  const chave = (e: EventoTimeline) => (e && typeof e.id === "string" && e.id ? `id:${e.id}` : `json:${JSON.stringify(e)}`);
  const conhecidos = new Set(atual.map(chave));
  const novos = patch.timeline.filter((e) => !conhecidos.has(chave(e)));
  return { ...patch, timeline: [...atual, ...novos] };
}

export async function updateOSPayload(
  storeId: string,
  osId: string,
  patch: Partial<OperacoesOSPayload>,
  transitionOpts?: OperacaoTransitionOptions,
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  const permissoes = await requireOperacaoAuth(storeId, (p) => p.operacoes.editarOs, "Sem permissão para editar a OS.");
  // A1-001: status pelo patch genérico exige a MESMA permissão de `updateOSStatus`
  // (entregar/cancelar não são "editar"; cancelar também cancela a Conta a Receber).
  const statusPedido = computeEffectiveOperacaoStatus(patch);
  // A2-001 · N03: entregar tem UM caminho (contrato oficial com guarda financeira). O patch
  // genérico não entrega — nem para quem tem `entregarOs`.
  // Cancelar idem: o contrato de cancelamento (título travado, recusa com recebimento) vive
  // em `updateOSStatus`/V3 — o patch genérico pulava a checagem e cancelava OS com dinheiro.
  if (statusPedido === "entregue") {
    throw new Error("Para entregar a OS, use o registro de entrega.");
  } else if (statusPedido === "cancelada") {
    throw new Error("Para cancelar a OS, use a ação de cancelamento.");
  }
  // A2-001 (N02 com usuário autorizado): `faturamento*` pelo patch criava, reescrevia ou CANCELAVA
  // a Conta a Receber da OS — inclusive título já recebido, mesmo para quem tem `gerarCobranca`.
  // Cobrança tem actions dedicadas (aprovar/recusar orçamento, gerar cobrança, edição completa,
  // PDV de Serviço); o patch genérico não escreve faturamento para ninguém.
  if (Object.keys(patch ?? {}).some((campo) => campo.startsWith("faturamento"))) {
    throw new Error("A cobrança da OS não pode ser alterada por esta tela. Use as ações de cobrança da OS.");
  }
  validatePatchIdentifiers({ storeId, osId, patch });
  // SEC-02 (C6): sem `verCustos`, custos vêm do servidor (persistido por id, senão cadastro) —
  // o valor enviado pela tela é ignorado; e a OS devolvida sai sem custo.
  const verCustos = permissoes.operacoes.verCustos;
  const salvo = await aplicarPatchOSPayloadSobTrava(storeId, osId, async (current, tx) => ({
    patch: verCustos ? patch : await custosDoServidorNoPatchV3(tx, storeId, patch ?? {}, current),
    transitionOpts,
  }));
  return redigirCustosOSV3(salvo, verCustos);
}

/** Patch decidido sobre o payload MAIS RECENTE (sob a trava). `null` = nada a gravar. */
type PatchOSPayloadMontado = { patch: Partial<OperacoesOSPayload>; transitionOpts?: OperacaoTransitionOptions } | null;

type MontarPatchOSPayload = (
  current: OperacoesOSPayload,
  tx: Prisma.TransactionClient,
) => PatchOSPayloadMontado | Promise<PatchOSPayloadMontado>;

/**
 * Núcleo do `updateOSPayload` (sem auth — o chamador já autorizou). `montar` recebe o payload
 * MAIS RECENTE, lido sob a trava da OS, e devolve o patch — chamadores com INTENÇÃO (aprovar,
 * enviar, recusar, materializar o rascunho) decidem sobre o estado atual, nunca sobre uma
 * leitura anterior ao `await`.
 *
 * O patch é aplicado ao payload MAIS RECENTE, sob a trava da linha da OS: campos fora do
 * patch nunca voltam a um snapshot anterior; os campos financeiros do servidor
 * (`pagamentoV3`, `aPrazoV3`, `recebimentoMistoRecusasV3`) nunca vêm do patch; e uma
 * timeline montada pelo chamador a partir de uma leitura antiga só ANEXA.
 *
 * Título da OS (adapter os-faturamento) sincronizado NA MESMA transação, a partir do payload
 * resultante (nunca de um orçamento anterior), com a ordem OS → título: um recebimento da OS
 * (advisory → caixa → OS → título) espera esta transação inteira; o Financeiro (só título)
 * nunca espera a OS. Auditoria/revalidate só depois do commit.
 */
async function aplicarPatchOSPayloadSobTrava(
  storeId: string,
  osId: string,
  montar: MontarPatchOSPayload,
): Promise<OperacoesOSPayload> {
  const auditorias: Array<Parameters<NonNullable<Parameters<typeof syncFinanceiroAfterOSPayloadUpdate>[0]["onContaReceberChanged"]>>[0]> = [];
  let revisaoKey: string | undefined;

  const nextWithPolicy = await mutarPayloadOSV3({
    storeId,
    osId,
    aceitarPayloadVazio: true,
    aoAusente: () => {
      throw new Error("OS não encontrada");
    },
    mutate: async ({ payload }, tx) => {
      const current = asOperacoesPayload<OperacoesOSPayload>(payload as unknown);
      if (!current) throw new Error("OS sem payload (incompatível)");
      const montado = await montar(current as unknown as OperacoesOSPayload, tx);
      if (!montado) return { payload: null, resultado: current as unknown as OperacoesOSPayload };
      const { patch, transitionOpts } = montado;
      validatePatchIdentifiers({ storeId, osId, patch });
      const effectiveOperacao = computeEffectiveOperacaoStatus(patch);

      if (shouldSyncFinanceiroFromPatch(patch as Partial<OperacoesSyncPatch>)) {
        const lock = await verificarPeriodoFechado(storeId, new Date());
        if (lock.fechado) {
          throw new Error(
            "Período financeiro fechado. Reabra o fechamento para alterar cobrança ou faturamento desta OS.",
          );
        }
      }

      const next = mergePayload<OperacoesOSPayload>({
        current: current as unknown as OperacoesOSPayload,
        patch: mesclarTimelineDoPatch(current, semCamposFinanceirosDoServidorV3(patch, current)),
        storeId,
        osId,
        effectiveOperacao,
      }) satisfies OperacoesOSPayload;
      const nextWithPolicy = applyApprovedBudgetPolicy<OperacoesOSPayload>({
        current: current as unknown as OperacoesOSPayload,
        next,
        makeTimelineEvent,
      });

      const nextEff = normalizeOperacaoStatus((nextWithPolicy as OperacoesOSPayload).status);
      const curEff = normalizeOperacaoStatus((current as OperacoesOSPayload).status);
      if (nextEff !== curEff) {
        assertOperacaoStatusTransition(curEff, nextEff, transitionOpts);
      }

      // Título da OS na MESMA transação (OS → título), sobre o payload resultante.
      const eventosFinanceiros: EventoTimeline[] = [];
      let erroTitulo: unknown;
      await syncFinanceiroAfterOSPayloadUpdate({
        storeId,
        osId,
        patch,
        next: nextWithPolicy,
        upsertContaReceberFromOS: (os) =>
          upsertContaReceberFromOS(os, tx).catch((e: unknown) => {
            erroTitulo = e;
            throw e;
          }),
        cancelContaReceberFromOS: async (input) => {
          try {
            // A2-001 (N02): faturamento cancelado/recusado (recusa do orçamento) nunca cancela um
            // título que já recebeu — trava o título sob a OS (OS → título) e relê antes de decidir.
            const localKey = localKeyContaReceberOSV3(storeId, osId);
            if (await travarTituloContaReceber(tx, storeId, { localKey })) {
              const t = await tx.contaReceberTitulo.findUnique({
                where: { storeId_localKey: { storeId, localKey } },
                select: { status: true, payload: true },
              });
              const st = t ? normalizeReceberStatus(t.status) : null;
              if (t && st !== "cancelado" && (st === "pago" || st === "estornado" || sumPagamentosFromHistoricoPayload(t.payload) > 0.005)) {
                throw new Error("Esta OS possui pagamento recebido. Estorne o recebimento antes de recusar ou cancelar a cobrança.");
              }
            }
            return await cancelContaReceberFromOS({ ...input, db: tx });
          } catch (e: unknown) {
            erroTitulo = e;
            throw e;
          }
        },
        makeTimelineEvent,
        appendTimelineEvent: async ({ ev }) => {
          eventosFinanceiros.push(ev as EventoTimeline);
        },
        onContaReceberChanged: (a) => {
          auditorias.push(a);
        },
      });
      // Falha no título desfaz a OS junto (nunca OS e título divergentes).
      if (erroTitulo !== undefined) throw erroTitulo;
      if (eventosFinanceiros.length > 0) {
        (nextWithPolicy as OperacoesOSPayload).timeline = [...((nextWithPolicy as OperacoesOSPayload).timeline ?? []), ...eventosFinanceiros];
      }

      const colunas: Omit<Prisma.OrdemServicoUpdateInput, "payload"> = { status: toPrismaStatus(nextEff) };
      const orcTotal = (nextWithPolicy as OperacoesOSPayload).orcamento?.total;
      if (typeof orcTotal === "number" && Number.isFinite(orcTotal)) {
        colunas.valorTotal = orcTotal;
      }
      revisaoKey = (nextWithPolicy as any)?.orcamentoRevisaoAtual?.revisadoEm as string | undefined;
      return { payload: nextWithPolicy as unknown as OSPayloadV3, colunas, resultado: nextWithPolicy };
    },
  });

  // Delta de estoque após revisão de orçamento aprovado (se já consumiu estoque real e ainda não restaurou).
  // Importante: falhas NÃO podem quebrar o update do payload.
  if (typeof revisaoKey === "string" && revisaoKey) {
    const operadorDelta = getOperatorLabelFromSession(await auth());
    const r = await applyEstoqueDelta({ storeId, osId, osPayload: nextWithPolicy as unknown as OrdemServico, revisaoKey, operador: operadorDelta });
    if (!r.ok) {
      await appendTimelineEvent<OperacoesOSPayload>(prisma, {
        storeId,
        osId,
        ev: makeTimelineEvent("estoque_delta_erro", "Falha ao aplicar delta de estoque após revisão de orçamento.", { error: r.error }),
      });
    }
  }

  // Auditoria financeira do título só depois do commit (falha não interrompe).
  for (const { contaReceberTituloId, localKey, action, valor } of auditorias) {
    try {
      const session = await auth();
      await registrarAuditoriaFinanceira({
        storeId,
        entidade: "receber",
        entidadeId: contaReceberTituloId,
        acao: action === "cancelled" ? "cancelar" : "criar",
        usuarioId: session?.user?.id?.trim() || undefined,
        usuarioNome: getOperatorLabelFromSession(session),
        depois: { localKey, valor, origemAdapter: "os-faturamento", osId },
      });
    } catch {
      /* auditoria não interrompe sync */
    }
  }

  revalidatePath("/dashboard/operacoes-v2");
  return nextWithPolicy;
}

function newTimelineId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ev_${Date.now()}`;
}

function recalcularOrcamentoTotals(o: Orcamento): Orcamento {
  const pecasSum = o.pecas.reduce(
    (s, p) => s + Math.max(0, p.quantidade * p.valorUnitario - (p.desconto ?? 0)),
    0,
  );
  const servSum = o.servicos.reduce((s, x) => s + Math.max(0, x.valor - (x.desconto ?? 0)), 0);
  const total = Math.max(0, pecasSum + servSum - o.desconto);
  return { ...o, total, atualizadoEm: nowIso() };
}

export type OperacaoHubAcaoInput =
  | { kind: "iniciar_diagnostico" }
  | { kind: "enviar_orcamento" }
  | { kind: "aprovar_orcamento" }
  | { kind: "reprovar_orcamento"; motivo?: string }
  | { kind: "iniciar_servico"; iniciarSemAprovacaoConfirmado?: boolean }
  | { kind: "aguardar_peca" }
  | { kind: "marcar_pronta" }
  | { kind: "entregar_cliente" }
  | { kind: "cancelar"; motivo?: string }
  | { kind: "adicionar_observacao"; texto: string; interna?: boolean };

/**
 * Ações operacionais seguras do Operações HUB (Fase 2): valida fluxo, atualiza payload/timeline e sincroniza status Prisma.
 */
async function applyOperacaoHubAcaoSemRedacaoV3(
  storeId: string,
  osId: string,
  acao: OperacaoHubAcaoInput,
  autor = "Operador",
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  const permForAcao = (): ((p: EnterprisePermissions) => boolean) => {
    switch (acao.kind) {
      case "entregar_cliente":
        return (p) => p.operacoes.entregarOs;
      case "cancelar":
        return (p) => p.operacoes.cancelarOs;
      default:
        return (p) => p.operacoes.editarOs;
    }
  };
  await requireOperacaoAuth(storeId, permForAcao(), "Sem permissão para esta ação na OS.");
  const autorEfetivo = await resolveOperador(autor);

  if (acao.kind === "entregar_cliente" || acao.kind === "cancelar") {
    // Transição de status: `updateOSStatus` valida de novo sobre o payload MAIS RECENTE, sob a trava.
    const existing = await prisma.ordemServico.findFirst({
      where: { id: osId, storeId },
      select: { payload: true },
    });
    if (!existing?.payload) throw new Error("OS não encontrada");
    const base = asOperacoesPayload<OperacoesOSPayload>(existing.payload as unknown);
    if (!base) throw new Error("OS sem payload (incompatível)");
    const st = normalizeOperacaoStatus((base as OperacoesOSPayload).status);
    switch (acao.kind) {
      case "entregar_cliente": {
        assertOperacaoStatusTransition(st, "entregue");
        const ev: EventoTimeline = {
          id: newTimelineId(),
          tipo: "entrega_cliente",
          titulo: "Entrega",
          autor: autorEfetivo,
          autorTipo: "usuario",
          conteudo: "Equipamento entregue ao cliente.",
          criadoEm: nowIso(),
        };
        return updateOSStatusSemRedacaoV3(storeId, osId, "entregue", { appendTimeline: [ev] });
      }
      case "cancelar": {
        assertOperacaoStatusTransition(st, "cancelada");
        const ev: EventoTimeline = {
          id: newTimelineId(),
          tipo: "os_cancelada",
          titulo: "Cancelamento",
          autor: autorEfetivo,
          autorTipo: "usuario",
          conteudo: acao.motivo?.trim() ? `OS cancelada. Motivo: ${acao.motivo.trim()}` : "OS cancelada.",
          criadoEm: nowIso(),
        };
        return updateOSStatusSemRedacaoV3(storeId, osId, "cancelada", { appendTimeline: [ev] });
      }
    }
  }

  // Demais ações: a INTENÇÃO é decidida e montada sobre o payload MAIS RECENTE, sob a trava
  // da OS (asserts, orçamento, faturamento, garantia e timeline) — nunca sobre uma leitura
  // anterior ao `await`. Aprovar/enviar/recusar valem sobre o orçamento vigente nesse instante.
  return aplicarPatchOSPayloadSobTrava(storeId, osId, (current) => montarPatchAcaoHub(current, acao, autorEfetivo));
}

function montarPatchAcaoHub(
  current: OperacoesOSPayload,
  acao: Exclude<OperacaoHubAcaoInput, { kind: "entregar_cliente" } | { kind: "cancelar" }>,
  autorEfetivo: string,
): PatchOSPayloadMontado {
  const st = normalizeOperacaoStatus(current.status);
  const tl = readTimelinePayload(current);

  switch (acao.kind) {
    case "iniciar_diagnostico": {
      assertPodeIniciarDiagnostico(current);
      assertOperacaoStatusTransition(st, "diagnostico");
      const ev: EventoTimeline = {
        id: newTimelineId(),
        tipo: "diagnostico_registrado",
        titulo: "Diagnóstico",
        autor: autorEfetivo,
        autorTipo: "usuario",
        conteudo: "Diagnóstico iniciado.",
        criadoEm: nowIso(),
      };
      return {
        patch: {
          status: "diagnostico",
          operacaoStatus: "diagnostico",
          timeline: [...tl, ev],
        },
      };
    }
    case "enviar_orcamento": {
      assertPodeEnviarOrcamento(current);
      const orc = current.orcamento;
      if (!orc) throw new Error("Crie um orçamento antes de enviar.");
      assertOperacaoStatusTransition(st, "aguardando_aprovacao");
      const orcamento = recalcularOrcamentoTotals({
        ...orc,
        status: "enviado",
        enviadoEm: orc.enviadoEm ?? nowIso(),
      });
      const ev: EventoTimeline = {
        id: newTimelineId(),
        tipo: "orcamento_enviado",
        titulo: "Orçamento",
        autor: autorEfetivo,
        autorTipo: "usuario",
        conteudo: "Orçamento enviado ao cliente.",
        criadoEm: nowIso(),
      };
      return {
        patch: {
          orcamento,
          status: "aguardando_aprovacao",
          timeline: [...tl, ev],
        },
      };
    }
    case "aprovar_orcamento": {
      assertOrcamentoAprovavel(current.orcamento);
      assertOperacaoStatusTransition(st, "aprovado");
      const orcamento = recalcularOrcamentoTotals({
        ...current.orcamento!,
        status: "aprovado",
        respondidoEm: nowIso(),
      });
      const virtual: OrdemServico = { ...(current as unknown as OrdemServico), orcamento, status: "aprovado" };
      const garantiaSnap = snapshotGarantia(virtual, nowIso());
      const garantia: Garantia = garantiaSnap ?? (current.garantia ?? { ativa: false });
      const faturamento = buildFaturamentoFromOrcamento({
        os: { id: current.id, codigo: current.codigo },
        orcamento,
        criadoEm: nowIso(),
      });
      const ev1: EventoTimeline = {
        id: newTimelineId(),
        tipo: "orcamento_aprovado",
        titulo: "Orçamento aprovado",
        autor: autorEfetivo,
        autorTipo: "usuario",
        conteudo: "Orçamento aprovado.",
        criadoEm: nowIso(),
      };
      const ev2: EventoTimeline = {
        id: newTimelineId(),
        tipo: "faturamento_os_pendente",
        titulo: "Faturamento",
        autor: "Sistema",
        autorTipo: "sistema",
        conteudo: "Orçamento aprovado e faturamento pendente criado.",
        criadoEm: nowIso(),
      };
      return {
        patch: {
          status: "aprovado",
          orcamento,
          garantia,
          timeline: [...tl, ev1, ev2],
          ...faturamento,
        } as Partial<OperacoesOSPayload>,
      };
    }
    case "reprovar_orcamento": {
      assertOrcamentoRecusavel(current.orcamento);
      assertOperacaoStatusTransition(st, "diagnostico");
      const orcamento = recalcularOrcamentoTotals({
        ...current.orcamento!,
        status: "recusado",
        respondidoEm: nowIso(),
      });
      const faturamento = buildFaturamentoRecusadoOrcamento();
      const ev1: EventoTimeline = {
        id: newTimelineId(),
        tipo: "orcamento_recusado",
        titulo: "Orçamento recusado",
        autor: autorEfetivo,
        autorTipo: "usuario",
        conteudo: acao.motivo?.trim() ? acao.motivo.trim() : "Orçamento recusado.",
        criadoEm: nowIso(),
      };
      const ev2: EventoTimeline = {
        id: newTimelineId(),
        tipo: "faturamento_os_cancelado",
        titulo: "Faturamento",
        autor: "Sistema",
        autorTipo: "sistema",
        conteudo: "Orçamento recusado; faturamento cancelado.",
        criadoEm: nowIso(),
      };
      return {
        patch: {
          status: "diagnostico",
          orcamento,
          timeline: [...tl, ev1, ev2],
          ...faturamento,
        } as Partial<OperacoesOSPayload>,
      };
    }
    case "iniciar_servico": {
      const transitionOpts: OperacaoTransitionOptions | undefined = acao.iniciarSemAprovacaoConfirmado
        ? { allowIniciarServicoSemAprovacao: true }
        : undefined;
      assertOperacaoStatusTransition(st, "em_execucao", transitionOpts);
      const ev: EventoTimeline = {
        id: newTimelineId(),
        tipo: "servico_iniciado",
        titulo: "Serviço em execução",
        autor: autorEfetivo,
        autorTipo: "usuario",
        conteudo: acao.iniciarSemAprovacaoConfirmado
          ? "Serviço iniciado sem aprovação formal (confirmado pelo operador)."
          : "Serviço iniciado após aprovação do orçamento.",
        criadoEm: nowIso(),
      };
      return {
        patch: {
          status: "em_execucao",
          timeline: [...tl, ev],
        },
        transitionOpts,
      };
    }
    case "aguardar_peca": {
      assertPodeAguardarPeca(current);
      assertOperacaoStatusTransition(st, "aguardando_peca");
      const ev: EventoTimeline = {
        id: newTimelineId(),
        tipo: "mudanca_status",
        titulo: "Aguardando peça",
        autor: autorEfetivo,
        autorTipo: "usuario",
        conteudo: "Serviço pausado aguardando peça.",
        criadoEm: nowIso(),
      };
      return {
        patch: {
          status: "aguardando_peca",
          timeline: [...tl, ev],
        },
      };
    }
    case "marcar_pronta": {
      assertPodeMarcarPronta(current);
      assertOperacaoStatusTransition(st, "pronta");
      const ev: EventoTimeline = {
        id: newTimelineId(),
        tipo: "servico_concluido",
        titulo: "Serviço concluído",
        autor: autorEfetivo,
        autorTipo: "usuario",
        conteudo: "OS marcada como pronta para retirada.",
        criadoEm: nowIso(),
      };
      return {
        patch: {
          status: "pronta",
          timeline: [...tl, ev],
        },
      };
    }
    case "adicionar_observacao": {
      const txt = acao.texto.trim();
      if (!txt) throw new Error("Digite uma observação.");
      if (st === "entregue") throw new Error("OS entregue não aceita novas observações por este fluxo.");
      const obs: ObservacaoTecnica = {
        id: `ob_${newTimelineId()}`,
        autor: autorEfetivo,
        conteudo: txt,
        interna: acao.interna ?? false,
        criadoEm: nowIso(),
      };
      const observacoes = [...(current.observacoes ?? []), obs];
      const ev: EventoTimeline = {
        id: newTimelineId(),
        tipo: "observacao",
        titulo: obs.interna ? "Observação interna" : "Observação",
        autor: autorEfetivo,
        autorTipo: "usuario",
        conteudo: obs.interna ? "Observação interna registrada." : "Observação registrada.",
        criadoEm: nowIso(),
      };
      return {
        patch: {
          observacoes,
          timeline: [...tl, ev],
        },
      };
    }
    default: {
      const k = (acao as { kind?: string }).kind ?? "desconhecida";
      throw new Error(`Ação não suportada: ${k}`);
    }
  }
}

/**
 * Intenções de orçamento da UI V2 (`components/operacoes/lovable/api/os.ts`, também alcançada
 * no servidor por `lib/operacoes-v3/orcamento-actions.ts::gerarOrcamentoDaOS`). A decisão
 * (guarda "já há orçamento real?", orçamento a enviar/aprovar/recusar) é tomada sob a trava
 * da OS, sobre a MESMA visão hidratada que a tela usa (`listOS`) relida nesse instante — um
 * orçamento criado/editado/aprovado durante o `await` do chamador nunca é substituído.
 */
export type IntencaoOrcamentoOS =
  | { kind: "materializar_rascunho_da_os" }
  | { kind: "enviar_ao_cliente" }
  | { kind: "aprovar_pelo_cliente" }
  | { kind: "recusar_pelo_cliente"; motivo?: string };

async function aplicarIntencaoOrcamentoOSSemRedacaoV3(
  storeId: string,
  osId: string,
  intencao: IntencaoOrcamentoOS,
  autor = "Você",
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  await requireOperacaoAuth(storeId, (p) => p.operacoes.editarOs, "Sem permissão para editar a OS.");
  return aplicarPatchOSPayloadSobTrava(storeId, osId, async (_latest, tx) => {
    const row = await tx.ordemServico.findFirst({ where: { id: osId, storeId }, include: { cliente: true } });
    if (!row) throw new Error("OS não encontrada");
    const [atual] = hydrateOSRows<OperacoesOSPayload>([
      {
        id: row.id,
        storeId: row.storeId,
        numero: row.numero ?? null,
        clienteId: row.clienteId ?? null,
        cliente: row.cliente ? { id: row.cliente.id, nome: row.cliente.name } : undefined,
        defeito: row.defeito ?? "",
        status: row.status,
        payload: row.payload as unknown,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        valorTotal: Number(row.valorTotal ?? 0) || 0,
        valorBase: Number(row.valorBase ?? 0) || 0,
      },
    ]);
    if (!atual) throw new Error("OS não encontrada");
    return montarPatchIntencaoOrcamento(atual, intencao, autor);
  });
}

function ehOrcamento(v: unknown): v is Orcamento {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.status !== "string") return false;
  if (!Array.isArray(o.pecas) || !Array.isArray(o.servicos)) return false;
  const desconto = typeof o.desconto === "number" ? o.desconto : Number(o.desconto);
  const total = typeof o.total === "number" ? o.total : Number(o.total);
  return typeof o.criadoEm === "string" && Number.isFinite(desconto) && Number.isFinite(total);
}

function eventoIntencaoOrcamento(tipo: EventoTimeline["tipo"], autor: string, autorTipo: EventoTimeline["autorTipo"], conteudo: string): EventoTimeline {
  return { id: uidLovable("ev"), tipo, autor, autorTipo, conteudo, criadoEm: nowIso() };
}

function montarPatchIntencaoOrcamento(atual: OperacoesOSPayload, intencao: IntencaoOrcamentoOS, autor: string): PatchOSPayloadMontado {
  const tl = readTimelinePayload(atual);
  switch (intencao.kind) {
    case "materializar_rascunho_da_os": {
      const orcAtual = (atual as { orcamento?: Orcamento }).orcamento;
      // Já existe orçamento real persistido — não recriar (no-op sobre o estado atual).
      if (orcAtual && orcAtual.sintetizado !== true) return null;
      const orcamento = buildOrcamentoRascunhoFromOS(atual as unknown as OrdemServico, { uid: uidLovable, nowIso });
      return {
        patch: {
          orcamento,
          timeline: [...tl, eventoIntencaoOrcamento("orcamento_criado", autor, "usuario", "Orçamento gerado a partir dos itens da OS (rascunho editável).")],
        } as Partial<OperacoesOSPayload>,
      };
    }
    case "enviar_ao_cliente": {
      const cur = (atual as { orcamento?: unknown }).orcamento;
      if (!ehOrcamento(cur)) throw new Error("Orçamento inexistente");
      const orcamento = recalcularOrcamentoTotals({ ...cur, status: "enviado", enviadoEm: cur.enviadoEm ?? nowIso() });
      return {
        patch: {
          orcamento,
          timeline: [...tl, eventoIntencaoOrcamento("orcamento_enviado", autor, "usuario", "Orçamento enviado ao cliente.")],
        } as Partial<OperacoesOSPayload>,
      };
    }
    case "aprovar_pelo_cliente": {
      const cur = (atual as { orcamento?: unknown }).orcamento;
      if (!ehOrcamento(cur)) throw new Error("Orçamento inexistente");
      const orcamento = recalcularOrcamentoTotals({ ...cur, status: "aprovado", respondidoEm: nowIso() });
      const base = atual as unknown as OrdemServico;
      const virtual: OrdemServico = { ...base, orcamento, status: "aprovado" };
      const ts = nowIso();
      const garantia = snapshotGarantia(virtual, ts) ?? base.garantia;
      const faturamento = buildFaturamentoFromOrcamento({ os: { id: base.id, codigo: base.codigo }, orcamento, criadoEm: ts });
      return {
        patch: {
          orcamento,
          status: "aprovado",
          garantia,
          timeline: [
            ...tl,
            eventoIntencaoOrcamento("orcamento_aprovado", autor, "cliente", "Orçamento aprovado pelo cliente."),
            eventoIntencaoOrcamento("faturamento_os_pendente", "Sistema", "sistema", "Orçamento aprovado e faturamento pendente criado."),
          ],
          ...faturamento,
        } as Partial<OperacoesOSPayload>,
      };
    }
    case "recusar_pelo_cliente": {
      const cur = (atual as { orcamento?: unknown }).orcamento;
      if (!ehOrcamento(cur)) throw new Error("Orçamento inexistente");
      const orcamento = recalcularOrcamentoTotals({ ...cur, status: "recusado", respondidoEm: nowIso() });
      return {
        patch: {
          orcamento,
          status: "diagnostico",
          timeline: [
            ...tl,
            eventoIntencaoOrcamento("orcamento_recusado", autor, "cliente", intencao.motivo ?? "Orçamento recusado."),
            eventoIntencaoOrcamento("faturamento_os_cancelado", "Sistema", "sistema", "Orçamento recusado; faturamento cancelado."),
          ],
          ...buildFaturamentoRecusadoOrcamento(),
        } as Partial<OperacoesOSPayload>,
      };
    }
  }
}

export async function syncOperacaoItensComOrcamento(storeId: string, osId: string): Promise<void> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  await requireOperacaoAuth(storeId, (p) => p.operacoes.editarOs, "Sem permissão para sincronizar itens da OS.");
  // Orçamento e `estoqueConsumido` relidos sob a trava da OS, dentro do serviço.
  await syncOrdemServicoDraftItensFromOrcamento({ storeId, osId });
}

export type EstoqueOrcamentoIssue = {
  produtoId: string;
  nome: string;
  necessario: number;
  disponivel: number;
};

export async function validateOrcamentoEstoqueAction(
  storeId: string,
  osId: string,
): Promise<{ ok: boolean; issues: EstoqueOrcamentoIssue[] }> {
  await requireModuleAction(storeId, "service", "leitura")

  await requireOperacaoAuth(storeId, (p) => p.hubs.operacoes, "Sem permissão para validar estoque do orçamento.");
  const row = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
  const current = asOperacoesPayload<OperacoesOSPayload>(row?.payload as unknown);
  if (!current) return { ok: true, issues: [] };
  const { items } = await buildEstoqueMovimentosFromOS(current as unknown as OrdemServico);
  const issues: EstoqueOrcamentoIssue[] = [];
  for (const it of items) {
    const p = await prisma.produto.findFirst({
      where: { id: it.produtoId, storeId },
      select: { stock: true, name: true },
    });
    if (!p) {
      issues.push({ produtoId: it.produtoId, nome: it.nome, necessario: it.quantidade, disponivel: 0 });
      continue;
    }
    if (p.stock < it.quantidade) {
      issues.push({ produtoId: it.produtoId, nome: p.name, necessario: it.quantidade, disponivel: p.stock });
    }
  }
  return { ok: issues.length === 0, issues };
}

export type GerarCobrancaModo = "avista" | "parcelado" | "carteira" | "dinheiro_pix_cartao";

export type GerarCobrancaParcelaOS = { numero: number; valor: number; vencimentoIso: string };

function montarParcelasCobranca(total: number, modo: GerarCobrancaModo, numParcelas?: number): GerarCobrancaParcelaOS[] {
  const t = Math.round(Number(total) * 100) / 100;
  const base = new Date();
  if (modo === "parcelado") {
    const n = Math.min(24, Math.max(2, Math.floor(numParcelas ?? 2)));
    const cents = Math.round(t * 100);
    const each = Math.floor(cents / n);
    const rest = cents - each * n;
    const out: GerarCobrancaParcelaOS[] = [];
    for (let i = 0; i < n; i++) {
      const c = each + (i < rest ? 1 : 0);
      const d = new Date(base);
      d.setMonth(d.getMonth() + i + 1);
      d.setHours(12, 0, 0, 0);
      out.push({ numero: i + 1, valor: c / 100, vencimentoIso: d.toISOString() });
    }
    return out;
  }
  const d = new Date(base);
  d.setDate(d.getDate() + 30);
  d.setHours(12, 0, 0, 0);
  return [{ numero: 1, valor: t, vencimentoIso: d.toISOString() }];
}

async function gerarCobrancaOSActionSemRedacaoV3(
  storeId: string,
  osId: string,
  input: { modo: GerarCobrancaModo; numParcelas?: number },
  autor = "Operador",
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  await requireOperacaoAuth(storeId, (p) => p.operacoes.gerarCobranca, "Sem permissão para gerar cobrança.");
  // Mesma exigência do `updateOSPayload` que esta action usava para gravar.
  await requireOperacaoAuth(storeId, (p) => p.operacoes.editarOs, "Sem permissão para editar a OS.");
  const autorCob = await resolveOperador(autor);

  const lockCobranca = await verificarPeriodoFechado(storeId, new Date());
  if (lockCobranca.fechado) {
    throw new Error(
      "Período financeiro fechado. Reabra o fechamento para registrar ou alterar a cobrança desta OS.",
    );
  }

  const formaPagamento =
    input.modo === "carteira"
      ? "carteira"
      : input.modo === "dinheiro_pix_cartao"
        ? "dinheiro_pix_cartao"
        : input.modo === "avista"
          ? "avista"
          : "parcelado";

  // Status, faturamento pendente e total decididos sobre o payload MAIS RECENTE, sob a trava
  // da OS: as parcelas nunca saem de um `faturamentoTotal` anterior a uma revisão concorrente.
  let total = 0;
  const patched = await aplicarPatchOSPayloadSobTrava(storeId, osId, (current) => {
    const st = normalizeOperacaoStatus(current.status);
    const allowed: OSStatus[] = ["aprovado", "em_execucao", "aguardando_peca", "pronta", "entregue"];
    if (!allowed.includes(st)) {
      throw new Error("Gere cobrança somente com OS aprovada, em execução, pronta ou entregue.");
    }
    const pendenteOk =
      current.faturamentoPendente === true &&
      current.faturamentoStatus === "pendente" &&
      Number(current.faturamentoTotal) > 0;
    if (!pendenteOk) {
      throw new Error("Não há faturamento pendente nesta OS (aprove o orçamento primeiro).");
    }

    total = Number(current.faturamentoTotal);
    const parcelas = montarParcelasCobranca(total, input.modo, input.numParcelas);
    const tl = readTimelinePayload(current);
    const ev: EventoTimeline = {
      id: newTimelineId(),
      tipo: "operacao_cobranca_gerada",
      titulo: "Cobrança",
      autor: autorCob,
      autorTipo: "usuario",
      conteudo: `Cobrança registrada no financeiro (modo: ${input.modo}).`,
      metadata: { modo: input.modo, parcelas: parcelas.length },
      criadoEm: nowIso(),
    };
    return {
      patch: {
        faturamentoModoCobranca: input.modo,
        faturamentoParcelas: parcelas,
        faturamentoFormaPagamento: formaPagamento,
        timeline: [...tl, ev],
      } as Partial<OperacoesOSPayload>,
    };
  });
  const parcelas = Array.isArray(patched.faturamentoParcelas) ? patched.faturamentoParcelas : [];

  void auditOS({
    storeId,
    osId,
    acao: "editar",
    depois: {
      tipo: "cobranca_gerada",
      modo: input.modo,
      formaPagamento,
      parcelas: parcelas.length,
      total,
    },
  });

  const stAfter = normalizeOperacaoStatus(patched.status);
  if (stAfter === "entregue" && patched.garantia?.ativa && (patched.garantia.prazoDias ?? 0) > 0) {
    try {
      await expirarGarantiasVencidas(prisma, { storeId, ordemServicoId: osId });
      const has = await possuiGarantiaAtiva(prisma, { storeId, ordemServicoId: osId });
      if (!has) {
        const created = await criarGarantiaOrdemServicoDb(prisma, {
          storeId,
          ordemServicoId: osId,
          garantia: patched.garantia as Garantia,
        });
        if (created) {
          await appendTimelineEvent<OperacoesOSPayload>(prisma, {
            storeId,
            osId,
            ev: makeTimelineEvent(
              "garantia_gerada",
              `Garantia operacional sincronizada (${created.prazoDias} dias) após registro de cobrança.`,
              { garantiaId: created.id },
            ),
          });
        }
      }
    } catch {
      // Cobrança já persistida; falha de garantia não reverte financeiro.
    }
  }

  const refreshed = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
  const out = asOperacoesPayload<OperacoesOSPayload>(refreshed?.payload as unknown);
  if (!out) return patched;
  return out;
}

async function salvarChecklistTecnicoOperacaoActionSemRedacaoV3(
  storeId: string,
  osId: string,
  checklistTecnico: ChecklistTecnicoItem[],
  autor = "Operador",
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  await requireOperacaoAuth(storeId, (p) => p.operacoes.checklist, "Sem permissão para editar o checklist técnico.");
  const autorCh = await resolveOperador(autor);
  const existing = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
  const current = asOperacoesPayload<OperacoesOSPayload>(existing?.payload as unknown);
  if (!current) throw new Error("OS não encontrada");
  const prev = Array.isArray(current.checklistTecnico) ? current.checklistTecnico : [];
  const allOk = checklistTecnico.length > 0 && checklistTecnico.every((x) => x.ok);
  const wasAllOk = prev.length > 0 && prev.every((x) => x.ok);
  const tl = readTimelinePayload(current);
  const timeline =
    allOk && !wasAllOk
      ? [
          ...tl,
          makeTimelineEvent("checklist_finalizado", `Checklist técnico concluído (${checklistTecnico.length} itens).`, {
            autor: autorCh,
          }),
        ]
      : tl;
  return updateOSPayload(storeId, osId, { checklistTecnico, timeline } as Partial<OperacoesOSPayload>);
}

async function confirmarRetiradaOperacaoActionSemRedacaoV3(
  storeId: string,
  osId: string,
  input: RetiradaCliente,
  autor = "Operador",
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  await requireOperacaoAuth(storeId, (p) => p.operacoes.retirada, "Sem permissão para registrar retirada.");
  const autorRt = await resolveOperador(autor);
  const existing = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
  const current = asOperacoesPayload<OperacoesOSPayload>(existing?.payload as unknown);
  if (!current) throw new Error("OS não encontrada");
  const tl = readTimelinePayload(current);
  const retirada: RetiradaCliente = {
    confirmado: Boolean(input.confirmado),
    retiradoPor: input.retiradoPor?.trim() || undefined,
    retiradoEm: input.confirmado ? (input.retiradoEm ?? nowIso()) : undefined,
    observacao: input.observacao?.trim() || undefined,
    assinaturaTexto: input.assinaturaTexto?.trim() || undefined,
  };
  const nome = retirada.retiradoPor?.trim();
  const timeline = input.confirmado
    ? [
        ...tl,
        makeTimelineEvent(
          "retirada_confirmada",
          nome ? `Retirada confirmada por ${nome}.` : "Retirada confirmada.",
          { autor: autorRt },
        ),
      ]
    : tl;
  return updateOSPayload(storeId, osId, { retirada, timeline } as Partial<OperacoesOSPayload>);
}

export async function registrarDocumentoImpressoAction(
  storeId: string,
  osId: string,
  autor = "Operador",
): Promise<void> {
  await requireModuleAction(storeId, "service", "leitura")

  await requireOperacaoAuth(
    storeId,
    (p) => p.operacoes.editarOs,
    "Sem permissão para registrar impressão de documento.",
  );
  const autorDoc = await resolveOperador(autor);
  await appendTimelineEvent<OperacoesOSPayload>(prisma, {
    storeId,
    osId,
    ev: makeTimelineEvent("documento_impresso", "Documento operacional impresso ou copiado.", { autor: autorDoc }),
  });
  revalidatePath("/dashboard/operacoes-v2");
}

async function salvarPreferenciaGarantiaOperacionalActionSemRedacaoV3(
  storeId: string,
  osId: string,
  input: { modo: GarantiaOperacionalModo; prazoCustom?: number },
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  await requireOperacaoAuth(
    storeId,
    (p) => p.operacoes.garantia,
    "Sem permissão para alterar preferências de garantia operacional.",
  );
  return updateOSPayload(storeId, osId, {
    garantiaOperacionalModo: input.modo,
    garantiaOperacionalPrazoCustom: input.modo === "personalizada" ? input.prazoCustom : undefined,
  } as Partial<OperacoesOSPayload>);
}

async function criarGarantiaOperacionalManualActionSemRedacaoV3(
  storeId: string,
  osId: string,
  input: { prazoDias: number; observacoes?: string },
  autor = "Operador",
): Promise<OperacoesOSPayload> {
  await requireModuleAction(storeId, "service", "escrita_operacional")

  await requireOperacaoAuth(storeId, (p) => p.operacoes.garantia, "Sem permissão para registrar garantia operacional.");
  const autorG = await resolveOperador(autor);
  const existing = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
  const current = asOperacoesPayload<OperacoesOSPayload>(existing?.payload as unknown);
  if (!current) throw new Error("OS não encontrada");
  const st = normalizeOperacaoStatus(current.status);
  if (!["pronta", "entregue"].includes(st)) {
    throw new Error("Garantia manual disponível apenas com OS pronta ou entregue.");
  }
  const dias = Math.min(3650, Math.max(1, Math.trunc(Number(input.prazoDias))));
  const inicio = current.entregueEm ?? nowIso();
  const fim = new Date(inicio);
  fim.setDate(fim.getDate() + dias);
  const garantia: Garantia = {
    ...(current.garantia ?? { ativa: false }),
    ativa: true,
    prazoDias: dias,
    inicioEm: inicio,
    fimEm: fim.toISOString(),
    termo: current.garantia?.termo ?? `Garantia operacional de ${dias} dias (registro manual).`,
  };
  await updateOSPayload(storeId, osId, { garantia } as Partial<OperacoesOSPayload>);
  try {
    await expirarGarantiasVencidas(prisma, { storeId, ordemServicoId: osId });
    const created = await criarGarantiaOrdemServicoDb(prisma, {
      storeId,
      ordemServicoId: osId,
      garantia,
      observacoes: input.observacoes,
    });
    if (created) {
      await appendTimelineEvent<OperacoesOSPayload>(prisma, {
        storeId,
        osId,
        ev: makeTimelineEvent(
          "garantia_gerada",
          `Garantia operacional registrada manualmente (${created.prazoDias} dias).`,
          { garantiaId: created.id, autor: autorG },
        ),
      });
    }
  } catch {
    // Payload já atualizado; persistência de linha em garantia é best-effort.
  }
  const refreshed = await prisma.ordemServico.findFirst({ where: { id: osId, storeId }, select: { payload: true } });
  const out = asOperacoesPayload<OperacoesOSPayload>(refreshed?.payload as unknown);
  if (!out) throw new Error("OS não encontrada");
  revalidatePath("/dashboard/operacoes-v2");
  return out;
}

// ── Vendas (para o HUB de Operações) ─────────────────────────────────────────

function safePayloadObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

export async function listVendasHub(storeId: string): Promise<Venda[]> {
  await requireModuleAction(storeId, "sales", "leitura")

  await requireOperacaoAuth(storeId, (p) => p.hubs.vendas, "Sem permissão para listar vendas.");
  const rows = await prisma.venda.findMany({
    where: { storeId },
    include: { itens: true },
    orderBy: { at: "desc" },
    take: 200,
  })
  return rows.map((r) => {
    const pl = safePayloadObj(r.payload)
    const itens: PecaUsada[] = Array.isArray(pl?.itens)
      ? (pl!.itens as PecaUsada[])
      : r.itens.map((i) => ({
          id: i.inventoryId ?? i.id,
          nome: i.nome,
          quantidade: i.quantidade,
          valorUnitario: i.precoUnitario,
        }))
    const servicos: Servico[] = Array.isArray(pl?.servicos) ? (pl!.servicos as Servico[]) : []
    return {
      id: r.id,
      storeId: r.storeId,
      numero: r.pedidoId,
      clienteId: (pl?.clienteId as string) ?? "",
      origem: ((pl?.origem as VendaOrigem | undefined) ?? "balcao") as VendaOrigem,
      origemRefId: (pl?.origemRefId as string | undefined),
      itens,
      servicos,
      desconto: typeof pl?.desconto === "number" ? pl.desconto : 0,
      total: r.total,
      status: ((pl?.status as VendaStatus | undefined) ?? "emitida") as VendaStatus,
      criadoEm: r.at.toISOString(),
      pagoEm: (pl?.pagoEm as string | undefined),
    }
  })
}

export async function criarVendaDeOSAction(os: OrdemServico): Promise<Venda> {
  await requireModuleAction(os.storeId, "service", "escrita_operacional")

  if (!os.orcamento) throw new Error("OS sem orçamento — impossível faturar");
  const orcamento = os.orcamento
  await requireOperacaoAuth(
    os.storeId,
    (p) => p.hubs.vendas && p.operacoes.editarOs,
    "Sem permissão para criar venda a partir da OS.",
  );
  // Resolve nome do cliente sem cair em ID quando o snapshot do payload não trouxe nome.
  const clienteNomeOS = (os.cliente?.nome ?? "").trim()
  const clienteIdOS = (os.clienteId ?? "").trim() || null
  const clienteLocal = clienteIdOS ? await prisma.cliente.findFirst({ where: { id: clienteIdOS, storeId: os.storeId }, select: { name: true } }) : null
  if (clienteIdOS && !clienteLocal) throw new Error("Cliente não encontrado nesta unidade.")
  const clienteNomeFallback = clienteLocal?.name?.trim() ?? ""

  const year = new Date().getFullYear();
  const gate = resolveSaleNumberingWriter()
  const numberingV2 = gate.writer === SALE_WRITER_FLOW.V2
  // Writer V1: contrato legado VND-{ano}-{count+1}. Writer V2: mesma série server-side do PDV.
  const pedidoIdLegado = numberingV2
    ? null
    : `VND-${year}-${((await prisma.venda.count({ where: { storeId: os.storeId } })) + 1).toString().padStart(5, "0")}`
  const clienteNome = clienteNomeOS || clienteNomeFallback || "Cliente"
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const payload: any = {
    clienteId: clienteIdOS,
    origem: "os",
    origemRefId: os.id,
    itens: orcamento.pecas,
    servicos: orcamento.servicos,
    desconto: orcamento.desconto,
    status: "emitida",
  }
  const venda = numberingV2
    ? await prisma.$transaction(async (tx) => {
        const numbering = await allocateSaleNumberForWriter(tx, os.storeId)
        payload.id = numbering.pedidoId
        return tx.venda.create({
          data: {
            storeId: os.storeId,
            pedidoId: numbering.pedidoId,
            total: orcamento.total,
            clienteNome,
            ...(clienteIdOS ? { clienteId: clienteIdOS } : {}),
            payload,
            serieVendaId: numbering.serieVendaId,
            anoNumero: numbering.anoNumero,
            numeroSequencial: numbering.numeroSequencial,
            numeradaEm: new Date(),
            numeracaoOrigem: "SERVER_V1",
            itens: {
              create: orcamento.pecas.map((p) => ({
                inventoryId: p.produtoId ?? p.id,
                nome: p.nome,
                quantidade: p.quantidade,
                precoUnitario: p.valorUnitario ?? 0,
                lineTotal: p.quantidade * (p.valorUnitario ?? 0),
              })),
            },
          },
        })
      })
    : await prisma.venda.create({
    data: {
      storeId: os.storeId,
      pedidoId: pedidoIdLegado!,
      total: orcamento.total,
      clienteNome,
      // FK real Venda → Cliente (Goal 4 Cadastros). Mantém o vínculo histórico
      // mesmo se o nome do cliente mudar depois no cadastro.
      ...(clienteIdOS ? { clienteId: clienteIdOS } : {}),
      payload,
      itens: {
        create: orcamento.pecas.map((p) => ({
          inventoryId: p.produtoId ?? p.id,
          nome: p.nome,
          quantidade: p.quantidade,
          precoUnitario: p.valorUnitario ?? 0,
          lineTotal: p.quantidade * (p.valorUnitario ?? 0),
        })),
      },
    },
  })
  const pedidoId = venda.pedidoId
  return {
    id: venda.id,
    storeId: venda.storeId,
    numero: pedidoId,
    clienteId: os.clienteId,
    origem: "os",
    origemRefId: os.id,
    itens: orcamento.pecas,
    servicos: orcamento.servicos,
    desconto: orcamento.desconto,
    total: orcamento.total,
    status: "emitida",
    criadoEm: venda.at.toISOString(),
  }
}


// ─── SEC-02 (C6): respostas sem custo para quem não tem `operacoes.verCustos` ─────────────
// A gravação já ignora custo vindo do cliente (persistido por id / cadastro), então o payload
// redigido devolvido à tela não apaga custo ao ser reenviado.
export async function listOS(...args: Parameters<typeof listOSSemRedacaoV3>): ReturnType<typeof listOSSemRedacaoV3> {
  const r = await listOSSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return r.map((os) => redigirCustosOSV3(os, pode));
}
export async function updateOSStatus(...args: Parameters<typeof updateOSStatusSemRedacaoV3>): ReturnType<typeof updateOSStatusSemRedacaoV3> {
  const r = await updateOSStatusSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return redigirCustosOSV3(r, pode);
}
export async function applyOperacaoHubAcao(...args: Parameters<typeof applyOperacaoHubAcaoSemRedacaoV3>): ReturnType<typeof applyOperacaoHubAcaoSemRedacaoV3> {
  const r = await applyOperacaoHubAcaoSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return redigirCustosOSV3(r, pode);
}
export async function aplicarIntencaoOrcamentoOS(...args: Parameters<typeof aplicarIntencaoOrcamentoOSSemRedacaoV3>): ReturnType<typeof aplicarIntencaoOrcamentoOSSemRedacaoV3> {
  const r = await aplicarIntencaoOrcamentoOSSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return redigirCustosOSV3(r, pode);
}
export async function gerarCobrancaOSAction(...args: Parameters<typeof gerarCobrancaOSActionSemRedacaoV3>): ReturnType<typeof gerarCobrancaOSActionSemRedacaoV3> {
  const r = await gerarCobrancaOSActionSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return redigirCustosOSV3(r, pode);
}
export async function salvarChecklistTecnicoOperacaoAction(...args: Parameters<typeof salvarChecklistTecnicoOperacaoActionSemRedacaoV3>): ReturnType<typeof salvarChecklistTecnicoOperacaoActionSemRedacaoV3> {
  const r = await salvarChecklistTecnicoOperacaoActionSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return redigirCustosOSV3(r, pode);
}
export async function confirmarRetiradaOperacaoAction(...args: Parameters<typeof confirmarRetiradaOperacaoActionSemRedacaoV3>): ReturnType<typeof confirmarRetiradaOperacaoActionSemRedacaoV3> {
  const r = await confirmarRetiradaOperacaoActionSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return redigirCustosOSV3(r, pode);
}
export async function salvarPreferenciaGarantiaOperacionalAction(...args: Parameters<typeof salvarPreferenciaGarantiaOperacionalActionSemRedacaoV3>): ReturnType<typeof salvarPreferenciaGarantiaOperacionalActionSemRedacaoV3> {
  const r = await salvarPreferenciaGarantiaOperacionalActionSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return redigirCustosOSV3(r, pode);
}
export async function criarGarantiaOperacionalManualAction(...args: Parameters<typeof criarGarantiaOperacionalManualActionSemRedacaoV3>): ReturnType<typeof criarGarantiaOperacionalManualActionSemRedacaoV3> {
  const r = await criarGarantiaOperacionalManualActionSemRedacaoV3(...args);
  const pode = await podeVerCustosV3(args[0]);
  return redigirCustosOSV3(r, pode);
}
