"use server";

// ============================================================================
// Operações V3 — C3 · BE-01 · Recebimento real na abertura da OS
// ----------------------------------------------------------------------------
// Orquestrador seguro em 2 passos idempotentes (ZERO schema novo, ZERO motor
// financeiro paralelo):
//   1. Pré-valida sessão de caixa aberta + splits ANTES de criar a OS (quando
//      o modo for `sinal_agora` ou `integral_agora`).
//   2. Cria a OS via contrato canônico `criarOSEnterpriseV3` — preservando o
//      status técnico `"aberta"` mesmo quando quitada integralmente!
//   3. Aciona imediatamente o writer oficial `receberOSV3` com `operacaoId`
//      determinístico/idempotente.
//   4. Se a OS for criada e o recebimento falhar (ex.: caixa fechou em
//      concorrência), devolve `osJaCriada: true` + `recebimentoOk: false` para
//      a UI NÃO duplicar a OS e encaminhar direto ao PDV de Serviços da OS.
// ============================================================================

import type { OrdemServico } from "@/types/os";
import { criarOSEnterpriseV3 } from "./nova-os-actions";
import { computeTotaisNovaOSV3, validarNovaOSDraftV3, type NovaOSDraftV3 } from "./nova-os-model";
import {
  getCaixaSessaoAbertaV3,
  receberOSV3,
  type ReceberOSResultV3,
} from "./pdv-servico-actions";
import { somaSplitV3, validarSplitV3, type SplitLinhaV3 } from "./payment-model";
import { gerarOperacaoIdV3 } from "./recebimento-misto-model";
import { requireEnterpriseWith } from "@/lib/operacoes-v3/guard-os-comercial";
import { redigirCustosOSV3 } from "./cost-privacy";

export type RecebimentoInicialModoV3 =
  | "posterior"
  | "previsao"
  | "sinal_agora"
  | "integral_agora";

export interface RecebimentoInicialInputV3 {
  modo: RecebimentoInicialModoV3;
  /** Splits usados exclusivamente nos modos `sinal_agora` e `integral_agora`. */
  splits?: SplitLinhaV3[];
  /** Chave idempotente gerada pelo cliente para o recebimento inicial. */
  operacaoId?: string;
  observacao?: string;
}

