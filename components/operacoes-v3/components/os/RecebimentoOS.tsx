"use client";

// ============================================================================
// Operações V3 — GOAL OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001
// Etapa visual dedicada de RECEBIMENTO da O.S. (entre Pronta e Entregue).
// ----------------------------------------------------------------------------
// • Reutiliza 100% o motor financeiro oficial (`usePdvServicoV3` → `receberOSV3`,
//   `registrarRecebimentoMistoOSV3`, `estornarRecebimentoOSV3`) — ZERO motor paralelo.
// • Suporta recebimento imediato (integral/parcial), misto (várias formas) e
//   crediário / a prazo (100% a prazo ou entrada agora + restante a prazo).
// • ZERO forma de pagamento pré-selecionada (`""`).
// • Exige CONFIRMAÇÃO EXPLÍCITA de valor e forma(s) antes de efetivar qualquer
//   lançamento financeiro real (caixa + Conta a Receber).
// ============================================================================

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Loader2,
  Lock,
  Plus,
  Receipt,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { OrdemServico } from "@/types/os";
import {
  FORMAS_RECEBIMENTO_V3,
  INTENCOES_RECEBIMENTO_V3,
  PAGAMENTO_STATUS_META_V3,
  formaLabelRecebimentoV3,
  parcelasDaLinhaV3,
  somaSplitV3,
  totalCobravelV3,
  validarRecebimentoV3,
  validarSplitV3,
  type FormaRecebimentoV3,
  type RecebimentoIntencaoV3,
  type SplitLinhaV3,
} from "@/lib/operacoes-v3/payment-model";
import {
  avaliarRascunhoMistoV3,
  formatarCentavosBRLV3,
  formatarVencimentoV3,
  hojeLojaV3,
  parseValorDigitadoV3,
  rotuloBotaoRecebimentoMistoV3,
  sugestaoAPrazoCentavosV3,
  type LinhaRascunhoMistoV3,
} from "@/lib/operacoes-v3/recebimento-misto-model";
import { avaliarElegibilidadeComercialV3 } from "@/lib/operacoes-v3/elegibilidade-comercial";
import { orcamentoRealV3 } from "@/lib/operacoes-v3/orcamento-model";
import { recebimentosDaOSV3 } from "@/lib/operacoes-v3/os-abas-model";
import { statusV3FromOS } from "@/lib/operacoes-v3/status-machine";
import { ParcelasCreditoSelect } from "@/components/dashboard/vendas/parcelas-credito-select";
import { usePdvServicoV3 } from "../../hooks/use-pdv-servico-v3";
import { formatBRL } from "../../lib/format";
import { ReciboPreviewV3 } from "../print/ReciboPreviewV3";
import { EstornoRecebimentoV3 } from "../EstornoRecebimentoV3";
import { CaixaDeOutroV3, useCaixaParaReceberV3 } from "../CaixaDeOutroV3";
import { ButtonV3 } from "../UiV3";
import { botaoCls, Cartao, Colunas, Vazio } from "./partes";

const A_PRAZO = "a_prazo" as const;
const A_PRAZO_LABEL = "A prazo / crediário";
const FORMAS_SUPORTADAS = FORMAS_RECEBIMENTO_V3.filter((f) => f.suportada);
const FORMAS_UNICAS_UI = FORMAS_RECEBIMENTO_V3.filter((f) => f.suportada);

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

type SplitDraft = { forma: FormaRecebimentoV3 | typeof A_PRAZO | ""; valorStr: string; parcelasCartao?: number };

function lerValor(v: string): number | null {
  const centavos = parseValorDigitadoV3(v.replace(/R\$|\s/g, ""));
  return centavos === null ? null : centavos / 100;
}

function centavosParaCampo(centavos: number): string {
  return centavos > 0 ? (centavos / 100).toFixed(2).replace(".", ",") : "";
}

export interface RecebimentoOSProps {
  os: OrdemServico;
  storeId: string | null;
  onChanged: () => void;
  notificar: (msg: string) => void;
  onIrParaEntrega: () => void;
  onAbrirPdvCompleto: () => void;
  /** Central de Correção: só existe quando está ligada. */
  onCorrigir?: () => void;
  onAvancarRecebida: () => Promise<boolean>;
}

