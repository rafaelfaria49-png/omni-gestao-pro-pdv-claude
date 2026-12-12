// ============================================================================
// Operações V3 · Garantia — padrões coerentes (fonte única cliente × servidor)
// ----------------------------------------------------------------------------
// Corrige a inconsistência "modelo exibido × prazo × termo" da Nova OS:
//   • o rascunho nasce com `sem_garantia` (0 dias, sem termo), mas o seletor
//     geral só listava os templates — um <select> controlado cujo valor não tem
//     <option> EXIBE a primeira opção ("Troca de Tela") enquanto o estado segue
//     0 dias e termo vazio; só um onChange preenchia 90 dias + termo;
//   • o padrão por serviço usava `padrao_90`, id inexistente no catálogo — o
//     servidor recusa ("Modelo de garantia desconhecido") e, para serviço do
//     catálogo, divergia do padrão calculado no servidor (exigindo motivo).
// Nenhum texto jurídico novo: só os modelos e textos já publicados.
// Módulo puro (sem React, sem Prisma).
// ============================================================================

import { garantiaCatalogoV3, sugerirGarantiaPorDescricaoV3, type GarantiaModeloIdV3 } from "./garantia-textos";
import { GARANTIA_TEMPLATES_V3, garantiaTemplateV3, preencherGarantiaPorTemplateV3 } from "./garantia-templates";
import { modeloGarantiaConhecidoV3 } from "./garantia-servicos-model";
import type { NovaOSGarantiaPrevistaV3 } from "./nova-os-model";

export const GARANTIA_GERAL_SEM_GARANTIA_ID = "sem_garantia" as const;

export interface PadraoGarantiaServicoV3 {
  modeloId: GarantiaModeloIdV3;
  prazoDias: number;
}

/**
 * Padrão da garantia de UM serviço. Mesma regra do servidor
 * (`prepararGarantiasAberturaV3`): serviço do catálogo com 0 dias ⇒ sem garantia;
 * senão o modelo sugerido pela descrição, ou `personalizado`; prazo = o do catálogo
 * da loja quando houver, senão o padrão do modelo.
 */
export function padraoGarantiaServicoV3(input: {
  descricao: string | null | undefined;
  /** Prazo cadastrado no serviço do catálogo da loja (`Servico.warrantyDays`). Ausente = item manual. */
  prazoCatalogoDias?: number | null;
}): PadraoGarantiaServicoV3 {
  const catalogo = typeof input.prazoCatalogoDias === "number" && Number.isFinite(input.prazoCatalogoDias);
  if (catalogo && (input.prazoCatalogoDias as number) <= 0) return { modeloId: "sem_garantia", prazoDias: 0 };
  const modeloId = sugerirGarantiaPorDescricaoV3(input.descricao) ?? "personalizado";
  const modelo = garantiaCatalogoV3(modeloId);
  if (modelo.semCobertura) return { modeloId, prazoDias: 0 };
  return { modeloId, prazoDias: catalogo ? Math.trunc(input.prazoCatalogoDias as number) : modelo.prazoDiasPadrao };
}

/**
 * Normaliza a garantia de um item de serviço vindo de rascunho antigo (ex.: `padrao_90`):
 * id desconhecido do catálogo ⇒ padrão coerente do serviço. Itens válidos ficam intactos.
 * Serviço do catálogo: os dias salvos (> 0) eram os do catálogo da loja e são reaproveitados,
 * mantendo o mesmo padrão que o servidor calcula a partir de `Servico.warrantyDays`.
 */
export function normalizarGarantiaItemServicoV3<
  T extends {
    categoria: string;
    descricao: string;
    garantiaModeloId?: string;
    garantiaDias?: number;
    catalogoServicoId?: string;
  },
>(item: T): T {
  if (item.categoria !== "servico") return item;
  if (item.garantiaModeloId && modeloGarantiaConhecidoV3(item.garantiaModeloId)) return item;
  const diasCatalogo =
    item.catalogoServicoId && typeof item.garantiaDias === "number" && item.garantiaDias > 0 ? item.garantiaDias : undefined;
  const p = padraoGarantiaServicoV3({ descricao: item.descricao, prazoCatalogoDias: diasCatalogo });
  return { ...item, garantiaModeloId: p.modeloId, garantiaDias: p.prazoDias };
}

export interface OpcaoGarantiaGeralV3 {
  id: string;
  nome: string;
}

/**
 * Opções do seletor "Modelo de garantia geral da OS". Sempre contém o valor atual,
 * para o <select> nunca exibir um modelo diferente do que está no estado.
 */
export function opcoesGarantiaGeralV3(atual?: { modelo?: string; label?: string }): OpcaoGarantiaGeralV3[] {
  const opcoes: OpcaoGarantiaGeralV3[] = [
    { id: GARANTIA_GERAL_SEM_GARANTIA_ID, nome: "Sem garantia" },
    ...GARANTIA_TEMPLATES_V3.map((t) => ({ id: t.id, nome: t.nome })),
  ];
  const id = atual?.modelo?.trim();
  if (id && !opcoes.some((o) => o.id === id)) opcoes.push({ id, nome: atual?.label?.trim() || id });
  return opcoes;
}

/** Mesmo formato da garantia prevista do rascunho (`NovaOSDraftV3.garantia`). */
export type GarantiaGeralV3 = NovaOSGarantiaPrevistaV3;

/**
 * Troca do modelo da garantia geral: prazo e rótulo sempre do modelo escolhido; o termo
 * vem do modelo, exceto quando o operador editou manualmente (preservado).
 * `sem_garantia` ⇒ 0 dias e termo vazio (mesmo estado do rascunho novo).
 */
export function escolherGarantiaGeralV3(
  id: string,
  atual: GarantiaGeralV3,
  termoEditadoManual: boolean,
): GarantiaGeralV3 {
  if (id === GARANTIA_GERAL_SEM_GARANTIA_ID) {
    return { modelo: id, label: "Sem garantia", prazoDias: 0, termo: termoEditadoManual ? atual.termo ?? "" : "" };
  }
  const p = preencherGarantiaPorTemplateV3(id, { termoAtual: atual.termo, termoEditadoManual });
  if (!p) return atual;
  return { modelo: p.modelo, label: p.label, prazoDias: p.prazoDias, termo: p.termo };
}

/**
 * O termo atual foi escrito pelo operador? Só quando não é vazio e difere do texto do
 * modelo. Usado ao restaurar rascunho: um termo que é exatamente o texto do modelo não
 * pode travar a troca de modelo (senão o prazo muda e o termo fica do modelo anterior).
 */
export function termoGarantiaEditadoManualV3(modelo: string | undefined, termo: string | undefined): boolean {
  const t = (termo ?? "").trim();
  if (!t) return false;
  const template = garantiaTemplateV3(modelo);
  return !template || template.texto.trim() !== t;
}
