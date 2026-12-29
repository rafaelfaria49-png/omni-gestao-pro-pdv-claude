// ============================================================================
// Operações V3 — GOAL OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001
// Modelo PURO do recebimento na abertura da OS (sem I/O, sem React, sem Prisma).
// ----------------------------------------------------------------------------
// Regras de segurança financeira na abertura (compartilhadas cliente ↔ servidor):
//   1. Padrão absoluto: "posterior" (Receber na retirada — zero lançamento).
//   2. Nenhuma forma de pagamento é pré-selecionada ou assumida por fallback.
//   3. Qualquer recebimento real na abertura (`sinal_agora`, `integral_agora` ou
//      `misto_agora`) exige confirmação explícita de valor(es) e forma(s) que
//      bata exatamente com as linhas enviadas (fail-closed).
//   4. Suporta recebimento imediato, parcial, misto (split) e crediário/a prazo
//      com vencimento obrigatório, delegando sempre aos writers oficiais.
// ============================================================================

import {
  formaLabelRecebimentoV3,
  formaSuportadaV3,
  money,
  somaSplitV3,
  validarSplitV3,
  type FormaRecebimentoV3,
  type SplitLinhaV3,
} from "./payment-model";
import { dataCivilValidaV3, hojeLojaV3 } from "./recebimento-misto-model";
import type { NovaOSPagamentoFormaV3 } from "./nova-os-model";

const EPS = 0.01;

export type RecebimentoInicialModoV3 =
  | "posterior"
  | "previsao"
  | "sinal_agora"
  | "integral_agora"
  | "misto_agora";

export interface SplitInicialDraftV3 {
  forma: FormaRecebimentoV3 | "";
  valor: number | null;
  parcelasCartao?: number;
}

export interface SaldoAPrazoAberturaInputV3 {
  valor: number;
  /** Data civil YYYY-MM-DD (obrigatória no modo misto/crediário). */
  vencimento: string;
  observacao?: string;
}

/**
 * Prova explícita enviada após a etapa de conferência na UI.
 * Impede que qualquer clique acidental ou fallback silencioso quite ou cobre
 * uma OS na abertura sem o operador confirmar conscientemente valor e forma.
 */
export interface ConfirmacaoRecebimentoInicialV3 {
  confirmado: true;
  valorAgoraConfirmado: number;
  formasConfirmadas: FormaRecebimentoV3[];
  valorAPrazoConfirmado?: number;
  vencimentoAPrazoConfirmado?: string;
}

export interface RecebimentoInicialInputV3 {
  modo: RecebimentoInicialModoV3;
  /** Splits usados exclusivamente nos modos `sinal_agora`, `integral_agora` e `misto_agora`. */
  splits?: SplitLinhaV3[];
  /** Saldo a prazo/crediário (usado exclusivamente no modo `misto_agora`). */
  saldoAPrazo?: SaldoAPrazoAberturaInputV3;
  /** Confirmação explícita obrigatória para qualquer lançamento financeiro real na abertura. */
  confirmacaoExplicita?: ConfirmacaoRecebimentoInicialV3;
  /** Chave idempotente gerada pelo cliente para a abertura e o recebimento inicial. */
  operacaoId?: string;
  observacao?: string;
}

export function modoExigeLancamentoFinanceiroAberturaV3(modo: RecebimentoInicialModoV3): boolean {
  return modo === "sinal_agora" || modo === "integral_agora" || modo === "misto_agora";
}

export function splitInicialVazioV3(): SplitInicialDraftV3 {
  return { forma: "", valor: null };
}