export function RecebimentoOS({
  os,
  storeId,
  onChanged,
  notificar,
  onIrParaEntrega,
  onAbrirPdvCompleto,
  onCorrigir,
  onAvancarRecebida,
}: RecebimentoOSProps) {
  const {
    pagamento,
    sessao: sessaoPropria,
    loading,
    recebendo,
    estornando,
    error,
    recusaComercial: recusaDoServidor,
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
  } = usePdvServicoV3(storeId, os.id);
  const caixa = useCaixaParaReceberV3(storeId, sessaoPropria);
  const sessao = caixa.sessao;

  // O valor mudou em outra aba (desconto, item, aprovação): relê o saldo. O que já foi digitado fica.
  const valorDaOS = `${orcamentoRealV3(os)?.status ?? ""}:${totalCobravelV3(os)}`;
  const valorLido = useRef(valorDaOS);
  useEffect(() => {
    if (valorLido.current === valorDaOS) return;
    valorLido.current = valorDaOS;
    reload();
  }, [valorDaOS, reload]);

  // ZERO forma pré-selecionada e ZERO valor silencioso pré-confirmado
  const [intencao, setIntencao] = useState<RecebimentoIntencaoV3>("parcial");
  const [splitMode, setSplitMode] = useState(false);
  const [forma, setForma] = useState<FormaRecebimentoV3 | typeof A_PRAZO | "">("");
  const [valorStr, setValorStr] = useState("");
  const [parcelasUnica, setParcelasUnica] = useState<number | undefined>(undefined);
  const [splitLinhas, setSplitLinhas] = useState<SplitDraft[]>([{ forma: "", valorStr: "" }]);
  const [vencimentoAPrazo, setVencimentoAPrazo] = useState("");
  const [obsAPrazo, setObsAPrazo] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [reciboAberto, setReciboAberto] = useState(false);
  const [estornoAberto, setEstornoAberto] = useState(false);
  const [avancando, setAvancando] = useState(false);

  const saldo = pagamento?.saldo ?? 0;

  useEffect(() => {
    setForma("");
    setValorStr("");
    setParcelasUnica(undefined);
    setSplitLinhas([{ forma: "", valorStr: "" }]);
    setVencimentoAPrazo("");
    setObsAPrazo("");
    setConfirmando(false);
    setReciboAberto(false);
    setEstornoAberto(false);
  }, [storeId, os.id]);

  // Se o operador alterar forma/valor/modo, exige nova revisão na etapa de confirmação explícita
  useEffect(() => {
    setConfirmando(false);
  }, [splitMode, forma, valorStr, parcelasUnica, splitLinhas, vencimentoAPrazo, obsAPrazo, intencao]);

  const status = statusV3FromOS(os);
  const cancelada = status === "cancelada";
  const caixaAberto = sessao?.aberta === true;
  const hoje = hojeLojaV3();

  const temAPrazo = splitMode ? splitLinhas.some((l) => l.forma === A_PRAZO) : forma === A_PRAZO;
  const linhasMisto: LinhaRascunhoMistoV3[] = splitMode
    ? splitLinhas
    : [{ forma: A_PRAZO, valorStr: saldo > 0 ? saldo.toFixed(2) : "" }];
  const misto = temAPrazo ? avaliarRascunhoMistoV3({ linhas: linhasMisto, vencimento: vencimentoAPrazo, saldo, hoje }) : null;
  const precisaCaixaMisto = (misto?.receberAgoraCentavos ?? 0) > 0;

  const elegibilidade = avaliarElegibilidadeComercialV3({
    storeId: storeId ?? "",
    osId: os.id,
    payload: os as OrdemServico & Record<string, unknown>,
    prismaValorTotal: Number((os as { prismaValorTotal?: unknown }).prismaValorTotal ?? 0),
    agora: Date.now(),
  });
  const recusaComercial =
    !elegibilidade.elegivel &&
    (elegibilidade.codigo === "APROVACAO_COMERCIAL_PENDENTE" ||
      elegibilidade.codigo === "ORCAMENTO_RECUSADO" ||
      elegibilidade.codigo === "ORCAMENTO_EXPIRADO")
      ? elegibilidade
      : null;
  const recusaExibida =
    !pendenciaMisto && !pendenciaReceber && !confirmacaoBloqueada
      ? recusaDoServidor
        ? { ...recusaDoServidor, mensagem: error }
        : recusaComercial
      : null;

  const splitLinhasNum: SplitLinhaV3[] = splitLinhas
    .flatMap((l) =>
      l.forma === A_PRAZO || !l.forma
        ? []
        : [{ forma: l.forma, valor: lerValor(l.valorStr) ?? 0, ...parcelasDaLinhaV3(l) }],
    )
    .filter((l) => l.valor > 0);
  const somaSplit = somaSplitV3(splitLinhasNum);
  const splitSemForma = splitMode && splitLinhas.some((l) => !l.forma);
  const valorUnico = lerValor(valorStr) ?? 0;
  const valorIlegivel = (splitMode ? splitLinhas.map((l) => l.valorStr) : [valorStr]).some(
    (v) => v.trim() !== "" && lerValor(v) === null,
  );
  const formaUnica: FormaRecebimentoV3 | null = forma === A_PRAZO || !forma ? null : forma;
  const formaUnicaSuportada = FORMAS_SUPORTADAS.some((f) => f.value === formaUnica);

  const veredito = splitMode ? validarSplitV3(splitLinhasNum, saldo) : validarRecebimentoV3(valorUnico, saldo);
  const valorAReceber = splitMode ? somaSplit : valorUnico;
  const sinalQuitandoIntegral = !temAPrazo && intencao === "sinal" && veredito.ok && veredito.op === "liquidar";

  const podePrepararMisto =
    !cancelada &&
    !!pagamento &&
    !loading &&
    !!misto?.ok &&
    (!precisaCaixaMisto || caixaAberto) &&
    !registrandoMisto &&
    !recebendo &&
    !confirmacaoBloqueada &&
    !pendenciaMisto &&
    !pendenciaReceber &&
    !recusaComercial;

  const podePrepararImediato =
    !cancelada &&
    !temAPrazo &&
    !sinalQuitandoIntegral &&
    caixaAberto &&
    !valorIlegivel &&
    (splitMode ? !splitSemForma : formaUnicaSuportada) &&
    veredito.ok &&
    !recebendo &&
    !registrandoMisto &&
    !confirmacaoBloqueada &&
    !pendenciaMisto &&
    !pendenciaReceber &&
    !recusaComercial;

  const podePreparar = temAPrazo ? podePrepararMisto : podePrepararImediato;
  const quitado = pagamento?.status === "quitado";
  const semValor = !loading && (pagamento?.total ?? 0) <= 0;
  const recebimentos = recebimentosDaOSV3(os, pagamento?.recebido ?? 0);
  const statusMeta = pagamento ? PAGAMENTO_STATUS_META_V3[pagamento.status] : null;
  const aPrazoCobreSaldo = Boolean(aPrazo && saldo > 0 && aPrazo.valor + 0.009 >= saldo);
  const liberadoParaEntrega = (quitado || aPrazoCobreSaldo) && (status === "pronta" || status === "recebida");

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

  const confirmarRecebimentoReal = async () => {
    if (!podePreparar) return;
    if (temAPrazo && misto?.ok) {
      const r = await registrarMisto({
        sessaoId: misto.receberAgoraCentavos > 0 ? sessao?.sessaoId : undefined,
        pagamentosAgora: misto.pagamentosAgora,
        saldoAPrazo: {
          valor: misto.aPrazoCentavos / 100,
          vencimento: vencimentoAPrazo,
          observacao: obsAPrazo.trim() || undefined,
        },
        saldoEsperado: saldo,
        intencao,
      });
      if (r.status === "ok") {
        setConfirmando(false);
        setForma("");
        setValorStr("");
        setSplitLinhas([{ forma: "", valorStr: "" }]);
        setVencimentoAPrazo("");
        setObsAPrazo("");
        onChanged();
        notificar(
          r.resultado.jaRegistrado
            ? "Esta operação já estava registrada — nada foi lançado de novo."
            : r.resultado.valorRecebidoAgora > 0
              ? `Recebido ${formatBRL(r.resultado.valorRecebidoAgora)} + ${formatBRL(r.resultado.valorAPrazo)} a prazo.`
              : `Saldo de ${formatBRL(r.resultado.valorAPrazo)} formalizado a prazo.`,
        );
      } else if (r.status === "recusado" && r.code === "saldo_divergente") {
        setConfirmando(false);
        reload();
      }
      return;
    }

    if (!sessao?.sessaoId) return;
    if (!splitMode && !formaUnica) return;
    const input = splitMode
      ? { linhas: splitLinhasNum, sessaoId: sessao.sessaoId, intencao }
      : {
          valor: valorUnico,
          forma: formaUnica!,
          ...parcelasDaLinhaV3({ forma: formaUnica, parcelasCartao: parcelasUnica }),
          sessaoId: sessao.sessaoId,
          intencao,
        };
    const ok = await receber(input);
    if (ok) {
      setConfirmando(false);
      setForma("");
      setValorStr("");
      setParcelasUnica(undefined);
      setSplitLinhas([{ forma: "", valorStr: "" }]);
      onChanged();
      notificar(veredito.op === "liquidar" ? "OS quitada com sucesso." : "Pagamento registrado com sucesso.");
    }
  };

  const onEstornar = async (motivo: string): Promise<boolean> => {
    if (!sessao?.sessaoId) return false;
    const ok = await estornar({ sessaoId: sessao.sessaoId, motivo });
    if (ok) {
      setEstornoAberto(false);
      reload();
      onChanged();
      notificar("Último recebimento estornado.");
    }
    return ok;
  };

  const onReenviarPendente = async () => {
    if (pendenciaMisto) {
      const { operacaoId: _id, ...dados } = pendenciaMisto.input;
      void _id;
      const r = await registrarMisto(dados);
      if (r.status === "ok") {
        onChanged();
        notificar(r.resultado.jaRegistrado ? "Confirmado: operação já registrada (sem duplicidade)." : "Operação registrada.");
      }
      return;
    }
    if (pendenciaReceber) {
      const ok = await receber(pendenciaReceber.input);
      if (ok) {
        onChanged();
        notificar("Recebimento confirmado (sem duplicidade).");
      }
    }
  };

  const formatarFormaLinhaResumo = (l: { forma: FormaRecebimentoV3; valor: number; parcelasCartao?: number }) => {
    const parc = l.forma === "credito" ? ` (${l.parcelasCartao && l.parcelasCartao > 1 ? `${l.parcelasCartao}x` : "à vista / 1x"})` : "";
    return `${formaLabelRecebimentoV3(l.forma)}${parc}: ${formatBRL(l.valor)}`;
  };

  const formasResumoConfirmacao = temAPrazo && misto
    ? [
        ...misto.pagamentosAgora.map((l) => formatarFormaLinhaResumo(l)),
        `A prazo / crediário (vence ${formatarVencimentoV3(vencimentoAPrazo)}): ${formatarCentavosBRLV3(misto.aPrazoCentavos)}`,
      ]
    : splitMode
      ? splitLinhasNum.map((l) => formatarFormaLinhaResumo(l))
      : formaUnica
        ? [formatarFormaLinhaResumo({ forma: formaUnica, valor: valorUnico, parcelasCartao: parcelasUnica })]
        : [];

  return (
    <>
      <Colunas
        principal={
          <div className="space-y-4">
            {/* Estado do caixa */}
            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs",
                caixaAberto
                  ? "border-success/30 bg-success/5 text-foreground"
                  : "border-warning/40 bg-warning/10 text-foreground",
              )}
            >
              <span className="flex items-center gap-2">
                {caixaAberto ? <Wallet className="h-4 w-4 text-success" aria-hidden /> : <Lock className="h-4 w-4 text-warning" aria-hidden />}
                {caixa.deOutro || (!caixaAberto && caixa.outros.length > 0) ? (
                  <span>
                    <CaixaDeOutroV3 storeId={storeId} caixa={caixa} />
                  </span>
                ) : caixaAberto ? (
                  <span>
                    Caixa <strong>aberto</strong>
                    {sessao?.operador ? ` · ${sessao.operador}` : ""} — recebimento imediato liberado.
                  </span>
                ) : (
                  <span>
                    Caixa <strong>fechado</strong>. Para receber dinheiro/PIX/cartão agora, abra o caixa no PDV (100% a prazo não exige caixa).
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={onAbrirPdvCompleto}
                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              >
                Abrir no PDV de Serviço <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>

            {cancelada ? (
              <Cartao titulo="Recebimento">
                <Vazio>Esta O.S. está cancelada. Não é possível registrar novos recebimentos.</Vazio>
              </Cartao>
            ) : semValor ? (
              <Cartao titulo="Recebimento">
                <Vazio>Esta O.S. ainda não tem valor cobrável. Lance serviços/peças e aprove o orçamento na aba Valores.</Vazio>
              </Cartao>
            ) : quitado ? (
              <Cartao titulo="Recebimento concluído">
                <div className="flex items-start gap-2.5 rounded-[10px] bg-[var(--ops-v3-success-bg)] px-3.5 py-3 text-sm text-[var(--ops-v3-success-fg)]">
                  <CheckCircle2 className="mt-0.5 h-[18px] w-[18px] shrink-0" aria-hidden />
                  <div>
                    <p className="font-semibold">O.S. integralmente quitada ({formatBRL(pagamento?.total ?? 0)})</p>
                    <p className="mt-0.5 text-xs opacity-90">
                      Nenhum saldo em aberto. Siga para a entrega do aparelho ao cliente.
                    </p>
                  </div>
                </div>
                {status === "pronta" || status === "recebida" ? (
                  <div className="flex flex-wrap gap-2.5">
                    {status === "pronta" ? (
                      <ButtonV3
                        variant="outline"
                        className={botaoCls}
                        disabled={avancando}
                        onClick={async () => {
                          setAvancando(true);
                          try {
                            await onAvancarRecebida();
                          } finally {
                            setAvancando(false);
                          }
                        }}
                      >
                        {avancando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <CheckCircle2 className="h-4 w-4" aria-hidden />}
                        Marcar etapa como Recebida
                      </ButtonV3>
                    ) : null}
                    <ButtonV3 variant="primary" className={botaoCls} onClick={onIrParaEntrega}>
                      Seguir para Entrega <ArrowRight className="h-4 w-4" aria-hidden />
                    </ButtonV3>
                  </div>
                ) : null}
              </Cartao>
            ) : (
              <Cartao
                titulo="Registrar recebimento"
                lado={
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={splitMode}
                      onChange={(e) => setSplitMode(e.target.checked)}
                      className="accent-primary"
                    />
                    Pagamento misto / dividido
                  </label>
                }
              >
                {/* Tipo/Intenção */}
                <div>
                  <span className="mb-1 block text-xs font-medium text-muted-foreground">Tipo do lançamento</span>
                  <div className="flex flex-wrap gap-2">
                    {INTENCOES_RECEBIMENTO_V3.map((it) => (
                      <button
                        key={it.value}
                        type="button"
                        onClick={() => setIntencao(it.value)}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                          intencao === it.value
                            ? "border-primary/40 bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {it.label}
                      </button>
                    ))}
                  </div>
                </div>

                {!splitMode ? (
                  <div className="space-y-3">
                    <div>
                      <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                        Forma de pagamento * (escolha explicitamente)
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {FORMAS_UNICAS_UI.map((f) => (
                          <button
                            key={f.value}
                            type="button"
                            onClick={() => setForma(f.value)}
                            className={cn(
                              "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                              forma === f.value
                                ? "border-primary bg-primary/10 font-semibold text-primary"
                                : "border-border bg-background text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {f.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setForma(A_PRAZO)}
                          className={cn(
                            "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                            forma === A_PRAZO
                              ? "border-warning/50 bg-warning/10 font-semibold text-warning"
                              : "border-border bg-background text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {A_PRAZO_LABEL}
                        </button>
                      </div>
                    </div>

                    {forma === A_PRAZO ? (
                      <p className="rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-foreground">
                        Todo o saldo ({formatBRL(saldo)}) ficará <strong>a prazo / crediário</strong> no título da OS. Nenhum valor entra no caixa agora.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-end gap-2">
                          <label className="min-w-[180px] flex-1">
                            <span className="mb-1 block text-xs font-medium text-muted-foreground">
                              Valor recebido agora (R$) *
                            </span>
                            <input
                              className={inputCls}
                              value={valorStr}
                              onChange={(e) => setValorStr(e.target.value)}
                              placeholder="Digite o valor recebido…"
                              inputMode="decimal"
                              aria-label="Valor recebido agora na OS"
                            />
                          </label>
                          {saldo > 0 ? (
                            <ButtonV3
                              variant="outline"
                              className="h-10 text-xs"
                              onClick={() => setValorStr(centavosParaCampo(Math.round(saldo * 100)))}
                            >
                              Usar saldo ({formatBRL(saldo)})
                            </ButtonV3>
                          ) : null}
                        </div>

                        {forma === "credito" ? (
                          <label className="block max-w-xs">
                            <span className="mb-1 block text-xs font-medium text-muted-foreground">Parcelas no crédito</span>
                            <ParcelasCreditoSelect value={parcelasUnica} onChange={setParcelasUnica} className="h-9 w-full rounded-lg px-3" />
                          </label>
                        ) : null}

                        {!forma ? (
                          <p className="text-xs text-muted-foreground">
                            Nenhuma forma vem pré-selecionada. Escolha acima a forma paga pelo cliente e digite o valor.
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {splitLinhas.map((l, i) => (
                      <div key={i} className="flex flex-wrap items-center gap-2">
                        <select
                          className={cn(inputCls, "max-w-[200px]", l.forma === A_PRAZO && "border-warning/50")}
                          value={l.forma}
                          aria-label={`Forma da linha ${i + 1}`}
                          onChange={(e) => escolherFormaLinha(i, e.target.value as SplitDraft["forma"])}
                        >
                          <option value="" disabled>
                            Escolha a forma…
                          </option>
                          {FORMAS_SUPORTADAS.map((f) => (
                            <option key={f.value} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                          <option
                            value={A_PRAZO}
                            disabled={l.forma !== A_PRAZO && splitLinhas.some((x) => x.forma === A_PRAZO)}
                          >
                            {A_PRAZO_LABEL}
                          </option>
                        </select>
                        <input
                          className={cn(inputCls, "min-w-[120px] flex-1", l.forma === A_PRAZO && "border-warning/50")}
                          value={l.valorStr}
                          aria-label={`Valor da linha ${i + 1}`}
                          onChange={(e) =>
                            setSplitLinhas((arr) =>
                              arr.map((x, idx) => (idx === i ? { ...x, valorStr: e.target.value } : x)),
                            )
                          }
                          placeholder="0,00"
                          inputMode="decimal"
                        />
                        {l.forma === "credito" ? (
                          <ParcelasCreditoSelect
                            value={l.parcelasCartao}
                            onChange={(v) =>
                              setSplitLinhas((arr) =>
                                arr.map((x, idx) => (idx === i ? { ...x, parcelasCartao: v } : x)),
                              )
                            }
                            className="h-9 shrink-0 rounded-lg"
                          />
                        ) : null}
                        <button
                          type="button"
                          onClick={() =>
                            setSplitLinhas((arr) => (arr.length > 1 ? arr.filter((_, idx) => idx !== i) : arr))
                          }
                          disabled={splitLinhas.length <= 1}
                          className="shrink-0 rounded-md border border-border p-2 text-muted-foreground hover:text-destructive disabled:opacity-40"
                          aria-label="Remover forma"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-2">
                        <ButtonV3
                          variant="outline"
                          onClick={() => setSplitLinhas((arr) => [...arr, { forma: "", valorStr: "" }])}
                        >
                          <Plus className="h-4 w-4" aria-hidden /> Adicionar forma
                        </ButtonV3>
                        <ButtonV3
                          variant="outline"
                          onClick={adicionarLinhaAPrazo}
                          disabled={splitLinhas.some((l) => l.forma === A_PRAZO)}
                        >
                          <CalendarClock className="h-4 w-4" aria-hidden /> {A_PRAZO_LABEL}
                        </ButtonV3>
                      </div>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {temAPrazo && misto ? (
                          <>
                            Agora <strong>{formatarCentavosBRLV3(misto.receberAgoraCentavos)}</strong> + a prazo{" "}
                            <strong>{formatarCentavosBRLV3(misto.aPrazoCentavos)}</strong> / saldo {formatBRL(saldo)}
                          </>
                        ) : (
                          <>
                            Soma: <strong>{formatBRL(somaSplit)}</strong> / saldo {formatBRL(saldo)}
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                )}

                {temAPrazo ? (
                  <div className="space-y-3 rounded-lg border border-warning/40 bg-warning/5 p-3">
                    <p className="flex items-start gap-1.5 text-xs text-foreground">
                      <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
                      <span>
                        <strong>{A_PRAZO_LABEL}: valor NÃO recebido agora.</strong> Fica em aberto no mesmo título da OS com vencimento.
                      </span>
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">Vencimento (obrigatório) *</span>
                        <input
                          type="date"
                          className={inputCls}
                          value={vencimentoAPrazo}
                          min={hoje}
                          onChange={(e) => setVencimentoAPrazo(e.target.value)}
                          aria-label="Vencimento da parte a prazo"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">Observação (opcional)</span>
                        <input
                          className={inputCls}
                          value={obsAPrazo}
                          onChange={(e) => setObsAPrazo(e.target.value)}
                          placeholder="Ex.: combinado pagar no dia 10"
                          maxLength={500}
                        />
                      </label>
                    </div>
                  </div>
                ) : null}

                {/* Alertas de validação */}
                {valorIlegivel ? (
                  <p className="flex items-center gap-1.5 text-xs text-warning">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Confira o valor digitado (ex.: 280,00).
                  </p>
                ) : sinalQuitandoIntegral ? (
                  <p className="flex items-center gap-1.5 text-xs text-warning" role="alert">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    No tipo <strong>Sinal</strong>, o valor recebido deve ser menor que o saldo restante ({formatBRL(saldo)}). Reduza o valor ou troque o tipo para quitar integralmente.
                  </p>
                ) : !temAPrazo && veredito.motivo && valorAReceber > 0 ? (
                  <p className="flex items-center gap-1.5 text-xs text-warning">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {veredito.motivo}
                  </p>
                ) : temAPrazo && misto && misto.erros.length > 0 ? (
                  <ul className="space-y-1">
                    {misto.erros.map((e) => (
                      <li key={e} className="flex items-start gap-1.5 text-xs text-warning">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {e}
                      </li>
                    ))}
                  </ul>
                ) : null}

                {recusaExibida ? (
                  <div role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground">
                    {recusaExibida.mensagem}
                  </div>
                ) : null}

                {pendenciaMisto || pendenciaReceber ? (
                  <div role="alert" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground">
                    <p>Confirmação anterior pendente de verificação. Não lance outro recebimento até confirmar o resultado anterior.</p>
                    <ButtonV3 variant="outline" disabled={recebendo || registrandoMisto} onClick={() => void onReenviarPendente()}>
                      <RotateCcw className="h-4 w-4" aria-hidden /> Verificar mesma confirmação
                    </ButtonV3>
                  </div>
                ) : null}

                {error ? (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {error}
                  </p>
                ) : null}

                {/* Etapa obrigatória de CONFIRMAÇÃO EXPLÍCITA de valor e forma antes do write real */}
                {confirmando && podePreparar ? (
                  <div
                    role="region"
                    aria-label="Confirmação explícita do recebimento"
                    data-testid="confirmacao-explicita-recebimento-os"
                    className="space-y-3 rounded-xl border-2 border-primary bg-primary/5 p-3.5"
                  >
                    <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary">
                      <ShieldCheck className="h-4 w-4" aria-hidden />
                      Confirme valor e forma antes de registrar
                    </p>
                    <ul className="space-y-1 text-sm text-foreground">
                      {formasResumoConfirmacao.map((linha) => (
                        <li key={linha} className="font-semibold tabular-nums">
                          • {linha}
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs text-muted-foreground">
                      {temAPrazo && misto?.receberAgoraCentavos === 0
                        ? "Nenhum valor entrará no caixa agora — apenas formalização de saldo a prazo na Conta a Receber."
                        : "Esta confirmação lançará entrada real no Caixa aberto e baixará a Conta a Receber da OS."}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <ButtonV3
                        variant="primary"
                        disabled={recebendo || registrandoMisto}
                        onClick={() => void confirmarRecebimentoReal()}
                      >
                        {recebendo || registrandoMisto ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" aria-hidden />
                        )}
                        {temAPrazo
                          ? rotuloBotaoRecebimentoMistoV3(misto?.receberAgoraCentavos ?? 0, misto?.aPrazoCentavos ?? 0)
                          : `Confirmar recebimento · ${formatBRL(valorAReceber)}`}
                      </ButtonV3>
                      <ButtonV3
                        variant="outline"
                        disabled={recebendo || registrandoMisto}
                        onClick={() => setConfirmando(false)}
                      >
                        Revisar
                      </ButtonV3>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <ButtonV3
                      variant="primary"
                      className={botaoCls}
                      disabled={!podePreparar}
                      onClick={() => setConfirmando(true)}
                    >
                      <CreditCard className="h-4 w-4" aria-hidden />
                      Revisar e confirmar recebimento
                    </ButtonV3>
                    {liberadoParaEntrega ? (
                      <ButtonV3 variant="outline" className={botaoCls} onClick={onIrParaEntrega}>
                        Seguir para Entrega <ArrowRight className="h-4 w-4" aria-hidden />
                      </ButtonV3>
                    ) : null}
                  </div>
                )}
              </Cartao>
            )}
          </div>
        }
        lado={
          <div className="space-y-4">
            <Cartao
              titulo="Resumo financeiro"
              lado={
                statusMeta ? (
                  <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">
                    {statusMeta.label}
                  </span>
                ) : null
              }
            >
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Total da OS</dt>
                  <dd className="font-semibold tabular-nums text-foreground">{formatBRL(pagamento?.total ?? 0)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Já recebido</dt>
                  <dd className="font-semibold tabular-nums text-success">{formatBRL(pagamento?.recebido ?? 0)}</dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-border pt-2">
                  <dt className="font-semibold text-foreground">Saldo em aberto</dt>
                  <dd className="text-lg font-bold tabular-nums text-primary">{formatBRL(cancelada ? 0 : saldo)}</dd>
                </div>
              </dl>

              {aPrazo && saldo > 0 ? (
                <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">
                  <p className="font-semibold text-foreground">
                    Saldo a prazo: {formatBRL(aPrazo.valor)} · vence {formatarVencimentoV3(aPrazo.vencimento)}
                  </p>
                  {aPrazo.observacao ? <p className="mt-0.5 text-muted-foreground">{aPrazo.observacao}</p> : null}
                </div>
              ) : null}

              {recebimentos.length > 0 ? (
                <div className="space-y-1.5 border-t border-border pt-2.5">
                  <p className="text-xs font-semibold text-muted-foreground">Recebimentos registrados</p>
                  {recebimentos.map((r) => (
                    <div key={r.id} className="flex justify-between gap-2 text-xs text-foreground">
                      <span className="min-w-0 break-words">{r.label}</span>
                      <span className="shrink-0 font-semibold tabular-nums text-success">{formatBRL(r.valor)}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {ultimoRecibo ? (
                <div className="flex flex-wrap gap-2 border-t border-border pt-2.5">
                  <ButtonV3 variant="outline" className="text-xs" onClick={() => setReciboAberto(true)}>
                    <Receipt className="h-3.5 w-3.5" aria-hidden /> Imprimir comprovante
                  </ButtonV3>
                  <ButtonV3 variant="ghost" className="text-xs" onClick={limparRecibo}>
                    Fechar aviso
                  </ButtonV3>
                </div>
              ) : null}
            </Cartao>

            {(pagamento?.recebido ?? 0) > 0 ? (
              <Cartao titulo="Estorno / correção">
                <p className="text-xs text-muted-foreground">
                  Se o cliente não efetuou o pagamento ou houve lançamento indevido, estorne no caixa aberto abaixo.{onCorrigir ? " Para reclassificar forma de um pagamento real, use a Central de Correção." : " Para trocar a forma de um pagamento real, estorne e receba de novo."}
                </p>
                <div className="flex flex-wrap gap-2">
                  <ButtonV3
                    variant="outline"
                    className="flex-1 text-xs"
                    disabled={!caixaAberto || estornando || recebendo || registrandoMisto || confirmacaoBloqueada}
                    onClick={() => setEstornoAberto(true)}
                  >
                    {estornando ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden />}
                    Estornar último recebimento
                  </ButtonV3>
                  {onCorrigir ? (
                    <ButtonV3 variant="ghost" className="text-xs" onClick={onCorrigir}>
                      Central de Correção
                    </ButtonV3>
                  ) : null}
                </div>
              </Cartao>
            ) : null}
          </div>
        }
      />

      <ReciboPreviewV3 recibo={reciboAberto ? ultimoRecibo : null} onClose={() => setReciboAberto(false)} />
      <EstornoRecebimentoV3
        open={estornoAberto}
        onOpenChange={setEstornoAberto}
        storeId={storeId}
        osId={os.id}
        ultimo={pagamento?.ultimoRecebimento}
        recebimentos={recebimentos}
        estornando={estornando}
        erro={error}
        sessaoDeOutro={caixa.deOutro ? sessao?.sessaoId : undefined}
        onConfirmar={onEstornar}
      />
    </>
  );
}
