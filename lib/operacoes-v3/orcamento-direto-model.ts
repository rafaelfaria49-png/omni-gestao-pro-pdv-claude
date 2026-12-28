// ============================================================================
// Operações V3 — GOAL OMNI-OPERACOES-ORCAMENTO-RAPIDO-PREMIUM-001
// MODELO puro do Orçamento Rápido / Direto (sem I/O, sem React, sem Prisma).
// ----------------------------------------------------------------------------
// Reaproveita integralmente os motores existentes:
//   • `computeTotaisV3` (`orcamento-model.ts`) — zero aritmética paralela;
//   • `garantia-padrao-model.ts` — garantia legal irredutível (CDC art. 26:
//     90d durável / 30d não durável; NUNCA oferece "sem garantia");
//   • `datas-operacionais-model.ts` — fuso canônico da loja;
//   • `orcamento-cliente-view.ts` — projeção client-safe única.
// ============================================================================

import type { OrdemServico } from "@/types/os";
import {
  computeTotaisV3,
  linhaKind,
  MAX_LINHAS_POR_GRUPO_V3,
  orcamentoRealV3,
  statusEfetivoOrcamentoV3,
  VALIDADE_PADRAO_DIAS,
  type OrcamentoGrupoV3,
  type OrcamentoLinhaKindV3,
  type PecaV3,
  type ServicoV3,
  type TotaisOrcamentoV3,
} from "./orcamento-model";
import {
  classificarCoberturaGarantiaV3,
  erroGarantiaLegalServicoV3,
  GARANTIA_NAO_DEFINIDA_ID,
  naturezaEfetivaGarantiaV3,
  naturezaReparoValidaV3,
  padraoGarantiaServicoV3,
  pisoLegalNaturezaV3,
  type NaturezaReparoV3,
} from "./garantia-padrao-model";
import {
  diaNaLojaV3,
  fimDoDiaLojaIsoV3,
  formatarDiaDeIsoNaLojaV3,
  hojeNaLojaV3,
  lerDatasOSV3,
  somarDiasCivisV3,
} from "./datas-operacionais-model";
import { lerComercialV4, type StatusComercialOrcamentoV4 } from "@/lib/operacoes-v4/orcamento-pre-os";
import type { OrcamentoClienteItemFixoV4, OrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";
import { dadosEmpresaPrintV3, type EmpresaPrintInputV3 } from "./print-model";
import { orcamentoStatusDe, type OrcamentoStatusV3 } from "@/components/operacoes-v3/lib/os-derive";

export const PRAZO_CHIPS_ORCAMENTO_V3 = ["Na hora", "2 horas", "Mesmo dia", "Próximo dia útil", "Sob encomenda"] as const;
export const VALIDADE_CHIPS_DIAS_V3 = [3, 7, 15, 30] as const;
export const ORIGENS_ORCAMENTO_V3 = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "balcao", label: "Balcão" },
  { value: "instagram", label: "Instagram" },
  { value: "ligacao", label: "Ligação" },
  { value: "outro", label: "Outro" },
] as const;

export type OrigemOrcamentoV3 = (typeof ORIGENS_ORCAMENTO_V3)[number]["value"];

export interface OrcamentoDiretoClienteExistenteV3 {
  id: string;
  nome: string;
  telefone?: string;
}

export interface OrcamentoDiretoServicoItemFormV3 {
  id: string;
  descricao: string;
  valor: number;
  desconto?: number;
  custoV3?: number;
  kindV3: Exclude<OrcamentoLinhaKindV3, "interno">;
  garantiaModeloId: string;
  garantiaNaturezaV3?: NaturezaReparoV3;
  garantiaDiasV3: number;
  prazoTextoV3: string;
  catalogoServicoId?: string;
  garantiaCatalogoDias?: number;
}

export interface OrcamentoDiretoPecaItemFormV3 {
  id: string;
  produtoId?: string;
  nome: string;
  quantidade: number;
  valorUnitario: number;
  desconto?: number;
  custoUnitario?: number;
  kindV3: Exclude<OrcamentoLinhaKindV3, "interno">;
  movimentaEstoqueV3?: "sim" | "nao";
}

export interface OrcamentoDiretoVarianteFormV3 {
  id: string;
  rotulo: string;
  descricaoCurta: string;
  valor: number;
  custoV3?: number;
  garantiaModeloId: string;
  garantiaNaturezaV3?: NaturezaReparoV3;
  garantiaDias: number;
  prazoTexto: string;
  badge: string;
  selecionadaV3?: boolean;
}

export interface OrcamentoDiretoGrupoFormV3 {
  id: string;
  rotulo: string;
  variantes: OrcamentoDiretoVarianteFormV3[];
}

export interface OrcamentoDiretoFormV3 {
  clienteModo: "existente" | "novo";
  clienteExistente: OrcamentoDiretoClienteExistenteV3 | null;
  clienteNovoNome: string;
  clienteNovoTelefone: string;
  origemAtendimento: OrigemOrcamentoV3;
  aparelhoMarca: string;
  aparelhoModelo: string;
  defeitoRelatado: string;
  servicos: OrcamentoDiretoServicoItemFormV3[];
  pecas: OrcamentoDiretoPecaItemFormV3[];
  grupos: OrcamentoDiretoGrupoFormV3[];
  desconto: number;
  validadeDias: number;
  dataPropostaDia: string;
  observacaoCliente: string;
  observacaoInterna: string;
}

