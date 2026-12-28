"use server";

// ============================================================================
// Operações V3 — OS Workspace Enterprise · write-paths do prontuário
// ----------------------------------------------------------------------------
// Persistem SOMENTE campos operacionais no `payload` (JSONB) + um evento de
// timeline (auditoria). NÃO mudam status, NÃO tocam valorTotal, NÃO disparam
// Financeiro/estoque/garantia/WhatsApp. Gravam payload direto via Prisma —
// deliberadamente SEM usar `updateOSPayload` do V2 (que sincroniza Financeiro).
// Toda gravação relê o payload MAIS RECENTE sob a trava da linha da OS
// (`os-payload-lock`) — nunca regrava um snapshot lido antes de um `await`.
//
//   • salvarChecklistEntradaV3 — payload.checklist + evento checklist_finalizado
//   • salvarEntradaUnicaV3     — payload.checklist + provaEntradaV3.estadoFisico (lista única)
//   • salvarSenhaAcessoriosV3  — senhaEquipamento/Tipo + equipamento.acessorios
//   • salvarDiagnosticoV3      — payload.diagnosticoV3 + evento diagnostico_registrado
// ============================================================================

import { revalidatePath } from "next/cache";
import type { Session } from "next-auth";
import type { Prisma } from "@/generated/prisma";
import type { EventoTimeline, EventoTipo, OrdemServico } from "@/types/os";
import { prisma } from "@/lib/prisma";
import { lerProvaEntradaV3 } from "./prova-entrada-model";
import { mutarPayloadOSV3, travarLinhaOSV3 } from "./os-payload-lock";
import { auth } from "@/auth";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { assertActiveStoreId } from "@/lib/operacoes/assert-active-store";
import { erroConflitoConcorrenciaV3 } from "@/lib/operacoes-v4/entrada-form";
import { aplicarEntradaUnicaV3, contarEntradaV3, type MudancasEntradaV3 } from "./entrada-unica-model";
import type { ChecklistEntradaItemV3, ChecklistEstadoV3, DiagnosticoTecnicoV3, SenhaTipoV3 } from "./workspace-model";
import { checklistEntradaSchemaV3, diagnosticoSchemaV3, entradaUnicaSchemaV3, exigirEntradaValidaV3, senhaAcessoriosSchemaV3 } from "./limites-entrada-model";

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
function makeEvento(tipo: EventoTipo, autor: string, conteudo: string, metadata?: Record<string, unknown>): EventoTimeline {
  return { id: eventId(), tipo, autor, autorTipo: "usuario", conteudo, metadata, criadoEm: nowIso() };
}

async function autorizar(storeId: string, osId: string): Promise<{ sid: string; id: string; session: Session | null }> {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  if (!id) throw new Error("OS não informada.");

  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para editar a OS.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.editarOs, "Sem permissão para editar esta OS.");
  if (!guard.ok) throw new Error(guard.error);
  return { sid, id, session };
}

/** Aplica `montar` ao payload MAIS RECENTE sob a trava da OS (sem mexer em status/valor/colunas Prisma). */
async function mutar(sid: string, id: string, montar: (payload: OSPayloadFull) => OSPayloadFull): Promise<OrdemServico> {
  const next = await mutarPayloadOSV3({
    storeId: sid,
    osId: id,
    mutate: ({ payload }) => {
      const proximo = montar(payload);
      return { payload: proximo, resultado: proximo };
    },
  });
  revalidatePath("/dashboard/operacoes-v3");
  return next as unknown as OrdemServico;
}

function appendTimeline(payload: OSPayloadFull, evento: EventoTimeline): EventoTimeline[] {
  const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
  return [...timeline, evento];
}

// ----------------------------------------------------------------------------

export async function salvarChecklistEntradaV3(
  storeId: string,
  osId: string,
  itens: ChecklistEntradaItemV3[],
): Promise<OrdemServico> {
  // Autorização/storeId preservados; a escrita usa exclusivamente o LATEST relido
  // na transação, depois da trava da linha da OS.
  const { id, sid, session } = await autorizar(storeId, osId);
  exigirEntradaValidaV3(checklistEntradaSchemaV3, itens ?? [], "checklist de entrada");
  const checklist = (Array.isArray(itens) ? itens : []).map((i) => {
    const estado: ChecklistEstadoV3 = i.estado === "ok" || i.estado === "ruim" ? i.estado : "nao_testado";
    return { id: String(i.id), label: String(i.label), estado };
  });
  const okCount = checklist.filter((c) => c.estado === "ok").length;
  const ruimCount = checklist.filter((c) => c.estado === "ruim").length;
  const operador = operadorLabel(session);

  // Concorrente-safe T04: releitura LATEST + updateMany condicionado a
  // updatedAt. Somente checklist + evento + atualizadoEm viajam; todo o resto
  // (identificação/prova/dados básicos/status/valor/financeiro/caixa/estoque/
  // garantia/WhatsApp/fiscal + campos desconhecidos + timeline LATEST) é
  // preservado por spread do LATEST. Corrida sobreposta vira
  // CONFLITO_CONCORRENCIA explícito em vez de clobber.
  const saida = await prisma.$transaction(async (tx) => {
    // Trava ANTES de ler: nenhum outro writer de payload grava entre a leitura e a escrita.
    if (!(await travarLinhaOSV3(tx, sid, id))) throw new Error("OS não encontrada.");
    const latest = await tx.ordemServico.findFirst({
      where: { id },
      select: { id: true, storeId: true, payload: true, updatedAt: true },
    });
    if (!latest || latest.storeId !== sid) throw new Error("OS não encontrada.");
    const payload = latest.payload as unknown as OSPayloadFull | null;
    if (!payload || typeof payload !== "object") throw new Error("OS sem payload compatível.");
    const evento = makeEvento("checklist_finalizado", operador, `Checklist de entrada atualizado (${okCount} OK · ${ruimCount} ruim).`);
    const next: OSPayloadFull = {
      ...payload,
      checklist,
      timeline: appendTimeline(payload, evento),
      atualizadoEm: nowIso(),
    };
    const r = await tx.ordemServico.updateMany({
      where: { id, updatedAt: latest.updatedAt },
      data: { payload: next as unknown as Prisma.InputJsonValue },
    });
    if (r.count === 0) throw erroConflitoConcorrenciaV3("o checklist de entrada");
    const row = await tx.ordemServico.findFirst({ where: { id }, select: { payload: true } });
    if (!row) throw new Error("OS não encontrada.");
    return row.payload as unknown as OrdemServico;
  });
  revalidatePath("/dashboard/operacoes-v3");
  return saida;
}

