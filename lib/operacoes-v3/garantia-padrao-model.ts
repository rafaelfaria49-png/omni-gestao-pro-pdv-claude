// ============================================================================
// Operações V3 · Garantia — REGRA CANÔNICA de padrão (fonte única cliente × servidor)
// ----------------------------------------------------------------------------
// Distingue quatro situações, sem inventar cobertura nem texto jurídico:
//   • garantia LEGAL — piso do CDC art. 26: 90 dias para reparo durável (tela,
//     bateria, conector, câmera, áudio, placa); 30 dias para serviço não durável
//     (software, atualização/configuração);
//   • garantia CONTRATUAL ADICIONAL — prazo cadastrado SUPERIOR ao legal é preservado;
//   • garantia NÃO CONFIGURADA — 0 dias no cadastro do serviço NÃO é renúncia:
//     aplica-se o piso legal do serviço (o cadastro em si não é alterado);
//   • A DEFINIR (`nao_definida`) — serviço sem classificação confiável ou OS sem
//     reparo executado: nenhuma cobertura é presumida; o operador resolve
//     explicitamente (sem bloquear a recepção do aparelho).
// Reduzir abaixo do piso legal (ou escolher um modelo sem cobertura para um
// reparo classificado) exige motivo + permissão de garantia, como antes.
// Só os modelos e textos já publicados; os 19 termos propostos seguem inativos.
// Módulo puro (sem React, sem Prisma).
// ============================================================================

import { garantiaCatalogoV3, sugerirGarantiaPorDescricaoV3, type GarantiaModeloIdV3 } from "./garantia-textos";
import { GARANTIA_TEMPLATES_V3, garantiaTemplateV3, preencherGarantiaPorTemplateV3 } from "./garantia-templates";
import { modeloGarantiaConhecidoV3 } from "./garantia-servicos-model";
import type { NovaOSGarantiaPrevistaV3 } from "./nova-os-model";

export const GARANTIA_GERAL_SEM_GARANTIA_ID = "sem_garantia" as const;
/** Garantia ainda não definida: sem classificação confiável ou sem reparo executado. */
export const GARANTIA_NAO_DEFINIDA_ID = "nao_definida" as const;
export const GARANTIA_NAO_DEFINIDA_LABEL = "Garantia a definir";

/** Piso legal por modelo publicado (CDC art. 26): 90 = durável · 30 = não durável. */
const PISO_LEGAL_POR_MODELO: Partial<Record<GarantiaModeloIdV3, 90 | 30>> = {
  tela: 90, bateria: 90, conector: 90, camera: 90, alto_falante: 90, microfone: 90, placa: 90,
  software: 30, atualizacao_config: 30,
};

/** Piso legal de um modelo; `undefined` para modelo sem classificação (ou sem cobertura). */
export function pisoLegalModeloGarantiaV3(modeloId: string | null | undefined): 90 | 30 | undefined {
  return PISO_LEGAL_POR_MODELO[(modeloId ?? "").trim() as GarantiaModeloIdV3];
}

export type NaturezaGarantiaServicoV3 = "legal" | "contratual" | "a_definir";

export interface PadraoGarantiaServicoV3 {
  /** Modelo publicado, ou `nao_definida` quando não há classificação confiável. */
  modeloId: GarantiaModeloIdV3 | typeof GARANTIA_NAO_DEFINIDA_ID;
  prazoDias: number;
  natureza: NaturezaGarantiaServicoV3;
  /** Piso legal aplicável (ausente quando a classificação é desconhecida). */
  prazoLegalDias?: 90 | 30;
  /** Aviso ao operador (cadastro sem prazo, prazo inferior ao legal, sem classificação). */
  aviso?: string;
}

/**
 * Padrão da garantia de UM serviço — o MESMO no cliente e no servidor
 * (`prepararGarantiasAberturaV3`). Classificação pela descrição (palavras-chave já
 * publicadas); prazo do cadastro (`Servico.warrantyDays`) só vale quando ≥ piso legal.
 */
