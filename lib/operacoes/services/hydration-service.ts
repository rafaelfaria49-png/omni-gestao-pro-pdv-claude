import type { GarantiaOrdemServicoLeitura, Orcamento, OrdemServico, OSStatus, PecaUsada } from "@/types/os";
import type { ServicoV3 } from "@/lib/operacoes-v3/orcamento-model";
import { normalizeOperacaoStatus, prismaStatusToOperacaoStatus } from "@/components/operacoes/lovable/utils/os-status";
import { asOperacoesPayload } from "@/lib/operacoes/services/os-helpers";
import { descontoDaAbertura } from "@/lib/operacoes/services/orcamento-builder";

export type PrismaOSRow = {
  id: string;
  storeId: string;
  numero: string | null;
  clienteId: string | null;
  defeito: string;
  status: "Aberto" | "EmAnalise" | "Pronto" | "Entregue" | "Cancelada";
  payload: unknown;
  createdAt: Date;
  updatedAt: Date;
  /** Colunas Prisma — usadas quando o JSONB não traz clienteId/orçamento fiéis. */
  valorTotal: number;
  valorBase: number;
  /** `nome` opcional: chamadores podem passar o snapshot `{id,nome}` (ordens.ts)
   *  ou o registro Prisma cru via spread (route.ts) — só `nome` é consumido aqui. */
  cliente?: { id: string; nome?: string } | null;
  /** Coluna `equipamento` (string plana) — usada como fallback quando payload.aparelho está vazio. */
  equipamento?: string;
  /** Itens Prisma (quando a leitura inclui `itens`). */
  itensPersistidos?: {
    id: string;
    tipo: string;
    descricao: string;
    quantidade: number;
    precoUnitario: number;
    produtoId: string | null;
  }[];
  garantiasOperacionais?: {
    id: string;
    storeId: string;
    ordemServicoId: string;
    prazoDias: number;
    cobertura: string;
    observacoes: string;
    dataInicio: Date;
    dataFim: Date;
    status: string;
    createdAt: Date;
  }[];
};

/**
 * Preferência: FK `ordens_servico.clienteId` (fonte multi-tenant), depois payload.
 * Payloads antigos costumam ter `clienteId` vazio com cliente só no snapshot.
 */
function resolveClienteId(m: OrdemServico, r: PrismaOSRow): string {
  const fk = r.clienteId?.trim();
  if (fk) return fk;
  const pid = (m.clienteId ?? "").trim();
  if (pid) return pid;
  const snap = (m.cliente?.id ?? "").trim();
  if (snap) return snap;
  return "";
}

/**
 * Preenche orçamento/totais quando o payload tem shell vazio mas Prisma ou `servicosCatalogo` têm valor.
 * Não sobrescreve orçamentos com linhas ou total já > 0.
 */
