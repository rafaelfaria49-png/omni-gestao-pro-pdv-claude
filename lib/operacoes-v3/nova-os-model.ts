// ============================================================================
// Operações V3 — Nova OS Enterprise · MODELO puro (fonte de verdade do balcão)
// ----------------------------------------------------------------------------
// Módulo PURO (sem I/O, sem React, sem Prisma) — importável por cliente e
// servidor. Descreve o rascunho de abertura completa de uma OS, calcula os
// totais (com a mesma regra de brindes do orçamento) e valida o mínimo
// obrigatório antes de persistir.
//
// Relação com o orçamento (Fase 1C): cada item tem `kind`
// (cobrado | brinde | interno) idêntico a `OrcamentoLinhaKindV3`:
//   • cobrado → impacta custo E valor ao cliente.
//   • brinde  → impacta custo, valor ao cliente = 0 (exibido ao cliente).
//   • interno → impacta custo, valor ao cliente = 0 (uso interno).
//
// IMPORTANTE: este modelo NÃO baixa estoque, NÃO cria Conta a Receber e NÃO
// registra recebimento. O pagamento é apenas PREVISTO (o recebimento real é
// feito depois no PDV de Serviço).
// ============================================================================

import type { OSPrioridade } from "@/types/os";
import type { MovimentaEstoqueV3 } from "./movimenta-estoque-model";
import type { OrcamentoLinhaKindV3 } from "./orcamento-model";
import {
  limitarFatoAoAgoraV3,
  montarDataOperacionalOpcionalV3,
  validarDatasRecepcaoV3,
  validarEntradaDataV3,
  ROTULO_DATA_ENTRADA_V3,
  ROTULO_PREVISAO_ENTREGA_V3,
  type CampoDataOperacionalV3,
  type DataOperacionalMetaV3,
  type DataOperacionalV3,
  type ErroCampoDataV3,
} from "./datas-operacionais-model";

export type NovaOSClienteKindV3 = "PF" | "PJ";
export type NovaOSItemCategoriaV3 = "servico" | "peca";
export type NovaOSSenhaTipoV3 = "numerica" | "texto" | "padrao";
export type NovaOSOrigemV3 = "balcao" | "whatsapp" | "retorno" | "garantia";
export type NovaOSLocalFisicoV3 = "balcao" | "bancada" | "aguardando_diagnostico";
export type NovaOSPagamentoFormaV3 =
  | "a_combinar"
  | "dinheiro"
  | "pix"
  | "debito"
  | "credito"
  | "parcelado"
  | "crediario";

// ----------------------------------------------------------------------------
// Estruturas do rascunho (A → J)
// ----------------------------------------------------------------------------

export interface NovaOSClienteV3 {
  /** Preenchido quando um cliente existente é selecionado (FK real). */
  id?: string;
  nome: string;
  telefone?: string;
  documento?: string;
  email?: string;
  endereco?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
  tipo: NovaOSClienteKindV3;
}

export interface NovaOSEquipamentoV3 {
  tipo: string;
  marca: string;
  modelo: string;
  /** IMEI / número de série. */
  imei?: string;
  /**
   * Cor do aparelho em campo próprio (OPS-V4-FLUXO-CURTO-001 / T07).
   * Nunca reutilizar `condicaoAparelho` (nota física) para cor.
   */
  cor?: string;
  senha?: string;
  senhaTipo: NovaOSSenhaTipoV3;
  acessorios: string[];
}

export interface NovaOSRecepcaoV3 {
  /** Entrada efetiva do aparelho (ISO). "" só no orçamento sem o aparelho na loja. */
  dataEntrada: string;
  /** Precisão da entrada (aditivo). Ausente = chamada antiga (vale como data/hora). */
  dataEntradaMeta?: DataOperacionalMetaV3;
  /** Previsão de entrega combinada com o cliente (ISO). Ausente = não informada. */
  previsaoEntrega?: string;
  previsaoEntregaMeta?: DataOperacionalMetaV3;
  origem: NovaOSOrigemV3;
  recebidoPor?: string;
  prioridade: OSPrioridade;
  localFisico: NovaOSLocalFisicoV3;
}

