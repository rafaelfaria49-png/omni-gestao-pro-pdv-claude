"use server";

// ============================================================================
// OPS-V3-PRODUCT-CLOSURE-A3-001 · D-CAIXA-1 / D-CAIXA-2 (aprovadas pelo Founder)
// ----------------------------------------------------------------------------
// Leituras do perfil Caixa para receber e entregar OS no caixa: localizar a OS da PRÓPRIA
// loja, ver o resumo financeiro e reimprimir o comprovante. Gate: `pdv.receberOs` (ou quem já
// opera cobrança de OS). Nada aqui grava. Projeções SEM senha, credenciais, fotos, checklist,
// diagnóstico, custos ou dados técnicos — só número, cliente, equipamento, status e valores.
// Receber e entregar ficam nos writers oficiais (`receberOSNoCaixaV3`, `entregarOSNoCaixaV3`).
// ============================================================================

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { assertActiveStoreId } from "@/lib/operacoes/assert-active-store";
import { registroFinanceiroDaEmpresa } from "@/lib/gastos/financeiro-scope";
import { sumPagamentosFromHistoricoPayload } from "@/lib/financeiro/services/contas-receber-service";
import { lerReciboPersistidoV4 } from "@/lib/operacoes-v4/recibo-persistido-v4";
import type { OrdemServico } from "@/types/os";
import { localKeyContaReceberOSV3, type ComprovanteReciboV3 } from "./payment-model";
import { statusV3FromOS } from "./status-machine";
import { autorizadaParaEntregaFinanceiraV3, projetarEntregaFinanceiraV3 } from "./delivery-financial-guard";
import { dispensaPreAutorizadaPorSupervisorV3, lerAberturaSessaoCaixaV3 } from "./caixa-sessao-autorizacao";
import { globalSupervisorPinListedForStore } from "@/lib/auth/supervisor-authorization";
import { SUPERVISOR_ROLE_FILTER } from "@/lib/auth/verify-supervisor-pin";

const SEM_PERMISSAO_CAIXA_OS = "Seu perfil não pode consultar OS no caixa.";
const LIMITE_BUSCA = 20;

export type OSCaixaResumoV3 = {
  osId: string;
  numero: string;
  cliente: string;
  equipamento: string;
  /** Status operacional da OS (V3). */
  status: string;
  total: number | null;
  recebido: number | null;
  saldo: number | null;
  /** Tecnicamente liberada (Pronta/Recebida) E aprovada pela guarda financeira oficial agora. */
  entregavel: boolean;
  /** Motivo do bloqueio de entrega, quando houver (texto operacional). */
  motivoBloqueioEntrega?: string;
  /**
   * SECURITY-004: saldo JÁ formalizado a prazo pelo gerente (guarda oficial). A entrega no caixa
   * não quita nem altera esse saldo — a UI deve mostrar que ele continua em aberto.
   */
  saldoAPrazo?: { valor: number; vencimento: string | null };
};

type Payload = OrdemServico & Record<string, unknown>;

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

async function exigirCaixaOS(storeId: string): Promise<string> {
  const sid = (storeId ?? "").trim();
  assertActiveStoreId(sid, "Caixa · OS");
  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para consultar OS no caixa.");
  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.pdv.receberOs || p.pdv.entregarOs || (p.operacoes.editarOs && p.operacoes.gerarCobranca),
    SEM_PERMISSAO_CAIXA_OS,
  );
  if (!guard.ok) throw new Error(guard.error);
  return sid;
}

/** Supervisores (das dispensas pré-autorizadas destas OS) que AINDA são supervisores — mesma revalidação do writer. */
async function supervisoresAtivosDasDispensas(rows: Array<{ payload: unknown }>): Promise<Set<string>> {
  const ids = [
    ...new Set(
      rows
        .map((r) => ((r.payload as Payload | null)?.entregaSemCobrancaV3 as { supervisorId?: unknown } | undefined)?.supervisorId)
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0),
    ),
  ];
  if (ids.length === 0) return new Set();
  const ativos = await prisma.user.findMany({ where: { id: { in: ids }, ...SUPERVISOR_ROLE_FILTER }, select: { id: true } });
  return new Set(ativos.map((u) => u.id));
}