/** Input server-safe enviado para `criarOrcamentoDiretoV3` e `atualizarOrcamentoDiretoV3`. */
export interface OrcamentoDiretoInputV3 {
  cliente: {
    modo: "existente" | "novo";
    clienteId?: string;
    nome?: string;
    telefone?: string;
  };
  origemAtendimento: OrigemOrcamentoV3;
  aparelho: { marca: string; modelo: string };
  defeitoRelatado: string;
  servicos: OrcamentoDiretoServicoItemFormV3[];
  pecas: OrcamentoDiretoPecaItemFormV3[];
  grupos: OrcamentoDiretoGrupoFormV3[];
  desconto: number;
  validadeDias: number;
  dataPropostaDia?: string;
  observacaoCliente?: string;
  observacaoInterna?: string;
}

export function uidOrcamentoV3(prefix: string): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `${prefix}_${crypto.randomUUID()}`
    : `${prefix}_${Date.now()}_${Math.round(Math.random() * 1e6)}`;
}

export function novoServicoItemDiretoV3(
  init?: Partial<OrcamentoDiretoServicoItemFormV3>,
): OrcamentoDiretoServicoItemFormV3 {
  const descricao = init?.descricao ?? "";
  const padrao = padraoGarantiaServicoV3({
    descricao,
    prazoCatalogoDias: init?.garantiaCatalogoDias,
    natureza: init?.garantiaNaturezaV3,
  });
  return {
    id: init?.id ?? uidOrcamentoV3("srv"),
    descricao,
    valor: init?.valor ?? 0,
    desconto: init?.desconto ?? 0,
    ...(init?.custoV3 !== undefined ? { custoV3: init.custoV3 } : {}),
    kindV3: init?.kindV3 === "brinde" ? "brinde" : "cobrado",
    garantiaModeloId: init?.garantiaModeloId ?? padrao.modeloId,
    garantiaNaturezaV3: init?.garantiaNaturezaV3 ?? padrao.naturezaReparo,
    garantiaDiasV3: init?.garantiaDiasV3 ?? padrao.prazoDias,
    prazoTextoV3: init?.prazoTextoV3 ?? "",
    ...(init?.catalogoServicoId ? { catalogoServicoId: init.catalogoServicoId } : {}),
    ...(init?.garantiaCatalogoDias !== undefined ? { garantiaCatalogoDias: init.garantiaCatalogoDias } : {}),
  };
}

export function novaVarianteDiretaV3(
  init?: Partial<OrcamentoDiretoVarianteFormV3>,
): OrcamentoDiretoVarianteFormV3 {
  return {
    id: init?.id ?? uidOrcamentoV3("var"),
    rotulo: init?.rotulo ?? "",
    descricaoCurta: init?.descricaoCurta ?? "",
    valor: init?.valor ?? 0,
    ...(init?.custoV3 !== undefined ? { custoV3: init.custoV3 } : {}),
    garantiaModeloId: init?.garantiaModeloId ?? "personalizado",
    garantiaNaturezaV3: init?.garantiaNaturezaV3 ?? "duravel",
    garantiaDias: init?.garantiaDias ?? 90,
    prazoTexto: init?.prazoTexto ?? "",
    badge: init?.badge ?? "",
    ...(init?.selecionadaV3 ? { selecionadaV3: true } : {}),
  };
}

export function novoGrupoDiretoV3(rotulo = ""): OrcamentoDiretoGrupoFormV3 {
  return {
    id: uidOrcamentoV3("grp"),
    rotulo,
    variantes: [
      novaVarianteDiretaV3({ rotulo: "", garantiaDias: 90, garantiaNaturezaV3: "duravel" }),
      novaVarianteDiretaV3({ rotulo: "", garantiaDias: 90, garantiaNaturezaV3: "duravel" }),
    ],
  };
}

export function orcamentoDiretoFormVazioV3(hoje = hojeNaLojaV3()): OrcamentoDiretoFormV3 {
  return {
    clienteModo: "existente",
    clienteExistente: null,
    clienteNovoNome: "",
    clienteNovoTelefone: "",
    origemAtendimento: "whatsapp",
    aparelhoMarca: "",
    aparelhoModelo: "",
    defeitoRelatado: "",
    servicos: [novoServicoItemDiretoV3({ descricao: "", garantiaModeloId: GARANTIA_NAO_DEFINIDA_ID, garantiaDiasV3: 0 })],
    pecas: [],
    grupos: [],
    desconto: 0,
    validadeDias: VALIDADE_PADRAO_DIAS,
    dataPropostaDia: hoje,
    observacaoCliente: "",
    observacaoInterna: "",
  };
}

/** Atalhos de prazo de garantia respeitando estritamente o piso legal CDC (sem opção "0 dias"). */
export function chipsGarantiaLegaisV3(natureza: NaturezaReparoV3 | undefined): number[] {
  return natureza === "nao_duravel" ? [30, 60, 90, 180] : [90, 120, 180, 365];
}

