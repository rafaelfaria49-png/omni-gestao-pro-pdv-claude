// ============================================================================
// Operações V3 — GOAL OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001
// Modelo PURO do recebimento seguro na abertura da O.S. (cliente ↔ servidor).
// ----------------------------------------------------------------------------
// Regras invioláveis:
//   1. Padrão absoluto: "posterior" (Receber na retirada) — zero lançamento.
//   2. NENHUMA forma de pagamento pré-selecionada (`forma: ""`).
//   3. NENHUM valor silenciosamente substituído quando o campo está vazio/zero.
//   4. Qualquer recebimento real na abertura (`sinal_agora`, `integral_agora`,
//      `misto_agora`) exige CONFIRMAÇÃO EXPLÍCITA validada linha a linha no
//      servidor: forma de pagamento, valor exato em centavos e parcelamento
//      (crédito 1x..MAX_PARCELAS_CARTAO; proibido nas demais formas).
//   5. O modo `sinal_agora` NUNCA pode quitar 100% da OS por engano: o valor
//      recebido agora deve ser estritamente menor que o total da OS.
//   6. Modo `misto_agora` permite entrada agora + saldo a prazo OU 100% a prazo
//      (sem exigir caixa aberto quando `valorAgora === 0`).
// ============================================================================

import { MAX_PARCELAS_CARTAO } from "@/lib/gastos/recebimentos-contas";
import type { NovaOSPagamentoFormaV3 } from "./nova-os-model";
import {
  formaLabelRecebimentoV3,
  formaSuportadaV3,
  somaSplitV3,
  validarSplitV3,
  type FormaRecebimentoV3,
  type SplitLinhaV3,
} from "./payment-model";
import { dataCivilValidaV3, hojeLojaV3 } from "./recebimento-misto-model";

const money = (v: number): number => Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;

export function valorEmCentavosExatoV3(valor: number): number | null {
  if (typeof valor !== "number" || !Number.isFinite(valor)) return null;
  const centavos = Math.round(valor * 100);
  if (Math.abs(valor * 100 - centavos) > 1e-4) return null;
  return centavos;
}

function formatarCentavosBRL(centavos: number): string {
  return `R$ ${(centavos / 100).toFixed(2).replace(".", ",")}`;
}

export function normalizarParcelasRecebimentoV3(
  forma: FormaRecebimentoV3,
  parcelas?: unknown,
): { ok: true; parcelasCartao?: number } | { ok: false; erro: string } {
  if (parcelas === undefined || parcelas === null) {
    return { ok: true };
  }
  if (typeof parcelas !== "number" || !Number.isInteger(parcelas)) {
    return { ok: false, erro: "Número de parcelas inválido." };
  }
  if (forma !== "credito") {
    return {
      ok: false,
      erro: `Parcelamento não é permitido para ${formaLabelRecebimentoV3(forma)} — use apenas em Cartão de Crédito.`,
    };
  }
  if (parcelas < 1 || parcelas > MAX_PARCELAS_CARTAO) {
    return {
      ok: false,
      erro: `Parcelamento no Cartão de Crédito deve estar entre 1x e ${MAX_PARCELAS_CARTAO}x.`,
    };
  }
  return { ok: true, ...(parcelas > 1 ? { parcelasCartao: parcelas } : {}) };
}

export type RecebimentoInicialModoV3 =
  | "posterior"
  | "previsao"
  | "sinal_agora"
  | "integral_agora"
  | "misto_agora";

/** Linha de rascunho na UI: começa SEMPRE vazia (sem forma pré-selecionada e sem valor). */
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

/** Linha exata confirmada pelo operador antes de qualquer lançamento real. */
export interface ConfirmacaoLinhaRecebimentoV3 {
  forma: FormaRecebimentoV3;
  /** Valor exato da linha em centavos inteiros positivos (ex.: R$ 280,00 = 28000). */
  valorCentavos: number;
  /** Crédito: 1 (à vista) ou 2..MAX_PARCELAS_CARTAO. Omitido para demais formas. */
  parcelasCartao?: number;
}

/**
 * Prova explícita enviada após a etapa de conferência na UI.
 * Impede que qualquer clique acidental, troca de valores entre formas,
 * divergência de centavos/parcelamento ou fallback silencioso quite ou cobre
 * uma OS na abertura sem o operador confirmar conscientemente cada linha.
 */