function resumir(
  sid: string,
  row: { id: string; numero: string | null; equipamento: string; valorTotal: number; payload: unknown },
  titulo: Parameters<typeof projetarEntregaFinanceiraV3>[0]["titulo"],
  supervisoresAtivos: Set<string>,
): OSCaixaResumoV3 {
  const payload = (row.payload && typeof row.payload === "object" ? row.payload : {}) as Payload;
  const status = statusV3FromOS(payload);
  const projecao = projetarEntregaFinanceiraV3({ storeId: sid, osId: row.id, payload, prismaValorTotal: Number(row.valorTotal ?? 0), titulo });
  const liberada = status === "pronta" || status === "recebida";
  // D-CAIXA-2: no caixa, "sem cobrança" só com a dispensa pré-autorizada pelo gerente.
  const semCobrancaSemGerente =
    projecao.decisao === "ALLOW_AUTHORIZED_NO_CHARGE" &&
    (!dispensaPreAutorizadaPorSupervisorV3(payload.entregaSemCobrancaV3, sid) ||
      !globalSupervisorPinListedForStore(sid) ||
      !supervisoresAtivos.has(String((payload.entregaSemCobrancaV3 as { supervisorId?: unknown } | undefined)?.supervisorId ?? "")));
  // SECURITY-004 · AUTHORIZED_CREDIT_DELIVERY=APPROVED: saldo JÁ formalizado a prazo (guarda oficial
  // ALLOW_AUTHORIZED_CREDIT) é entregável no caixa; o saldo continua em aberto no título.
  const creditoFormalizado = projecao.decisao === "ALLOW_AUTHORIZED_CREDIT";
  const financeiroOk = autorizadaParaEntregaFinanceiraV3(projecao.decisao) && !semCobrancaSemGerente;
  const aPrazo = creditoFormalizado ? (payload.aPrazoV3 as { vencimento?: unknown } | undefined) : undefined;
  const recebido = titulo ? sumPagamentosFromHistoricoPayload(titulo.payload) : projecao.totalEsperado == null ? null : 0;
  return {
    osId: row.id,
    numero: texto(row.numero) || texto((payload as { codigo?: unknown }).codigo) || row.id,
    cliente: texto(payload.cliente?.nome) || "Cliente",
    equipamento:
      [texto((payload.equipamento as { marca?: unknown } | undefined)?.marca), texto((payload.equipamento as { modelo?: unknown } | undefined)?.modelo)].filter(Boolean).join(" ") ||
      texto(row.equipamento),
    status,
    total: projecao.totalEsperado,
    recebido,
    saldo: projecao.saldo ?? (projecao.totalEsperado != null && recebido != null ? Math.max(0, projecao.totalEsperado - recebido) : null),
    entregavel: liberada && financeiroOk,
    ...(creditoFormalizado && projecao.saldo != null
      ? { saldoAPrazo: { valor: projecao.saldo, vencimento: texto(aPrazo?.vencimento) || null } }
      : {}),
    ...(!liberada
      ? { motivoBloqueioEntrega: "A OS ainda não foi liberada pela bancada (precisa estar Pronta)." }
      : semCobrancaSemGerente
        ? { motivoBloqueioEntrega: "Entrega sem cobrança no caixa só com a dispensa autorizada pelo gerente." }
        : !financeiroOk
          ? { motivoBloqueioEntrega: projecao.motivoBloqueio || "A cobrança da OS precisa estar em dia para entregar." }
        : {}),
  };
}

async function titulosPorOS(sid: string, osIds: string[]) {
  const keys = osIds.map((id) => localKeyContaReceberOSV3(sid, id));
  const rows = keys.length ? await prisma.contaReceberTitulo.findMany({ where: { storeId: sid, localKey: { in: keys } } }) : [];
  const porKey = new Map(rows.map((t) => [t.localKey ?? "", registroFinanceiroDaEmpresa(t, sid)]));
  return (osId: string) => porKey.get(localKeyContaReceberOSV3(sid, osId)) ?? null;
}

export type SessaoCaixaParaOSV3 = {
  sessaoId: string;
  terminalId: string | null;
  operador: string;
  abertaEm: string;
  /** Aberta por este usuário: recebe sem autorização extra. As demais exigem o PIN do supervisor. */
  propria: boolean;
};