/** Aplica detecção automática de garantia legal quando a descrição muda (sem rebaixar garantia válida). */
export function aplicarDescricaoComGarantiaV3(
  item: OrcamentoDiretoServicoItemFormV3,
  descricao: string,
): OrcamentoDiretoServicoItemFormV3 {
  const padrao = padraoGarantiaServicoV3({
    descricao,
    prazoCatalogoDias: item.garantiaCatalogoDias,
    natureza: item.garantiaNaturezaV3,
  });
  const natEfetiva = naturezaEfetivaGarantiaV3({
    descricoes: [descricao],
    modeloId: item.garantiaModeloId !== GARANTIA_NAO_DEFINIDA_ID ? item.garantiaModeloId : padrao.modeloId,
    declarada: item.garantiaNaturezaV3,
  });
  const piso = natEfetiva ? pisoLegalNaturezaV3(natEfetiva) : 0;
  let garantiaModeloId = item.garantiaModeloId;
  let garantiaDiasV3 = item.garantiaDiasV3;

  if (garantiaModeloId === GARANTIA_NAO_DEFINIDA_ID && padrao.modeloId !== GARANTIA_NAO_DEFINIDA_ID) {
    garantiaModeloId = padrao.modeloId;
    garantiaDiasV3 = Math.max(garantiaDiasV3, padrao.prazoDias);
  } else if (natEfetiva && garantiaDiasV3 < piso) {
    garantiaDiasV3 = piso;
    if (garantiaModeloId === GARANTIA_NAO_DEFINIDA_ID) garantiaModeloId = padrao.modeloId;
  }

  return {
    ...item,
    descricao,
    garantiaModeloId,
    garantiaNaturezaV3: natEfetiva ?? item.garantiaNaturezaV3,
    garantiaDiasV3,
  };
}

/** Converte o formulário do modal em input canônico para a Server Action. */
export function formToOrcamentoDiretoInputV3(form: OrcamentoDiretoFormV3): OrcamentoDiretoInputV3 {
  return {
    cliente:
      form.clienteModo === "existente"
        ? {
            modo: "existente",
            clienteId: form.clienteExistente?.id,
            nome: form.clienteExistente?.nome,
            telefone: form.clienteExistente?.telefone,
          }
        : {
            modo: "novo",
            nome: form.clienteNovoNome.trim(),
            telefone: form.clienteNovoTelefone.trim(),
          },
    origemAtendimento: form.origemAtendimento,
    aparelho: {
      marca: form.aparelhoMarca.trim(),
      modelo: form.aparelhoModelo.trim(),
    },
    defeitoRelatado: form.defeitoRelatado.trim(),
    servicos: form.servicos.filter((s) => s.descricao.trim() || s.valor > 0),
    pecas: form.pecas.filter((p) => p.nome.trim()),
    grupos: form.grupos,
    desconto: Math.max(0, Number(form.desconto) || 0),
    validadeDias: Math.max(1, Math.min(90, Math.trunc(Number(form.validadeDias) || VALIDADE_PADRAO_DIAS))),
    dataPropostaDia: form.dataPropostaDia || undefined,
    observacaoCliente: form.observacaoCliente.trim() || undefined,
    observacaoInterna: form.observacaoInterna.trim() || undefined,
  };
}

