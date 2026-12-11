import type { OSStatus } from "@/types/os";

/**
 * Status canônico operacional (Operações HUB V2).
 *
 * - Não altera banco (Prisma enum continua com 4 estados).
 * - Preserva granularidade em `payload.operacaoStatus` quando disponível.
 */
export type OperacaoStatusCanonico = OSStatus;

export type PrismaOSStatus = "Aberto" | "EmAnalise" | "Pronto" | "Entregue" | "Cancelada";

export const OPERACAO_STATUS_PIPELINE: OperacaoStatusCanonico[] = [
  "aberta",
  "diagnostico",
  "aguardando_aprovacao",
  "aprovado",
  "em_execucao",
  "aguardando_peca",
  "pronta",
  "entregue",
  "cancelada",
];

export type OperacaoStatusMeta = {
  id: OperacaoStatusCanonico;
  label: string;
  description: string;
  order: number;
  /** Classe utilitária (tokens) para badges (não obrigatório para UI atual). */
  badgeClass: string;
  /** Status Prisma compatível (colapsado). */
  prisma: PrismaOSStatus;
  /** Se é estado final no pipeline operacional. */
  final: boolean;
};

const META: Record<OperacaoStatusCanonico, OperacaoStatusMeta> = {
  aberta: {
    id: "aberta",
    label: "Aberto",
    description: "OS recém-criada, aguardando triagem",
    order: 10,
    badgeClass: "border-border bg-muted text-muted-foreground",
    prisma: "Aberto",
    final: false,
  },
  diagnostico: {
    id: "diagnostico",
    label: "Diagnóstico",
    description: "Técnico avaliando o equipamento",
    order: 20,
    badgeClass: "border-sky-500/20 bg-sky-500/10 text-sky-600",
    prisma: "EmAnalise",
    final: false,
  },
  aguardando_aprovacao: {
    id: "aguardando_aprovacao",
    label: "Aguardando aprovação",
    description: "Orçamento enviado ou aguardando resposta do cliente",
    order: 30,
    badgeClass: "border-amber-500/20 bg-amber-500/10 text-amber-600",
    prisma: "EmAnalise",
    final: false,
  },
  aprovado: {
    id: "aprovado",
    label: "Aprovado",
    description: "Orçamento aprovado; aguardando início do serviço",
    order: 35,
    badgeClass: "border-teal-500/20 bg-teal-500/10 text-teal-600",
    prisma: "EmAnalise",
    final: false,
  },
  em_execucao: {
    id: "em_execucao",
    label: "Em execução",
    description: "Reparo em andamento",
    order: 40,
    badgeClass: "border-indigo-500/20 bg-indigo-500/10 text-indigo-600",
    prisma: "EmAnalise",
    final: false,
  },
  aguardando_peca: {
    id: "aguardando_peca",
    label: "Aguardando peça",
    description: "Serviço pausado aguardando peça",
    order: 45,
    badgeClass: "border-amber-500/20 bg-amber-500/10 text-amber-700",
    prisma: "EmAnalise",
    final: false,
  },
  pronta: {
    id: "pronta",
    label: "Pronto",
    description: "Pronto para retirada/entrega",
    order: 50,
    badgeClass: "border-emerald-500/20 bg-emerald-500/10 text-emerald-600",
    prisma: "Pronto",
    final: false,
  },
  entregue: {
    id: "entregue",
    label: "Entregue",
    description: "Equipamento devolvido ao cliente",
    order: 60,
    badgeClass: "border-emerald-500/20 bg-emerald-500/10 text-emerald-600",
    prisma: "Entregue",
    final: true,
  },
  cancelada: {
    id: "cancelada",
    label: "Cancelada",
    description: "OS encerrada/cancelada",
    order: 70,
    badgeClass: "border-rose-500/20 bg-rose-500/10 text-rose-600",
    prisma: "Aberto",
    final: true,
  },
};

const ALIASES: Record<string, OperacaoStatusCanonico> = {
  // variações comuns
  aberto: "aberta",
  recebida: "aberta",
  novo: "aberta",
  "em_analise": "diagnostico",
  "em-analise": "diagnostico",
  "em_reparo": "em_execucao",
  pronto: "pronta",
  finalizado: "entregue",
};

export function normalizeOperacaoStatus(raw: unknown): OperacaoStatusCanonico {
  if (raw == null) return "aberta";
  if (typeof raw !== "string") return "aberta";
  const s = raw.trim();
  if (!s) return "aberta";
  if ((OPERACAO_STATUS_PIPELINE as string[]).includes(s)) return s as OperacaoStatusCanonico;
  const k = s.toLowerCase();
  return ALIASES[k] ?? "aberta";
}

export function getOperacaoStatusMeta(s: unknown): OperacaoStatusMeta {
  const id = normalizeOperacaoStatus(s);
  return META[id];
}

export function getOperacaoStatusLabel(s: unknown): string {
  return getOperacaoStatusMeta(s).label;
}

/**
 * OPS-V3-A3 · D-ENUM — a coluna só recebe `Cancelada` com a flag de servidor
 * `OS_STATUS_CANCELADA_COLUNA=1`, ligada DEPOIS que a migration aditiva estiver aplicada e o
 * código compatível estiver no ar (um cliente Prisma antigo não lê o valor novo). Sem a flag, o
 * comportamento histórico (`Aberto`) é preservado.
 */
export function colunaCanceladaAtiva(): boolean {
  return typeof process !== "undefined" && process.env?.OS_STATUS_CANCELADA_COLUNA === "1";
}

export function operacaoStatusToPrismaStatus(s: unknown): PrismaOSStatus {
  const meta = getOperacaoStatusMeta(s);
  if (meta.id === "cancelada" && colunaCanceladaAtiva()) return "Cancelada";
  return meta.prisma;
}

export function prismaStatusToOperacaoStatus(s: unknown): OperacaoStatusCanonico {
  if (s === "Pronto") return "pronta";
  if (s === "Entregue") return "entregue";
  if (s === "EmAnalise") return "diagnostico";
  if (s === "Cancelada") return "cancelada";
  return "aberta";
}

export function isFinalOperacaoStatus(s: unknown): boolean {
  return getOperacaoStatusMeta(s).final;
}

export function canTransitionOperacaoStatus(from: unknown, to: unknown): boolean {
  const a = normalizeOperacaoStatus(from);
  const b = normalizeOperacaoStatus(to);
  if (a === b) return true;
  if (isFinalOperacaoStatus(a)) return false;
  // regra conservadora: permite avançar na ordem, ou cancelar a qualquer momento (exceto estados finais já bloqueados acima)
  if (b === "cancelada") return true;
  return META[b].order >= META[a].order;
}