export interface CriarOSComRecebimentoResultV3 {
  os: OrdemServico;
  osJaCriada: true;
  recebimentoModo: RecebimentoInicialModoV3;
  recebimentoOk: boolean;
  recebimento?: ReceberOSResultV3;
  recebimentoErro?: string;
  /** OS já foi criada antes — permite retentar somente o recebimento sem duplicar OS. */
  osIdExistente?: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function criarOSComRecebimentoInicialV3(
  storeId: string,
  draft: NovaOSDraftV3,
  recebimento: RecebimentoInicialInputV3,
  opts?: { osIdExistente?: string },
): Promise<CriarOSComRecebimentoResultV3> {
  const sid = (storeId ?? "").trim();
  if (!sid) throw new Error("Selecione uma unidade ativa.");
  // SEC-02: o retorno serializado ao cliente nunca carrega custo/margem sem `verCustos`.
  const acesso = await requireEnterpriseWith(sid, (p) => p.operacoes.criarOs, "Sem permissão para abrir OS nesta unidade.");
  if (!acesso.ok) throw new Error(acesso.error);
  const podeVerCustos = Boolean(acesso.permissions?.operacoes?.verCustos);
  const r = await criarOSComRecebimentoInicialInternoV3(sid, draft, recebimento, opts);
  return {
    ...r,
    os: redigirCustosOSV3(r.os, podeVerCustos),
    ...(r.recebimento ? { recebimento: { ...r.recebimento, os: redigirCustosOSV3(r.recebimento.os, podeVerCustos) } } : {}),
  };
}

async function criarOSComRecebimentoInicialInternoV3(
  sid: string,
  draft: NovaOSDraftV3,
  recebimento: RecebimentoInicialInputV3,
  opts?: { osIdExistente?: string },
): Promise<CriarOSComRecebimentoResultV3> {

  const modo = recebimento?.modo ?? "posterior";
  const exigeRecebimentoAgora = modo === "sinal_agora" || modo === "integral_agora";

  let sessaoId = "";
  let splitsValidados: SplitLinhaV3[] = [];
  const totais = computeTotaisNovaOSV3(draft.itens, draft.desconto);

  if (exigeRecebimentoAgora) {
    if (totais.total <= 0) {
      throw new Error(
        "Para receber agora na abertura, informe ao menos um item cobrado com valor maior que zero.",
      );
    }
    const sessao = await getCaixaSessaoAbertaV3(sid);
    if (!sessao.aberta || !sessao.sessaoId) {
      throw new Error(
        "Nenhuma sessão de caixa aberta para esta unidade. Abra o Caixa ou escolha 'Receber posteriormente' / 'Registrar previsão'.",
      );
    }
    sessaoId = sessao.sessaoId;

    const splits = Array.isArray(recebimento.splits) ? recebimento.splits : [];
    const vereditoSplit = validarSplitV3(splits, totais.total);
    if (!vereditoSplit.ok) throw new Error(vereditoSplit.motivo || "Distribuição de pagamento inválida.");

    const soma = round2(somaSplitV3(splits));
    if (modo === "integral_agora" && Math.abs(soma - round2(totais.total)) > 0.01) {
      throw new Error(
        `No recebimento integral, a soma das formas (${soma.toFixed(2)}) deve igualar o total da OS (${totais.total.toFixed(2)}).`,
      );
    }
    if (modo === "sinal_agora" && soma >= round2(totais.total)) {
      // Permite quitar caso operador preencha o total no modo sinal, usando intenção adequada
    }
    splitsValidados = splits;
  }

  // Passo 1: Criar OS via contrato canônico (a menos que seja retry do recebimento)
  let osCriada: OrdemServico;
  if (opts?.osIdExistente?.trim()) {
    // Retry seguro: OS já existe — não duplica!
    const existingId = opts.osIdExistente.trim();
    if (!exigeRecebimentoAgora) {
      throw new Error("OS já criada anteriormente.");
    }
    try {
      const rec = await receberOSV3(sid, existingId, {
        sessaoId,
        linhas: splitsValidados, // C6: o writer oficial lê `linhas` (antes `splits` era ignorado e a cobrança falhava)
        intencao: modo === "integral_agora" ? "quitacao" : "sinal",
        observacao: recebimento.observacao?.trim() || "Recebimento na abertura da OS",
        operacaoId: recebimento.operacaoId || gerarOperacaoIdV3(),
      });
      return {
        os: rec.os,
        osJaCriada: true,
        recebimentoModo: modo,
        recebimentoOk: true,
        recebimento: rec,
        osIdExistente: existingId,
      };
    } catch (err) {
      throw new Error(
        err instanceof Error
          ? err.message
          : "Falha ao concluir o recebimento da OS já criada.",
      );
    }
  }

  const invalido = validarNovaOSDraftV3(draft);
  if (invalido) throw new Error(invalido);

  // Nunca simula dinheiro recebido no campo `pagamento.sinal` (que é apenas previsão)
  const draftLimpo: NovaOSDraftV3 = exigeRecebimentoAgora
    ? {
        ...draft,
        pagamento: {
          ...draft.pagamento,
          sinal: undefined,
        },
      }
    : draft;

  // C6: a chave da tela (estável entre reenvios) também identifica a ABERTURA — retentativa
  // após resposta perdida devolve a MESMA OS, e o recebimento abaixo repete a mesma operação
  // (replay idempotente do writer oficial: sem 2ª OS nem 2ª cobrança).
  const chaveAbertura = recebimento?.operacaoId?.trim();
  const { os } = await criarOSEnterpriseV3(sid, draftLimpo, chaveAbertura ? { aberturaOperacaoIdV3: chaveAbertura } : undefined);
  osCriada = os;

  if (!exigeRecebimentoAgora) {
    return {
      os: osCriada,
      osJaCriada: true,
      recebimentoModo: modo,
      recebimentoOk: true,
    };
  }

  // Passo 2: Recebimento real no PDV de Serviço oficial (status técnico permanece "aberta")
  try {
    const soma = round2(somaSplitV3(splitsValidados));
    const intencao =
      modo === "integral_agora" || Math.abs(soma - round2(totais.total)) <= 0.01
        ? "quitacao"
        : "sinal";

    const rec = await receberOSV3(sid, osCriada.id, {
      sessaoId,
      linhas: splitsValidados,
      intencao,
      observacao: recebimento.observacao?.trim() || "Recebimento inicial na abertura da OS",
      operacaoId: recebimento.operacaoId || gerarOperacaoIdV3(),
    });

    return {
      os: rec.os,
      osJaCriada: true,
      recebimentoModo: modo,
      recebimentoOk: true,
      recebimento: rec,
    };
  } catch (err) {
    // OS criada com segurança; pagamento não efetivado -> devolve sem duplicar OS!
    return {
      os: osCriada,
      osJaCriada: true,
      recebimentoModo: modo,
      recebimentoOk: false,
      recebimentoErro:
        err instanceof Error
          ? err.message
          : "A OS foi criada, mas o recebimento não pôde ser concluído agora. Conclua pelo PDV de Serviços sem recriar a OS.",
      osIdExistente: osCriada.id,
    };
  }
}