function mergeOrcamentoFromPrismaRow(r: PrismaOSRow, m: OrdemServico): Orcamento | undefined {
  const dbTotal = Number(r.valorTotal ?? 0) || 0;
  const dbBase = Number(r.valorBase ?? 0) || 0;
  const monetaryFallback = dbTotal > 0 ? dbTotal : dbBase;

  const cur = m.orcamento;
  if (cur) {
    const lineCount = (cur.pecas?.length ?? 0) + (cur.servicos?.length ?? 0);
    const declared = typeof cur.total === "number" ? cur.total : 0;
    if (lineCount > 0 || declared > 0) return undefined;
  }

  const cat = Array.isArray(m.servicosCatalogo) ? m.servicosCatalogo : [];
  const pecasPayload = Array.isArray(m.pecas) ? m.pecas : [];

  let servicos: ServicoV3[] = cat.map((s, i) => ({
    id: s.servicoId || `cat_${i}`,
    descricao: s.descricao,
    valor: s.valorVenda,
    desconto: 0,
    prazoGarantiaDias: s.prazoGarantiaDias,
    termoGarantia: s.termoGarantia,
    // Custo conhecido do intake (GOAL OPS-V4-MULTI-SERVICOS-CONTRACT-002);
    // linha legada sem custo → sem `custoV3` (UNKNOWN, nunca zero inventado).
    ...(typeof s.custoInterno === "number" ? { custoV3: Math.max(0, s.custoInterno) } : {}),
    // Snapshots opcionais da linha; ausentes em payloads legados — nunca viram SLA.
    ...(s.prazoTexto ? { prazoTexto: s.prazoTexto } : {}),
    ...(s.catalogoServicoId ? { catalogoServicoId: s.catalogoServicoId } : {}),
  }));
  // Peças entram no orçamento sintetizado E no total. Antes eram ignoradas — uma OS
  // só com peças (ou com a maior parte do valor em peças) aparecia como R$ 0,00.
  const pecas: PecaUsada[] = pecasPayload.map((p) => ({ ...p }));

  // Sem nenhuma linha real: cai para o valor monetário registrado no Prisma (serviço
  // genérico) ou não sintetiza nada.
  if (servicos.length === 0 && pecas.length === 0) {
    if (monetaryFallback > 0) {
      servicos = [{ id: `svc_${r.id}`, descricao: "Serviços (valor registrado)", valor: monetaryFallback, desconto: 0 }];
    } else {
      return undefined;
    }
  }

  const sumServ = servicos.reduce((acc, s) => acc + Math.max(0, s.valor - (s.desconto ?? 0)), 0);
  const sumPecas = pecas.reduce(
    (acc, p) => acc + Math.max(0, (p.quantidade || 0) * (p.valorUnitario || 0) - (p.desconto ?? 0)),
    0,
  );
  const daAbertura = cur ? 0 : descontoDaAbertura(m as Parameters<typeof descontoDaAbertura>[0], sumServ + sumPecas);
  const total = daAbertura > 0 ? sumServ + sumPecas - daAbertura : Math.max(sumServ + sumPecas, monetaryFallback);

  const baseOrc: Orcamento =
    cur ??
    ({
      id: `orc_${r.id}`,
      status: "aprovado",
      pecas: [],
      servicos: [],
      desconto: 0,
      total: 0,
      criadoEm: m.criadoEm,
      atualizadoEm: m.atualizadoEm,
    } as Orcamento);

  return {
    ...baseOrc,
    pecas,
    servicos,
    desconto: daAbertura || (typeof baseOrc.desconto === "number" ? baseOrc.desconto : 0),
    total,
    atualizadoEm: m.atualizadoEm,
    // Prévia derivada dos itens da OS — o painel oferece "Gerar orçamento" para materializar
    // um rascunho editável (PASSO 1). NÃO é um orçamento real persistido no payload.
    sintetizado: true,
  };
}

/**
 * OPS-V3-A3 · P-4 — status EFETIVO na leitura: `ativa` com `dataFim` no passado é lida como
 * `expirada` (sem gravar nada). A expiração persistida continua a cargo dos writers.
 */
export function statusEfetivoGarantiaOperacional(status: string, dataFim: Date, agora: Date = new Date()): GarantiaOrdemServicoLeitura["status"] {
  if (status === "ativa" && dataFim.getTime() < agora.getTime()) return "expirada";
  return status as GarantiaOrdemServicoLeitura["status"];
}

function mapGarantiasOperacionais(
  rows: NonNullable<PrismaOSRow["garantiasOperacionais"]>,
): GarantiaOrdemServicoLeitura[] {
  const agora = new Date();
  return rows.map((r) => ({
    id: r.id,
    ordemServicoId: r.ordemServicoId,
    storeId: r.storeId,
    prazoDias: r.prazoDias,
    cobertura: r.cobertura,
    observacoes: r.observacoes,
    dataInicio: r.dataInicio.toISOString(),
    dataFim: r.dataFim.toISOString(),
    status: statusEfetivoGarantiaOperacional(r.status, r.dataFim, agora),
    createdAt: r.createdAt.toISOString(),
  }));
}

