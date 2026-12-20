// ============================================================================
// Operações V3 · Garantia — REGRA CANÔNICA (fonte única cliente × servidor)
// ----------------------------------------------------------------------------
// Distingue, sem inventar cobertura nem texto jurídico:
//   • garantia LEGAL — CDC art. 26: 90 dias para reparo DURÁVEL; 30 dias para serviço
//     NÃO DURÁVEL. A natureza vem do reparo físico (modelo de peça ou descrição física)
//     ou é DECLARADA pelo operador; serviço de software nunca é presumido não durável;
//   • garantia CONTRATUAL ADICIONAL — prazo cadastrado SUPERIOR ao legal é preservado;
//   • garantia NÃO CONFIGURADA — 0 dias no cadastro NÃO é renúncia: aplica o piso legal;
//   • A DEFINIR (`nao_definida`) — natureza/classificação desconhecida ou OS sem reparo
//     executado: nenhuma cobertura presumida; resolução explícita, recepção não bloqueada.
// A garantia legal é IRREDUTÍVEL: permissão, PIN ou justificativa nunca a reduzem
// nem a eliminam (`erroGarantiaLegalServicoV3`). Natureza desconhecida ⇒ piso de 90.
// Motivo + permissão continuam exigidos só para divergir do cadastro (acima do legal).
// Só modelos e textos já publicados; os 19 termos propostos seguem inativos.
// Módulo puro (sem React, sem Prisma).
// ============================================================================

import { garantiaCatalogoV3, reparoFisicoPorDescricaoV3, sugerirGarantiaPorDescricaoV3, type GarantiaModeloIdV3 } from "./garantia-textos";
import { GARANTIA_TEMPLATES_V3, garantiaTemplateV3, preencherGarantiaPorTemplateV3 } from "./garantia-templates";
import { modeloGarantiaConhecidoV3, type NaturezaReparoV3 } from "./garantia-servicos-model";
import type { NovaOSGarantiaPrevistaV3 } from "./nova-os-model";

export type { NaturezaReparoV3 } from "./garantia-servicos-model";
export const GARANTIA_GERAL_SEM_GARANTIA_ID = "sem_garantia" as const;
/** Garantia ainda não definida: natureza/classificação desconhecida ou sem reparo executado. */
export const GARANTIA_NAO_DEFINIDA_ID = "nao_definida" as const;
export const GARANTIA_NAO_DEFINIDA_LABEL = "Garantia a definir";

/** Modelos publicados de REPARO FÍSICO de componente ⇒ natureza durável (90 dias). */
const MODELOS_DURAVEIS = new Set<string>(["tela", "bateria", "conector", "camera", "alto_falante", "microfone", "placa"]);

export const NATUREZA_REPARO_ROTULO_V3: Record<NaturezaReparoV3, string> = {
  duravel: "Reparo durável — 90 dias (prazo legal)",
  nao_duravel: "Serviço não durável — 30 dias (prazo legal)",
};

export function naturezaReparoValidaV3(v: unknown): NaturezaReparoV3 | undefined {
  return v === "duravel" || v === "nao_duravel" ? v : undefined;
}

/** Piso legal de um modelo publicado de reparo físico (90); `undefined` quando o modelo não define a natureza. */
export function pisoLegalModeloGarantiaV3(modeloId: string | null | undefined): 90 | undefined {
  return MODELOS_DURAVEIS.has((modeloId ?? "").trim()) ? 90 : undefined;
}

/** Piso legal por natureza; natureza desconhecida ⇒ 90 (nunca se presume o menor). */
export function pisoLegalNaturezaV3(natureza: NaturezaReparoV3 | undefined): 90 | 30 {
  return natureza === "nao_duravel" ? 30 : 90;
}

/**
 * Natureza EFETIVA de um serviço: durável quando qualquer descrição indica reparo físico ou o
 * modelo é de peça (a declaração "não durável" não rebaixa um reparo físico); senão a declarada.
 */
