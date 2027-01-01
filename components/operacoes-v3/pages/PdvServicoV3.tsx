"use client";

// ============================================================================
// Operações V3 — Fase 2A/2B · PDV de Serviço (recebimento REAL da OS)
// ----------------------------------------------------------------------------
// Recebe pagamento de uma OS via serviços financeiros existentes (Conta a
// Receber + Caixa). Exige caixa aberto. Fase 2B: split (várias formas), rótulo
// sinal/entrada/parcial/quitação, comprovante imprimível, estorno auditado e
// avanço de status pós-quitação (Recebida → Entregue). Formas não suportadas
// ficam "a conectar".
// GOAL OPS-V3-RECEBIMENTO-MISTO-A-PRAZO-001: "A prazo / crediário" combina, numa
// única confirmação, o dinheiro recebido agora + o saldo restante a prazo (com
// vencimento) no MESMO título — via `registrarMisto` (uma transação no servidor).
// ============================================================================

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, CreditCard, Loader2, Lock, Plus, Receipt, RotateCcw, Trash2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  FORMAS_RECEBIMENTO_V3,
  INTENCOES_RECEBIMENTO_V3,
  PAGAMENTO_STATUS_META_V3,
  formaLabelRecebimentoV3,
  lerPagamentoV3,
  parcelasDaLinhaV3,
  somaSplitV3,
  validarRecebimentoV3,
  validarSplitV3,
  type FormaRecebimentoV3,
  type RecebimentoIntencaoV3,
  type SplitLinhaV3,
} from "@/lib/operacoes-v3/payment-model";
import {
  avaliarRascunhoMistoV3,
  conteudoConfirmacaoImediataV3,
  formatarCentavosBRLV3,
  formatarVencimentoV3,
  hojeLojaV3,
  parseValorDigitadoV3,
  rotuloBotaoRecebimentoMistoV3,
  sugestaoAPrazoCentavosV3,
  type LinhaRascunhoMistoV3,
} from "@/lib/operacoes-v3/recebimento-misto-model";
import { recebimentosDaOSV3 } from "@/lib/operacoes-v3/os-abas-model";
import { statusV3FromOS } from "@/lib/operacoes-v3/status-machine";
import { avaliarElegibilidadeComercialV3 } from "@/lib/operacoes-v3/elegibilidade-comercial";
import type { OrdemServico } from "@/types/os";
import { ParcelasCreditoSelect } from "@/components/dashboard/vendas/parcelas-credito-select";
import { SectionShellV3 } from "../components/SectionShellV3";
import { NoStoreBlockV3 } from "../components/ScreenStateV3";
import { ButtonV3 } from "../components/UiV3";
import { StatusBadgeV3 } from "../components/StatusBadgeV3";
import { ReciboPreviewV3 } from "../components/print/ReciboPreviewV3";
import { EstornoRecebimentoV3 } from "../components/EstornoRecebimentoV3";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { CaixaDeOutroV3, useCaixaParaReceberV3 } from "../components/CaixaDeOutroV3";
import { usePdvServicoV3 } from "../hooks/use-pdv-servico-v3";
import { SCREEN_COPY } from "../data/screen-copy";
import { formatBRL } from "../lib/format";

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

const TONE_CLS: Record<string, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  warning: "border-warning/30 bg-warning/10 text-warning",
  info: "border-info/30 bg-info/10 text-info",
  success: "border-success/30 bg-success/10 text-success",
};

const FORMAS_SUPORTADAS = FORMAS_RECEBIMENTO_V3.filter((f) => f.suportada);

/** Sentinela de UI: "a prazo" NÃO é forma de dinheiro recebido (nunca vira SplitLinhaV3). */
const A_PRAZO = "a_prazo" as const;
const A_PRAZO_LABEL = "A prazo / crediário";
// "Crediário (a conectar)" do catálogo de formas é substituído pela opção real de a prazo.
// "Parcelado" também sai: as parcelas são escolhidas dentro do Crédito.
const FORMAS_UNICAS_UI = FORMAS_RECEBIMENTO_V3.filter((f) => f.value !== "crediario" && f.value !== "parcelado");

/** Mesma leitura do recebimento misto: "1.200" é mil e duzentos. `null` = texto que não é um valor. */
function lerValor(v: string): number | null {
  const centavos = parseValorDigitadoV3(v.replace(/R\$|\s/g, ""));
  return centavos === null ? null : centavos / 100;
}

function centavosParaCampo(centavos: number): string {
  return centavos > 0 ? (centavos / 100).toFixed(2).replace(".", ",") : "";
}

/** `""` = forma ainda não escolhida (GOAL OPS-V4-FINANCEIRO-RETIRADA-GARANTIA-002, item E). */
type SplitDraft = { forma: FormaRecebimentoV3 | typeof A_PRAZO | ""; valorStr: string; parcelasCartao?: number };

