// ============================================================================
// Operações V3 — "Como o aparelho chegou" · lista ÚNICA da entrada (modelo puro)
// ----------------------------------------------------------------------------
// Junta as duas listas que a O.S. guarda separadas:
//   • `payload.checklist`                    — funciona ou não (ok | ruim | nao_testado)
//   • `payload.provaEntradaV3.estadoFisico`  — estado físico (ok | avariado | ausente)
// As duas continuam gravadas nos mesmos lugares. Aqui só se lê as duas como uma só
// e se calcula o que gravar em cada uma quando alguém muda um item.
//
// O estado físico nasce "ok" em toda O.S. sem ninguém ter olhado o aparelho. Por
// isso "ok" só vira "Bom" quando existe registro de que alguém conferiu.
// ============================================================================

import type { OrdemServico } from "@/types/os";
import {
  componenteFisicoLabelV3,
  lerProvaEntradaV3,
  type ComponenteFisicoV3,
  type EstadoFisicoItemV3,
  type EstadoFisicoStatusV3,
} from "./prova-entrada-model";
import type { ChecklistEntradaItemV3, ChecklistEstadoV3 } from "./workspace-model";

export interface ItemEntradaV3 {
  id: string;
  label: string;
  estado: ChecklistEstadoV3;
  /** Observação que uma O.S. antiga guardou no estado físico. */
  obs?: string;
  /** Peça que não veio no aparelho (só o estado físico antigo registra isso). */
  ausente?: boolean;
}

/** O que mudou na tela: id do item → novo estado. Só o que mudou viaja. */
export type MudancasEntradaV3 = Record<string, ChecklistEstadoV3>;

export const ESTADO_ENTRADA_LABEL_V3: Record<ChecklistEstadoV3, string> = {
  ok: "Bom",
  ruim: "Defeito",
  nao_testado: "Não testei",
};

export const ITENS_ENTRADA_V3: { id: string; label: string; fisico?: ComponenteFisicoV3 }[] = [
  { id: "liga", label: "Liga" },
  { id: "tela", label: "Tela", fisico: "tela" },
  { id: "touch", label: "Toque" },
  { id: "carregamento", label: "Carregamento" },
  { id: "conector", label: "Conector", fisico: "conector" },
  { id: "botoes", label: "Botões", fisico: "botoes" },
  { id: "camera_frontal", label: "Câmera frontal" },
  { id: "camera_traseira", label: "Câmera traseira" },
  { id: "alto_falante", label: "Alto-falante", fisico: "alto_falante" },
  { id: "microfone", label: "Microfone", fisico: "microfone" },
  { id: "vibracao", label: "Vibração" },
  { id: "wifi", label: "Wi-Fi" },
  { id: "bluetooth", label: "Bluetooth" },
  { id: "biometria", label: "Biometria" },
  { id: "face_id", label: "Face ID" },
  { id: "tampa", label: "Tampa", fisico: "tampa" },
  { id: "carcaca", label: "Carcaça", fisico: "carcaca" },
];

const POR_ID = new Map(ITENS_ENTRADA_V3.map((i) => [i.id, i]));
/** Componente físico antigo sem item próprio na lista (hoje só "Câmera", que virou frontal e traseira). */
const FISICO_SEM_ITEM: ComponenteFisicoV3 = "camera";

function ehEstado(v: unknown): v is ChecklistEstadoV3 {
  return v === "ok" || v === "ruim" || v === "nao_testado";
}

/** `payload.checklist` cru, sem a lista padrão que o leitor antigo inventa quando está vazia. */
function checklistGravado(os: OrdemServico | null | undefined): ChecklistEntradaItemV3[] {
  const raw = (os as { checklist?: unknown } | null | undefined)?.checklist;
  if (!Array.isArray(raw)) return [];
  return raw.map((c, i) => {
    const o = (c ?? {}) as { id?: unknown; label?: unknown; estado?: unknown };
    const id = typeof o.id === "string" && o.id ? o.id : `chk-${i}`;
    return {
      id,
      label: typeof o.label === "string" && o.label ? o.label : POR_ID.get(id)?.label ?? `Item ${i + 1}`,
      estado: ehEstado(o.estado) ? o.estado : "nao_testado",
    };
  });
}

/**
 * O estado físico desta O.S. foi salvo por alguém? Registrar só uma avaria ou a senha NÃO
 * conta: a prova nasce com tudo "ok". Evento antigo sem `fatias` salvou a tela inteira.
 */