export function naturezaEfetivaGarantiaV3(input: {
  descricoes: Array<string | null | undefined>;
  modeloId?: string | null;
  declarada?: unknown;
}): NaturezaReparoV3 | undefined {
  const fisico = input.descricoes.some((d) => reparoFisicoPorDescricaoV3(d) || pisoLegalModeloGarantiaV3(sugerirGarantiaPorDescricaoV3(d)) !== undefined);
  if (fisico || pisoLegalModeloGarantiaV3(input.modeloId) !== undefined) return "duravel";
  return naturezaReparoValidaV3(input.declarada);
}

export type NaturezaGarantiaServicoV3 = "legal" | "contratual" | "a_definir";

export interface PadraoGarantiaServicoV3 {
  /** Modelo publicado, ou `nao_definida` quando a natureza/classificação não é confiável. */
  modeloId: GarantiaModeloIdV3 | typeof GARANTIA_NAO_DEFINIDA_ID;
  prazoDias: number;
  natureza: NaturezaGarantiaServicoV3;
  /** Piso legal aplicável (ausente enquanto a natureza é desconhecida). */
  prazoLegalDias?: 90 | 30;
  /** Natureza do reparo efetiva (derivada ou declarada). */
  naturezaReparo?: NaturezaReparoV3;
  /** A natureza veio só da declaração do operador (o cadastro/descrição não a definiam). */
  naturezaDeclarada?: boolean;
  /** O operador precisa declarar a natureza (durável/não durável) para resolver o "a definir". */
  exigeNatureza?: boolean;
  /** Modelo sugerido pela descrição quando ainda "a definir" (ex.: software). */
  sugestaoModeloId?: GarantiaModeloIdV3;
  /** Aviso ao operador (cadastro sem prazo, prazo inferior ao legal, natureza a confirmar). */
  aviso?: string;
}

/**
 * Padrão da garantia de UM serviço — o MESMO no cliente e no servidor
 * (`prepararGarantiasAberturaV3`). Modelo pela descrição (palavras-chave publicadas);
 * natureza pelo reparo físico ou declarada; prazo do cadastro só vale quando ≥ piso legal.
 */
export function padraoGarantiaServicoV3(input: {
  descricao: string | null | undefined;
  /** Prazo cadastrado no serviço do catálogo da loja. Ausente = item manual. 0 = não configurado. */
  prazoCatalogoDias?: number | null;
  /** Natureza declarada pelo operador (só decide quando a descrição/modelo não a definem). */
  natureza?: unknown;
  /** Outras descrições da mesma linha (ex.: descrição editada) — só podem tornar a natureza durável. */
  descricoesExtras?: Array<string | null | undefined>;
}): PadraoGarantiaServicoV3 {
  const bruto = input.prazoCatalogoDias;
  const doCatalogo = typeof bruto === "number" && Number.isFinite(bruto);
  const configurado = doCatalogo && bruto > 0 ? Math.trunc(bruto) : undefined;
  const sugerido = sugerirGarantiaPorDescricaoV3(input.descricao) ?? undefined;
  const naturezaReparo = naturezaEfetivaGarantiaV3({ descricoes: [input.descricao, ...(input.descricoesExtras ?? [])], modeloId: sugerido, declarada: input.natureza });
  const modeloBase: GarantiaModeloIdV3 = sugerido && !garantiaCatalogoV3(sugerido).semCobertura ? sugerido : "personalizado";
  if (naturezaReparo) {
    const piso = pisoLegalNaturezaV3(naturezaReparo);
    const declarada = !naturezaEfetivaGarantiaV3({ descricoes: [input.descricao, ...(input.descricoesExtras ?? [])], modeloId: sugerido }) ? { naturezaDeclarada: true } : {};
    if (configurado && configurado > piso) return { modeloId: modeloBase, prazoDias: configurado, natureza: "contratual", prazoLegalDias: piso, naturezaReparo, ...declarada };
    const aviso = !doCatalogo || configurado === piso
      ? undefined
      : configurado
        ? `O cadastro informa ${configurado} dias, abaixo do prazo legal: aplicado o prazo legal de ${piso} dias.`
        : `Garantia não configurada no cadastro do serviço: aplicado o prazo legal de ${piso} dias.`;
    return { modeloId: modeloBase, prazoDias: piso, natureza: "legal", prazoLegalDias: piso, naturezaReparo, ...declarada, ...(aviso ? { aviso } : {}) };
  }
  // Natureza desconhecida: só um prazo cadastrado que cobre o maior piso (90) dispensa a decisão.
  if (configurado && configurado >= 90) {
    return { modeloId: modeloBase, prazoDias: configurado, natureza: configurado > 90 ? "contratual" : "legal", prazoLegalDias: 90 };
  }
  return {
    modeloId: GARANTIA_NAO_DEFINIDA_ID,
    prazoDias: 0,
    natureza: "a_definir",
    exigeNatureza: true,
    ...(sugerido ? { sugestaoModeloId: sugerido } : {}),
    aviso: `${sugerido ? `Confirme a natureza do serviço (${garantiaCatalogoV3(sugerido).titulo})` : "Classificação da garantia não identificada"}${configurado ? ` (cadastro: ${configurado} dias)` : ""}: reparo durável 90 dias · serviço não durável 30 dias.`,
  };
}