/** Validação completa (cliente × servidor): inclui garantia legal irredutível em itens e variantes. */
export function validarOrcamentoDiretoInputV3(
  input: OrcamentoDiretoInputV3,
  opcoes: { modo?: "criar" | "editar" } = {},
): string | null {
  const modo = opcoes.modo ?? "criar";
  if (modo === "criar") {
    if (input.cliente.modo === "existente" && !input.cliente.clienteId?.trim()) {
      return "Selecione um cliente cadastrado ou escolha “Novo rápido”.";
    }
    if (input.cliente.modo === "novo") {
      if (!input.cliente.nome?.trim()) return "Informe o nome do cliente.";
      if (!input.cliente.telefone?.trim()) return "Informe o WhatsApp ou telefone do cliente.";
    }
    if (!input.aparelho?.marca?.trim() || !input.aparelho?.modelo?.trim()) {
      return "Informe marca e modelo do aparelho.";
    }
  }

  const servicos = input.servicos ?? [];
  const pecas = input.pecas ?? [];
  const grupos = input.grupos ?? [];

  if (servicos.length === 0 && pecas.length === 0 && grupos.length === 0) {
    return "Adicione pelo menos um serviço, peça ou grupo de opções.";
  }

  for (const s of servicos) {
    if (!s.descricao.trim()) return "Há um serviço sem descrição.";
    if (!Number.isFinite(s.valor) || s.valor < 0) return `Informe um valor válido para "${s.descricao}".`;
    if (s.kindV3 === "cobrado" && s.garantiaModeloId !== GARANTIA_NAO_DEFINIDA_ID) {
      const erroGarantia = erroGarantiaLegalServicoV3({
        descricoes: [s.descricao],
        modeloId: s.garantiaModeloId,
        prazoDias: s.garantiaDiasV3,
        natureza: s.garantiaNaturezaV3,
      });
      if (erroGarantia) return erroGarantia;
    } else if (s.kindV3 === "cobrado" && s.garantiaModeloId === GARANTIA_NAO_DEFINIDA_ID) {
      // Ainda assim bloqueia reparo físico sem garantia definida!
      const erroGarantia = erroGarantiaLegalServicoV3({
        descricoes: [s.descricao],
        modeloId: s.garantiaModeloId,
        prazoDias: s.garantiaDiasV3,
        natureza: s.garantiaNaturezaV3,
      });
      if (erroGarantia) return erroGarantia;
    }
  }

  for (const p of pecas) {
    if (!p.nome.trim()) return "Há uma peça sem nome.";
    if (!Number.isFinite(p.quantidade) || p.quantidade < 1) return `Quantidade inválida para "${p.nome}".`;
    if (!Number.isFinite(p.valorUnitario) || p.valorUnitario < 0) return `Valor inválido para "${p.nome}".`;
  }

  for (const g of grupos) {
    if (!g.rotulo.trim()) return "Informe o título do grupo de opções (ex.: Escolha a tela).";
    if (g.variantes.length < 2) return `O grupo "${g.rotulo}" precisa de pelo menos 2 opções.`;
    if (g.variantes.length > MAX_LINHAS_POR_GRUPO_V3) {
      return `O grupo "${g.rotulo}" aceita no máximo ${MAX_LINHAS_POR_GRUPO_V3} opções.`;
    }
    const comBadge = g.variantes.filter((v) => v.badge.trim()).length;
    if (comBadge > 1) return `Use no máximo 1 selo de destaque no grupo "${g.rotulo}".`;
    for (const v of g.variantes) {
      if (!v.rotulo.trim()) return `Toda opção do grupo "${g.rotulo}" precisa de um nome.`;
      if (!Number.isFinite(v.valor) || v.valor < 0) return `Informe um valor válido para "${v.rotulo}".`;
      const nat = naturezaEfetivaGarantiaV3({
        descricoes: [g.rotulo, v.rotulo, v.descricaoCurta],
        modeloId: v.garantiaModeloId,
        declarada: v.garantiaNaturezaV3,
      });
      const erroGarantia = erroGarantiaLegalServicoV3({
        descricoes: [v.rotulo, g.rotulo],
        modeloId: v.garantiaModeloId === GARANTIA_NAO_DEFINIDA_ID ? "personalizado" : v.garantiaModeloId,
        prazoDias: v.garantiaDias,
        natureza: nat ?? "duravel",
      });
      if (erroGarantia) return erroGarantia;
    }
  }

  if (!Number.isInteger(input.validadeDias) || input.validadeDias < 1 || input.validadeDias > 90) {
    return "A validade do orçamento deve ser entre 1 e 90 dias.";
  }
  if (!Number.isFinite(input.desconto) || input.desconto < 0) {
    return "O desconto não pode ser negativo.";
  }

  return null;
}

/** Constrói `servicos`, `pecas` e `gruposV3` prontos para `salvarOrcamentoV3`. */
export function montarLinhasOrcamentoDiretoV3(
  input: Pick<OrcamentoDiretoInputV3, "servicos" | "pecas" | "grupos">,
): { servicos: ServicoV3[]; pecas: PecaV3[]; gruposV3: OrcamentoGrupoV3[] } {
  const servicosFixos: ServicoV3[] = (input.servicos ?? [])
    .filter((s) => s.descricao.trim())
    .map((s) => {
      const kind: OrcamentoLinhaKindV3 = s.kindV3 === "brinde" ? "brinde" : "cobrado";
      const custo = typeof s.custoV3 === "number" && s.custoV3 > 0 ? s.custoV3 : undefined;
      const garantiaDias = typeof s.garantiaDiasV3 === "number" && s.garantiaDiasV3 > 0 ? Math.trunc(s.garantiaDiasV3) : undefined;
      const prazoTexto = s.prazoTextoV3.trim() || undefined;
      return {
        id: s.id || uidOrcamentoV3("srv"),
        descricao: s.descricao.trim(),
        valor: kind === "cobrado" ? Math.max(0, Number(s.valor) || 0) : 0,
        ...(s.desconto && s.desconto > 0 ? { desconto: s.desconto } : {}),
        kindV3: kind,
        garantiaModeloId: s.garantiaModeloId || GARANTIA_NAO_DEFINIDA_ID,
        ...(s.garantiaNaturezaV3 ? { garantiaNaturezaV3: s.garantiaNaturezaV3 } : {}),
        ...(garantiaDias !== undefined ? { garantiaDiasV3: garantiaDias, prazoGarantiaDias: garantiaDias } : {}),
        ...(prazoTexto ? { prazoTextoV3: prazoTexto } : {}),
        ...(custo !== undefined ? { custoV3: custo } : {}),
      };
    });

  const gruposV3: OrcamentoGrupoV3[] = [];
  const servicosVariantes: ServicoV3[] = [];

  for (const g of input.grupos ?? []) {
    const gid = g.id || uidOrcamentoV3("grp");
    gruposV3.push({ id: gid, rotulo: g.rotulo.trim(), regra: "escolha_1" });
    for (const v of g.variantes) {
      const custo = typeof v.custoV3 === "number" && v.custoV3 > 0 ? v.custoV3 : undefined;
      const garantiaDias = Math.max(0, Math.trunc(Number(v.garantiaDias) || 0));
      servicosVariantes.push({
        id: v.id || uidOrcamentoV3("var"),
        descricao: v.rotulo.trim(),
        valor: Math.max(0, Number(v.valor) || 0),
        kindV3: "cobrado",
        grupoId: gid,
        garantiaModeloId: v.garantiaModeloId && v.garantiaModeloId !== GARANTIA_NAO_DEFINIDA_ID ? v.garantiaModeloId : "personalizado",
        ...(v.garantiaNaturezaV3 ? { garantiaNaturezaV3: v.garantiaNaturezaV3 } : {}),
        varianteV3: {
          rotulo: v.rotulo.trim(),
          ...(v.descricaoCurta.trim() ? { descricaoCurta: v.descricaoCurta.trim() } : {}),
          ...(garantiaDias > 0 ? { garantiaDias } : {}),
          ...(v.prazoTexto.trim() ? { prazoTexto: v.prazoTexto.trim() } : {}),
          ...(v.badge.trim() ? { badge: v.badge.trim() } : {}),
        },
        ...(v.selecionadaV3 ? { selecionadaV3: true } : {}),
        ...(custo !== undefined ? { custoV3: custo } : {}),
      });
    }
  }

  const pecas: PecaV3[] = (input.pecas ?? [])
    .filter((p) => p.nome.trim())
    .map((p) => {
      const kind: OrcamentoLinhaKindV3 = p.kindV3 === "brinde" ? "brinde" : "cobrado";
      const custo = typeof p.custoUnitario === "number" && p.custoUnitario >= 0 ? p.custoUnitario : undefined;
      return {
        id: p.id || uidOrcamentoV3("pec"),
        ...(p.produtoId ? { produtoId: p.produtoId } : {}),
        nome: p.nome.trim(),
        quantidade: Math.max(1, Math.trunc(Number(p.quantidade) || 1)),
        valorUnitario: kind === "cobrado" ? Math.max(0, Number(p.valorUnitario) || 0) : 0,
        ...(p.desconto && p.desconto > 0 ? { desconto: p.desconto } : {}),
        ...(custo !== undefined ? { custoUnitario: custo } : {}),
        kindV3: kind,
        ...(p.movimentaEstoqueV3 ? { movimentaEstoqueV3: p.movimentaEstoqueV3 } : {}),
      };
    });

  return { servicos: [...servicosFixos, ...servicosVariantes], pecas, gruposV3 };
}