/** Converte o rascunho de UI para `SplitLinhaV3[]` somente se todas as linhas preenchidas forem válidas. */
export function extrairSplitsConfirmadosV3(
  linhas: SplitInicialDraftV3[],
  opts: { permitirVazio?: boolean } = {},
): { ok: true; splits: SplitLinhaV3[] } | { ok: false; erro: string } {
  const preenchidas = linhas.filter((l) => l.forma !== "" || (l.valor ?? 0) > 0);
  if (preenchidas.length === 0) {
    if (opts.permitirVazio) return { ok: true, splits: [] };
    return { ok: false, erro: "Escolha a forma de pagamento e informe o valor recebido agora." };
  }
  const splits: SplitLinhaV3[] = [];
  for (let i = 0; i < preenchidas.length; i += 1) {
    const l = preenchidas[i]!;
    if (!l.forma) {
      return { ok: false, erro: `Escolha a forma de pagamento da linha ${i + 1} antes de confirmar.` };
    }
    if (!formaSuportadaV3(l.forma)) {
      return { ok: false, erro: `Forma "${formaLabelRecebimentoV3(l.forma)}" não suportada para recebimento imediato.` };
    }
    const val = money(l.valor ?? 0);
    if (!(val > 0)) {
      return { ok: false, erro: `Informe um valor maior que R$ 0,00 para ${formaLabelRecebimentoV3(l.forma)}.` };
    }
    splits.push({
      forma: l.forma,
      valor: val,
      ...(l.forma === "credito" && l.parcelasCartao ? { parcelasCartao: l.parcelasCartao } : {}),
    });
  }
  return { ok: true, splits };
}

export interface ValidacaoRecebimentoInicialOkV3 {
  ok: true;
  exigeLancamento: boolean;
  exigeCaixaAberto: boolean;
  splits: SplitLinhaV3[];
  valorAgora: number;
  saldoAPrazo?: { valor: number; vencimento: string; observacao?: string };
}

export function validarRecebimentoInicialV3(params: {
  recebimento: RecebimentoInicialInputV3;
  totalOS: number;
  exigirConfirmacaoExplicita: boolean;
  hoje?: string;
}): ValidacaoRecebimentoInicialOkV3 | { ok: false; erro: string } {
  const modo = params.recebimento?.modo ?? "posterior";
  const total = money(params.totalOS);
  const hoje = params.hoje ?? hojeLojaV3();

  if (modo === "posterior" || modo === "previsao") {
    return { ok: true, exigeLancamento: false, exigeCaixaAberto: false, splits: [], valorAgora: 0 };
  }

  if (!(total > 0)) {
    return {
      ok: false,
      erro: "Para lançar recebimento ou saldo a prazo na abertura, informe ao menos um item cobrado com valor maior que zero.",
    };
  }

  const rawSplits = Array.isArray(params.recebimento.splits) ? params.recebimento.splits : [];
  for (const s of rawSplits) {
    if (!s?.forma || !formaSuportadaV3(s.forma)) {
      return { ok: false, erro: "Escolha explicitamente uma forma de pagamento suportada (Dinheiro, PIX, Débito ou Crédito)." };
    }
    if (!(money(s.valor) > 0)) {
      return { ok: false, erro: "Toda forma de pagamento informada precisa de valor maior que R$ 0,00." };
    }
  }
  const splits: SplitLinhaV3[] = rawSplits.map((s) => ({
    forma: s.forma,
    valor: money(s.valor),
    ...(s.forma === "credito" && s.parcelasCartao ? { parcelasCartao: s.parcelasCartao } : {}),
  }));
  const valorAgora = money(somaSplitV3(splits));

  let saldoAPrazoValidado: { valor: number; vencimento: string; observacao?: string } | undefined;

  if (modo === "sinal_agora" || modo === "integral_agora") {
    if (splits.length === 0) {
      return { ok: false, erro: "Escolha a forma de pagamento e informe o valor recebido agora." };
    }
    const vereditoSplit = validarSplitV3(splits, total);
    if (!vereditoSplit.ok) {
      return { ok: false, erro: vereditoSplit.motivo || "Distribuição de pagamento inválida." };
    }
    if (modo === "integral_agora" && Math.abs(valorAgora - total) > EPS) {
      return {
        ok: false,
        erro: `No recebimento integral, a soma das formas (R$ ${valorAgora.toFixed(2)}) deve igualar o total da OS (R$ ${total.toFixed(2)}).`,
      };
    }
  } else if (modo === "misto_agora") {
    const ap = params.recebimento.saldoAPrazo;
    const valorAPrazo = money(ap?.valor ?? 0);
    const vencimento = (ap?.vencimento ?? "").trim();
    if (!(valorAPrazo > 0)) {
      return { ok: false, erro: "No modo misto / a prazo, informe o valor que ficará a prazo (maior que R$ 0,00)." };
    }
    if (!dataCivilValidaV3(vencimento)) {
      return { ok: false, erro: "Informe uma data de vencimento válida para o saldo a prazo." };
    }
    if (vencimento < hoje) {
      return { ok: false, erro: "O vencimento do saldo a prazo não pode estar no passado." };
    }
    if (Math.abs(money(valorAgora + valorAPrazo) - total) > EPS) {
      return {
        ok: false,
        erro: `A soma do recebido agora (R$ ${valorAgora.toFixed(2)}) + a prazo (R$ ${valorAPrazo.toFixed(2)}) deve fechar exatamente o total da OS (R$ ${total.toFixed(2)}).`,
      };
    }
    saldoAPrazoValidado = {
      valor: valorAPrazo,
      vencimento,
      ...(ap?.observacao?.trim() ? { observacao: ap.observacao.trim().slice(0, 500) } : {}),
    };
  }

  if (params.exigirConfirmacaoExplicita) {
    const conf = params.recebimento.confirmacaoExplicita;
    if (!conf || conf.confirmado !== true) {
      return {
        ok: false,
        erro: "Confirme explicitamente o valor e a forma de pagamento antes de registrar um recebimento real na abertura da OS.",
      };
    }
    if (Math.abs(money(conf.valorAgoraConfirmado) - valorAgora) > EPS) {
      return {
        ok: false,
        erro: "O valor confirmado diverge do valor informado nas formas de pagamento. Revise e confirme novamente.",
      };
    }
    const formasSplits = splits.map((s) => s.forma).sort();
    const formasConf = (Array.isArray(conf.formasConfirmadas) ? conf.formasConfirmadas : []).slice().sort();
    if (formasSplits.length !== formasConf.length || formasSplits.some((f, i) => f !== formasConf[i])) {
      return {
        ok: false,
        erro: "As formas de pagamento confirmadas divergem das linhas enviadas. Revise e confirme novamente.",
      };
    }
    if (modo === "misto_agora" && saldoAPrazoValidado) {
      if (Math.abs(money(conf.valorAPrazoConfirmado ?? 0) - saldoAPrazoValidado.valor) > EPS) {
        return { ok: false, erro: "O valor a prazo confirmado diverge do saldo a prazo informado." };
      }
      if ((conf.vencimentoAPrazoConfirmado ?? "").trim() !== saldoAPrazoValidado.vencimento) {
        return { ok: false, erro: "O vencimento confirmado diverge do vencimento a prazo informado." };
      }
    }
  }

  return {
    ok: true,
    exigeLancamento: true,
    exigeCaixaAberto: valorAgora > 0,
    splits,
    valorAgora,
    ...(saldoAPrazoValidado ? { saldoAPrazo: saldoAPrazoValidado } : {}),
  };
}