export function padraoGarantiaServicoV3(input: {
  descricao: string | null | undefined;
  /** Prazo cadastrado no serviço do catálogo da loja. Ausente = item manual. 0 = não configurado. */
  prazoCatalogoDias?: number | null;
}): PadraoGarantiaServicoV3 {
  const bruto = input.prazoCatalogoDias;
  const doCatalogo = typeof bruto === "number" && Number.isFinite(bruto);
  const configurado = doCatalogo && bruto > 0 ? Math.trunc(bruto) : undefined;
  const sugerido = sugerirGarantiaPorDescricaoV3(input.descricao);
  const piso = pisoLegalModeloGarantiaV3(sugerido);
  if (sugerido && piso) {
    if (configurado && configurado > piso) return { modeloId: sugerido, prazoDias: configurado, natureza: "contratual", prazoLegalDias: piso };
    const aviso = !doCatalogo || configurado === piso
      ? undefined
      : configurado
        ? `O cadastro informa ${configurado} dias, abaixo do prazo legal: aplicado o prazo legal de ${piso} dias.`
        : `Garantia não configurada no cadastro do serviço: aplicado o prazo legal de ${piso} dias.`;
    return { modeloId: sugerido, prazoDias: piso, natureza: "legal", prazoLegalDias: piso, ...(aviso ? { aviso } : {}) };
  }
  // Sem classificação confiável: só um prazo cadastrado que cobre o maior piso (90) é aceito sem decisão.
  if (configurado && configurado >= 90) {
    return { modeloId: "personalizado", prazoDias: configurado, natureza: configurado > 90 ? "contratual" : "legal", prazoLegalDias: 90 };
  }
  return {
    modeloId: GARANTIA_NAO_DEFINIDA_ID,
    prazoDias: 0,
    natureza: "a_definir",
    aviso: `Classificação da garantia não identificada${configurado ? ` (cadastro: ${configurado} dias)` : ""}: escolha o modelo do serviço — reparo durável 90 dias · serviço não durável 30 dias.`,
  };
}

/** Modelo sem cobertura (0 dias) no catálogo publicado. */
function semCoberturaModeloV3(modeloId: string): boolean {
  return modeloGarantiaConhecidoV3(modeloId) && garantiaCatalogoV3(modeloId).semCobertura;
}

/**
 * A escolha do operador diverge do padrão de um jeito que exige motivo + permissão?
 *   • reduz a garantia legal (prazo abaixo do piso, modelo sem cobertura ou "a definir"
 *     para um reparo classificado) ⇒ sim;
 *   • serviço do catálogo com condição diferente da cadastrada ⇒ sim (auditoria do cadastro);
 *   • resolver um serviço "a definir" com um modelo publicado no prazo legal dele ⇒ não;
 *   • item manual com garantia contratual maior ⇒ não.
 */
export function exigeJustificativaGarantiaV3(
  padrao: Pick<PadraoGarantiaServicoV3, "modeloId" | "prazoDias" | "prazoLegalDias">,
  escolha: { modeloId: string; prazoDias: number },
  opcoes: { doCatalogo: boolean },
): boolean {
  if (escolha.modeloId === padrao.modeloId && escolha.prazoDias === padrao.prazoDias) return false;
  if (padrao.modeloId === GARANTIA_NAO_DEFINIDA_ID) {
    if (escolha.modeloId === GARANTIA_NAO_DEFINIDA_ID) return false;
    const piso = pisoLegalModeloGarantiaV3(escolha.modeloId) ?? garantiaCatalogoV3(escolha.modeloId).prazoDiasPadrao;
    return semCoberturaModeloV3(escolha.modeloId) || escolha.prazoDias < piso;
  }
  if (escolha.modeloId === GARANTIA_NAO_DEFINIDA_ID || semCoberturaModeloV3(escolha.modeloId)) return true;
  if (escolha.prazoDias < (padrao.prazoLegalDias ?? 0)) return true;
  return opcoes.doCatalogo;
}

/** Prazo coerente para um modelo escolhido (a definir/sem cobertura ⇒ 0). */
export function prazoModeloGarantiaV3(modeloId: string): number {
  if (modeloId === GARANTIA_NAO_DEFINIDA_ID) return 0;
  return garantiaCatalogoV3(modeloId).semCobertura ? 0 : garantiaCatalogoV3(modeloId).prazoDiasPadrao;
}

