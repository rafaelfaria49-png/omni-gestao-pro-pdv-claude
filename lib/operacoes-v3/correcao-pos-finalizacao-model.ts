// ============================================================================
// Operações V3 — C3 · Modelo puro da Central de Correção Pós-Finalização
// (BE-02, BE-03, BE-04, BE-05 · Cenários A–J do GOAL 005 §10)
// ----------------------------------------------------------------------------
// Regras puras, 100% testáveis sem banco:
//   • BE-02 (Reclassificação de forma): preserva exatamente o total recebido
//     (ex.: R$ 300 Dinheiro → PIX = entrada líquida R$ 0 no total, ajusta
//     apenas a classificação por forma) e bloqueia se caixa ou período estiver
//     fechado.
//   • BE-03 (Regularização de diferença pós-pagamento): distingue alteração de
//     preço de devolução financeira. Ex.: OS R$ 300 paga → desconto R$ 10 →
//     total corrigido R$ 290 → diferença explícita R$ 10 a regularizar como
//     estorno em caixa aberto OU crédito para o cliente (`ClienteCredito`).
//   • BE-04 (Delta físico de estoque pós-entrega): aplica baixa incremental
//     SOMENTE quando `movimentaEstoque === "sim"` e `produtoId` real — nunca
//     baixa estoque para `"nao"` ou mera edição de custo comercial.
//   • BE-05 (Ajuste compensatório em caixa/período fechado): NUNCA reabre nem
//     edita sessão ou fechamento anterior — registra ajuste compensatório
//     explicitamente na sessão de caixa ABERTA atual referenciando o evento
//     fechado original.
// ============================================================================

import type { FormaRecebimentoV3 } from "./payment-model";
import type { MovimentaEstoqueV3 } from "./movimenta-estoque-model";

export const ACAO_CORRECAO_FORMA_V3 = "operacoes_v3:corrigir_forma_recebimento";
export const ACAO_REGULARIZAR_DIFERENCA_V3 = "operacoes_v3:regularizar_diferenca_pos_pagamento";
export const ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3 = "operacoes_v3:delta_estoque_pos_entrega";
export const ACAO_AJUSTE_CAIXA_FECHADO_V3 = "operacoes_v3:ajuste_compensatorio_caixa_fechado";

/**
 * C5 (OPS-V3-PREMIUM-PRODUCTION-INTEGRATION-C1-C5-001) — escrita da Central de Correção DESLIGADA.
 *
 * A revisão independente da C5 reprovou os writers BE-02/03/04/05 (P0/P1):
 *  - lançavam `CaixaOperacao(devolucao)`, tipo que o fechamento de caixa NÃO agrega
 *    (`aggregateCaixaOperacoes`) — reclassificação inflava o caixa, estorno sumia;
 *  - BE-02 não localizava a entrada de caixa original (nenhum writer grava `pagamentoId`),
 *    furando a trava de sessão/período fechado e assumindo forma "dinheiro";
 *  - BE-03 não baixava título nem `MovimentacaoFinanceira` (2º desconto devolvia em dobro);
 *  - BE-04 baixava estoque fora de `OrdemServicoItem` (dupla baixa na entrega/delta, sem restauração);
 *  - BE-05 aceitava valor/forma sem vínculo com pagamento real.
 * C6 (OPS-V3-PREMIUM-FINAL-CLOSURE-C6-001): os writers passaram a compor os serviços
 * canônicos (estorno por identidade do pagamento + baixa oficial do título + movimentação +
 * `estorno_recebimento_cr`/`recebimento_cr`; estoque pelo delta oficial `applyEstoqueDeltaTx`).
 * A escrita segue DESLIGADA por padrão: só liga com `OPS_V3_CENTRAL_CORRECAO_ESCRITA=1`
 * (decisão humana, depois da aprovação dos testes de segurança e integridade).
 */
export const ENV_CENTRAL_CORRECAO_ESCRITA_V3 = "OPS_V3_CENTRAL_CORRECAO_ESCRITA" as const;

export const CORRECAO_POS_FINALIZACAO_ESCRITA_V3 = {
  get habilitada(): boolean {
    return typeof process !== "undefined" && process.env?.[ENV_CENTRAL_CORRECAO_ESCRITA_V3] === "1";
  },
  motivo:
    "Correções pós-finalização estão temporariamente indisponíveis nesta versão. Para trocar forma ou valor recebido, estorne o recebimento no PDV de Serviços (caixa aberto) e receba novamente; para itens, use a Edição completa da OS.",
};