function applyPrismaEnrichment<T extends OrdemServico & { operacaoStatus?: OSStatus }>(
  r: PrismaOSRow,
  base: T,
  effective: OSStatus
): T {
  const m = base as unknown as OrdemServico;
  const clienteId = resolveClienteId(m, r);
  const storeId = r.storeId || m.storeId;
  let next = {
    ...base,
    clienteId,
    storeId,
    status: effective as unknown as T["status"],
    operacaoStatus: effective,
    prismaValorBase: r.valorBase,
    prismaValorTotal: r.valorTotal,
  } as T;
  // Propaga nome real do cliente (join FK) se disponível
  if (r.cliente?.id && r.cliente?.nome) {
    const clienteAtual = (next as unknown as OrdemServico).cliente
    if (!clienteAtual?.nome || clienteAtual.nome === "—") {
      next = {
        ...next,
        cliente: { ...((next as unknown as OrdemServico).cliente ?? {}), id: r.cliente.id, nome: r.cliente.nome },
      } as T
    }
  }
  // Enrich equipamento when payload.aparelho has no marca/modelo
  const eq = (next as unknown as OrdemServico).equipamento
  if (!eq?.marca && !eq?.modelo) {
    const resolved = resolveEquipamento(r.payload, r.equipamento ?? "", r.id)
    next = {
      ...next,
      equipamento: { ...(eq ?? {}), ...resolved, defeitoRelatado: eq?.defeitoRelatado || r.defeito || "" },
    } as T
  }
  const orc = mergeOrcamentoFromPrismaRow(r, next as unknown as OrdemServico);
  if (orc) {
    next = { ...next, orcamento: orc } as T;
  }
  if (Array.isArray(r.itensPersistidos) && r.itensPersistidos.length > 0) {
    next = { ...next, itensPersistidos: r.itensPersistidos } as T;
  }
  if (Array.isArray(r.garantiasOperacionais) && r.garantiasOperacionais.length > 0) {
    next = { ...next, garantiasOperacionais: mapGarantiasOperacionais(r.garantiasOperacionais) } as T;
  }
  return next;
}

function resolveEquipamento(
  payload: unknown,
  prismaEquipamento: string,
  osId: string,
): { id: string; tipo: string; marca: string; modelo: string; defeitoRelatado: string } {
  const baseId = `eq_${osId}`
  const ap = (payload as Record<string, unknown> | null)?.aparelho as Record<string, unknown> | undefined
  if (ap && typeof ap === "object") {
    const tipo = String(ap.tipo ?? "").trim() || "CELULAR"
    const marca = String(ap.marca ?? "").trim()
    const modelo = String(ap.modelo ?? "").trim()
    if (marca || modelo) {
      return { id: baseId, tipo, marca, modelo, defeitoRelatado: "" }
    }
  }
  const parts = prismaEquipamento.trim().split(/\s+/)
  if (parts.length >= 2) {
    const marca = parts[0] ?? ""
    const modelo = parts.slice(1).join(" ")
    return { id: baseId, tipo: "CELULAR", marca, modelo, defeitoRelatado: "" }
  }
  return { id: baseId, tipo: "—", marca: "", modelo: "", defeitoRelatado: prismaEquipamento }
}

/**
 * Hidrata rows do Prisma em `OperacoesOSPayload` (mantém o comportamento do listOS atual).
 * Mantém a regra de status granular: prefere `payload.operacaoStatus`, depois `payload.status`, senão converte do enum Prisma.
 */
export function hydrateOSRows<T extends OrdemServico & { operacaoStatus?: OSStatus }>(rows: PrismaOSRow[]): T[] {
  const out: T[] = [];

  for (const r of rows) {
    const parsed = asOperacoesPayload<T>(r.payload as unknown);
    if (parsed) {
      const p = parsed as unknown as T & { operacaoStatus?: unknown; status?: unknown };
      const effective = normalizeOperacaoStatus(
        (p.operacaoStatus as OSStatus | undefined) ??
          (p.status as OSStatus | undefined) ??
          prismaStatusToOperacaoStatus(r.status)
      );
      const merged = applyPrismaEnrichment(r, { ...(p as T) }, effective);
      out.push(merged);
      continue;
    }

    const fallbackOperacao = prismaStatusToOperacaoStatus(r.status);
    const shell = {
      id: r.id,
      codigo: r.numero ?? `OS-${new Date(r.createdAt).getFullYear()}-${r.id.slice(-5)}`,
      storeId: r.storeId,
      clienteId: r.clienteId ?? "",
      cliente: { id: r.clienteId ?? "", nome: r.cliente?.nome ?? "—" },
      equipamento: {
        ...resolveEquipamento(r.payload, r.equipamento ?? "", r.id),
        defeitoRelatado: r.defeito ?? "",
      },
      status: fallbackOperacao as unknown as T["status"],
      operacaoStatus: fallbackOperacao,
      prioridade: "media",
      origem: "manual",
      sla: { prazo: r.updatedAt.toISOString(), status: "ok" },
      pecas: [],
      observacoes: [],
      anexos: [],
      timeline: [],
      garantia: { ativa: false },
      criadoEm: r.createdAt.toISOString(),
      atualizadoEm: r.updatedAt.toISOString(),
    } as unknown as T;
    out.push(applyPrismaEnrichment(r, shell, fallbackOperacao));
  }

  return out;
}