/** Modelo sem cobertura (0 dias) no catálogo publicado. */
export function semCoberturaModeloGarantiaV3(modeloId: string): boolean {
  return modeloGarantiaConhecidoV3(modeloId) && garantiaCatalogoV3(modeloId).semCobertura;
}

/**
 * Garantia LEGAL irredutível de um serviço. Retorna a mensagem de bloqueio ou `null`.
 * Nenhuma permissão, PIN ou justificativa contorna este resultado (cliente e servidor).
 *   • `nao_definida` só é válida enquanto a natureza é desconhecida;
 *   • prazo abaixo do piso legal (natureza desconhecida ⇒ 90) é recusado;
 *   • `anteriorPrazoDias` (edição após a abertura): uma condição antiga COM cobertura (> 0 dias) e
 *     natureza desconhecida pode ser aumentada; "a definir"/0 dias ou natureza conhecida seguem o piso.
 */
export function erroGarantiaLegalServicoV3(input: {
  descricoes: Array<string | null | undefined>;
  modeloId: string;
  prazoDias: number;
  natureza?: unknown;
  anteriorPrazoDias?: number;
}): string | null {
  const nome = (input.descricoes.find((d) => (d ?? "").trim()) ?? "serviço").trim();
  const natureza = naturezaEfetivaGarantiaV3({ descricoes: input.descricoes, modeloId: input.modeloId, declarada: input.natureza });
  const piso = pisoLegalNaturezaV3(natureza);
  if (input.modeloId === GARANTIA_NAO_DEFINIDA_ID) {
    if (!natureza) return null;
    return `"${nome}": reparo com garantia legal de ${piso} dias — a garantia não pode ficar a definir.`;
  }
  const prazo = Number.isFinite(input.prazoDias) ? input.prazoDias : 0;
  if (prazo >= piso) return null;
  if (!natureza && typeof input.anteriorPrazoDias === "number" && input.anteriorPrazoDias > 0 && prazo >= input.anteriorPrazoDias) return null;
  return natureza
    ? `"${nome}": garantia abaixo do prazo legal de ${piso} dias (${natureza === "duravel" ? "reparo durável" : "serviço não durável"}). Permissão, PIN ou justificativa não reduzem a garantia legal.`
    : `"${nome}": confirme a natureza do serviço (durável 90 dias · não durável 30 dias) — sem ela o prazo legal aplicável é de 90 dias. Permissão, PIN ou justificativa não reduzem a garantia legal.`;
}

/**
 * A escolha diverge do padrão de um jeito que exige motivo + permissão? Só acima do legal
 * (o que reduz a garantia legal é recusado antes, por `erroGarantiaLegalServicoV3`):
 *   • serviço do catálogo com condição diferente da cadastrada ⇒ sim (auditoria do cadastro);
 *   • item manual reduzindo o prazo contratual sugerido ⇒ sim;
 *   • resolver um "a definir" (inclusive declarando a natureza) ou estender um item manual ⇒ não.
 */