export function assertEscritaCorrecaoPosFinalizacaoV3(): void {
  if (!CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada) {
    throw new Error(CORRECAO_POS_FINALIZACAO_ESCRITA_V3.motivo);
  }
}

export const FORMAS_CORRECAO_V3: FormaRecebimentoV3[] = [
  "dinheiro",
  "pix",
  "debito",
  "credito",
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface PlanoCorrecaoFormaV3 {
  ok: true;
  valorPreservado: number;
  formaAnterior: FormaRecebimentoV3;
  formaNova: FormaRecebimentoV3;
  impactoTotalCaixa: 0;
  exigeAjusteCompensatorio: boolean;
}

export interface ErroPlanoCorrecaoV3 {
  ok: false;
  codigo:
    | "FORMA_IGUAL"
    | "FORMA_INVALIDA"
    | "VALOR_INVALIDO"
    | "MOTIVO_CURTO"
    | "CAIXA_FECHADO"
    | "PERIODO_FECHADO"
    | "SEM_DIFERENCA"
    | "DIFERENCA_EXCEDENTE"
    | "MOVIMENTA_NAO"
    | "SEM_PRODUTO";
  mensagem: string;
}

export function planejarCorrecaoFormaV3(input: {
  valor: number;
  formaAnterior: FormaRecebimentoV3;
  formaNova: FormaRecebimentoV3;
  motivo: string;
  sessaoOriginalAberta: boolean;
  periodoOriginalFechado: boolean;
}): PlanoCorrecaoFormaV3 | ErroPlanoCorrecaoV3 {
  const valor = round2(Number(input.valor));
  if (!Number.isFinite(valor) || valor <= 0) {
    return { ok: false, codigo: "VALOR_INVALIDO", mensagem: "Valor do recebimento inválido para reclassificação." };
  }
  if (!FORMAS_CORRECAO_V3.includes(input.formaNova)) {
    return { ok: false, codigo: "FORMA_INVALIDA", mensagem: "Forma de pagamento de destino não suportada." };
  }
  if (input.formaAnterior === input.formaNova) {
    return { ok: false, codigo: "FORMA_IGUAL", mensagem: "Selecione uma forma de pagamento diferente da atual." };
  }
  if ((input.motivo ?? "").trim().length < 10) {
    return { ok: false, codigo: "MOTIVO_CURTO", mensagem: "Informe uma justificativa com pelo menos 10 caracteres." };
  }
  if (input.periodoOriginalFechado) {
    return {
      ok: false,
      codigo: "PERIODO_FECHADO",
      mensagem:
        "O período financeiro original já está fechado. Nunca reabrimos fechamento silenciosamente — utilize o Ajuste Compensatório no caixa aberto atual.",
    };
  }
  if (!input.sessaoOriginalAberta) {
    return {
      ok: false,
      codigo: "CAIXA_FECHADO",
      mensagem:
        "A sessão de caixa original já foi fechada. Utilize a aba 'Ajuste em Caixa Fechado' para lançar compensação auditada no caixa aberto atual.",
    };
  }
  return {
    ok: true,
    valorPreservado: valor,
    formaAnterior: input.formaAnterior,
    formaNova: input.formaNova,
    impactoTotalCaixa: 0,
    exigeAjusteCompensatorio: false,
  };
}

export interface ResumoComercialCorrigidoV3 {
  totalAnterior: number;
  totalCorrigido: number;
  totalRecebido: number;
  custoTotal: number;
  lucroBrutoEstimado: number;
  margemPercentual: number;
  /** > 0 quando cliente já pagou mais do que o novo total (ex.: desconto posterior). */
  diferencaARegularizar: number;
  /** > 0 quando ainda há saldo em aberto a receber. */
  saldoAReceber: number;
}

/**
 * Calcula o cenário comercial corrigido (ex.: OS R$ 300 paga, custo R$ 100 +
 * capinha R$ 6 + película R$ 4 = R$ 110, desconto posterior R$ 10 →
 * total R$ 290, lucro R$ 180, diferença financeira explícita de R$ 10).
 */
export function calcularResumoComercialCorrigidoV3(input: {
  totalAnterior: number;
  descontoAdicional: number;
  totalRecebido: number;
  custoBase: number;
  custosBrindesAdicionais: number[];
}): ResumoComercialCorrigidoV3 {
  const totalAnterior = Math.max(0, round2(input.totalAnterior));
  const desconto = Math.max(0, Math.min(totalAnterior, round2(input.descontoAdicional)));
  const totalCorrigido = round2(totalAnterior - desconto);
  const totalRecebido = Math.max(0, round2(input.totalRecebido));
  const custoBrindes = round2(
    input.custosBrindesAdicionais.reduce((acc, c) => acc + Math.max(0, Number(c) || 0), 0),
  );
  const custoTotal = round2(Math.max(0, input.custoBase) + custoBrindes);
  const lucroBrutoEstimado = round2(totalCorrigido - custoTotal);
  const margemPercentual = totalCorrigido > 0 ? round2((lucroBrutoEstimado / totalCorrigido) * 100) : 0;
  const diferencaARegularizar = round2(Math.max(0, totalRecebido - totalCorrigido));
  const saldoAReceber = round2(Math.max(0, totalCorrigido - totalRecebido));

  return {
    totalAnterior,
    totalCorrigido,
    totalRecebido,
    custoTotal,
    lucroBrutoEstimado,
    margemPercentual,
    diferencaARegularizar,
    saldoAReceber,
  };
}

export type DestinoDiferencaPosPagamentoV3 = "estorno_caixa" | "credito_cliente";

export function planejarRegularizacaoDiferencaV3(input: {
  totalAnterior: number;
  descontoAdicional: number;
  totalRecebido: number;
  destino: DestinoDiferencaPosPagamentoV3;
  motivo: string;
  caixaAtualAberto: boolean;
}):
  | {
      ok: true;
      novoTotal: number;
      valorDiferenca: number;
      destino: DestinoDiferencaPosPagamentoV3;
    }
  | ErroPlanoCorrecaoV3 {
  if ((input.motivo ?? "").trim().length < 10) {
    return { ok: false, codigo: "MOTIVO_CURTO", mensagem: "Informe o motivo da regularização (mínimo 10 caracteres)." };
  }
  const desconto = round2(Number(input.descontoAdicional));
  const totalAnterior = round2(Number(input.totalAnterior));
  const totalRecebido = round2(Number(input.totalRecebido));
  if (!Number.isFinite(desconto) || desconto <= 0 || desconto > totalAnterior) {
    return { ok: false, codigo: "VALOR_INVALIDO", mensagem: "Informe um desconto válido dentro do valor da OS." };
  }
  const novoTotal = round2(totalAnterior - desconto);
  const valorDiferenca = round2(Math.max(0, totalRecebido - novoTotal));
  if (valorDiferenca <= 0) {
    return {
      ok: false,
      codigo: "SEM_DIFERENCA",
      mensagem: "O novo total continua maior ou igual ao valor já recebido — não há excedente a devolver.",
    };
  }
  if (input.destino === "estorno_caixa" && !input.caixaAtualAberto) {
    return {
      ok: false,
      codigo: "CAIXA_FECHADO",
      mensagem: "Para devolver dinheiro/PIX pelo caixa, abra uma sessão de caixa atual ou converta em Crédito do Cliente.",
    };
  }
  return { ok: true, novoTotal, valorDiferenca, destino: input.destino };
}

export function planejarDeltaEstoquePosEntregaV3(input: {
  produtoId?: string | null;
  quantidade: number;
  movimentaEstoque: MovimentaEstoqueV3;
  motivo: string;
}):
  | { ok: true; deveBaixarEstoqueFisico: boolean; quantidade: number }
  | ErroPlanoCorrecaoV3 {
  if ((input.motivo ?? "").trim().length < 10) {
    return { ok: false, codigo: "MOTIVO_CURTO", mensagem: "Informe a justificativa do ajuste pós-entrega (mínimo 10 caracteres)." };
  }
  const qtd = Math.trunc(Number(input.quantidade));
  if (!Number.isFinite(qtd) || qtd <= 0) {
    return { ok: false, codigo: "VALOR_INVALIDO", mensagem: "Quantidade deve ser maior que zero." };
  }
  if (input.movimentaEstoque === "nao") {
    return { ok: true, deveBaixarEstoqueFisico: false, quantidade: qtd };
  }
  if (!(input.produtoId ?? "").trim()) {
    return {
      ok: false,
      codigo: "SEM_PRODUTO",
      mensagem: "Vincule um produto real do catálogo para registrar baixa física de estoque.",
    };
  }
  return { ok: true, deveBaixarEstoqueFisico: true, quantidade: qtd };
}