export interface ConfirmacaoRecebimentoInicialV3 {
  confirmado: true;
  /** Confirmação linha a linha: forma + valor exato em centavos + parcelamento. */
  linhasConfirmadas: ConfirmacaoLinhaRecebimentoV3[];
  valorAgoraCentavosConfirmado: number;
  valorAgoraConfirmado: number;
  formasConfirmadas: FormaRecebimentoV3[];
  valorAPrazoCentavosConfirmado?: number;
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

function chaveCanonLinhaV3(forma: FormaRecebimentoV3, valorCentavos: number, parcelasCartao?: number): string {
  const parc = forma === "credito" ? (parcelasCartao && parcelasCartao > 1 ? parcelasCartao : 1) : 0;
  return `${forma}|${valorCentavos}|${parc}`;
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
    const centavos = valorEmCentavosExatoV3(l.valor ?? 0);
    if (centavos === null || centavos <= 0) {
      return { ok: false, erro: `Informe um valor válido em reais/centavos (maior que R$ 0,00) para ${formaLabelRecebimentoV3(l.forma)}.` };
    }
    const parc = normalizarParcelasRecebimentoV3(l.forma, l.parcelasCartao);
    if (!parc.ok) return { ok: false, erro: parc.erro };
    splits.push({
      forma: l.forma,
      valor: centavos / 100,
      ...(parc.parcelasCartao ? { parcelasCartao: parc.parcelasCartao } : {}),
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
  valorAgoraCentavos: number;
  saldoAPrazo?: { valor: number; valorCentavos: number; vencimento: string; observacao?: string };
}

export function validarRecebimentoInicialV3(params: {
  recebimento: RecebimentoInicialInputV3;
  totalOS: number;
  exigirConfirmacaoExplicita: boolean;
  hoje?: string;
}): ValidacaoRecebimentoInicialOkV3 | { ok: false; erro: string } {
  const modo = params.recebimento?.modo ?? "posterior";
  const totalCentavos = valorEmCentavosExatoV3(params.totalOS);
  const hoje = params.hoje ?? hojeLojaV3();

  if (modo === "posterior" || modo === "previsao") {
    return {
      ok: true,
      exigeLancamento: false,
      exigeCaixaAberto: false,
      splits: [],
      valorAgora: 0,
      valorAgoraCentavos: 0,
    };
  }

  if (totalCentavos === null || totalCentavos <= 0) {
    return {
      ok: false,
      erro: "Para lançar recebimento ou saldo a prazo na abertura, informe ao menos um item cobrado com valor maior que zero.",
    };
  }

  const rawSplits = Array.isArray(params.recebimento.splits) ? params.recebimento.splits : [];
  const splitsNormalizados: { forma: FormaRecebimentoV3; valorCentavos: number; parcelasCartao?: number }[] = [];
  for (const s of rawSplits) {
    if (!s?.forma || !formaSuportadaV3(s.forma)) {
      return { ok: false, erro: "Escolha explicitamente uma forma de pagamento suportada (Dinheiro, PIX, Débito ou Crédito)." };
    }
    const c = valorEmCentavosExatoV3(s.valor);
    if (c === null || c <= 0) {
      return { ok: false, erro: "Toda forma de pagamento informada precisa de valor exato em centavos maior que R$ 0,00." };
    }
    const parc = normalizarParcelasRecebimentoV3(s.forma, s.parcelasCartao);
    if (!parc.ok) return { ok: false, erro: parc.erro };
    splitsNormalizados.push({
      forma: s.forma,
      valorCentavos: c,
      ...(parc.parcelasCartao ? { parcelasCartao: parc.parcelasCartao } : {}),
    });
  }

  const splits: SplitLinhaV3[] = splitsNormalizados.map((s) => ({
    forma: s.forma,
    valor: s.valorCentavos / 100,
    ...(s.parcelasCartao ? { parcelasCartao: s.parcelasCartao } : {}),
  }));
  const valorAgoraCentavos = splitsNormalizados.reduce((acc, s) => acc + s.valorCentavos, 0);
  const valorAgora = valorAgoraCentavos / 100;
  const total = totalCentavos / 100;

  let saldoAPrazoValidado: { valor: number; valorCentavos: number; vencimento: string; observacao?: string } | undefined;

  if (modo === "sinal_agora" || modo === "integral_agora") {
    if (splits.length === 0) {
      return { ok: false, erro: "Escolha a forma de pagamento e informe o valor recebido agora." };
    }
    const vereditoSplit = validarSplitV3(splits, total);
    if (!vereditoSplit.ok) {
      return { ok: false, erro: vereditoSplit.motivo || "Distribuição de pagamento inválida." };
    }
    if (modo === "sinal_agora" && valorAgoraCentavos >= totalCentavos) {
      return {
        ok: false,
        erro: `No modo sinal/parcial, o valor recebido agora (${formatarCentavosBRL(valorAgoraCentavos)}) deve ser menor que o total da OS (${formatarCentavosBRL(totalCentavos)}). Para quitar integralmente na abertura, selecione explicitamente "Receber integral agora".`,
      };
    }
    if (modo === "integral_agora" && valorAgoraCentavos !== totalCentavos) {
      return {
        ok: false,
        erro: `No recebimento integral, a soma exata das formas (${formatarCentavosBRL(valorAgoraCentavos)}) deve igualar o total da OS (${formatarCentavosBRL(totalCentavos)}).`,
      };
    }
  } else if (modo === "misto_agora") {
    const ap = params.recebimento.saldoAPrazo;
    const valorAPrazoCentavos = valorEmCentavosExatoV3(ap?.valor ?? 0);
    const vencimento = (ap?.vencimento ?? "").trim();
    if (valorAPrazoCentavos === null || valorAPrazoCentavos <= 0) {
      return { ok: false, erro: "No modo misto / a prazo, informe um valor exato em centavos que ficará a prazo (maior que R$ 0,00)." };
    }
    if (!dataCivilValidaV3(vencimento)) {
      return { ok: false, erro: "Informe uma data de vencimento válida para o saldo a prazo." };
    }
    if (vencimento < hoje) {
      return { ok: false, erro: "O vencimento do saldo a prazo não pode estar no passado." };
    }
    if (valorAgoraCentavos + valorAPrazoCentavos !== totalCentavos) {
      return {
        ok: false,
        erro: `A soma exata do recebido agora (${formatarCentavosBRL(valorAgoraCentavos)}) + a prazo (${formatarCentavosBRL(valorAPrazoCentavos)}) deve fechar exatamente o total da OS (${formatarCentavosBRL(totalCentavos)}).`,
      };
    }
    saldoAPrazoValidado = {
      valor: valorAPrazoCentavos / 100,
      valorCentavos: valorAPrazoCentavos,
      vencimento,
      ...(ap?.observacao?.trim() ? { observacao: ap.observacao.trim().slice(0, 500) } : {}),
    };
  }

  if (params.exigirConfirmacaoExplicita) {
    const conf = params.recebimento.confirmacaoExplicita;
    if (!conf || conf.confirmado !== true) {
      return {
        ok: false,
        erro: "Confirme explicitamente cada forma de pagamento, o valor exato em centavos e o parcelamento antes de registrar um recebimento real na abertura da OS.",
      };
    }
    if (!Array.isArray(conf.linhasConfirmadas) || conf.linhasConfirmadas.length !== splitsNormalizados.length) {
      return {
        ok: false,
        erro: "A confirmação linha a linha (forma, centavos e parcelamento) é obrigatória e deve corresponder exatamente às linhas informadas.",
      };
    }
    const chavesEnviadas = splitsNormalizados
      .map((s) => chaveCanonLinhaV3(s.forma, s.valorCentavos, s.parcelasCartao))
      .sort();

    const chavesConfirmadas: string[] = [];
    let somaCentavosConfirmada = 0;
    for (const lc of conf.linhasConfirmadas) {
      if (!lc?.forma || !formaSuportadaV3(lc.forma)) {
        return { ok: false, erro: "Forma de pagamento inválida na confirmação explícita." };
      }
      if (typeof lc.valorCentavos !== "number" || !Number.isInteger(lc.valorCentavos) || lc.valorCentavos <= 0) {
        return { ok: false, erro: "Cada linha confirmada deve informar o valor exato em centavos inteiros positivos." };
      }
      const parcConf = normalizarParcelasRecebimentoV3(lc.forma, lc.parcelasCartao);
      if (!parcConf.ok) {
        return { ok: false, erro: `Parcelamento inválido na confirmação explícita: ${parcConf.erro}` };
      }
      somaCentavosConfirmada += lc.valorCentavos;
      chavesConfirmadas.push(chaveCanonLinhaV3(lc.forma, lc.valorCentavos, parcConf.parcelasCartao));
    }
    chavesConfirmadas.sort();

    if (chavesEnviadas.some((ch, idx) => ch !== chavesConfirmadas[idx])) {
      return {
        ok: false,
        erro: "As formas de pagamento, valores em centavos ou parcelamentos confirmados divergem das linhas enviadas. Revise e confirme novamente.",
      };
    }
    if (
      !Number.isInteger(conf.valorAgoraCentavosConfirmado) ||
      conf.valorAgoraCentavosConfirmado !== valorAgoraCentavos ||
      somaCentavosConfirmada !== valorAgoraCentavos
    ) {
      return {
        ok: false,
        erro: "O total em centavos confirmado diverge da soma das formas de pagamento. Revise e confirme novamente.",
      };
    }
    const valorAgoraConfCent = valorEmCentavosExatoV3(conf.valorAgoraConfirmado);
    if (valorAgoraConfCent !== valorAgoraCentavos) {
      return {
        ok: false,
        erro: "O valor confirmado diverge do valor informado nas formas de pagamento. Revise e confirme novamente.",
      };
    }
    const formasSplits = splitsNormalizados.map((s) => s.forma).sort();
    const formasConf = (Array.isArray(conf.formasConfirmadas) ? conf.formasConfirmadas : []).slice().sort();
    if (formasSplits.length !== formasConf.length || formasSplits.some((f, i) => f !== formasConf[i])) {
      return {
        ok: false,
        erro: "As formas de pagamento confirmadas divergem das linhas enviadas. Revise e confirme novamente.",
      };
    }
    if (modo === "misto_agora" && saldoAPrazoValidado) {
      if (
        !Number.isInteger(conf.valorAPrazoCentavosConfirmado) ||
        conf.valorAPrazoCentavosConfirmado !== saldoAPrazoValidado.valorCentavos ||
        valorEmCentavosExatoV3(conf.valorAPrazoConfirmado ?? 0) !== saldoAPrazoValidado.valorCentavos
      ) {
        return { ok: false, erro: "O valor a prazo em centavos confirmado diverge do saldo a prazo informado." };
      }
      if ((conf.vencimentoAPrazoConfirmado ?? "").trim() !== saldoAPrazoValidado.vencimento) {
        return { ok: false, erro: "O vencimento confirmado diverge do vencimento a prazo informado." };
      }
    }
  }

  return {
    ok: true,
    exigeLancamento: true,
    exigeCaixaAberto: valorAgoraCentavos > 0,
    splits,
    valorAgora,
    valorAgoraCentavos,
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
  if (modo === "misto_agora") return "crediario";
  const principal = [...splits].sort((a, b) => b.valor - a.valor)[0]?.forma;
  if (principal === "dinheiro" || principal === "pix" || principal === "debito" || principal === "credito") {
    return principal;
  }
  return formaOriginal;
}

export function montarConfirmacaoRecebimentoInicialV3(
  splits: SplitLinhaV3[],
  saldoAPrazo?: { valor: number; vencimento: string },
): ConfirmacaoRecebimentoInicialV3 {
  const linhasConfirmadas: ConfirmacaoLinhaRecebimentoV3[] = splits.map((s) => {
    const valorCentavos = Math.round(money(s.valor) * 100);
    return {
      forma: s.forma,
      valorCentavos,
      ...(s.forma === "credito"
        ? { parcelasCartao: s.parcelasCartao && s.parcelasCartao > 1 ? s.parcelasCartao : 1 }
        : {}),
    };
  });
  const valorAgoraCentavosConfirmado = linhasConfirmadas.reduce((acc, l) => acc + l.valorCentavos, 0);
  const valorAPrazoCentavos = saldoAPrazo ? Math.round(money(saldoAPrazo.valor) * 100) : undefined;
  return {
    confirmado: true,
    linhasConfirmadas,
    valorAgoraCentavosConfirmado,
    valorAgoraConfirmado: money(somaSplitV3(splits)),
    formasConfirmadas: splits.map((s) => s.forma),
    ...(saldoAPrazo && valorAPrazoCentavos !== undefined
      ? {
          valorAPrazoCentavosConfirmado: valorAPrazoCentavos,
          valorAPrazoConfirmado: valorAPrazoCentavos / 100,
          vencimentoAPrazoConfirmado: saldoAPrazo.vencimento.trim(),
        }
      : {}),
  };
}