/**
 * Garante coerência no campo informativo `aberturaV3.pagamentoPrevisto.forma`
 * quando o operador opta conscientemente por receber/formalizar na abertura
 * (evita contradição de registrar pagamento real em PIX com previsão "a_combinar").
 */
export function formaPrevistaCoerenteAberturaV3(
  modo: RecebimentoInicialModoV3,
  formaOriginal: NovaOSPagamentoFormaV3,
  splits: SplitLinhaV3[],
): NovaOSPagamentoFormaV3 {
  if (modo === "posterior" || modo === "previsao") return formaOriginal;
  if (modo === "misto_agora") return splits.length === 0 ? "crediario" : "misto";
  const unicas = [...new Set(splits.map((s) => s.forma))];
  if (unicas.length === 1) {
    const f = unicas[0]!;
    if (f === "dinheiro" || f === "pix" || f === "debito" || f === "credito") return f;
  }
  return unicas.length > 1 ? "misto" : formaOriginal;
}

export function montarConfirmacaoRecebimentoInicialV3(
  splits: SplitLinhaV3[],
  saldoAPrazo?: { valor: number; vencimento: string },
): ConfirmacaoRecebimentoInicialV3 {
  return {
    confirmado: true,
    valorAgoraConfirmado: money(somaSplitV3(splits)),
    formasConfirmadas: splits.map((s) => s.forma),
    ...(saldoAPrazo
      ? { valorAPrazoConfirmado: money(saldoAPrazo.valor), vencimentoAPrazoConfirmado: saldoAPrazo.vencimento }
      : {}),
  };
}
