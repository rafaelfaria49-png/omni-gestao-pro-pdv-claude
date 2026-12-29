"use server";

// ============================================================================
// Operações V3 — GOAL OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001
// Orquestrador seguro do recebimento real na abertura da OS (ZERO motor paralelo).
// ----------------------------------------------------------------------------
// Regras de proteção:
//   1. Padrão absoluto: "posterior" (Receber na retirada — zero lançamento).
//   2. Para `sinal_agora`, `integral_agora` ou `misto_agora`:
//      - Valida formas, valores, vencimento (se a prazo) e CONFIRMAÇÃO EXPLÍCITA
//        (`confirmacaoExplicita`) ANTES de criar a OS ou tocar no banco.
//      - Exige caixa aberto SOMENTE quando houver valor imediato (`valorAgora > 0`);
//        100% a prazo/crediário formaliza no mesmo título sem exigir caixa.
//   3. Cria a OS via contrato canônico `criarOSEnterpriseV3` mantendo status
//      técnico `"aberta"` e gravando `pagamentoPrevisto.forma` coerente.
//   4. Aciona o writer oficial (`receberOSV3` ou `registrarRecebimentoMistoOSV3`)
//      com `operacaoId` idempotente — nunca duplica OS, título ou caixa.
//   5. Se a OS for criada e o lançamento financeiro falhar, devolve
//      `osJaCriada: true` + `recebimentoOk: false` para retentativa sem duplicar.
// ============================================================================

import type { OrdemServico } from "@/types/os";
import { criarOSEnterpriseV3 } from "./nova-os-actions";
import { computeTotaisNovaOSV3, validarNovaOSDraftV3, type NovaOSDraftV3 } from "./nova-os-model";
import {
  getCaixaSessaoAbertaV3,
  receberOSV3,
  registrarRecebimentoMistoOSV3,
  type ReceberOSResultV3,
} from "./pdv-servico-actions";
import { gerarOperacaoIdV3 } from "./recebimento-misto-model";
import {
  formaPrevistaCoerenteAberturaV3,
  validarRecebimentoInicialV3,
  type ConfirmacaoLinhaRecebimentoV3,
  type ConfirmacaoRecebimentoInicialV3,
  type RecebimentoInicialInputV3,
  type RecebimentoInicialModoV3,
  type SaldoAPrazoAberturaInputV3,
} from "./recebimento-abertura-model";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { redigirCustosOSV3 } from "./cost-privacy";

export type {
  ConfirmacaoLinhaRecebimentoV3,
  ConfirmacaoRecebimentoInicialV3,
  RecebimentoInicialInputV3,
  RecebimentoInicialModoV3,
  SaldoAPrazoAberturaInputV3,
};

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

async function executarLancamentoInicialV3(params: {
  sid: string;
  osId: string;
  osFallback: OrdemServico;
  modo: RecebimentoInicialModoV3;
  totaisTotal: number;
  sessaoId: string;
  splits: NonNullable<RecebimentoInicialInputV3["splits"]>;
  saldoAPrazo?: { valor: number; vencimento: string; observacao?: string };
  observacao?: string;
  operacaoId: string;
}): Promise<{ os: OrdemServico; recebimento?: ReceberOSResultV3 }> {
  const { sid, osId, osFallback, modo, totaisTotal, sessaoId, splits, saldoAPrazo, observacao, operacaoId } = params;

  if (modo === "misto_agora" && saldoAPrazo) {
    const resMisto = await registrarRecebimentoMistoOSV3(sid, osId, {
      operacaoId,
      ...(sessaoId ? { sessaoId } : {}),
      pagamentosAgora: splits,
      saldoAPrazo: {
        valor: saldoAPrazo.valor,
        vencimento: saldoAPrazo.vencimento,
        observacao: saldoAPrazo.observacao,
      },
      saldoEsperado: round2(totaisTotal),
      intencao: splits.length > 0 ? "entrada" : undefined,
      observacao: observacao?.trim() || "Recebimento misto / a prazo na abertura da OS",
    });
    if (!resMisto.ok) {
      throw new Error(resMisto.mensagem || "Não foi possível registrar o recebimento misto / a prazo na abertura.");
    }
    return { os: osFallback };
  }

  const somaCentavos = splits.reduce((acc, s) => acc + Math.round(s.valor * 100), 0);
  const totalCentavos = Math.round(totaisTotal * 100);
  if (modo === "sinal_agora" && somaCentavos >= totalCentavos) {
    throw new Error(
      "O modo sinal/parcial não pode quitar integralmente a OS. Reduza o valor ou selecione explicitamente 'Receber integral agora'.",
    );
  }
  const intencao = modo === "integral_agora" ? "quitacao" : "sinal";

  const rec = await receberOSV3(sid, osId, {
    sessaoId,
    linhas: splits,
    intencao,
    observacao: observacao?.trim() || "Recebimento confirmado na abertura da OS",
    operacaoId,
  });
  return { os: rec.os, recebimento: rec };
}