export interface NovaOSProblemaV3 {
  defeitoRelatado: string;
  condicaoAparelho?: string;
  observacoesInternas?: string;
}

export interface NovaOSDiagnosticoV3 {
  diagnosticoTecnico?: string;
  solucaoPrevista?: string;
}

export interface NovaOSItemV3 {
  id: string;
  categoria: NovaOSItemCategoriaV3;
  descricao: string;
  quantidade: number;
  /** Custo interno (oculto do cliente) por unidade. */
  custoUnitario: number;
  /** Valor ao cliente por unidade (ignorado quando kind ≠ cobrado). */
  valorUnitario: number;
  kind: OrcamentoLinhaKindV3;
  /** Marcação legada do checkbox (NÃO é escolha explícita; o adapter a ignora). */
  baixaEstoque: boolean;
  /** A3 · D-ESTOQUE: escolha explícita do operador; ausente = comportamento legado. */
  movimentaEstoque?: MovimentaEstoqueV3;
  /** Garantia em dias (apenas serviços). */
  garantiaDias?: number;
  garantiaModeloId?: string;
  /** Natureza do reparo declarada (só decide quando descrição/modelo não a definem). */
  garantiaNatureza?: "duravel" | "nao_duravel";
  garantiaMotivo?: string;
  garantiaTermo?: string;
  /** Prazo cru do cadastro do serviço (`Servico.warrantyDays`, 0 = não configurado). Só para o
   *  cliente calcular o MESMO padrão do servidor; o servidor relê o cadastro e ignora este campo. */
  garantiaCatalogoDias?: number;
  /** Nome do serviço no cadastro (o servidor classifica por ele, mesmo se a descrição da linha for editada). */
  garantiaCatalogoNome?: string;
  /** Snapshot textual do prazo/tempo estimado do serviço (ex.: "2 horas").
   *  Apenas informativo — NUNCA vira SLA (o SLA vem de `recepcao.previsaoEntrega`).
   *  Ausente em drafts/payloads legados. */
  prazoTexto?: string;
  /** Rastreabilidade opcional: id real do `Servico` de catálogo que originou a
   *  linha. NÃO confundir com `id` (identificador único da LINHA da OS — duas
   *  linhas podem compartilhar o mesmo `catalogoServicoId`). Sem FK de banco;
   *  o snapshot textual/comercial continua autoritativo para histórico. */
  catalogoServicoId?: string;
  /** Vínculo opcional com o catálogo oficial (SPRINT_3D.1B): habilita a baixa
   *  real de estoque quando a OS é entregue. Ausente = item manual. */
  produtoId?: string;
  sku?: string;
  barcode?: string;
}

export interface NovaOSPagamentoPrevistoV3 {
  forma: NovaOSPagamentoFormaV3;
  vencimentoPrevisto?: string; // ISO (data)
  observacao?: string;
  /** Sinal/entrada apenas informado (não recebido). */
  sinal?: number;
}

export interface NovaOSGarantiaPrevistaV3 {
  /** id do modelo em GARANTIA_MODELOS_V3. */
  modelo: string;
  label: string;
  prazoDias?: number;
  termo?: string;
}

export interface NovaOSDraftV3 {
  cliente: NovaOSClienteV3;
  equipamento: NovaOSEquipamentoV3;
  recepcao: NovaOSRecepcaoV3;
  problema: NovaOSProblemaV3;
  diagnostico: NovaOSDiagnosticoV3;
  itens: NovaOSItemV3[];
  desconto: number;
  pagamento: NovaOSPagamentoPrevistoV3;
  garantia: NovaOSGarantiaPrevistaV3;
}