/**
 * Lista única "Como o aparelho chegou": recebe só os itens que mudaram e aplica sobre a
 * O.S. mais recente. O estado físico só é tocado quando muda de verdade.
 */
export async function salvarEntradaUnicaV3(storeId: string, osId: string, mudancas: MudancasEntradaV3): Promise<OrdemServico> {
  const { sid, id, session } = await autorizar(storeId, osId);
  exigirEntradaValidaV3(entradaUnicaSchemaV3, mudancas ?? {}, "lista de entrada");
  const operador = operadorLabel(session);
  return mutar(sid, id, (payload) => {
    const { checklist, estadoFisico } = aplicarEntradaUnicaV3(payload, mudancas ?? {});
    const { conferidos, defeitos, total } = contarEntradaV3(checklist);
    const agora = nowIso();
    const prova = payload.provaEntradaV3 && typeof payload.provaEntradaV3 === "object" ? (payload.provaEntradaV3 as Record<string, unknown>) : null;
    return {
      ...payload,
      checklist,
      ...(estadoFisico
        ? { provaEntradaV3: { ...lerProvaEntradaV3(payload), ...prova, estadoFisico, versao: prova?.versao || 1, criadoEm: prova?.criadoEm || agora, criadoPor: prova?.criadoPor || operador, atualizadoEm: agora } }
        : {}),
      timeline: appendTimeline(payload, makeEvento("checklist_finalizado", operador, `Conferiu como o aparelho chegou: ${conferidos} de ${total} itens, ${defeitos} com defeito.`)),
      atualizadoEm: agora,
    } as unknown as OSPayloadFull;
  });
}

export async function salvarSenhaAcessoriosV3(
  storeId: string,
  osId: string,
  input: { senha: string; senhaTipo: SenhaTipoV3; acessorios: string[] },
): Promise<OrdemServico> {
  const { sid, id, session } = await autorizar(storeId, osId);
  exigirEntradaValidaV3(senhaAcessoriosSchemaV3, input, "senha e acessórios");
  const senha = (input.senha ?? "").trim();
  const senhaTipo: SenhaTipoV3 = input.senhaTipo === "texto" || input.senhaTipo === "padrao" ? input.senhaTipo : "numerica";
  const acessorios = (Array.isArray(input.acessorios) ? input.acessorios : []).map((a) => String(a).trim()).filter(Boolean);
  const evento = makeEvento("observacao", operadorLabel(session), `Senha e acessórios atualizados (${acessorios.length} acessório(s)).`);

  return mutar(sid, id, (payload) => {
    const equipamento = { ...(payload.equipamento ?? {}), acessorios };
    return {
      ...payload,
      equipamento: equipamento as OSPayloadFull["equipamento"],
      senhaEquipamento: senha || undefined,
      senhaEquipamentoTipo: senha ? senhaTipo : undefined,
      timeline: appendTimeline(payload, evento),
      atualizadoEm: nowIso(),
    };
  });
}

export async function salvarDiagnosticoV3(
  storeId: string,
  osId: string,
  input: { inicial: string; final: string; causa: string; solucao: string },
): Promise<OrdemServico> {
  const { sid, id, session } = await autorizar(storeId, osId);
  exigirEntradaValidaV3(diagnosticoSchemaV3, input, "diagnóstico");
  const operador = operadorLabel(session);
  const diagnosticoV3: DiagnosticoTecnicoV3 = {
    inicial: (input.inicial ?? "").trim(),
    final: (input.final ?? "").trim(),
    causa: (input.causa ?? "").trim(),
    solucao: (input.solucao ?? "").trim(),
    atualizadoEm: nowIso(),
    atualizadoPor: operador,
  };
  const evento = makeEvento("diagnostico_registrado", operador, "Diagnóstico técnico atualizado.");

  return mutar(sid, id, (payload) => ({
    ...payload,
    diagnosticoV3,
    timeline: appendTimeline(payload, evento),
    atualizadoEm: nowIso(),
  }) as OSPayloadFull);
}