/**
 * D-CAIXA-1: sessões de caixa ABERTAS desta loja, para o Caixa ESCOLHER explicitamente em qual
 * receber (o servidor nunca escolhe). Sem valores, saldo ou movimentação — só identificação.
 */
export async function sessoesCaixaParaReceberOSV3(storeId: string): Promise<SessaoCaixaParaOSV3[]> {
  const sid = await exigirCaixaOS(storeId);
  const session = await auth();
  const usuarioId = session?.user?.id ?? "";
  const rows = await prisma.sessaoCaixa.findMany({
    where: { storeId: sid, status: "ABERTA" },
    orderBy: { abertaEm: "desc" },
    take: 20,
    select: { id: true, terminalId: true, operador: true, abertaEm: true, payload: true },
  });
  return rows.map((r) => ({
    sessaoId: r.id,
    terminalId: r.terminalId ?? null,
    operador: r.operador,
    abertaEm: r.abertaEm.toISOString(),
    propria: !!usuarioId && lerAberturaSessaoCaixaV3(r.payload)?.usuarioId === usuarioId,
  }));
}

/** Localiza OS da própria loja por número ou nome do cliente (até 20). */
export async function buscarOSNoCaixaV3(storeId: string, termo: string): Promise<OSCaixaResumoV3[]> {
  const sid = await exigirCaixaOS(storeId);
  const q = (termo ?? "").trim().slice(0, 80);
  if (q.length < 2) return [];
  const rows = await prisma.ordemServico.findMany({
    where: {
      storeId: sid,
      OR: [
        { numero: { contains: q, mode: "insensitive" } },
        { cliente: { name: { contains: q, mode: "insensitive" } } },
        { payload: { path: ["cliente", "nome"], string_contains: q } },
        { payload: { path: ["codigo"], string_contains: q } },
      ],
    },
    orderBy: { updatedAt: "desc" },
    take: LIMITE_BUSCA,
    select: { id: true, numero: true, equipamento: true, valorTotal: true, payload: true },
  });
  const titulo = await titulosPorOS(sid, rows.map((r) => r.id));
  const supervisores = await supervisoresAtivosDasDispensas(rows);
  return rows.map((r) => resumir(sid, r, titulo(r.id), supervisores));
}

/** Resumo financeiro de UMA OS da própria loja (total, recebido, saldo e se pode entregar). */
export async function resumoOSNoCaixaV3(storeId: string, osId: string): Promise<OSCaixaResumoV3> {
  const sid = await exigirCaixaOS(storeId);
  const id = (osId ?? "").trim();
  const row = await prisma.ordemServico.findFirst({
    where: { id, storeId: sid },
    select: { id: true, numero: true, equipamento: true, valorTotal: true, payload: true },
  });
  if (!row) throw new Error("OS não encontrada nesta loja.");
  const titulo = await titulosPorOS(sid, [row.id]);
  return resumir(sid, row, titulo(row.id), await supervisoresAtivosDasDispensas([row]));
}

/**
 * Comprovante do recebimento VIGENTE mais recente da OS, para (re)impressão no caixa. Só é
 * oferecido quando o acumulado do comprovante gravado pelo writer oficial é o recebido atual
 * do título (um recebimento estornado ou feito fora da OS nunca é reimpresso).
 */
export async function comprovanteOSNoCaixaV3(storeId: string, osId: string): Promise<{ disponivel: true; recibo: ComprovanteReciboV3 } | { disponivel: false; mensagem: string }> {
  const sid = await exigirCaixaOS(storeId);
  const id = (osId ?? "").trim();
  const row = await prisma.ordemServico.findFirst({ where: { id, storeId: sid }, select: { id: true, payload: true } });
  if (!row) throw new Error("OS não encontrada nesta loja.");
  const titulo = (await titulosPorOS(sid, [row.id]))(row.id);
  const recebidoAtual = titulo ? sumPagamentosFromHistoricoPayload(titulo.payload) : 0;
  const leitura = lerReciboPersistidoV4({ os: row.payload as { timeline?: unknown }, recebidoAtual });
  if (leitura.estado === "disponivel") return { disponivel: true, recibo: leitura.persistido.recibo };
  return {
    disponivel: false,
    mensagem: leitura.estado === "sem_recebimento" ? "Esta OS ainda não tem recebimento." : "Não há comprovante válido para o recebimento atual desta OS.",
  };
}