export function PdvServicoV3() {
  const { ordens, primeiraCarga, loading: carregandoLista, storeId, selectedOsId, openOS, notificar, reload: reloadLista, mudarStatus } = useOperacoesV3();

  // OS candidatas: não canceladas com algum valor previsto (orçamento ou espelho).
  const cobravel = useMemo(
    () => ordens.filter((o) => statusV3FromOS(o) !== "cancelada" && lerPagamentoV3(o).total > 0),
    [ordens],
  );
  const [osId, setOsId] = useState<string>(selectedOsId ?? "");
  useEffect(() => {
    if (selectedOsId) setOsId(selectedOsId);
  }, [selectedOsId]);

  const os = ordens.find((o) => o.id === osId) ?? null;
  const {
    pagamento,
    sessao: sessaoPropria,
    loading,
    recebendo,
    estornando,
    error,
    recusaComercial: recusaDoServidor,
    limparRecusaComercial,
    ultimoRecibo,
    reload,
    receber,
    estornar,
    limparRecibo,
    aPrazo,
    registrandoMisto,
    pendenciaMisto,
    pendenciaReceber,
    confirmacaoBloqueada,
    registrarMisto,
  } = usePdvServicoV3(storeId, osId || null);
  const caixa = useCaixaParaReceberV3(storeId, sessaoPropria);
  const sessao = caixa.sessao;

  const [intencao, setIntencao] = useState<RecebimentoIntencaoV3>("parcial");
  const [splitMode, setSplitMode] = useState(false);
  // Forma única ("a_prazo" = todo o saldo a prazo). Nenhuma forma pré-selecionada: o
  // operador escolhe antes de confirmar (GOAL 002, item E).
  const [forma, setForma] = useState<FormaRecebimentoV3 | typeof A_PRAZO | "">("");
  const [valorStr, setValorStr] = useState("");
  const [parcelasUnica, setParcelasUnica] = useState<number | undefined>(undefined);
  // Split
  const [splitLinhas, setSplitLinhas] = useState<SplitDraft[]>([{ forma: "", valorStr: "" }]);
  // Parte a prazo (vencimento obrigatório; observação opcional)
  const [vencimentoAPrazo, setVencimentoAPrazo] = useState("");
  const [obsAPrazo, setObsAPrazo] = useState("");
  // Comprovante
  const [reciboAberto, setReciboAberto] = useState(false);
  // Estorno
  const [estornoAberto, setEstornoAberto] = useState(false);
  // Loja/OS selecionada AGORA (atualizada no render): a resposta de uma operação iniciada em
  // outra OS só pode mexer no rascunho/recarga desta tela se o alvo ainda for o mesmo.
  const alvoAtual = JSON.stringify([storeId ?? "", osId]);
  const alvoAtualRef = useRef(alvoAtual);
  alvoAtualRef.current = alvoAtual;

  const saldo = pagamento?.saldo ?? 0;

  // Ao trocar de OS / recarregar o saldo, sugere o saldo como valor padrão (forma única).
  useEffect(() => {
    setValorStr(centavosParaCampo(Math.round(saldo * 100)));
    setParcelasUnica(undefined);
  }, [saldo, osId]);

  // Trocar de OS/loja nunca reaproveita valores digitados para outra OS. Refresh da
  // MESMA OS (Atualizar saldo, recarga) não apaga o que o operador digitou.
  useEffect(() => {
    setSplitLinhas([{ forma: "", valorStr: "" }]);
    setForma("");
    setVencimentoAPrazo("");
    setObsAPrazo("");
    setReciboAberto(false);
    setEstornoAberto(false);
  }, [storeId, osId]);

  if (!storeId) {
    return (
      <SectionShellV3 titulo={SCREEN_COPY["pdv-servico"].titulo} subtitulo={SCREEN_COPY["pdv-servico"].subtitulo}>
        <NoStoreBlockV3 />
      </SectionShellV3>
    );
  }

  const caixaAberto = sessao?.aberta === true;
  const osStatus = os ? statusV3FromOS(os) : null;
  const hoje = hojeLojaV3();

  // Recebimento MISTO: existe linha "A prazo / crediário" (split) ou a forma única é a prazo.
  const temAPrazo = splitMode ? splitLinhas.some((l) => l.forma === A_PRAZO) : forma === A_PRAZO;
  const linhasMisto: LinhaRascunhoMistoV3[] = splitMode
    ? splitLinhas
    : [{ forma: A_PRAZO, valorStr: saldo > 0 ? saldo.toFixed(2) : "" }];
  const misto = temAPrazo ? avaliarRascunhoMistoV3({ linhas: linhasMisto, vencimento: vencimentoAPrazo, saldo, hoje }) : null;
  const precisaCaixaMisto = (misto?.receberAgoraCentavos ?? 0) > 0;
  // GOAL OPS-V4-FINANCEIRO-RETIRADA-GARANTIA-002 (item A, orientação da V3): a MESMA regra do
  // servidor, aqui só para orientar. Bloqueia apenas pelos motivos que dependem do status do
  // orçamento real (pendente, recusado, vencido); valores divergentes ou preço ausente dependem
  // das colunas da OS e ficam com o writer, que recusa no servidor com motivo e destino.
  const elegibilidade = os
    ? avaliarElegibilidadeComercialV3({
        storeId: storeId ?? "",
        osId: os.id,
        payload: os as OrdemServico & Record<string, unknown>,
        prismaValorTotal: Number((os as { prismaValorTotal?: unknown }).prismaValorTotal ?? 0),
        agora: Date.now(),
      })
    : null;
  const recusaComercial =
    elegibilidade &&
    !elegibilidade.elegivel &&
    (elegibilidade.codigo === "APROVACAO_COMERCIAL_PENDENTE" || elegibilidade.codigo === "ORCAMENTO_RECUSADO" || elegibilidade.codigo === "ORCAMENTO_EXPIRADO")
      ? elegibilidade
      : null;
  // O motivo histórico orienta; a elegibilidade atual continua decidindo uma operação nova.
  const recusaExibida = !pendenciaMisto && !pendenciaReceber && !confirmacaoBloqueada
    ? recusaDoServidor ? { ...recusaDoServidor, mensagem: error } : recusaComercial
    : null;
  const podeRegistrarMisto =
    !!os && !!pagamento && !loading && !!misto?.ok && (!precisaCaixaMisto || caixaAberto) && !registrandoMisto && !recebendo && !confirmacaoBloqueada && !pendenciaMisto && !pendenciaReceber && !recusaComercial;

  // Linhas de split válidas (number) e validação — caminho IMEDIATO (sem a prazo), inalterado.
  const splitLinhasNum: SplitLinhaV3[] = splitLinhas
    .flatMap((l) => (l.forma === A_PRAZO || !l.forma ? [] : [{ forma: l.forma, valor: lerValor(l.valorStr) ?? 0, ...parcelasDaLinhaV3(l) }]))
    .filter((l) => l.valor > 0);
  const somaSplit = somaSplitV3(splitLinhasNum);
  // Linha sem forma escolhida nunca é recebida nem descartada em silêncio: bloqueia a confirmação.
  const splitSemForma = splitMode && splitLinhas.some((l) => !l.forma);

  const valorUnico = lerValor(valorStr) ?? 0;
  // Valor ilegível nunca é ignorado nem adivinhado: bloqueia e avisa.
  const valorIlegivel = (splitMode ? splitLinhas.map((l) => l.valorStr) : [valorStr]).some((v) => v.trim() !== "" && lerValor(v) === null);
  const formaUnica: FormaRecebimentoV3 | null = forma === A_PRAZO || !forma ? null : forma;
  const formaUnicaSuportada = FORMAS_RECEBIMENTO_V3.find((f) => f.value === formaUnica)?.suportada ?? false;

  const veredito = splitMode ? validarSplitV3(splitLinhasNum, saldo) : validarRecebimentoV3(valorUnico, saldo);
  const valorAReceber = splitMode ? somaSplit : valorUnico;
  const inputImediato = splitMode
    ? { linhas: splitLinhasNum, sessaoId: sessao?.sessaoId ?? "", intencao }
    : { valor: valorUnico, forma: formaUnica ?? undefined, ...parcelasDaLinhaV3({ forma: formaUnica, parcelasCartao: parcelasUnica }), sessaoId: sessao?.sessaoId ?? "", intencao };
  // Representação canônica equivalente só recupera o input ORIGINAL; nunca uma nova cobrança.
  const podeReenviarOriginal = (() => {
    if (temAPrazo || !pendenciaReceber || pendenciaReceber.key !== alvoAtual) return false;
    try {
      return conteudoConfirmacaoImediataV3({ ...inputImediato, saldoEsperado: pendenciaReceber.input.saldoEsperado }) === conteudoConfirmacaoImediataV3(pendenciaReceber.input);
    } catch { return false; }
  })();
  const podeReceber =
    !temAPrazo && !!os && caixaAberto && !valorIlegivel && (splitMode ? !splitSemForma : formaUnicaSuportada) && veredito.ok && !recebendo && !registrandoMisto && (!confirmacaoBloqueada || podeReenviarOriginal) && !pendenciaMisto && (!pendenciaReceber || podeReenviarOriginal) && !recusaComercial;

  /** Captura o alvo ANTES do await; `aindaNoAlvo()` diz se a tela continua nessa loja/OS. */
  const capturarAlvo = () => {
    const alvo = alvoAtual;
    const codigo = os?.codigo ?? os?.id ?? "OS";
    return {
      aindaNoAlvo: () => alvoAtualRef.current === alvo,
      // Mensagem de uma OS que não está mais na tela nomeia a OS de origem.
      notificar: (mensagem: string) => notificar(alvoAtualRef.current === alvo ? mensagem : `${codigo}: ${mensagem}`),
    };
  };

  const onReceber = async () => {
    if (!podeReceber || !os || !sessao?.sessaoId || temAPrazo) return;
    if (!splitMode && !formaUnica) return;
    const alvo = capturarAlvo();
    const ok = await receber(podeReenviarOriginal ? pendenciaReceber!.input : inputImediato);
    if (ok) {
      reloadLista();
      alvo.notificar(veredito.op === "liquidar" ? "OS quitada." : "Pagamento registrado.");
      // Reseta os campos de entrada do split (só na MESMA OS), sem forma marcada; a forma única
      // fica a que o operador escolheu nesta OS. O valor é re-sugerido pelo efeito do saldo.
      if (alvo.aindaNoAlvo()) setSplitLinhas([{ forma: "", valorStr: "" }]);
    }
  };

  /** Limpa o rascunho misto — só chamado quando a tela ainda está na OS da operação. */
  const limparRascunhoMisto = () => {
    setSplitLinhas([{ forma: "", valorStr: "" }]);
    setForma("");
    setVencimentoAPrazo("");
    setObsAPrazo("");
  };

  const onRegistrarMisto = async () => {
    if (!os || !pagamento || !misto?.ok) return;
    const alvo = capturarAlvo();
    const r = await registrarMisto({
      sessaoId: misto.receberAgoraCentavos > 0 ? sessao?.sessaoId : undefined,
      pagamentosAgora: misto.pagamentosAgora,
      saldoAPrazo: { valor: misto.aPrazoCentavos / 100, vencimento: vencimentoAPrazo, observacao: obsAPrazo.trim() || undefined },
      saldoEsperado: saldo,
      intencao,
    });
    if (r.status === "ok") {
      reloadLista();
      const res = r.resultado;
      alvo.notificar(
        res.jaRegistrado
          ? "Esta operação já estava registrada — nada foi lançado de novo."
          : res.valorRecebidoAgora > 0
            ? `Registrado: ${formatBRL(res.valorRecebidoAgora)} recebido + ${formatBRL(res.valorAPrazo)} a prazo.`
            : `Saldo de ${formatBRL(res.valorAPrazo)} formalizado a prazo.`,
      );
      if (alvo.aindaNoAlvo()) limparRascunhoMisto();
    } else if (r.status === "recusado" && r.code === "saldo_divergente" && alvo.aindaNoAlvo()) {
      // Conflito recuperável: relê o saldo real DESTA OS; os valores digitados ficam para revisão.
      reload();
    }
  };

  /** Resultado anterior desconhecido: reenvia a MESMA operação (mesma chave) — o servidor deduplica. */
  const onReenviarPendente = async () => {
    if (!pendenciaMisto) return;
    const alvo = capturarAlvo();
    const { operacaoId: _chave, ...dados } = pendenciaMisto.input;
    void _chave;
    const r = await registrarMisto(dados);
    if (r.status === "ok") {
      reloadLista();
      alvo.notificar(r.resultado.jaRegistrado ? "Confirmado: a operação já estava registrada (sem duplicidade)." : "Operação registrada.");
      if (alvo.aindaNoAlvo()) limparRascunhoMisto();
    }
  };

  /** Recebimento imediato sem resposta: reenvia a MESMA confirmação (chave, sessão, linhas) — o servidor deduplica. */
  const onReenviarRecebimentoPendente = async () => {
    if (!pendenciaReceber) return;
    const alvo = capturarAlvo();
    const ok = await receber(pendenciaReceber.input);
    if (ok) {
      reloadLista();
      alvo.notificar("Recebimento confirmado (sem duplicidade).");
      if (alvo.aindaNoAlvo()) setSplitLinhas([{ forma: "", valorStr: "" }]);
    }
  };

  /** Escolher "A prazo" numa linha sugere o restante ainda não distribuído. */
  const escolherFormaLinha = (i: number, nova: SplitDraft["forma"]) => {
    setSplitLinhas((arr) =>
      arr.map((x, idx) => {
        if (idx !== i) return x;
        if (nova === A_PRAZO && !(parseValorDigitadoV3(x.valorStr) ?? 0)) {
          return { forma: nova, valorStr: centavosParaCampo(sugestaoAPrazoCentavosV3(arr, i, saldo)) };
        }
        return { ...x, forma: nova };
      }),
    );
  };

  const adicionarLinhaAPrazo = () => {
    setSplitLinhas((arr) => {
      if (arr.some((l) => l.forma === A_PRAZO)) return arr;
      const proximas = [...arr, { forma: A_PRAZO, valorStr: "" } as SplitDraft];
      const i = proximas.length - 1;
      proximas[i] = { forma: A_PRAZO, valorStr: centavosParaCampo(sugestaoAPrazoCentavosV3(proximas, i, saldo)) };
      return proximas;
    });
  };

  const onEstornar = async (motivo: string): Promise<boolean> => {
    if (!os || !sessao?.sessaoId) return false;
    const alvo = capturarAlvo();
    const ok = await estornar({ sessaoId: sessao.sessaoId, motivo });
    if (ok) {
      reloadLista();
      if (alvo.aindaNoAlvo()) {
        reload();
        setEstornoAberto(false);
      }
      alvo.notificar("Último recebimento estornado.");
    }
    return ok;
  };

  const onAvancarStatus = async (to: "recebida" | "entregue") => {
    if (!os) return;
    const ok = await mudarStatus(os.id, to);
    if (ok) reloadLista();
  };

  const statusMeta = pagamento ? PAGAMENTO_STATUS_META_V3[pagamento.status] : null;
  const quitado = pagamento?.status === "quitado";
  // OS sem valor cobrável (sem orçamento aprovado / sem total): orienta a gerar o orçamento.
  const semValor = !!os && !loading && (pagamento?.total ?? 0) <= 0;

  return (
    <SectionShellV3 titulo={SCREEN_COPY["pdv-servico"].titulo} subtitulo={SCREEN_COPY["pdv-servico"].subtitulo}>
      <div className="space-y-4">
        {/* Estado do caixa */}
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm",
            caixaAberto ? "border-success/30 bg-success/5 text-foreground" : "border-warning/40 bg-warning/10 text-foreground",
          )}
        >
          {caixaAberto ? <Wallet className="h-4 w-4 text-success" aria-hidden /> : <Lock className="h-4 w-4 text-warning" aria-hidden />}
          {!os ? (
            <span>Escolha a O.S. para ver o caixa e receber.</span>
          ) : loading && !sessao ? (
            <span>Verificando o caixa…</span>
          ) : caixa.deOutro || (!caixaAberto && caixa.outros.length > 0) ? (
            <span>
              <CaixaDeOutroV3 storeId={storeId} caixa={caixa} />
            </span>
          ) : caixaAberto ? (
            <span>Caixa <strong>aberto</strong>{sessao?.operador ? ` · ${sessao.operador}` : ""} — recebimento liberado.</span>
          ) : (
            <span>Caixa <strong>fechado</strong>. Abra o caixa no PDV para receber pagamentos de OS.</span>
          )}
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <div className="space-y-4">
            {/* Seleção da OS */}
            <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">Ordem de serviço</span>
                <select className={inputCls} value={osId} onChange={(e) => setOsId(e.target.value)}>
                  <option value="">Selecione uma OS com valor…</option>
                  {cobravel.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.codigo} · {o.cliente?.nome ?? "Cliente"} · {formatBRL(lerPagamentoV3(o).total)}
                    </option>
                  ))}
                </select>
              </label>
              {/* A2-001 · F14: na primeira carga a lista ainda não chegou — não afirmar "nenhuma OS". */}
              {primeiraCarga && carregandoLista ? (
                <p className="mt-2 text-xs text-muted-foreground">Carregando ordens de serviço…</p>
              ) : cobravel.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">Nenhuma OS com valor a receber nesta unidade.</p>
              ) : null}
            </div>

            {/* Dados da OS */}
            {os ? (
              <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">{os.codigo} · {os.cliente?.nome ?? "Cliente"}</h3>
                  <StatusBadgeV3 status={statusV3FromOS(os)} />
                </div>
                <dl className="mt-3 grid gap-3 sm:grid-cols-3">
                  <KV label="Equipamento" value={[os.equipamento?.marca, os.equipamento?.modelo].filter(Boolean).join(" ") || os.equipamento?.tipo} />
                  <KV label="Total da OS" value={formatBRL(pagamento?.total ?? 0)} />
                  <KV label="Recebido" value={formatBRL(pagamento?.recebido ?? 0)} />
                </dl>
                <button type="button" onClick={() => openOS(os.id)} className="mt-3 text-xs text-primary hover:underline">
                  Abrir prontuário da OS →
                </button>
              </div>
            ) : null}

            {/* Recebimento */}
            {os ? (
              <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">Recebimento</h3>
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <input type="checkbox" checked={splitMode} onChange={(e) => setSplitMode(e.target.checked)} className="accent-primary" />
                    Pagamento dividido (split)
                  </label>
                </div>

                {/* Intenção / rótulo */}
                <div className="mt-3">
                  <span className="mb-1 block text-xs font-medium text-muted-foreground">Tipo</span>
                  <div className="flex flex-wrap gap-2">
                    {INTENCOES_RECEBIMENTO_V3.map((it) => (
                      <button
                        key={it.value}
                        type="button"
                        onClick={() => setIntencao(it.value)}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                          intencao === it.value ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {it.label}
                      </button>
                    ))}
                  </div>
                  {!temAPrazo && veredito.op === "liquidar" ? (
                    <p className="mt-1.5 text-[11px] text-success">Este valor cobre o saldo → será registrado como <strong>Quitação</strong>.</p>
                  ) : null}
                </div>

                {!splitMode ? (
                  /* ---- Forma única ---- */
                  <div className="mt-4">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground">Forma de pagamento</span>
                    <div className="flex flex-wrap gap-2">
                      {FORMAS_UNICAS_UI.map((f) => (
                        <button
                          key={f.value}
                          type="button"
                          disabled={!f.suportada}
                          onClick={() => setForma(f.value)}
                          className={cn(
                            "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                            forma === f.value && f.suportada ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground hover:text-foreground",
                          )}
                          title={f.suportada ? undefined : "A conectar nesta fase"}
                        >
                          {f.label}
                          {!f.suportada ? <span className="ml-1 text-[10px] uppercase">(a conectar)</span> : null}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setForma(A_PRAZO)}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                          forma === A_PRAZO ? "border-warning/40 bg-warning/10 text-warning" : "border-border bg-background text-muted-foreground hover:text-foreground",
                        )}
                        title="Deixar todo o saldo a prazo, com vencimento (não é dinheiro recebido)"
                      >
                        {A_PRAZO_LABEL}
                      </button>
                    </div>
                    {forma === A_PRAZO ? (
                      <p className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
                        Todo o saldo ({formatBRL(saldo)}) fica <strong>a prazo</strong> no mesmo título da OS. Nenhum valor é recebido agora e o caixa não é usado.
                      </p>
                    ) : (
                      <>
                        <label className="mt-3 block">
                          <span className="mb-1 block text-xs font-medium text-muted-foreground">Valor a receber (R$)</span>
                          <input className={inputCls} value={valorStr} onChange={(e) => setValorStr(e.target.value)} placeholder="0,00" inputMode="decimal" />
                        </label>
                        {forma === "credito" ? (
                          <label className="mt-3 block">
                            <span className="mb-1 block text-xs font-medium text-muted-foreground">Parcelas</span>
                            <ParcelasCreditoSelect value={parcelasUnica} onChange={setParcelasUnica} className="h-9 w-full rounded-lg px-3" />
                          </label>
                        ) : null}
                        {!forma ? (
                          <p className="mt-2 text-xs text-muted-foreground">Escolha a forma de pagamento antes de confirmar.</p>
                        ) : !formaUnicaSuportada ? (
                          <p className="mt-2 text-xs text-warning">Esta forma ainda não está conectada ao recebimento real — escolha Dinheiro, PIX, Débito ou Crédito.</p>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : (
                  /* ---- Split (várias formas) ---- */
                  <div className="mt-4 space-y-2">
                    {splitLinhas.map((l, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <select
                          className={cn(inputCls, "max-w-[190px]", l.forma === A_PRAZO && "border-warning/50")}
                          value={l.forma}
                          aria-label={`Forma da linha ${i + 1}`}
                          onChange={(e) => escolherFormaLinha(i, e.target.value as SplitDraft["forma"])}
                        >
                          <option value="" disabled>Escolha a forma</option>
                          {FORMAS_SUPORTADAS.map((f) => (
                            <option key={f.value} value={f.value}>{f.label}</option>
                          ))}
                          <option value={A_PRAZO} disabled={l.forma !== A_PRAZO && splitLinhas.some((x) => x.forma === A_PRAZO)}>
                            {A_PRAZO_LABEL}
                          </option>
                        </select>
                        <input
                          className={cn(inputCls, l.forma === A_PRAZO && "border-warning/50")}
                          value={l.valorStr}
                          aria-label={`Valor da linha ${i + 1}`}
                          onChange={(e) => setSplitLinhas((arr) => arr.map((x, idx) => (idx === i ? { ...x, valorStr: e.target.value } : x)))}
                          placeholder="0,00"
                          inputMode="decimal"
                        />
                        {l.forma === "credito" ? (
                          <ParcelasCreditoSelect
                            value={l.parcelasCartao}
                            onChange={(v) => setSplitLinhas((arr) => arr.map((x, idx) => (idx === i ? { ...x, parcelasCartao: v } : x)))}
                            className="h-9 shrink-0 rounded-lg"
                          />
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setSplitLinhas((arr) => (arr.length > 1 ? arr.filter((_, idx) => idx !== i) : arr))}
                          disabled={splitLinhas.length <= 1}
                          className="shrink-0 rounded-md border border-border p-2 text-muted-foreground hover:text-destructive disabled:opacity-40"
                          aria-label="Remover forma"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-2">
                        <ButtonV3 variant="outline" onClick={() => setSplitLinhas((arr) => [...arr, { forma: "", valorStr: "" }])}>
                          <Plus className="h-4 w-4" /> Adicionar forma
                        </ButtonV3>
                        <ButtonV3
                          variant="outline"
                          onClick={adicionarLinhaAPrazo}
                          disabled={splitLinhas.some((l) => l.forma === A_PRAZO)}
                          title="Deixar o restante do saldo a prazo, com vencimento"
                        >
                          <CalendarClock className="h-4 w-4" /> {A_PRAZO_LABEL}
                        </ButtonV3>
                      </div>
                      {temAPrazo && misto ? (
                        <span className={cn("text-xs tabular-nums", misto.restanteCentavos === 0 ? "text-success" : "text-muted-foreground")}>
                          Agora <strong>{formatarCentavosBRLV3(misto.receberAgoraCentavos)}</strong> + a prazo{" "}
                          <strong>{formatarCentavosBRLV3(misto.aPrazoCentavos)}</strong> / saldo {formatBRL(saldo)}
                        </span>
                      ) : (
                        <span className={cn("text-xs tabular-nums", Math.abs(somaSplit - saldo) < 0.01 ? "text-success" : "text-muted-foreground")}>
                          Soma: <strong>{formatBRL(somaSplit)}</strong> / saldo {formatBRL(saldo)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* ---- Parte a prazo: vencimento obrigatório, observação opcional ---- */}
                {temAPrazo ? (
                  <div className="mt-4 space-y-3 rounded-lg border border-warning/40 bg-warning/5 p-3" data-testid="bloco-a-prazo">
                    <p className="flex items-start gap-1.5 text-xs text-foreground">
                      <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
                      <span>
                        <strong>{A_PRAZO_LABEL}: valor NÃO recebido agora.</strong> Fica em aberto no mesmo título da OS, com vencimento —
                        não entra no caixa, não é pagamento, desconto nem quitação.
                      </span>
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block min-w-0">
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">Vencimento (obrigatório)</span>
                        <input
                          type="date"
                          className={inputCls}
                          value={vencimentoAPrazo}
                          min={hoje}
                          onChange={(e) => setVencimentoAPrazo(e.target.value)}
                          aria-label="Vencimento da parte a prazo"
                          required
                        />
                      </label>
                      <label className="block min-w-0">
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">Observação (opcional)</span>
                        <input
                          className={inputCls}
                          value={obsAPrazo}
                          onChange={(e) => setObsAPrazo(e.target.value)}
                          placeholder="Ex.: combinado pagar no dia do salário"
                          maxLength={500}
                          aria-label="Observação da parte a prazo"
                        />
                      </label>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Resumo + recebimento */}
          <aside className="space-y-3">
            <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">Pagamento</h3>
                {statusMeta ? (
                  <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", TONE_CLS[statusMeta.tone])}>
                    <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
                    {statusMeta.label}
                  </span>
                ) : null}
              </div>

              {loading && !pagamento ? (
                <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
              ) : (
                <dl className="mt-3 space-y-2 text-sm">
                  <Row label="Total da OS" value={formatBRL(pagamento?.total ?? 0)} />
                  <Row label="Recebido" value={formatBRL(pagamento?.recebido ?? 0)} />
                  <div className="flex items-center justify-between border-t border-border pt-2">
                    <dt className="font-semibold text-foreground">Saldo a receber</dt>
                    <dd className="text-lg font-semibold tabular-nums text-primary">{formatBRL(saldo)}</dd>
                  </div>
                </dl>
              )}

              {os && temAPrazo && misto && pagamento ? (
                /* ---- Resumo da confirmação mista (antes de confirmar) ---- */
                <div className="mt-3 rounded-lg border border-border bg-muted/30 p-3" data-testid="resumo-misto">
                  <p className="text-xs font-semibold text-foreground">Resumo antes de confirmar</p>
                  <dl className="mt-2 space-y-1.5 text-xs">
                    <Row label="Total da OS" value={formatBRL(pagamento.total)} />
                    <Row label="Recebido anteriormente" value={formatBRL(pagamento.recebido)} />
                    <Row
                      label="Receber agora"
                      value={
                        misto.receberAgoraCentavos > 0
                          ? `${formatarCentavosBRLV3(misto.receberAgoraCentavos)} — ${misto.pagamentosAgora.map((l) => formaLabelRecebimentoV3(l.forma)).join(" + ")}`
                          : formatBRL(0)
                      }
                    />
                    <Row label="Deixar a prazo" value={formatarCentavosBRLV3(misto.aPrazoCentavos)} />
                    <Row label="Vencimento" value={vencimentoAPrazo ? formatarVencimentoV3(vencimentoAPrazo) : "—"} />
                    <div className="flex items-center justify-between border-t border-border pt-1.5">
                      <dt className="font-semibold text-foreground">Saldo que continuará em aberto</dt>
                      <dd className="font-semibold tabular-nums text-warning">{formatarCentavosBRLV3(misto.aPrazoCentavos)} (a prazo)</dd>
                    </div>
                  </dl>
                  {misto.erros.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {misto.erros.map((e) => (
                        <li key={e} className="flex items-start gap-1.5 text-xs text-warning">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {e}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : os && valorIlegivel ? (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-warning"><AlertTriangle className="h-3.5 w-3.5" /> Confira o valor digitado. Exemplo: 1.200,00</p>
              ) : os && veredito.motivo && valorAReceber > 0 ? (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-warning"><AlertTriangle className="h-3.5 w-3.5" /> {veredito.motivo}</p>
              ) : os && !temAPrazo && pagamento && valorAReceber > 0 && !splitSemForma && (splitMode ? splitLinhasNum.length > 0 : Boolean(forma && formaUnicaSuportada)) ? (
                <div className="mt-3 rounded-lg border border-primary/30 bg-primary/5 p-3" data-testid="resumo-imediato">
                  <p className="text-xs font-semibold text-foreground">Resumo antes de confirmar</p>
                  <dl className="mt-2 space-y-1.5 text-xs">
                    <Row
                      label="Receber agora"
                      value={`${formatBRL(valorAReceber)} — ${
                        splitMode
                          ? splitLinhasNum.map((l) => formaLabelRecebimentoV3(l.forma)).join(" + ")
                          : formaLabelRecebimentoV3(forma as FormaRecebimentoV3)
                      }`}
                    />
                    <Row label="Operação" value={veredito.op === "liquidar" ? "Quitação da OS" : "Recebimento parcial"} />
                    <div className="flex items-center justify-between border-t border-border pt-1.5">
                      <dt className="font-semibold text-foreground">Saldo após recebimento</dt>
                      <dd className="font-semibold tabular-nums text-foreground">
                        {formatBRL(Math.max(0, Math.round((saldo - valorAReceber) * 100) / 100))}
                      </dd>
                    </div>
                  </dl>
                </div>
              ) : null}

              {confirmacaoBloqueada && !pendenciaMisto && !pendenciaReceber ? <p role="alert" className="mt-3 text-xs text-warning">Confirmação pendente de verificação. Não registre outro recebimento nesta OS até confirmar o resultado anterior. Solicite conferência a um operador autorizado.</p> : null}
              {pendenciaMisto ? (
                <div className="mt-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground" role="alert">
                  <p>
                    Confirmação pendente de verificação. Não registre outro recebimento nesta OS até confirmar o resultado anterior.
                  </p>
                  <ButtonV3 variant="outline" className="mt-2 w-full" disabled={registrandoMisto} onClick={onReenviarPendente}>
                    {registrandoMisto ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                    Verificar mesma confirmação
                  </ButtonV3>
                </div>
              ) : null}

              {pendenciaReceber ? (
                <div className="mt-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground" role="alert" data-testid="pendencia-recebimento">
                  <p>
                    Confirmação pendente de verificação. Não registre outro recebimento nesta OS até confirmar o resultado anterior.
                  </p>
                  <ButtonV3 variant="outline" className="mt-2 w-full" disabled={recebendo} onClick={onReenviarRecebimentoPendente}>
                    {recebendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                    Verificar mesma confirmação
                  </ButtonV3>
                </div>
              ) : null}

              {os && recusaExibida ? (
                <div className="mt-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground" role="alert" data-testid="recusa-comercial">
                  <p className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden /> {recusaExibida.mensagem}
                  </p>
                  <button type="button" disabled={recebendo || registrandoMisto || estornando} onClick={() => { limparRecusaComercial?.(); openOS(os.id); }} className="mt-2 text-xs text-primary hover:underline">
                    {recusaExibida.destino === "comercial" ? "Abrir o orçamento no prontuário da OS →" : "Abrir o prontuário da OS para conferir a cobrança →"}
                  </button>
                </div>
              ) : null}

              {splitSemForma && !temAPrazo ? (
                <p className="mt-2 text-xs text-muted-foreground">Escolha a forma de pagamento de cada linha antes de confirmar.</p>
              ) : null}

              {temAPrazo ? (
                <ButtonV3 variant="primary" className="mt-4 w-full" disabled={!podeRegistrarMisto} onClick={onRegistrarMisto}>
                  {registrandoMisto ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
                  {rotuloBotaoRecebimentoMistoV3(misto?.receberAgoraCentavos ?? 0, misto?.aPrazoCentavos ?? 0)}
                </ButtonV3>
              ) : (
                <ButtonV3 variant="primary" className="mt-4 w-full" disabled={!podeReceber} onClick={onReceber}>
                  {recebendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
                  {veredito.op === "liquidar" ? "Quitar OS" : "Receber"}
                  {valorAReceber > 0 ? ` · ${formatBRL(valorAReceber)}` : ""}
                </ButtonV3>
              )}

              {temAPrazo && !precisaCaixaMisto ? (
                <p className="mt-2 text-center text-[11px] text-muted-foreground">100% a prazo: nenhum valor entra no caixa — não exige caixa aberto.</p>
              ) : temAPrazo && caixaAberto ? (
                <p className="mt-2 text-center text-[11px] text-muted-foreground">Só o valor recebido agora entra no caixa; a parte a prazo fica em aberto no título da OS.</p>
              ) : !caixaAberto ? (
                <p className="mt-2 text-center text-[11px] text-warning">{caixa.outros.length > 0 ? "Peça a senha do supervisor para usar o caixa aberto." : "Abra o caixa para liberar o recebimento."}</p>
              ) : semValor ? (
                <p className="mt-2 flex items-center justify-center gap-1 text-center text-[11px] text-warning"><AlertTriangle className="h-3.5 w-3.5" /> Esta OS não tem valor a cobrar. Gere/aprove o orçamento antes de receber.</p>
              ) : quitado ? (
                <p className="mt-2 flex items-center justify-center gap-1 text-center text-[11px] text-success"><CheckCircle2 className="h-3.5 w-3.5" /> OS quitada.</p>
              ) : (
                <p className="mt-2 text-center text-[11px] text-muted-foreground">Recebimento real: baixa em Conta a Receber + caixa do dia.</p>
              )}
              {error ? <p className="mt-2 text-center text-xs text-destructive">{error}</p> : null}
              <button type="button" onClick={reload} className="mt-2 w-full text-center text-[11px] text-muted-foreground hover:text-foreground">
                Atualizar saldo
              </button>
            </div>

            {/* Saldo a prazo PERSISTIDO (reabrir/reselecionar a OS mostra valor e vencimento) */}
            {os && aPrazo && saldo > 0 ? (
              <div className="rounded-xl border border-warning/40 bg-warning/5 p-4 shadow-sm" data-testid="a-prazo-persistido">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <CalendarClock className="h-4 w-4 text-warning" /> Saldo a prazo: {formatBRL(aPrazo.valor)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Vencimento {formatarVencimentoV3(aPrazo.vencimento)}
                  {aPrazo.autorizadoPor ? ` · autorizado por ${aPrazo.autorizadoPor}` : ""}
                  {aPrazo.observacao ? ` · ${aPrazo.observacao}` : ""}
                </p>
                {aPrazo.valor + 0.009 < saldo ? (
                  <p className="mt-2 flex items-start gap-1.5 text-xs text-warning">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> A autorização a prazo ({formatBRL(aPrazo.valor)}) não cobre o saldo
                    atual ({formatBRL(saldo)}): a entrega segue bloqueada até receber ou formalizar o restante.
                  </p>
                ) : (
                  <p className="mt-2 text-[11px] text-muted-foreground">Não é dinheiro recebido. A retirada é confirmada no prontuário da OS.</p>
                )}
              </div>
            ) : null}

            {/* Comprovante do último recebimento */}
            {ultimoRecibo ? (
              <div className="rounded-xl border border-success/30 bg-success/5 p-4 shadow-sm">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <CheckCircle2 className="h-4 w-4 text-success" />{" "}
                  {ultimoRecibo.aPrazo
                    ? ultimoRecibo.valorPago > 0
                      ? `Recebido ${formatBRL(ultimoRecibo.valorPago)} + ${formatBRL(ultimoRecibo.aPrazo.valor)} a prazo`
                      : `${formatBRL(ultimoRecibo.aPrazo.valor)} formalizado a prazo`
                    : `${ultimoRecibo.intencaoLabel} de ${formatBRL(ultimoRecibo.valorPago)}`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {ultimoRecibo.aPrazo
                    ? `${ultimoRecibo.situacaoLabel ?? ultimoRecibo.statusLabel} · vence ${formatarVencimentoV3(ultimoRecibo.aPrazo.vencimento)}`
                    : `Saldo restante: ${formatBRL(ultimoRecibo.saldoRestante)} · ${ultimoRecibo.statusLabel}`}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <ButtonV3 variant="outline" onClick={() => setReciboAberto(true)}>
                    <Receipt className="h-4 w-4" /> Imprimir comprovante
                  </ButtonV3>
                  <ButtonV3 variant="ghost" onClick={limparRecibo}>Dispensar</ButtonV3>
                </div>
              </div>
            ) : null}

            {/* Avanço de status pós-quitação (sem baixar estoque) */}
            {quitado && (osStatus === "pronta" || osStatus === "recebida") ? (
              <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                <p className="text-xs font-medium text-muted-foreground">Próxima etapa</p>
                {osStatus === "pronta" ? (
                  <ButtonV3 variant="primary" className="mt-2 w-full" onClick={() => onAvancarStatus("recebida")}>
                    Avançar para Recebida
                  </ButtonV3>
                ) : (
                  <ButtonV3 variant="primary" className="mt-2 w-full" onClick={() => onAvancarStatus("entregue")}>
                    Marcar como Entregue
                  </ButtonV3>
                )}
                <p className="mt-2 text-[11px] text-muted-foreground">Avanço de status apenas — sem baixa de estoque nesta fase.</p>
              </div>
            ) : null}

            {/* Estorno / correção do último recebimento */}
            {os && (pagamento?.recebido ?? 0) > 0 ? (
              <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <RotateCcw className="h-3.5 w-3.5" /> Estornar último recebimento
                </p>
                <ButtonV3 variant="outline" className="mt-2 w-full" disabled={!caixaAberto || estornando || recebendo || registrandoMisto || confirmacaoBloqueada || !!pendenciaMisto || !!pendenciaReceber} onClick={() => setEstornoAberto(true)}>
                  {estornando ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                  Estornar último recebimento
                </ButtonV3>
                {!caixaAberto ? <p className="mt-2 text-center text-[11px] text-warning">{caixa.outros.length > 0 ? "Peça a senha do supervisor para usar o caixa aberto." : "Abra o caixa para estornar."}</p> : null}
              </div>
            ) : null}
          </aside>
        </div>
      </div>

      <ReciboPreviewV3 recibo={reciboAberto ? ultimoRecibo : null} onClose={() => setReciboAberto(false)} />
      {os ? (
        <EstornoRecebimentoV3
          open={estornoAberto}
          onOpenChange={setEstornoAberto}
          storeId={storeId}
          osId={os.id}
          ultimo={pagamento?.ultimoRecebimento}
          recebimentos={recebimentosDaOSV3(os, pagamento?.recebido ?? 0)}
          estornando={estornando}
          erro={error}
          sessaoDeOutro={caixa.deOutro ? sessao?.sessaoId : undefined}
          onConfirmar={onEstornar}
        />
      ) : null}
    </SectionShellV3>
  );
}

function KV({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm text-foreground">{value || "—"}</dd>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