async function criarOSComRecebimentoInicialInternoV3(
  sid: string,
  draft: NovaOSDraftV3,
  recebimento: RecebimentoInicialInputV3,
  opts?: { osIdExistente?: string },
): Promise<CriarOSComRecebimentoResultV3> {
  const modo = recebimento?.modo ?? "posterior";
  const totais = computeTotaisNovaOSV3(draft.itens, draft.desconto);

  const validacao = validarRecebimentoInicialV3({
    recebimento: { ...recebimento, modo },
    totalOS: totais.total,
    exigirConfirmacaoExplicita: true,
  });
  if (!validacao.ok) {
    throw new Error(validacao.erro);
  }

  let sessaoId = "";
  if (validacao.exigeCaixaAberto) {
    const sessao = await getCaixaSessaoAbertaV3(sid);
    if (!sessao.aberta || !sessao.sessaoId) {
      throw new Error(
        "Nenhuma sessão de caixa aberta para esta unidade. Abra o Caixa ou escolha 'Receber na retirada' / 'Registrar previsão'.",
      );
    }
    sessaoId = sessao.sessaoId;
  }

  const operacaoId = recebimento.operacaoId?.trim() || gerarOperacaoIdV3();

  // Retry seguro: OS já existe — não duplica!
  if (opts?.osIdExistente?.trim()) {
    const existingId = opts.osIdExistente.trim();
    if (!validacao.exigeLancamento) {
      throw new Error("OS já criada anteriormente.");
    }
    try {
      const lanc = await executarLancamentoInicialV3({
        sid,
        osId: existingId,
        osFallback: { id: existingId } as OrdemServico,
        modo,
        totaisTotal: totais.total,
        sessaoId,
        splits: validacao.splits,
        saldoAPrazo: validacao.saldoAPrazo,
        observacao: recebimento.observacao,
        operacaoId,
      });
      return {
        os: lanc.os,
        osJaCriada: true,
        recebimentoModo: modo,
        recebimentoOk: true,
        ...(lanc.recebimento ? { recebimento: lanc.recebimento } : {}),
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
  // e grava `pagamento.forma` coerente com o recebimento real escolhido (nunca "a_combinar" contraditório).
  const draftLimpo: NovaOSDraftV3 = validacao.exigeLancamento
    ? {
        ...draft,
        pagamento: {
          ...draft.pagamento,
          forma: formaPrevistaCoerenteAberturaV3(modo, draft.pagamento.forma, validacao.splits),
          sinal: undefined,
          ...(validacao.saldoAPrazo?.vencimento
            ? { vencimentoPrevisto: `${validacao.saldoAPrazo.vencimento}T12:00:00.000Z` }
            : {}),
        },
      }
    : draft;

  // C6: a chave da tela (estável entre reenvios) também identifica a ABERTURA — retentativa
  // após resposta perdida devolve a MESMA OS, e o recebimento abaixo repete a mesma operação
  // (replay idempotente do writer oficial: sem 2ª OS nem 2ª cobrança).
  const chaveAbertura = recebimento?.operacaoId?.trim();
  const { os: osCriada } = await criarOSEnterpriseV3(
    sid,
    draftLimpo,
    chaveAbertura ? { aberturaOperacaoIdV3: chaveAbertura } : undefined,
  );

  if (!validacao.exigeLancamento) {
    return {
      os: osCriada,
      osJaCriada: true,
      recebimentoModo: modo,
      recebimentoOk: true,
    };
  }

  // Passo 2: Recebimento real / misto oficial (status técnico permanece "aberta")
  try {
    const lanc = await executarLancamentoInicialV3({
      sid,
      osId: osCriada.id,
      osFallback: osCriada,
      modo,
      totaisTotal: totais.total,
      sessaoId,
      splits: validacao.splits,
      saldoAPrazo: validacao.saldoAPrazo,
      observacao: recebimento.observacao,
      operacaoId,
    });
    return {
      os: lanc.os,
      osJaCriada: true,
      recebimentoModo: modo,
      recebimentoOk: true,
      ...(lanc.recebimento ? { recebimento: lanc.recebimento } : {}),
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
          : "A OS foi criada, mas o recebimento não pôde ser concluído agora. Conclua na aba Recebimento sem recriar a OS.",
      osIdExistente: osCriada.id,
    };
  }
}
