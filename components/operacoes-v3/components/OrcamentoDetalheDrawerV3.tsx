"use client";

// ============================================================================
// Operações V3 — Drawer dedicado de Orçamento (sem jogar no cockpit de OS)
// ----------------------------------------------------------------------------
// Duas abas:
//   • Proposta & Envio   — itens complementares, escolha de alternativa nos
//                          grupos, WhatsApp API (`wamid`), wa.me manual, Copiar,
//                          Confirmação manual explícita, PDF, Impressão,
//                          Aprovação sem entrada física, Recusa estruturada e
//                          Conversão separada em OS.
//   • Histórico & Versões — versões anteriores preservadas (custos redigidos
//                           quando `!podeVerCustos`) + timeline comercial.
// ============================================================================

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  History,
  Loader2,
  MessageCircle,
  Pencil,
  Printer,
  Send,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { OrdemServico } from "@/types/os";
import { useLojaAtiva } from "@/lib/loja-ativa";
import { verificarWhatsAppOrcamentoV3 } from "@/lib/operacoes-v3/orcamento-direto-actions";
import {
  aprovarOrcamentoComercialV3ComResultado,
  confirmarEnvioManualOrcamentoV3ComResultado,
  enviarOrcamentoWhatsAppIntegradoV3ComResultado,
  recusarOrcamentoComercialV3ComResultado,
  selecionarVarianteOrcamentoV3ComResultado,
} from "@/lib/operacoes-v3/acoes-tela-resultado-actions";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import {
  classificarVencimentoOrcamentoV3,
  isPreOsOrcamentoAtivoV3,
  limparNomeLojaClienteV3,
} from "@/lib/operacoes-v3/orcamento-direto-model";
import {
  computeTotaisV3,
  lerVersoesV3,
  linhaKind,
  MOTIVO_RECUSA_LABEL_V3,
  ORCAMENTO_STATUS_META_V3,
  orcamentoRealV3,
  statusEfetivoOrcamentoV3,
  validarSelecaoCompletaV3,
  type CanalEnvioOrcamentoV3,
  type MotivoRecusaOrcamentoV3,
  type PecaV3,
  type ServicoV3,
} from "@/lib/operacoes-v3/orcamento-model";
import { montarOrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";
import { montarLinkWaV4 } from "@/lib/operacoes-v4/orcamento-mensagem";
import { montarMensagemOrcamentoDiretoV3 } from "@/lib/operacoes-v3/orcamento-mensagem-v3";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { formatBRL, formatDataHora } from "../lib/format";
import { valorOuErroV3 } from "../lib/resultado";
import { ButtonV3 } from "./UiV3";
import styles from "../operacoes-v3-skin.module.css";

interface Props {
  os: OrdemServico | null;
  storeId: string | null;
  onClose: () => void;
  onUpdated: (os?: OrdemServico) => void;
  onEditar: (os: OrdemServico) => void;
  onDuplicar: (os: OrdemServico) => void;
  onImprimir: (os: OrdemServico) => void;
  onConverter: (os: OrdemServico) => void;
  onAbrirOS: (osId: string) => void;
}

const VENC_BADGE: Record<string, string> = {
  vencido: "bg-destructive/15 text-destructive border-destructive/30",
  vence_hoje: "bg-warning/15 text-warning border-warning/35",
  vencendo: "bg-warning/10 text-warning border-warning/25",
  valido: "bg-muted text-muted-foreground border-border",
  sem_validade: "bg-muted text-muted-foreground border-border",
};

export function OrcamentoDetalheDrawerV3({
  os,
  storeId,
  onClose,
  onUpdated,
  onEditar,
  onDuplicar,
  onImprimir,
  onConverter,
  onAbrirOS,
}: Props) {
  const { podeVerCustos, notificar } = useOperacoesV3();
  const { empresaDocumentos } = useLojaAtiva();

  const [aba, setAba] = useState<"proposta" | "historico">("proposta");
  const [busy, setBusy] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [waStatus, setWaStatus] = useState<{ disponivel: boolean; motivo?: string } | null>(null);
  const [acaoManualFeita, setAcaoManualFeita] = useState<"wa_me" | "copia" | null>(null);
  const [envioPendenteConfirmacao, setEnvioPendenteConfirmacao] = useState<{ wamid: string; mensagem: string } | null>(null);
  const [envioIndeterminado, setEnvioIndeterminado] = useState<string | null>(null);
  const [previaAberta, setPreviaAberta] = useState(false);
  const [recusaOpen, setRecusaOpen] = useState(false);
  const [motivoRecusa, setMotivoRecusa] = useState<MotivoRecusaOrcamentoV3>("preco");
  const [obsRecusa, setObsRecusa] = useState("");
  const [versaoExpandida, setVersaoExpandida] = useState<number | null>(null);

  useEffect(() => {
    setAba("proposta");
    setErro(null);
    setAcaoManualFeita(null);
    setEnvioPendenteConfirmacao(null);
    setEnvioIndeterminado(null);
    setRecusaOpen(false);
    setVersaoExpandida(null);
  }, [os?.id]);

  const osId = os?.id;
  useEffect(() => {
    if (!osId || !storeId) return;
    let ativo = true;
    void verificarWhatsAppOrcamentoV3(storeId)
      .then((res) => {
        if (ativo) setWaStatus(res);
      })
      .catch(() => {
        if (ativo) setWaStatus({ disponivel: false, motivo: "Não foi possível verificar a integração WhatsApp." });
      });
    return () => {
      ativo = false;
    };
  }, [osId, storeId]);

  useEffect(() => {
    if (!os) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [os, busy, onClose]);

  const viewCliente = useMemo(() => {
    if (!os) return null;
    return montarOrcamentoClienteViewV4(os, {
      nomeFantasia: limparNomeLojaClienteV3(empresaDocumentos?.nomeFantasia),
      razaoSocial: empresaDocumentos?.razaoSocial,
      cnpj: empresaDocumentos?.cnpj,
      contato: empresaDocumentos?.contato,
    });
  }, [os, empresaDocumentos]);

  if (!os) return null;

  const orc = orcamentoRealV3(os);
  const preOsAtivo = isPreOsOrcamentoAtivoV3(os);
  const statusEfetivo = orc ? statusEfetivoOrcamentoV3(orc) : "rascunho";
  const statusMeta = ORCAMENTO_STATUS_META_V3[statusEfetivo];
  const vencimento = classificarVencimentoOrcamentoV3(os);
  const versoes = lerVersoesV3(os);
  const totais = orc ? computeTotaisV3(orc) : { subtotal: 0, desconto: 0, total: 0, custo: 0, lucro: 0 };
  const selecaoErro = orc ? validarSelecaoCompletaV3(orc) : null;
  const editavel = orc && (orc.status === "rascunho" || orc.status === "enviado");
  const aprovado = orc?.status === "aprovado";
  const podeConverter = preOsAtivo && aprovado;
  const vencido = vencimento.situacao === "vencido";

  const mensagem = viewCliente ? montarMensagemOrcamentoDiretoV3(viewCliente) : "";
  const telefone = os.cliente?.whatsapp || os.cliente?.telefone;
  const linkWa = mensagem ? montarLinkWaV4(telefone, mensagem) : { valido: false as const, motivo: "Orçamento não materializado." };
  const pdfUrl = storeId ? `/api/ops/orcamentos/${encodeURIComponent(os.id)}/pdf?storeId=${encodeURIComponent(storeId)}&download=1` : null;

  const servicosFixos = ((orc?.servicos ?? []) as ServicoV3[]).filter(
    (s) => !(s.grupoId ?? "").trim() && linhaKind(s) !== "interno",
  );
  const pecasFixas = ((orc?.pecas ?? []) as PecaV3[]).filter(
    (p) => !(p.grupoId ?? "").trim() && linhaKind(p) !== "interno",
  );
  const grupos = orc?.gruposV3 ?? [];

  const timelineOrc = (Array.isArray(os.timeline) ? os.timeline : [])
    .filter((ev) => {
      const t = String(ev.tipo ?? "");
      const m = ev.metadata as Record<string, unknown> | undefined;
      return t.startsWith("orcamento_") || m?.evento === "orcamento_pre_os" || m?.evento === "status_comercial" || m?.evento === "orcamento_convertido_os";
    })
    .slice()
    .reverse();

  const copiarMensagem = async () => {
    if (!mensagem) return;
    try {
      await navigator.clipboard.writeText(mensagem);
      setAcaoManualFeita("copia");
      notificar("Mensagem copiada! O status não foi alterado — confirme abaixo se já enviou.");
    } catch {
      notificar("Não foi possível copiar automaticamente.");
    }
  };

  // Popup-safe: abre wa.me sincronamente no clique, sem alterar status automaticamente.
  const abrirWaMe = () => {
    if (!linkWa.valido) return;
    window.open(linkWa.url, "_blank", "noopener,noreferrer");
    setAcaoManualFeita("wa_me");
    notificar("Conversa aberta no WhatsApp. O status só muda quando você confirmar o envio.");
  };

  const enviarApiWhatsApp = async () => {
    if (!storeId) return;
    setErro(null);
    setBusy("wa_api");
    try {
      const res = valorOuErroV3(await enviarOrcamentoWhatsAppIntegradoV3ComResultado(storeId, os.id));
      if (!res.ok) {
        if (res.codigo === "resultado_indeterminado") {
          setEnvioIndeterminado(res.error);
          setErro(null);
          setAcaoManualFeita(null);
          notificar("Resultado indeterminado na Meta — confira o WhatsApp antes de reenviar.");
          return;
        }
        setErro(res.error);
        return;
      }
      setAcaoManualFeita(null);
      setEnvioIndeterminado(null);
      if (res.estado === "enviado_registro_pendente") {
        setEnvioPendenteConfirmacao({ wamid: res.wamid, mensagem: res.mensagem });
        notificar("Enviado na Meta, mas pendente sincronizar status — não reenvie.");
        return;
      }
      setEnvioPendenteConfirmacao(null);
      notificar(
        res.reconciliado
          ? "Envio anterior confirmado e status sincronizado sem reenviar!"
          : res.avisoRegistro
            ? "Envio confirmado pelo WhatsApp API (aviso: registro local parcial)."
            : res.reenvio
              ? "Reenvio confirmado pelo WhatsApp API!"
              : "Envio confirmado pelo WhatsApp API!",
      );
      onUpdated(res.os);
    } catch (e) {
      setErro(mensagemErroCadastro(e, "Não foi possível enviar pelo WhatsApp."));
    } finally {
      setBusy(null);
    }
  };

  const confirmarEnvioManual = async (canal: CanalEnvioOrcamentoV3) => {
    if (!storeId) return;
    setErro(null);
    setBusy("confirmar_envio");
    try {
      const res = valorOuErroV3(await confirmarEnvioManualOrcamentoV3ComResultado(storeId, os.id, canal));
      setAcaoManualFeita(null);
      setEnvioPendenteConfirmacao(null);
      setEnvioIndeterminado(null);
      notificar(res.reenvio ? "Novo envio manual registrado." : "Envio manual confirmado!");
      onUpdated(res.os);
    } catch (e) {
      setErro(mensagemErroCadastro(e, "Não foi possível confirmar o envio."));
    } finally {
      setBusy(null);
    }
  };

  const selecionarOpcao = async (grupoId: string, itemId: string) => {
    if (!storeId || !editavel) return;
    setErro(null);
    setBusy(`sel_${itemId}`);
    try {
      const res = valorOuErroV3(await selecionarVarianteOrcamentoV3ComResultado(storeId, os.id, grupoId, itemId));
      notificar("Opção escolhida registrada.");
      onUpdated(res.os);
    } catch (e) {
      setErro(mensagemErroCadastro(e, "Não foi possível selecionar a opção."));
    } finally {
      setBusy(null);
    }
  };

  const aprovar = async () => {
    if (!storeId) return;
    setErro(null);
    setBusy("aprovar");
    try {
      const res = valorOuErroV3(await aprovarOrcamentoComercialV3ComResultado(storeId, os.id));
      notificar("Orçamento aprovado! Quando o aparelho chegar, clique em Converter em OS.");
      onUpdated(res.os);
    } catch (e) {
      setErro(mensagemErroCadastro(e, "Não foi possível aprovar o orçamento."));
    } finally {
      setBusy(null);
    }
  };

  const recusar = async () => {
    if (!storeId) return;
    setErro(null);
    setBusy("recusar");
    try {
      const res = valorOuErroV3(await recusarOrcamentoComercialV3ComResultado(storeId, os.id, {
        motivo: motivoRecusa,
        observacao: obsRecusa.trim() || undefined,
      }));
      setRecusaOpen(false);
      setObsRecusa("");
      notificar("Recusa registrada.");
      onUpdated(res.os);
    } catch (e) {
      setErro(mensagemErroCadastro(e, "Não foi possível registrar a recusa."));
    } finally {
      setBusy(null);
    }
  };

  const aparelho = [os.equipamento?.marca, os.equipamento?.modelo].filter(Boolean).join(" ") || "Aparelho";

  return (
    <div className="fixed inset-0 z-[65] flex justify-end">
      <button type="button" aria-label="Fechar painel" tabIndex={-1} className="absolute inset-0 bg-foreground/35 backdrop-blur-[1px]" onClick={() => !busy && onClose()} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Orçamento ${os.codigo}`}
        className={`${styles.popIn} relative flex h-full w-full max-w-[560px] flex-col border-l border-border bg-card shadow-2xl`}
      >
        {/* ── Cabeçalho ─────────────────────────────────────────────────── */}
        <header className="flex-none border-b border-border px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-base font-bold tabular-nums text-foreground">{os.codigo}</span>
                <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10.5px] font-semibold text-foreground">
                  {preOsAtivo ? "Pré-OS" : "OS"}
                </span>
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[10.5px] font-semibold",
                    statusMeta.tone === "success" && "border-success/35 bg-success/15 text-success",
                    statusMeta.tone === "info" && "border-primary/30 bg-primary/10 text-primary",
                    statusMeta.tone === "warning" && "border-warning/35 bg-warning/15 text-warning",
                    statusMeta.tone === "danger" && "border-destructive/30 bg-destructive/15 text-destructive",
                    statusMeta.tone === "neutral" && "border-border bg-muted text-muted-foreground",
                  )}
                >
                  {statusMeta.label}
                </span>
                {vencimento.situacao !== "sem_validade" ? (
                  <span className={cn("rounded-full border px-2 py-0.5 text-[10.5px] font-medium", VENC_BADGE[vencimento.situacao])}>
                    {vencimento.label}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 truncate text-sm font-semibold text-foreground">{os.cliente?.nome || "Cliente"}</p>
              <p className="text-xs text-muted-foreground">
                {aparelho}
                {telefone ? ` · ${telefone}` : " · Sem telefone"}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar detalhes do orçamento"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          {/* Abas internas */}
          <div className="mt-3 flex gap-1 rounded-lg bg-muted p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setAba("proposta")}
              className={cn(
                "flex-1 rounded-md py-1.5 transition-colors",
                aba === "proposta" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5" aria-hidden /> Proposta & Envio
              </span>
            </button>
            <button
              type="button"
              onClick={() => setAba("historico")}
              className={cn(
                "flex-1 rounded-md py-1.5 transition-colors",
                aba === "historico" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <History className="h-3.5 w-3.5" aria-hidden /> Histórico ({versoes.length})
              </span>
            </button>
          </div>
        </header>

        {/* ── Conteúdo ──────────────────────────────────────────────────── */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {erro ? (
            <div role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{erro}</span>
            </div>
          ) : null}

          {!orc ? (
            <div className="rounded-xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
              Esta OS ainda não possui orçamento materializado. Abra a ficha da OS para gerar ou editar os valores.
              <div className="mt-3">
                <ButtonV3 variant="outline" onClick={() => onAbrirOS(os.id)}>
                  Abrir ficha da OS
                </ButtonV3>
              </div>
            </div>
          ) : aba === "proposta" ? (
            <div className="space-y-4">
              {/* CTA de Conversão separada quando pré-OS aprovada */}
              {podeConverter ? (
                <div className="rounded-xl border border-success/40 bg-success/10 p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="flex items-center gap-1.5 text-xs font-bold text-success">
                        <CheckCircle2 className="h-4 w-4" aria-hidden />
                        Orçamento aprovado pelo cliente!
                      </p>
                      <p className="mt-0.5 text-xs text-foreground/85">
                        A aprovação já está registrada independente do recebimento físico. Quando o aparelho chegar, converta em OS sem duplicar registros.
                      </p>
                    </div>
                  </div>
                  <div className="mt-2.5">
                    <ButtonV3 variant="primary" onClick={() => onConverter(os)} className="w-full sm:w-auto">
                      <ArrowRightLeft className="h-4 w-4" aria-hidden />
                      Converter em OS
                    </ButtonV3>
                  </div>
                </div>
              ) : null}

              {/* Itens complementares */}
              {(servicosFixos.length > 0 || pecasFixas.length > 0) ? (
                <section className="rounded-xl border border-border bg-background/50 p-3.5">
                  <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    {grupos.length > 0 ? "Itens incluídos em qualquer opção" : "Serviços e peças"}
                  </h3>
                  <div className="divide-y divide-border/60">
                    {servicosFixos.map((s) => (
                      <div key={s.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground">
                            {s.descricao}
                            {linhaKind(s) === "brinde" ? (
                              <span className="ml-1.5 rounded bg-success/15 px-1.5 py-0.5 text-[10px] font-semibold text-success">Brinde</span>
                            ) : null}
                          </p>
                          {(s.garantiaDiasV3 || s.prazoTextoV3) ? (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {[s.garantiaDiasV3 ? `Garantia ${s.garantiaDiasV3}d` : null, s.prazoTextoV3 ? `Prazo: ${s.prazoTextoV3}` : null].filter(Boolean).join(" · ")}
                            </p>
                          ) : null}
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums text-foreground">
                          {linhaKind(s) === "brinde" ? "Grátis" : formatBRL(s.valor - (s.desconto ?? 0))}
                        </span>
                      </div>
                    ))}
                    {pecasFixas.map((p) => (
                      <div key={p.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                        <span className="font-medium text-foreground">
                          {p.quantidade}× {p.nome}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums text-foreground">
                          {linhaKind(p) === "brinde" ? "Grátis" : formatBRL(p.quantidade * p.valorUnitario - (p.desconto ?? 0))}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Grupos de alternativas (escolha 1) */}
              {grupos.map((g) => {
                const membros = ((orc.servicos ?? []) as ServicoV3[]).filter((s) => (s.grupoId ?? "").trim() === g.id);
                return (
                  <section key={g.id} className="rounded-xl border border-primary/25 bg-primary/[0.03] p-3.5">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-foreground">{g.rotulo}</h3>
                      <span className="text-[10.5px] font-medium text-muted-foreground">Escolha 1 opção (não somam)</span>
                    </div>
                    <div className="space-y-2">
                      {membros.map((m) => {
                        const sel = m.selecionadaV3 === true;
                        return (
                          <div
                            key={m.id}
                            className={cn(
                              "flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs transition-colors",
                              sel ? "border-primary bg-primary/10" : "border-border bg-card",
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-foreground">{m.varianteV3?.rotulo || m.descricao}</span>
                                {m.varianteV3?.badge ? (
                                  <span className="rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                                    {m.varianteV3.badge}
                                  </span>
                                ) : null}
                                {sel ? (
                                  <span className="rounded-full bg-success/15 px-1.5 py-0.5 text-[10px] font-bold text-success">Escolhida</span>
                                ) : null}
                              </div>
                              {m.varianteV3?.descricaoCurta ? (
                                <p className="mt-0.5 text-[11px] text-muted-foreground">{m.varianteV3.descricaoCurta}</p>
                              ) : null}
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                {[
                                  m.varianteV3?.garantiaDias ? `Garantia ${m.varianteV3.garantiaDias}d` : null,
                                  m.varianteV3?.prazoTexto ? `Prazo: ${m.varianteV3.prazoTexto}` : null,
                                ].filter(Boolean).join(" · ")}
                              </p>
                              {podeVerCustos ? (
                                <p className="mt-0.5 text-[10.5px] tabular-nums">
                                  {typeof m.custoV3 === "number" && m.custoV3 > 0 ? (
                                    <span className={m.valor - m.custoV3 >= 0 ? "font-medium text-success" : "font-medium text-destructive"}>
                                      Interno: custo {formatBRL(m.custoV3)} · lucro bruto est. {formatBRL(m.valor - m.custoV3)}
                                    </span>
                                  ) : (
                                    <span className="text-warning">Interno: custo não preenchido</span>
                                  )}
                                </p>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold tabular-nums text-foreground">{formatBRL(m.valor)}</span>
                              {editavel ? (
                                <button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() => void selecionarOpcao(g.id, m.id)}
                                  className={cn(
                                    "rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors",
                                    sel
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-border bg-background text-foreground hover:border-primary",
                                  )}
                                >
                                  {sel ? "Selecionada" : "Escolher"}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}

              {/* Resumo de totais */}
              <section className="rounded-xl border border-border bg-card p-3.5">
                {totais.desconto > 0 ? (
                  <div className="mb-1 flex justify-between text-xs text-muted-foreground">
                    <span>Desconto</span>
                    <span className="tabular-nums">− {formatBRL(totais.desconto)}</span>
                  </div>
                ) : null}
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-muted-foreground">
                    {totais.faixa ? "Investimento estimado" : "Total ao cliente"}
                  </span>
                  <span className="text-lg font-extrabold tabular-nums text-foreground">
                    {totais.faixa ? `${formatBRL(totais.faixa.min)} a ${formatBRL(totais.faixa.max)}` : formatBRL(totais.total)}
                  </span>
                </div>
                {podeVerCustos ? (
                  totais.faixa ? (
                    <p className="mt-1.5 border-t border-dashed border-border pt-1.5 text-[11px] text-muted-foreground">
                      Visão interna: lucro bruto estimado exibido por opção acima (definitivo após escolha do cliente).
                    </p>
                  ) : totais.custo > 0 ? (
                    <p className="mt-1.5 border-t border-dashed border-border pt-1.5 text-[11px] tabular-nums text-muted-foreground">
                      Visão interna: custo {formatBRL(totais.custo)} · lucro bruto est. {formatBRL(totais.lucro)}
                    </p>
                  ) : null
                ) : null}
              </section>

              {/* Bloco de Envio & Compartilhamento honesto */}
              <section className="space-y-2.5 rounded-xl border border-border bg-background/50 p-3.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Enviar e compartilhar
                </h3>

                {/* Alerta de envio confirmado na Meta com registro local pendente (bloqueia reenvio duplicado) */}
                {envioPendenteConfirmacao ? (
                  <div
                    role="alert"
                    className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
                  >
                    <p className="flex items-start gap-1.5 font-semibold">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                      <span>{envioPendenteConfirmacao.mensagem}</span>
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Protocolo Meta: {envioPendenteConfirmacao.wamid}
                    </p>
                    <ButtonV3
                      variant="primary"
                      className="w-full"
                      disabled={busy !== null}
                      onClick={() => void confirmarEnvioManual("whatsapp")}
                    >
                      {busy === "confirmar_envio" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Check className="h-3.5 w-3.5" aria-hidden />}
                      Sincronizar status no sistema (sem reenviar)
                    </ButtonV3>
                  </div>
                ) : null}

                {/* Alerta de resultado indeterminado na Meta (bloqueia reenvio automático até conferência) */}
                {envioIndeterminado && !envioPendenteConfirmacao ? (
                  <div
                    role="alert"
                    className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
                  >
                    <p className="flex items-start gap-1.5 font-semibold">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                      <span>{envioIndeterminado}</span>
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <ButtonV3
                        variant="primary"
                        className="h-7 px-2.5 text-xs"
                        disabled={busy !== null}
                        onClick={() => void confirmarEnvioManual("whatsapp")}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden /> Já chegou ao cliente — marcar como enviado
                      </ButtonV3>
                      <ButtonV3
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        disabled={busy !== null}
                        onClick={() => setEnvioIndeterminado(null)}
                      >
                        Conferi que não chegou — liberar envio
                      </ButtonV3>
                    </div>
                  </div>
                ) : null}

                {/* WhatsApp API oficial */}
                {editavel ? (
                  <div className="space-y-1.5">
                    <ButtonV3
                      variant="primary"
                      className="w-full"
                      disabled={busy !== null || !waStatus?.disponivel || !linkWa.valido || Boolean(envioPendenteConfirmacao) || Boolean(envioIndeterminado)}
                      onClick={() => void enviarApiWhatsApp()}
                    >
                      {busy === "wa_api" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                      {busy === "wa_api" ? "Enviando pela API…" : orc.status === "enviado" ? "Reenviar via WhatsApp (API oficial)" : "Enviar via WhatsApp (API oficial)"}
                    </ButtonV3>
                    {waStatus && !waStatus.disponivel ? (
                      <p className="text-[11px] text-muted-foreground">{waStatus.motivo}</p>
                    ) : null}
                  </div>
                ) : null}

                {/* Alternativas manuais honestas */}
                <div className="grid grid-cols-2 gap-2">
                  <ButtonV3
                    variant="outline"
                    disabled={!linkWa.valido || Boolean(envioPendenteConfirmacao) || Boolean(envioIndeterminado)}
                    onClick={abrirWaMe}
                    title={
                      envioPendenteConfirmacao || envioIndeterminado
                        ? "Bloqueado temporariamente para evitar envio duplicado"
                        : linkWa.valido
                          ? "Abre a conversa sem alterar o status automaticamente"
                          : linkWa.motivo
                    }
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden />
                    wa.me (manual)
                    <ExternalLink className="h-3 w-3 opacity-60" aria-hidden />
                  </ButtonV3>
                  <ButtonV3 variant="outline" disabled={!mensagem} onClick={() => void copiarMensagem()}>
                    <Copy className="h-4 w-4" aria-hidden />
                    Copiar texto
                  </ButtonV3>
                  {pdfUrl ? (
                    <a
                      href={pdfUrl}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden /> Baixar PDF
                    </a>
                  ) : null}
                  <ButtonV3 variant="outline" onClick={() => onImprimir(os)}>
                    <Printer className="h-4 w-4" aria-hidden />
                    Imprimir
                  </ButtonV3>
                </div>

                {/* Confirmação manual EXPLÍCITA */}
                {editavel && !envioPendenteConfirmacao && !envioIndeterminado && (acaoManualFeita || orc.status === "rascunho") ? (
                  <div className="rounded-lg border border-primary/25 bg-primary/5 p-2.5 text-xs">
                    <p className="font-medium text-foreground">
                      {acaoManualFeita === "wa_me"
                        ? "Abriu o WhatsApp (wa.me). Já apertou enviar por lá?"
                        : acaoManualFeita === "copia"
                          ? "Texto copiado. Já enviou para o cliente?"
                          : "Enviou manualmente ao cliente?"}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <ButtonV3
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        disabled={busy !== null}
                        onClick={() => void confirmarEnvioManual("whatsapp")}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden /> Confirmar envio (WhatsApp)
                      </ButtonV3>
                      <ButtonV3
                        variant="ghost"
                        className="h-7 px-2.5 text-xs"
                        disabled={busy !== null}
                        onClick={() => void confirmarEnvioManual("presencial")}
                      >
                        Entregue em mãos
                      </ButtonV3>
                    </div>
                  </div>
                ) : null}

                {/* Prévia expansível da mensagem */}
                {mensagem ? (
                  <div>
                    <button
                      type="button"
                      onClick={() => setPreviaAberta((p) => !p)}
                      className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      {previaAberta ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      Ver mensagem formatada
                    </button>
                    {previaAberta ? (
                      <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-3 font-sans text-xs leading-relaxed text-foreground">
                        {mensagem}
                      </pre>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {/* Decisão do cliente (independente de recebimento físico) */}
              {editavel ? (
                <section className="space-y-2.5 rounded-xl border border-border bg-card p-3.5">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Resposta do cliente
                  </h3>
                  {selecaoErro ? (
                    <p className="text-xs text-warning">{selecaoErro}</p>
                  ) : null}
                  {vencido ? (
                    <p className="text-xs text-destructive">
                      Este orçamento venceu ({vencimento.validoAteTexto}). Atualize a validade em “Corrigir datas” na ficha antes de aprovar.
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <ButtonV3
                      variant="primary"
                      disabled={busy !== null || Boolean(selecaoErro) || vencido}
                      onClick={() => void aprovar()}
                      className="flex-1"
                    >
                      {busy === "aprovar" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ThumbsUp className="h-4 w-4" aria-hidden />}
                      Registrar aprovação
                    </ButtonV3>
                    <ButtonV3
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() => setRecusaOpen((o) => !o)}
                    >
                      <ThumbsDown className="h-4 w-4" aria-hidden />
                      Recusou
                    </ButtonV3>
                  </div>

                  {recusaOpen ? (
                    <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
                      <select
                        value={motivoRecusa}
                        onChange={(e) => setMotivoRecusa(e.target.value as MotivoRecusaOrcamentoV3)}
                        className="w-full rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-foreground"
                      >
                        {(Object.keys(MOTIVO_RECUSA_LABEL_V3) as MotivoRecusaOrcamentoV3[]).map((m) => (
                          <option key={m} value={m}>
                            {MOTIVO_RECUSA_LABEL_V3[m]}
                          </option>
                        ))}
                      </select>
                      <input
                        value={obsRecusa}
                        onChange={(e) => setObsRecusa(e.target.value)}
                        placeholder="Observação opcional…"
                        className="w-full rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-foreground"
                      />
                      <div className="flex justify-end gap-2">
                        <ButtonV3 variant="ghost" className="h-7 px-2.5 text-xs" onClick={() => setRecusaOpen(false)}>
                          Cancelar
                        </ButtonV3>
                        <ButtonV3 variant="outline" className="h-7 px-2.5 text-xs text-destructive" disabled={busy !== null} onClick={() => void recusar()}>
                          Confirmar recusa
                        </ButtonV3>
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : (
            /* ── Aba Histórico & Versões ─────────────────────────────────── */
            <div className="space-y-4">
              <section className="space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Versões preservadas ({versoes.length})
                </h3>
                {versoes.length === 0 ? (
                  <p className="rounded-lg border border-border bg-muted/30 px-3 py-4 text-center text-xs text-muted-foreground">
                    Nenhuma revisão registrada ainda. Ao editar um orçamento, a versão anterior fica salva aqui.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {versoes.slice().reverse().map((v) => {
                      const aberto = versaoExpandida === v.versao;
                      const servs = (v.snapshot?.servicos ?? []) as ServicoV3[];
                      const pecs = (v.snapshot?.pecas ?? []) as PecaV3[];
                      return (
                        <div key={v.versao} className="rounded-xl border border-border bg-background/50">
                          <button
                            type="button"
                            onClick={() => setVersaoExpandida(aberto ? null : v.versao)}
                            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-bold text-foreground">v{v.versao}</span>
                              <span className="ml-2 text-muted-foreground">
                                {ORCAMENTO_STATUS_META_V3[v.status]?.label ?? v.status} · {v.registradoPor}
                              </span>
                              <p className="text-[11px] text-muted-foreground">{formatDataHora(v.registradoEm)}</p>
                            </div>
                            <span className="shrink-0 font-bold tabular-nums text-foreground">{formatBRL(v.total)}</span>
                          </button>
                          {aberto ? (
                            <div className="space-y-1 border-t border-border/60 px-3.5 py-2.5 text-[11.5px]">
                              {servs.map((s) => (
                                <div key={s.id} className="flex justify-between gap-2">
                                  <span className="truncate text-foreground">{s.descricao}</span>
                                  <span className="shrink-0 tabular-nums text-muted-foreground">{formatBRL(s.valor)}</span>
                                </div>
                              ))}
                              {pecs.map((p) => (
                                <div key={p.id} className="flex justify-between gap-2">
                                  <span className="truncate text-foreground">{p.quantidade}× {p.nome}</span>
                                  <span className="shrink-0 tabular-nums text-muted-foreground">{formatBRL(p.quantidade * p.valorUnitario)}</span>
                                </div>
                              ))}
                              {v.desconto > 0 ? (
                                <p className="text-muted-foreground">Desconto: {formatBRL(v.desconto)}</p>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Linha do tempo comercial
                </h3>
                {timelineOrc.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Sem eventos registrados.</p>
                ) : (
                  <div className="space-y-2 border-l-2 border-border pl-3">
                    {timelineOrc.map((ev) => (
                      <div key={ev.id} className="text-xs">
                        <p className="font-medium text-foreground">{ev.conteudo}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {ev.autor} · {formatDataHora(ev.criadoEm)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        {/* ── Rodapé de ações secundárias ───────────────────────────────── */}
        <footer className="flex flex-none flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-5 py-3">
          <div className="flex flex-wrap gap-1.5">
            {editavel ? (
              <ButtonV3 variant="outline" className="h-8 px-2.5 text-xs" onClick={() => onEditar(os)}>
                <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar
              </ButtonV3>
            ) : null}
            {orc ? (
              <ButtonV3 variant="outline" className="h-8 px-2.5 text-xs" onClick={() => onDuplicar(os)}>
                <Copy className="h-3.5 w-3.5" aria-hidden /> Duplicar
              </ButtonV3>
            ) : null}
          </div>
          <ButtonV3 variant="ghost" className="h-8 px-2.5 text-xs" onClick={() => onAbrirOS(os.id)}>
            Abrir ficha completa da OS
          </ButtonV3>
        </footer>
      </aside>
    </div>
  );
}