export interface ClassificacaoCoberturaV3 {
  tipo: "legal" | "legal_mais_contratual" | "a_definir" | "sem_cobertura";
  prazoLegalDias?: number;
  adicionalContratualDias?: number;
  rotulo: string;
}

/** Leitura de uma cobertura gravada (modelo + prazo) — exibição em Nova OS, pós-venda e edição. */
export function classificarCoberturaGarantiaV3(c: { modeloId: string; prazoDias: number }): ClassificacaoCoberturaV3 {
  if (c.modeloId === GARANTIA_NAO_DEFINIDA_ID) return { tipo: "a_definir", rotulo: GARANTIA_NAO_DEFINIDA_LABEL };
  if (!(c.prazoDias > 0)) return { tipo: "sem_cobertura", rotulo: "Sem cobertura" };
  const piso = pisoLegalModeloGarantiaV3(c.modeloId) ?? (c.modeloId === "personalizado" ? 90 : undefined);
  if (piso && c.prazoDias > piso) {
    return { tipo: "legal_mais_contratual", prazoLegalDias: piso, adicionalContratualDias: c.prazoDias - piso, rotulo: `Legal ${piso} dias + contratual ${c.prazoDias - piso} dias` };
  }
  return { tipo: "legal", ...(piso ? { prazoLegalDias: piso } : {}), rotulo: `${c.prazoDias} dias${piso && c.prazoDias === piso ? " (prazo legal)" : ""}` };
}

/**
 * Normaliza a garantia de um item de serviço vindo de rascunho antigo (ex.: `padrao_90`,
 * ou `sem_garantia` derivado de 0 dias no cadastro): id desconhecido ⇒ padrão canônico.
 * Serviço do catálogo: os dias salvos (> 0) eram os do cadastro da loja e são reaproveitados.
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
  const id = item.garantiaModeloId;
  const valido = id === GARANTIA_NAO_DEFINIDA_ID || (id && modeloGarantiaConhecidoV3(id));
  // `sem_garantia` + 0 dias num serviço do catálogo era o padrão automático antigo (0 no cadastro), não uma escolha.
  const padraoAntigoDoCadastro = id === GARANTIA_GERAL_SEM_GARANTIA_ID && !!item.catalogoServicoId && !(item.garantiaDias ?? 0);
  if (valido && !padraoAntigoDoCadastro) return item;
  const diasCatalogo =
    item.catalogoServicoId && typeof item.garantiaDias === "number" && item.garantiaDias > 0 ? item.garantiaDias : item.catalogoServicoId ? 0 : undefined;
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
    { id: GARANTIA_NAO_DEFINIDA_ID, nome: "A definir pelos serviços" },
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
 * `nao_definida` ⇒ 0 dias e termo vazio (mesmo estado do rascunho novo): nada é presumido.
 */
export function escolherGarantiaGeralV3(
  id: string,
  atual: GarantiaGeralV3,
  termoEditadoManual: boolean,
): GarantiaGeralV3 {
  if (id === GARANTIA_NAO_DEFINIDA_ID) {
    return { modelo: id, label: GARANTIA_NAO_DEFINIDA_LABEL, prazoDias: 0, termo: termoEditadoManual ? atual.termo ?? "" : "" };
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

/** Garantia geral inicial (e normalização do estado inicial antigo `sem_garantia` sem termo). */
export function garantiaGeralInicialV3(): GarantiaGeralV3 {
  return { modelo: GARANTIA_NAO_DEFINIDA_ID, label: GARANTIA_NAO_DEFINIDA_LABEL, prazoDias: 0 };
}
export function normalizarGarantiaGeralRascunhoV3(g: GarantiaGeralV3 | undefined): GarantiaGeralV3 {
  if (!g || (g.modelo === GARANTIA_GERAL_SEM_GARANTIA_ID && !(g.prazoDias ?? 0) && !(g.termo ?? "").trim())) return garantiaGeralInicialV3();
  return g;
}