// ----------------------------------------------------------------------------
// Opções de UI (rótulos canônicos)
// ----------------------------------------------------------------------------

export const TIPO_EQUIPAMENTO_V3: string[] = ["Smartphone", "Notebook", "Tablet", "Impressora", "Console", "Outro"];

export const ACESSORIOS_PADRAO_V3: string[] = ["Chip", "Capinha", "Película", "Carregador", "Cabo", "Cartão / Memória"];

export const ORIGEM_V3: { value: NovaOSOrigemV3; label: string }[] = [
  { value: "balcao", label: "Balcão" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "retorno", label: "Retorno" },
  { value: "garantia", label: "Garantia" },
];

export const LOCAL_FISICO_V3: { value: NovaOSLocalFisicoV3; label: string }[] = [
  { value: "balcao", label: "Balcão" },
  { value: "bancada", label: "Bancada" },
  { value: "aguardando_diagnostico", label: "Aguardando diagnóstico" },
];

export const PRIORIDADE_V3: { value: OSPrioridade; label: string }[] = [
  { value: "baixa", label: "Baixa" },
  { value: "media", label: "Média" },
  { value: "alta", label: "Alta" },
  { value: "critica", label: "Crítica" },
];

export const FORMA_PAGAMENTO_V3: { value: NovaOSPagamentoFormaV3; label: string }[] = [
  { value: "a_combinar", label: "A combinar" },
  { value: "dinheiro", label: "Dinheiro" },
  { value: "pix", label: "PIX" },
  { value: "debito", label: "Débito" },
  { value: "credito", label: "Crédito" },
  { value: "parcelado", label: "Parcelado" },
  { value: "crediario", label: "Crediário" },
];

export const ITEM_CATEGORIA_V3: { value: NovaOSItemCategoriaV3; label: string }[] = [
  { value: "servico", label: "Serviço" },
  { value: "peca", label: "Peça" },
];

export const ITEM_KIND_V3: { value: OrcamentoLinhaKindV3; label: string }[] = [
  { value: "cobrado", label: "Cobrado" },
  { value: "brinde", label: "Brinde" },
  { value: "interno", label: "Interno" },
];

/**
 * Tabela de resolução id → label/prazo da garantia prevista (item I).
 * prazoDias undefined = personalizado. Os textos completos dos modelos vivem no
 * catálogo oficial `garantia-templates.ts` (passo Garantia da Nova OS); esta
 * tabela mantém os ids alinhados para resolução de rótulo/prazo na persistência.
 */
export const GARANTIA_MODELOS_V3: { id: string; label: string; prazoDias?: number }[] = [
  { id: "tela", label: "Troca de Tela", prazoDias: 90 },
  { id: "bateria", label: "Troca de Bateria", prazoDias: 90 },
  { id: "conector", label: "Conector de Carga", prazoDias: 90 },
  { id: "camera", label: "Câmera", prazoDias: 90 },
  { id: "alto_falante", label: "Alto-falante", prazoDias: 90 },
  { id: "microfone", label: "Microfone", prazoDias: 90 },
  { id: "placa", label: "Placa", prazoDias: 90 },
  { id: "software", label: "Software", prazoDias: 30 },
  { id: "transferencia_dados", label: "Transferência de Dados", prazoDias: 0 },
  { id: "recuperacao_conta", label: "Criação / Recuperação de Conta", prazoDias: 0 },
  { id: "instalacao_app", label: "Instalação de Aplicativo", prazoDias: 0 },
  { id: "limpeza_tecnica", label: "Limpeza Técnica", prazoDias: 0 },
  { id: "atualizacao_config", label: "Atualização / Configuração", prazoDias: 30 },
  { id: "oxidacao", label: "Oxidação", prazoDias: 0 },
  { id: "sem_garantia", label: "Sem garantia", prazoDias: 0 },
  { id: "personalizado", label: "Personalizado" },
];