export function exigeJustificativaGarantiaV3(
  padrao: Pick<PadraoGarantiaServicoV3, "modeloId" | "prazoDias" | "naturezaDeclarada">,
  escolha: { modeloId: string; prazoDias: number },
  opcoes: { doCatalogo: boolean },
): boolean {
  if (escolha.modeloId === padrao.modeloId && escolha.prazoDias === padrao.prazoDias) return false;
  if (padrao.modeloId === GARANTIA_NAO_DEFINIDA_ID) return false;
  // Natureza declarada resolve um "a definir": o modelo é livre; só reduzir o contratual cadastrado exige.
  if (padrao.naturezaDeclarada) return escolha.prazoDias < padrao.prazoDias;
  return opcoes.doCatalogo || escolha.prazoDias < padrao.prazoDias;
}

/** Prazo coerente para um modelo escolhido (a definir/sem cobertura ⇒ 0), respeitando o piso da natureza. */
export function prazoModeloGarantiaV3(modeloId: string, natureza?: NaturezaReparoV3): number {
  if (modeloId === GARANTIA_NAO_DEFINIDA_ID) return 0;
  const m = garantiaCatalogoV3(modeloId);
  if (m.semCobertura) return 0;
  return natureza || pisoLegalModeloGarantiaV3(modeloId) ? Math.max(m.prazoDiasPadrao, pisoLegalNaturezaV3(natureza ?? "duravel")) : m.prazoDiasPadrao;
}

export interface ClassificacaoCoberturaV3 {
  tipo: "legal" | "legal_mais_contratual" | "a_definir" | "sem_cobertura";
  prazoLegalDias?: number;
  adicionalContratualDias?: number;
  rotulo: string;
}

/** Leitura de uma cobertura (modelo + prazo + natureza) — Nova OS, pós-venda e edição. */
export function classificarCoberturaGarantiaV3(c: { modeloId: string; prazoDias: number; natureza?: NaturezaReparoV3; descricao?: string }): ClassificacaoCoberturaV3 {
  if (c.modeloId === GARANTIA_NAO_DEFINIDA_ID) return { tipo: "a_definir", rotulo: GARANTIA_NAO_DEFINIDA_LABEL };
  if (!(c.prazoDias > 0)) return { tipo: "sem_cobertura", rotulo: "Sem cobertura" };
  const natureza = naturezaEfetivaGarantiaV3({ descricoes: [c.descricao], modeloId: c.modeloId, declarada: c.natureza });
  const piso = natureza ? pisoLegalNaturezaV3(natureza) : c.prazoDias >= 90 ? 90 : undefined;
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
    garantiaNatureza?: NaturezaReparoV3;
    garantiaCatalogoDias?: number;
    garantiaCatalogoNome?: string;
  },
>(item: T): T {
  if (item.categoria !== "servico") return item;
  const id = item.garantiaModeloId;
  const valido = id === GARANTIA_NAO_DEFINIDA_ID || (id && modeloGarantiaConhecidoV3(id));
  // `sem_garantia` + 0 dias num serviço do catálogo era o padrão automático antigo (0 no cadastro), não uma escolha.
  const padraoAntigoDoCadastro = id === GARANTIA_GERAL_SEM_GARANTIA_ID && !!item.catalogoServicoId && !(item.garantiaDias ?? 0);
  // Escolha salva que hoje fere a garantia legal (rascunho anterior à regra) é re-derivada, nunca enviada.
  const ferePisoLegal = !!valido && !!id && !!erroGarantiaLegalServicoV3({
    descricoes: [item.garantiaCatalogoNome, item.descricao], modeloId: id, prazoDias: item.garantiaDias ?? 0, natureza: item.garantiaNatureza,
  });
  if (valido && !padraoAntigoDoCadastro && !ferePisoLegal) return item;
  const diasCatalogo = item.catalogoServicoId
    ? (item.garantiaCatalogoDias ?? (typeof item.garantiaDias === "number" && item.garantiaDias > 0 && !ferePisoLegal ? item.garantiaDias : 0))
    : undefined;
  const p = padraoGarantiaServicoV3({
    descricao: item.catalogoServicoId ? (item.garantiaCatalogoNome ?? item.descricao) : item.descricao,
    prazoCatalogoDias: diasCatalogo, natureza: item.garantiaNatureza, descricoesExtras: [item.descricao],
  });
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