/** Prévia ao vivo de totais (sempre usa `computeTotaisV3`, nunca aritmética paralela). */
export function previaTotaisOrcamentoDiretoV3(form: OrcamentoDiretoFormV3): TotaisOrcamentoV3 {
  const { servicos, pecas } = montarLinhasOrcamentoDiretoV3(form);
  return computeTotaisV3({ servicos, pecas, desconto: Math.max(0, Number(form.desconto) || 0) });
}

/** Remove prefixo interno `"Loja X - "` do nome exibido ao cliente. */
export function limparNomeLojaClienteV3(nomeFantasia: string | undefined): string {
  return (nomeFantasia ?? "").replace(/^Loja \S+ - /, "").trim();
}

/**
 * Monta a projeção client-safe (`OrcamentoClienteViewV4`) AO VIVO a partir do
 * formulário (zero custo interno, zero observação interna, zero I/O).
 */
export function montarPreviaClienteOrcamentoDiretoV3(
  form: OrcamentoDiretoFormV3,
  empresa?: EmpresaPrintInputV3,
  codigoPreview = "PRÉVIA",
): OrcamentoClienteViewV4 {
  const empresaLimpa = empresa ? { ...empresa, nomeFantasia: limparNomeLojaClienteV3(empresa.nomeFantasia) } : undefined;
  const dadosLoja = dadosEmpresaPrintV3(empresaLimpa);
  const { servicos, pecas, gruposV3 } = montarLinhasOrcamentoDiretoV3(form);
  const desconto = Math.max(0, Number(form.desconto) || 0);
  const totaisCalc = computeTotaisV3({ servicos, pecas, desconto });

  const itensFixosVisiveis: OrcamentoClienteItemFixoV4[] = [];
  for (const p of pecas) {
    const kind = linhaKind(p);
    if (kind === "interno") continue;
    itensFixosVisiveis.push({
      descricao: p.nome,
      quantidade: p.quantidade,
      valorCliente: kind === "brinde" ? 0 : Math.max(0, p.quantidade * p.valorUnitario - (p.desconto ?? 0)),
      ...(kind === "brinde" ? { cortesia: true as const } : {}),
    });
  }
  for (const s of servicos) {
    if (s.grupoId) continue;
    const kind = linhaKind(s);
    if (kind === "interno") continue;
    const garantiaDias = typeof s.garantiaDiasV3 === "number" && s.garantiaDiasV3 > 0 ? s.garantiaDiasV3 : undefined;
    const garantiaRotulo =
      garantiaDias !== undefined
        ? classificarCoberturaGarantiaV3({
            modeloId: s.garantiaModeloId || "personalizado",
            prazoDias: garantiaDias,
            natureza: naturezaReparoValidaV3(s.garantiaNaturezaV3),
            descricao: s.descricao,
          }).rotulo
        : undefined;
    itensFixosVisiveis.push({
      descricao: s.descricao,
      quantidade: 1,
      valorCliente: kind === "brinde" ? 0 : Math.max(0, s.valor - (s.desconto ?? 0)),
      ...(kind === "brinde" ? { cortesia: true as const } : {}),
      ...(garantiaDias !== undefined ? { garantiaDias } : {}),
      ...(garantiaRotulo ? { garantiaRotulo } : {}),
      ...(s.prazoTextoV3 ? { prazoTexto: s.prazoTextoV3 } : {}),
    });
  }

  const grupos = gruposV3.map((g) => {
    const linhasDoGrupo = servicos.filter((s) => s.grupoId === g.id);
    const variantes = linhasDoGrupo.map((sv) => {
      const servicosComSelecao = servicos.map((x) =>
        x.grupoId === g.id ? { ...x, selecionadaV3: x.id === sv.id } : x,
      );
      const totalComOpcao = computeTotaisV3({ servicos: servicosComSelecao, pecas, desconto }).total;
      const gDias = typeof sv.varianteV3?.garantiaDias === "number" && sv.varianteV3.garantiaDias > 0 ? sv.varianteV3.garantiaDias : undefined;
      const gRotulo =
        gDias !== undefined
          ? classificarCoberturaGarantiaV3({
              modeloId: sv.garantiaModeloId || "personalizado",
              prazoDias: gDias,
              natureza: naturezaReparoValidaV3(sv.garantiaNaturezaV3),
              descricao: sv.varianteV3?.rotulo || sv.descricao,
            }).rotulo
          : undefined;
      return {
        rotulo: sv.varianteV3?.rotulo || sv.descricao || "Opção",
        descricaoCurta: sv.varianteV3?.descricaoCurta,
        garantiaDias: gDias,
        ...(gRotulo ? { garantiaRotulo: gRotulo } : {}),
        prazoTexto: sv.varianteV3?.prazoTexto,
        badge: sv.varianteV3?.badge,
        valorVariante: sv.valor,
        totalComOpcao,
        selecionada: sv.selecionadaV3 === true,
      };
    });
    return { rotulo: g.rotulo || "Opções", variantes };
  });

  const diaBase = form.dataPropostaDia || hojeNaLojaV3();
  const validadeDias = Math.max(1, Math.trunc(Number(form.validadeDias) || VALIDADE_PADRAO_DIAS));
  const validoAteIso = fimDoDiaLojaIsoV3(somarDiasCivisV3(diaBase, validadeDias));

  const nomeCliente =
    form.clienteModo === "existente"
      ? form.clienteExistente?.nome ?? ""
      : form.clienteNovoNome.trim();

  return {
    loja: {
      nome: dadosLoja.nome,
      documento: dadosLoja.cnpj,
      contato: [dadosLoja.telefone, dadosLoja.email].filter(Boolean).join(" · "),
    },
    osNumero: codigoPreview,
    dataCriacao: new Date().toISOString(),
    dataPropostaTexto: formatarDiaDeIsoNaLojaV3(fimDoDiaLojaIsoV3(diaBase)),
    validade: {
      validoAte: validoAteIso,
      validoAteTexto: formatarDiaDeIsoNaLojaV3(validoAteIso),
      vencida: false,
    },
    cliente: { nome: nomeCliente },
    aparelho: { marca: form.aparelhoMarca.trim(), modelo: form.aparelhoModelo.trim() },
    defeitoRelatado: form.defeitoRelatado.trim(),
    itensFixosVisiveis,
    grupos,
    totais: totaisCalc.faixa
      ? { faixa: totaisCalc.faixa, ...(desconto > 0 ? { desconto } : {}) }
      : { exato: totaisCalc.total, ...(desconto > 0 ? { desconto } : {}) },
    observacoesAoCliente: form.observacaoCliente.trim() || undefined,
  };
}