export function garantiaModeloV3(id: string): { id: string; label: string; prazoDias?: number } {
  return GARANTIA_MODELOS_V3.find((g) => g.id === id) ?? GARANTIA_MODELOS_V3[0];
}

export function pagamentoFormaLabelV3(forma: NovaOSPagamentoFormaV3): string {
  return FORMA_PAGAMENTO_V3.find((f) => f.value === forma)?.label ?? forma;
}

// ----------------------------------------------------------------------------
// Totais (mesma regra de brindes do orçamento)
// ----------------------------------------------------------------------------

export interface NovaOSTotaisV3 {
  subtotal: number;
  desconto: number;
  total: number;
  custo: number;
  lucro: number;
}

export function itemValorClienteV3(it: NovaOSItemV3): number {
  if (it.kind !== "cobrado") return 0;
  const qtd = Math.max(0, it.quantidade || 0);
  return Math.max(0, qtd * (it.valorUnitario || 0));
}

export function itemCustoV3(it: NovaOSItemV3): number {
  const qtd = Math.max(0, it.quantidade || 0);
  return Math.max(0, qtd * (it.custoUnitario || 0));
}

/** Linha comercial de serviço persistida no payload da OS (`servicosCatalogo`).
 *  `servicoId` é o identificador da LINHA (`nova-<itemId>`); `catalogoServicoId`
 *  (opcional) é a rastreabilidade ao cadastro — nunca FK, nunca substitui o snapshot. */
export interface ServicoCatalogoLinhaV3 {
  servicoId: string;
  descricao: string;
  custoInterno: number;
  valorVenda: number;
  prazoGarantiaDias: number;
  garantiaModeloId?: string;
  /** Natureza efetiva do reparo para a garantia legal (gravada na abertura). */
  garantiaNaturezaV3?: "duravel" | "nao_duravel";
  termoGarantia: string;
  /** Classificação da linha (cobrado | brinde | interno) — mesmo nome usado no payload histórico. */
  kindV3: OrcamentoLinhaKindV3;
  prazoTexto?: string;
  catalogoServicoId?: string;
}

function cleanLinhaTexto(value: string | undefined | null): string | undefined {
  const s = typeof value === "string" ? value.trim() : "";
  return s.length ? s : undefined;
}

/**
 * Mapeamento PURO `NovaOSItemV3[]` (categoria `servico`) → linhas `servicosCatalogo`.
 * Mesma regra usada por `criarOSEnterpriseV3`: para brinde/interno o valor ao
 * cliente é zerado na persistência (R$ 0,00 ao cliente), preservando o custo.
 * `prazoTexto`/`catalogoServicoId` viajam como snapshot/metadata opcionais;
 * linhas legadas sem esses campos continuam mapeando normalmente.
 */
export function mapItensParaServicosCatalogoV3(
  itens: NovaOSItemV3[],
  garantiaFallbackDias?: number,
): ServicoCatalogoLinhaV3[] {
  const lista = Array.isArray(itens) ? itens : [];
  return lista
    .filter((it) => it.categoria === "servico")
    .map((it) => {
      const qtd = Math.max(1, Math.trunc(it.quantidade) || 1);
      const prazoTexto = cleanLinhaTexto(it.prazoTexto);
      const catalogoServicoId = cleanLinhaTexto(it.catalogoServicoId);
      return {
        servicoId: `nova-${it.id}`,
        descricao: it.descricao.trim(),
        custoInterno: Math.max(0, it.custoUnitario) * qtd,
        valorVenda: it.kind === "cobrado" ? Math.max(0, it.valorUnitario) * qtd : 0,
        prazoGarantiaDias: Math.max(0, Math.trunc(it.garantiaDias ?? garantiaFallbackDias ?? 0)),
        termoGarantia: it.garantiaTermo?.trim() || "",
        ...(it.garantiaModeloId ? { garantiaModeloId: it.garantiaModeloId } : {}),
        ...(it.garantiaNatureza ? { garantiaNaturezaV3: it.garantiaNatureza } : {}),
        kindV3: it.kind,
        ...(prazoTexto ? { prazoTexto } : {}),
        ...(catalogoServicoId ? { catalogoServicoId } : {}),
      };
    });
}