function estadoFisicoConferido(os: OrdemServico | null | undefined): boolean {
  if (lerProvaEntradaV3(os).estadoFisico.some((e) => e.status !== "ok" || e.obs)) return true;
  const timeline = (os as { timeline?: unknown } | null | undefined)?.timeline;
  return Array.isArray(timeline) && timeline.some((ev) => {
    const m = (ev as { metadata?: { evento?: unknown; fatias?: unknown } } | null)?.metadata;
    if (m?.evento !== "prova_entrada_criada" && m?.evento !== "prova_entrada_atualizada") return false;
    return !Array.isArray(m.fatias) || m.fatias.includes("estadoFisico");
  });
}

/** Alguém já conferiu algum item desta O.S.? */
export function entradaConferidaV3(os: OrdemServico | null | undefined): boolean {
  return contarEntradaV3(lerEntradaUnicaV3(os)).conferidos > 0;
}

/** As duas listas lidas como uma: os 17 itens, mais o que uma O.S. antiga tiver a mais. */
export function lerEntradaUnicaV3(os: OrdemServico | null | undefined): ItemEntradaV3[] {
  const gravados = new Map(checklistGravado(os).map((i) => [i.id, i]));
  const fisico = new Map(lerProvaEntradaV3(os).estadoFisico.map((e) => [e.componente, e]));
  const olharam = estadoFisicoConferido(os);

  const daLista = ITENS_ENTRADA_V3.map(({ id, label, fisico: componente }): ItemEntradaV3 => {
    const peca = componente ? fisico.get(componente) : undefined;
    const base = { id, label, ...(peca?.obs ? { obs: peca.obs } : {}) };
    // Defeito registrado em qualquer uma das duas nunca some.
    if (peca && peca.status !== "ok") return { ...base, estado: "ruim", ...(peca.status === "ausente" ? { ausente: true } : {}) };
    const gravado = gravados.get(id);
    if (gravado) return { ...base, estado: gravado.estado };
    return { ...base, estado: peca && olharam ? "ok" : "nao_testado" };
  });

  const aMais: ItemEntradaV3[] = [...gravados.values()].filter((g) => !POR_ID.has(g.id));
  const camera = fisico.get(FISICO_SEM_ITEM);
  if (camera && camera.status !== "ok" && !aMais.some((i) => i.id === FISICO_SEM_ITEM)) {
    aMais.push({ id: FISICO_SEM_ITEM, label: componenteFisicoLabelV3(FISICO_SEM_ITEM), estado: "ruim", ...(camera.obs ? { obs: camera.obs } : {}), ...(camera.status === "ausente" ? { ausente: true } : {}) });
  }
  return [...daLista, ...aMais];
}

export function contarEntradaV3(itens: Pick<ItemEntradaV3, "estado">[]): { conferidos: number; defeitos: number; total: number } {
  return {
    conferidos: itens.filter((i) => i.estado !== "nao_testado").length,
    defeitos: itens.filter((i) => i.estado === "ruim").length,
    total: itens.length,
  };
}

export interface EntradaParaGravarV3 {
  checklist: ChecklistEntradaItemV3[];
  /** Só vem quando o estado físico muda de verdade. */
  estadoFisico?: EstadoFisicoItemV3[];
}

/**
 * Aplica as mudanças sobre a O.S. MAIS RECENTE e devolve o que gravar nas duas listas.
 * Item que não mudou mantém o que está gravado agora (duas pessoas conferindo itens
 * diferentes não se atropelam). Id desconhecido é ignorado.
 */
export function aplicarEntradaUnicaV3(os: OrdemServico | null | undefined, mudancas: MudancasEntradaV3): EntradaParaGravarV3 {
  const checklist = lerEntradaUnicaV3(os).map(({ id, label, estado }) => ({ id, label, estado: ehEstado(mudancas[id]) ? mudancas[id] : estado }));

  let mudou = false;
  const estadoFisico = lerProvaEntradaV3(os).estadoFisico.map((e): EstadoFisicoItemV3 => {
    const item = ITENS_ENTRADA_V3.find((i) => i.fisico === e.componente)?.id ?? e.componente;
    const novo = mudancas[item];
    if (!ehEstado(novo)) return e;
    // "Não testei" volta ao valor de fábrica: quem diz se foi conferido é a lista.
    const status: EstadoFisicoStatusV3 = novo === "ruim" ? (e.status === "ausente" ? "ausente" : "avariado") : "ok";
    if (status === e.status) return e;
    mudou = true;
    return { ...e, status };
  });
  return { checklist, ...(mudou ? { estadoFisico } : {}) };
}