/**
 * Hidrata o formulário a partir de uma OS/orçamento existente para `editar` ou `duplicar`.
 * SEC-02: quando `!podeVerCustos`, custos internos e observações internas não são copiados.
 */
export function formFromOrcamentoV3(
  os: OrdemServico,
  opts: { podeVerCustos: boolean; modo: "editar" | "duplicar" },
): OrcamentoDiretoFormV3 {
  const orc = orcamentoRealV3(os);
  const comercial = lerComercialV4(os);
  const hoje = hojeNaLojaV3();
  const datas = lerDatasOSV3(os);

  const servicosRaw = (orc?.servicos ?? []) as ServicoV3[];
  const pecasRaw = (orc?.pecas ?? []) as PecaV3[];
  const gruposRaw = orc?.gruposV3 ?? [];

  const servicos: OrcamentoDiretoServicoItemFormV3[] = servicosRaw
    .filter((s) => !(s.grupoId ?? "").trim() && linhaKind(s) !== "interno")
    .map((s) => {
      const nat = naturezaEfetivaGarantiaV3({
        descricoes: [s.descricao],
        modeloId: s.garantiaModeloId,
        declarada: s.garantiaNaturezaV3,
      });
      const padrao = padraoGarantiaServicoV3({ descricao: s.descricao, natureza: nat });
      const gDias = typeof s.garantiaDiasV3 === "number" && s.garantiaDiasV3 > 0 ? s.garantiaDiasV3 : padrao.prazoDias;
      return {
        id: opts.modo === "duplicar" ? uidOrcamentoV3("srv") : s.id,
        descricao: s.descricao ?? "",
        valor: Math.max(0, Number(s.valor) || 0),
        desconto: Math.max(0, Number(s.desconto) || 0),
        ...(opts.podeVerCustos && typeof s.custoV3 === "number" ? { custoV3: s.custoV3 } : {}),
        kindV3: linhaKind(s) === "brinde" ? "brinde" : "cobrado",
        garantiaModeloId: s.garantiaModeloId || padrao.modeloId,
        garantiaNaturezaV3: nat ?? s.garantiaNaturezaV3,
        garantiaDiasV3: gDias,
        prazoTextoV3: s.prazoTextoV3 ?? "",
      };
    });

  const pecas: OrcamentoDiretoPecaItemFormV3[] = pecasRaw
    .filter((p) => !(p.grupoId ?? "").trim() && linhaKind(p) !== "interno")
    .map((p) => ({
      id: opts.modo === "duplicar" ? uidOrcamentoV3("pec") : p.id,
      ...(p.produtoId ? { produtoId: p.produtoId } : {}),
      nome: p.nome ?? "",
      quantidade: Math.max(1, Math.trunc(Number(p.quantidade) || 1)),
      valorUnitario: Math.max(0, Number(p.valorUnitario) || 0),
      desconto: Math.max(0, Number(p.desconto) || 0),
      ...(opts.podeVerCustos && typeof p.custoUnitario === "number" ? { custoUnitario: p.custoUnitario } : {}),
      kindV3: linhaKind(p) === "brinde" ? "brinde" : "cobrado",
      ...(p.movimentaEstoqueV3 ? { movimentaEstoqueV3: p.movimentaEstoqueV3 } : {}),
    }));

  const grupos: OrcamentoDiretoGrupoFormV3[] = gruposRaw.map((g) => {
    const gid = opts.modo === "duplicar" ? uidOrcamentoV3("grp") : g.id;
    const vars = servicosRaw
      .filter((s) => (s.grupoId ?? "").trim() === g.id && linhaKind(s) !== "interno")
      .map((s) => ({
        id: opts.modo === "duplicar" ? uidOrcamentoV3("var") : s.id,
        rotulo: s.varianteV3?.rotulo || s.descricao || "",
        descricaoCurta: s.varianteV3?.descricaoCurta ?? "",
        valor: Math.max(0, Number(s.valor) || 0),
        ...(opts.podeVerCustos && typeof s.custoV3 === "number" ? { custoV3: s.custoV3 } : {}),
        garantiaModeloId: s.garantiaModeloId || "personalizado",
        garantiaNaturezaV3: naturezaReparoValidaV3(s.garantiaNaturezaV3) ?? "duravel",
        garantiaDias: typeof s.varianteV3?.garantiaDias === "number" && s.varianteV3.garantiaDias > 0 ? s.varianteV3.garantiaDias : 90,
        prazoTexto: s.varianteV3?.prazoTexto ?? "",
        badge: s.varianteV3?.badge ?? "",
        ...(opts.modo === "editar" && s.selecionadaV3 ? { selecionadaV3: true } : {}),
      }));
    return { id: gid, rotulo: g.rotulo, variantes: vars };
  });

  const clienteExistente =
    os.cliente?.id && os.cliente?.nome
      ? { id: os.cliente.id, nome: os.cliente.nome, telefone: os.cliente.whatsapp || os.cliente.telefone }
      : null;

  const origemRaw = comercial?.origemAtendimento;
  const origemOk = ORIGENS_ORCAMENTO_V3.some((o) => o.value === origemRaw)
    ? (origemRaw as OrigemOrcamentoV3)
    : "whatsapp";

  return {
    clienteModo: clienteExistente ? "existente" : "novo",
    clienteExistente,
    clienteNovoNome: clienteExistente ? "" : os.cliente?.nome ?? "",
    clienteNovoTelefone: clienteExistente ? "" : os.cliente?.whatsapp || os.cliente?.telefone || "",
    origemAtendimento: origemOk,
    aparelhoMarca: os.equipamento?.marca ?? "",
    aparelhoModelo: os.equipamento?.modelo ?? "",
    defeitoRelatado: os.equipamento?.defeitoRelatado ?? "",
    servicos: servicos.length || pecas.length || grupos.length ? servicos : [novoServicoItemDiretoV3()],
    pecas,
    grupos,
    desconto: Math.max(0, Number(orc?.desconto) || 0),
    validadeDias: comercial?.validadeDias && comercial.validadeDias > 0 ? comercial.validadeDias : VALIDADE_PADRAO_DIAS,
    dataPropostaDia: opts.modo === "editar" ? datas.proposta?.dia || hoje : hoje,
    observacaoCliente: orc?.observacao ?? comercial?.observacaoCliente ?? "",
    observacaoInterna: opts.podeVerCustos ? comercial?.observacaoInterna ?? "" : "",
  };
}