export function computeTotaisNovaOSV3(itens: NovaOSItemV3[], desconto: number): NovaOSTotaisV3 {
  const lista = Array.isArray(itens) ? itens : [];
  const subtotal = lista.reduce((acc, it) => acc + itemValorClienteV3(it), 0);
  const desc = Math.max(0, Number(desconto) || 0);
  const total = Math.max(0, subtotal - desc);
  const custo = lista.reduce((acc, it) => acc + itemCustoV3(it), 0);
  const lucro = total - custo;
  return { subtotal, desconto: desc, total, custo, lucro };
}

// ----------------------------------------------------------------------------
// Validação (mínimo obrigatório para abrir a OS)
// ----------------------------------------------------------------------------

/** Retorna a 1ª mensagem de erro, ou null quando o rascunho é válido. */
export function validarNovaOSDraftV3(draft: NovaOSDraftV3): string | null {
  const temClienteExistente = !!draft.cliente.id?.trim();
  const temNomeNovo = !!draft.cliente.nome.trim();
  if (!temClienteExistente && !temNomeNovo) {
    return "Selecione um cliente existente ou informe ao menos o nome de um novo.";
  }
  if (!draft.equipamento.marca.trim() || !draft.equipamento.modelo.trim()) {
    return "Informe marca e modelo do equipamento.";
  }
  if (!draft.problema.defeitoRelatado.trim()) {
    return "Descreva o defeito relatado pelo cliente.";
  }
  for (const it of draft.itens) {
    if (!it.descricao.trim()) return "Há um item sem descrição. Preencha ou remova.";
    if ((it.quantidade || 0) <= 0) return `Quantidade inválida em "${it.descricao}".`;
  }
  return null;
}

/** Data de recepção validada, pronta para gravar (metadata `null` = chamada antiga). */
export interface DataRecepcaoNormalizadaV3 {
  iso: string;
  meta: DataOperacionalMetaV3 | null;
}

export type DatasRecepcaoNormalizadasV3 =
  | { ok: true; entrada: DataRecepcaoNormalizadaV3 | null; previsao: DataRecepcaoNormalizadaV3 | null }
  | { ok: false; erros: ErroCampoDataV3[] };

/**
 * Valida as datas da recepção do rascunho (entrada efetiva + previsão) ANTES de
 * qualquer efeito (cliente, OS, orçamento). Mesma regra no formulário e no
 * servidor: entrada é fato (nunca no futuro, sem limite de dias para trás);
 * previsão é opcional, pode estar vencida, mas não antes da entrada. A entrada
 * só pode faltar quando `entradaObrigatoria` é falso (orçamento sem o aparelho).
 */
