import type { Orcamento, OrdemServico, PecaUsada } from "@/types/os";
import type { ServicoV3 } from "@/lib/operacoes-v3/orcamento-model";

/**
 * PASSO 1 (remediação intake → orçamento). Funções PURAS (sem I/O, vitest-safe):
 *  - `buildOrcamentoRascunhoFromOS`: materializa um orçamento **rascunho** a partir dos
 *    itens já gravados pela Nova OS (`servicosCatalogo` + `pecas`), para que o orçamento
 *    deixe de ser uma síntese somente-leitura e passe a ser editável/aprovável.
 *  - `selectEstoquePecaSource`: define a **fonte única** de peças para baixa de estoque,
 *    evitando dupla baixa quando a mesma peça vive em `payload.pecas` E `orcamento.pecas`.
 */

type OSItensFonte = Pick<OrdemServico, "servicosCatalogo" | "pecas"> & {
  /** Desconto dado na abertura (Nova OS); sem ele o orçamento nascia pelo valor cheio. */
  aberturaV3?: { desconto?: unknown } | null;
};

/** Desconto combinado na abertura, limitado ao que foi cobrado. */
export function descontoDaAbertura(os: { aberturaV3?: { desconto?: unknown } | null }, bruto: number): number {
  return Math.min(bruto, Math.max(0, Number(os.aberturaV3?.desconto) || 0));
}

/** Total com que a OS nasce: o mesmo do orçamento que ela vai gerar (a entrega recusa os dois divergentes). */
export function totalInicialDaOS(os: OSItensFonte): number {
  return buildOrcamentoRascunhoFromOS(os, { uid: (p) => p, nowIso: () => "" }).total;
}

export interface BuildOrcamentoDeps {
  uid: (prefix: string) => string;
  nowIso: () => string;
}

/** Monta um orçamento `rascunho` (editável) a partir dos itens da OS. Não toca financeiro. */
export function buildOrcamentoRascunhoFromOS(os: OSItensFonte, deps: BuildOrcamentoDeps): Orcamento {
  const cat = Array.isArray(os.servicosCatalogo) ? os.servicosCatalogo : [];
  const pecasFonte = Array.isArray(os.pecas) ? os.pecas : [];

  const servicos: ServicoV3[] = cat.map((s) => ({
    id: deps.uid("srv"),
    descricao: s.descricao,
    valor: Number(s.valorVenda) || 0,
    desconto: 0,
    observacao: s.observacao,
    prazoGarantiaDias: s.prazoGarantiaDias,
    termoGarantia: s.termoGarantia,
    ...((s as typeof s & { garantiaModeloId?: string }).garantiaModeloId ? { garantiaModeloId: (s as typeof s & { garantiaModeloId?: string }).garantiaModeloId } : {}),
    ...((s as typeof s & { garantiaNaturezaV3?: "duravel" | "nao_duravel" }).garantiaNaturezaV3 ? { garantiaNaturezaV3: (s as typeof s & { garantiaNaturezaV3?: "duravel" | "nao_duravel" }).garantiaNaturezaV3 } : {}),
    ...((s as typeof s & { kindV3?: "cobrado" | "brinde" | "interno" }).kindV3 ? { kindV3: (s as typeof s & { kindV3?: "cobrado" | "brinde" | "interno" }).kindV3 } : {}),
    // Custo conhecido do intake (GOAL OPS-V4-MULTI-SERVICOS-CONTRACT-002):
    // projeta `custoInterno` em `custoV3` para a leitura agregar custo/lucro.
    // Linha legada sem custo → sem `custoV3` (UNKNOWN, nunca zero inventado).
    ...(typeof s.custoInterno === "number" ? { custoV3: Math.max(0, s.custoInterno) } : {}),
    // Snapshots opcionais da linha; ausentes em payloads legados — nunca viram SLA.
    ...(s.prazoTexto ? { prazoTexto: s.prazoTexto } : {}),
    ...(s.catalogoServicoId ? { catalogoServicoId: s.catalogoServicoId } : {}),
  }));

  const pecas: PecaUsada[] = pecasFonte.map((p) => ({ ...p }));

  const sumServ = servicos.reduce((acc, s) => acc + Math.max(0, s.valor - (s.desconto ?? 0)), 0);
  const sumPecas = pecas.reduce(
    (acc, p) => acc + Math.max(0, (p.quantidade || 0) * (p.valorUnitario || 0) - (p.desconto ?? 0)),
    0,
  );

  const desconto = descontoDaAbertura(os, sumServ + sumPecas);
  const now = deps.nowIso();
  return {
    id: deps.uid("orc"),
    status: "rascunho",
    pecas,
    servicos,
    desconto,
    total: Math.max(0, sumServ + sumPecas - desconto),
    criadoEm: now,
    atualizadoEm: now,
    sintetizado: false,
  };
}

/**
 * Fonte ÚNICA de peças para baixa de estoque. Quando o orçamento já tem peças, ele é a
 * fonte autoritativa (pode ter sido editado no painel); senão, usa `payload.pecas`.
 * Impede dupla baixa (a mesma peça em `payload.pecas` e em `orcamento.pecas`).
 */
export function selectEstoquePecaSource(
  payloadPecas: PecaUsada[] | undefined,
  orcamentoPecas: PecaUsada[] | undefined,
): { source: "payload.pecas" | "payload.orcamento.pecas"; rows: PecaUsada[] } {
  if (Array.isArray(orcamentoPecas) && orcamentoPecas.length > 0) {
    return { source: "payload.orcamento.pecas", rows: orcamentoPecas };
  }
  return { source: "payload.pecas", rows: Array.isArray(payloadPecas) ? payloadPecas : [] };
}