// ----------------------------------------------------------------------------
// Vencimento no fuso canônico da loja
// ----------------------------------------------------------------------------

export type VencimentoSituacaoV3 = "vencido" | "vence_hoje" | "vencendo" | "valido" | "sem_validade";

export interface VencimentoOrcamentoV3 {
  situacao: VencimentoSituacaoV3;
  diasRestantes?: number;
  label: string;
  validoAteTexto?: string;
}

function diffDiasCivis(diaFim: string, diaInicio: string): number {
  const a = Date.parse(`${diaFim}T12:00:00Z`);
  const b = Date.parse(`${diaInicio}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((a - b) / 86_400_000);
}

export function classificarVencimentoOrcamentoV3(
  os: OrdemServico,
  hojeLoja = hojeNaLojaV3(),
): VencimentoOrcamentoV3 {
  const orc = orcamentoRealV3(os);
  const validoAte = orc?.validoAte;
  if (!validoAte) return { situacao: "sem_validade", label: "Sem validade definida" };
  const diaVal = diaNaLojaV3(validoAte);
  if (!diaVal) return { situacao: "sem_validade", label: "Sem validade definida" };
  const validoAteTexto = formatarDiaDeIsoNaLojaV3(validoAte);
  const st = statusEfetivoOrcamentoV3(orc);
  if (st === "aprovado" || st === "recusado") {
    return { situacao: "valido", label: `Válido até ${validoAteTexto}`, validoAteTexto };
  }
  const dias = diffDiasCivis(diaVal, hojeLoja);
  if (dias < 0) {
    const atraso = Math.abs(dias);
    return {
      situacao: "vencido",
      diasRestantes: dias,
      label: atraso === 1 ? "Venceu ontem" : `Vencido há ${atraso}d`,
      validoAteTexto,
    };
  }
  if (dias === 0) {
    return { situacao: "vence_hoje", diasRestantes: 0, label: "Vence hoje", validoAteTexto };
  }
  if (dias <= 2) {
    return {
      situacao: "vencendo",
      diasRestantes: dias,
      label: dias === 1 ? "Vence amanhã" : `Vence em ${dias}d`,
      validoAteTexto,
    };
  }
  return { situacao: "valido", diasRestantes: dias, label: `Válido até ${validoAteTexto}`, validoAteTexto };
}

// ----------------------------------------------------------------------------
// Filtros e busca da central de Orçamentos
// ----------------------------------------------------------------------------

export type FiltroTipoOrcamentoV3 = "todos" | "pre_os" | "os";
export type FiltroVencimentoOrcamentoV3 = "todos" | "vencendo" | "vencidos";
export type FiltroPeriodoOrcamentoV3 = "todos" | "hoje" | "7d" | "30d";

export interface FiltrosOrcamentosV3 {
  busca: string;
  tipo: FiltroTipoOrcamentoV3;
  status: OrcamentoStatusV3 | "todos";
  vencimento: FiltroVencimentoOrcamentoV3;
  periodo: FiltroPeriodoOrcamentoV3;
}

export function isPreOsOrcamentoAtivoV3(os: OrdemServico): boolean {
  const c = lerComercialV4(os);
  return !!c && c.tipo === "orcamento_pre_os" && c.statusComercial !== "convertido";
}

export function statusComercialExibicaoV3(os: OrdemServico): StatusComercialOrcamentoV4 | null {
  return lerComercialV4(os)?.statusComercial ?? null;
}

export function filtrarOrcamentosV3(
  ordens: OrdemServico[],
  filtros: FiltrosOrcamentosV3,
  hojeLoja = hojeNaLojaV3(),
): OrdemServico[] {
  const q = filtros.busca.trim().toLowerCase();
  const minDia =
    filtros.periodo === "hoje"
      ? hojeLoja
      : filtros.periodo === "7d"
        ? somarDiasCivisV3(hojeLoja, -7)
        : filtros.periodo === "30d"
          ? somarDiasCivisV3(hojeLoja, -30)
          : null;

  return ordens.filter((os) => {
    const st = orcamentoStatusDe(os);
    if (st === "sem-orcamento") return false;
    if (filtros.status !== "todos" && st !== filtros.status) return false;

    const preOs = isPreOsOrcamentoAtivoV3(os);
    if (filtros.tipo === "pre_os" && !preOs) return false;
    if (filtros.tipo === "os" && preOs) return false;

    if (filtros.vencimento !== "todos") {
      const v = classificarVencimentoOrcamentoV3(os, hojeLoja);
      if (filtros.vencimento === "vencidos" && v.situacao !== "vencido") return false;
      if (filtros.vencimento === "vencendo" && v.situacao !== "vence_hoje" && v.situacao !== "vencendo") return false;
    }

    if (minDia) {
      const datas = lerDatasOSV3(os);
      const diaRef = datas.proposta?.dia || diaNaLojaV3(orcamentoRealV3(os)?.criadoEm || os.criadoEm);
      if (diaRef && diaRef < minDia) return false;
    }

    if (!q) return true;
    const orc = orcamentoRealV3(os);
    const campos: Array<string | undefined> = [
      os.codigo,
      os.cliente?.nome,
      os.cliente?.telefone,
      os.cliente?.whatsapp,
      os.equipamento?.marca,
      os.equipamento?.modelo,
      os.equipamento?.defeitoRelatado,
      ...(orc?.servicos ?? []).map((s) => s.descricao),
      ...(orc?.pecas ?? []).map((p) => p.nome),
    ];
    return campos.some((c) => (c ?? "").toLowerCase().includes(q));
  });
}