export function normalizarDatasRecepcaoV3(
  recepcao: Pick<NovaOSRecepcaoV3, "dataEntrada" | "dataEntradaMeta" | "previsaoEntrega" | "previsaoEntregaMeta">,
  opts: { entradaObrigatoria: boolean; agora?: Date },
): DatasRecepcaoNormalizadasV3 {
  const agora = opts.agora ?? new Date();
  const erros: ErroCampoDataV3[] = [];
  const entradaTxt = typeof recepcao?.dataEntrada === "string" ? recepcao.dataEntrada.trim() : "";
  const previsaoTxt = typeof recepcao?.previsaoEntrega === "string" ? recepcao.previsaoEntrega.trim() : "";

  const entrada = entradaTxt ? validarEntradaDataV3(entradaTxt, recepcao.dataEntradaMeta, ROTULO_DATA_ENTRADA_V3) : null;
  if (entrada && !entrada.ok) erros.push({ campo: "dataEntrada", mensagem: entrada.mensagem });
  const previsao = previsaoTxt ? validarEntradaDataV3(previsaoTxt, recepcao.previsaoEntregaMeta, ROTULO_PREVISAO_ENTREGA_V3) : null;
  if (previsao && !previsao.ok) erros.push({ campo: "previsaoEntrega", mensagem: previsao.mensagem });
  if (erros.length > 0) return { ok: false, erros };

  const e = entrada && entrada.ok ? entrada : null;
  const p = previsao && previsao.ok ? previsao : null;
  const regras = validarDatasRecepcaoV3(
    { entrada: e?.data ?? null, previsao: p?.data ?? null, entradaObrigatoria: opts.entradaObrigatoria },
    agora,
  );
  if (regras.length > 0) return { ok: false, erros: regras };
  return {
    ok: true,
    // Fato dentro da folga do relógio é gravado no "agora" de quem normaliza (servidor).
    entrada: e ? limitarFatoAoAgoraV3({ iso: e.data.iso, meta: e.meta }, agora) : null,
    previsao: p ? { iso: p.data.iso, meta: p.meta } : null,
  };
}

/**
 * Campos do formulário ("Datas e prazos") → datas graváveis + erros por campo.
 * Usa a MESMA normalização do servidor (`normalizarDatasRecepcaoV3`), então o
 * formulário recusa exatamente o que o servidor recusaria — e aponta o campo.
 */
export function resolverDatasRecepcaoFormV3(
  campos: { entrada: Pick<CampoDataOperacionalV3, "dia" | "hora">; previsao: Pick<CampoDataOperacionalV3, "dia" | "hora"> },
  opts: { entradaObrigatoria: boolean; agora?: Date },
): { entrada: DataOperacionalV3 | null; previsao: DataOperacionalV3 | null; erros: ErroCampoDataV3[] } {
  const erros: ErroCampoDataV3[] = [];
  const e = montarDataOperacionalOpcionalV3(campos.entrada);
  if (!e && opts.entradaObrigatoria) erros.push({ campo: "dataEntrada", mensagem: `Informe a ${ROTULO_DATA_ENTRADA_V3.toLowerCase()}.` });
  if (e && !e.ok) erros.push({ campo: "dataEntrada", mensagem: e.mensagem });
  const p = montarDataOperacionalOpcionalV3(campos.previsao);
  if (p && !p.ok) erros.push({ campo: "previsaoEntrega", mensagem: p.mensagem });
  const entrada = e && e.ok ? e.valor : null;
  const previsao = p && p.ok ? p.valor : null;
  if (erros.length > 0) return { entrada, previsao, erros };
  const r = normalizarDatasRecepcaoV3(
    {
      dataEntrada: entrada?.iso ?? "",
      dataEntradaMeta: entrada?.meta,
      previsaoEntrega: previsao?.iso,
      previsaoEntregaMeta: previsao?.meta,
    },
    opts,
  );
  return { entrada, previsao, erros: r.ok ? [] : r.erros };
}

/** Quais passos (índice) têm pendência — para destacar no wizard. Ordem A..J. */
export function novaOSDraftVazioV3(now = new Date()): NovaOSDraftV3 {
  return {
    cliente: { nome: "", tipo: "PF" },
    equipamento: { tipo: "Smartphone", marca: "", modelo: "", senhaTipo: "numerica", acessorios: [] },
    recepcao: {
      dataEntrada: now.toISOString(),
      origem: "balcao",
      prioridade: "media",
      localFisico: "balcao",
    },
    problema: { defeitoRelatado: "" },
    diagnostico: {},
    itens: [],
    desconto: 0,
    pagamento: { forma: "a_combinar" },
    // Sem reparo executado ainda: garantia a definir pelos serviços (nada presumido).
    garantia: { modelo: "nao_definida", label: "Garantia a definir", prazoDias: 0 },
  };
}
