"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, Check, CheckCircle2, Copy, FileText, Loader2, MessageCircle, Plus } from "lucide-react";
import { useLojaAtiva } from "@/lib/loja-ativa";
import { aprovarOrcamentoComercialV3ComResultado, confirmarEnvioManualOrcamentoV3ComResultado, recusarOrcamentoComercialV3ComResultado } from "@/lib/operacoes-v3/acoes-tela-resultado-actions";
import { mensagemDaOS } from "@/lib/operacoes-v3/atendimento-falado/rascunho";
import { limparNomeLojaClienteV3 } from "@/lib/operacoes-v3/orcamento-direto-model";
import { montarMensagemOrcamentoDiretoV3 } from "@/lib/operacoes-v3/orcamento-mensagem-v3";
import { MOTIVO_RECUSA_LABEL_V3, type MotivoRecusaOrcamentoV3 } from "@/lib/operacoes-v3/orcamento-model";
import { montarOrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";
import { montarLinkWaV4 } from "@/lib/operacoes-v4/orcamento-mensagem";
import { cn } from "@/lib/utils";
import { valorOuErroV3 } from "../../lib/resultado";
import { ButtonV3 } from "../UiV3";
import styles from "./falado.module.css";
import { Aviso, Chip, Erro, explicar, type AtendimentoGravado } from "./pecas";

interface Props {
  storeId: string;
  gravado: AtendimentoGravado;
  onOutro: () => void;
  onAbrirOrcamento: (osId: string) => void;
  onAbrirOS: (osId: string) => void;
  onAtualizado: () => void;
}

type Situacao = "salvo" | "enviado" | "aprovado" | "recusado";

export function AtendimentoSalvo({ storeId, gravado, onOutro, onAbrirOrcamento, onAbrirOS, onAtualizado }: Props) {
  const { empresaDocumentos } = useLojaAtiva();
  const { os, destino, rascunho, fotosPerdidas } = gravado;
  const ehOrcamento = destino === "orcamento";
  const [situacao, setSituacao] = useState<Situacao>("salvo");
  const [abriuZap, setAbriuZap] = useState(false);
  const [copiou, setCopiou] = useState(false);
  const [motivos, setMotivos] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const resposta = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (motivos) resposta.current?.scrollIntoView({ block: "nearest" });
  }, [motivos]);

  const mensagem = useMemo(() => {
    const loja = limparNomeLojaClienteV3(empresaDocumentos?.nomeFantasia);
    if (!ehOrcamento) return mensagemDaOS(rascunho, loja, os.codigo || "aberta");
    const view = montarOrcamentoClienteViewV4(os, { nomeFantasia: loja, razaoSocial: empresaDocumentos?.razaoSocial, cnpj: empresaDocumentos?.cnpj, contato: empresaDocumentos?.contato });
    // Sem defeito dito, a ficha repete o serviço ali; para o cliente isso sairia duas vezes.
    return view ? montarMensagemOrcamentoDiretoV3(rascunho.defeito.trim() ? view : { ...view, defeitoRelatado: "" }) : "";
  }, [os, ehOrcamento, rascunho, empresaDocumentos]);
  const link = montarLinkWaV4(rascunho.telefone || os.cliente?.whatsapp || os.cliente?.telefone, mensagem);
  // Com mais de uma opção de preço, aprovar precisa dizer qual: isso já existe na tela do orçamento.
  const temOpcoes = rascunho.servicos.some((s) => s.opcoes.length > 1);

  const fazer = async (acao: () => Promise<unknown>, depois: Situacao) => {
    if (ocupado) return;
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      setSituacao(depois);
      setMotivos(false);
      onAtualizado();
    } catch (e) {
      setErro(explicar(e, "Não foi possível registrar agora. Confira a internet e tente de novo."));
    } finally {
      setOcupado(false);
    }
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(mensagem);
      setCopiou(true);
      window.setTimeout(() => setCopiou(false), 2500);
    } catch {
      setErro("O aparelho não deixou copiar. Segure o dedo no texto e copie.");
    }
  };

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-5">
        <div className="flex min-w-0 items-start gap-3">
          {situacao === "recusado" ? <Archive className="h-9 w-9 flex-none text-[var(--ops-v3-subtle)]" aria-hidden /> : <CheckCircle2 className="h-9 w-9 flex-none text-[var(--ops-v3-success)]" aria-hidden />}
          <div className="min-w-0">
            <p className="text-lg font-bold leading-tight text-[var(--ops-v3-ink)]">{situacao === "aprovado" ? "Cliente aprovou" : situacao === "recusado" ? "Cliente não quis" : "A mensagem já está pronta"}</p>
            <p className="mt-0.5 text-sm text-[var(--ops-v3-muted)]">{[os.codigo, rascunho.nome.trim(), `${rascunho.marca} ${rascunho.modelo}`.trim()].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
        {fotosPerdidas ? <Aviso>{fotosPerdidas === 1 ? "Uma foto não entrou." : `${fotosPerdidas} fotos não entraram.`} O atendimento está salvo; coloque de novo pela O.S.</Aviso> : null}

        {situacao === "salvo" || situacao === "enviado" ? (
          <>
            <div className="min-w-0 flex-none whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm border border-[var(--ops-v3-success-bd)] bg-[var(--ops-v3-success-bg)] px-4 py-3 text-sm leading-relaxed text-[var(--ops-v3-ink)]">
              {mensagem.split(/\*([^*\n]+)\*/).map((t, i) => (i % 2 ? <strong key={i}>{t}</strong> : t))}
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <ButtonV3 variant="primary" className="h-12 w-full text-base" disabled={!link.valido} onClick={() => { if (link.valido) { window.open(link.url, "_blank", "noopener,noreferrer"); setAbriuZap(true); } }}>
                <MessageCircle className="h-5 w-5" aria-hidden />Abrir no WhatsApp
              </ButtonV3>
              {link.valido ? null : <p className="text-[13px] text-[var(--ops-v3-muted)]">{link.motivo} Você pode copiar a mensagem.</p>}
              <ButtonV3 className="h-12 w-full text-[15px]" onClick={() => void copiar()}>
                {copiou ? <Check className="h-[18px] w-[18px]" aria-hidden /> : <Copy className="h-[18px] w-[18px]" aria-hidden />}{copiou ? "Copiada" : "Copiar mensagem"}
              </ButtonV3>
            </div>
            {ehOrcamento && abriuZap && situacao === "salvo" ? (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--ops-v3-muted-bg)] px-3.5 py-2.5">
                <p className="min-w-0 text-sm font-medium">Mandou a mensagem?</p>
                <ButtonV3 className="v3-mtap" disabled={ocupado} onClick={() => void fazer(async () => valorOuErroV3(await confirmarEnvioManualOrcamentoV3ComResultado(storeId, os.id, "whatsapp")), "enviado")}>
                  {ocupado ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}Mandei
                </ButtonV3>
              </div>
            ) : null}
            {situacao === "enviado" ? <p className="text-sm font-medium text-[var(--ops-v3-success-fg)]">Anotado como enviado.</p> : null}
          </>
        ) : null}

        {ehOrcamento && (situacao === "salvo" || situacao === "enviado") ? (
          <div ref={resposta} className="flex min-w-0 flex-col gap-2 border-t border-[var(--ops-v3-line)] pt-4">
            <p className="text-sm font-medium text-[var(--ops-v3-body)]">Quando o cliente responder</p>
            {motivos ? (
              <div className="flex min-w-0 flex-col gap-2">
                <p className="text-[13px] text-[var(--ops-v3-muted)]">Por que não quis?</p>
                <div className="flex min-w-0 flex-wrap gap-2">
                  {(Object.keys(MOTIVO_RECUSA_LABEL_V3) as MotivoRecusaOrcamentoV3[]).map((m) => (
                    <Chip key={m} onClick={() => void fazer(async () => valorOuErroV3(await recusarOrcamentoComercialV3ComResultado(storeId, os.id, { motivo: m })), "recusado")}>{MOTIVO_RECUSA_LABEL_V3[m]}</Chip>
                  ))}
                </div>
                <ButtonV3 variant="ghost" className="v3-mtap self-start" onClick={() => setMotivos(false)}>Voltar</ButtonV3>
              </div>
            ) : (
              <div className="grid min-w-0 grid-cols-2 gap-2">
                <ButtonV3 className="h-12 min-w-0 text-[15px]" disabled={ocupado} onClick={() => (temOpcoes ? onAbrirOrcamento(os.id) : void fazer(async () => valorOuErroV3(await aprovarOrcamentoComercialV3ComResultado(storeId, os.id)), "aprovado"))}>Aprovou</ButtonV3>
                <ButtonV3 className="h-12 min-w-0 text-[15px]" disabled={ocupado} onClick={() => setMotivos(true)}>Não quis</ButtonV3>
              </div>
            )}
            <p className="text-[13px] leading-snug text-[var(--ops-v3-muted)]">Se ele responder mais tarde, o orçamento está na aba Orçamentos.</p>
          </div>
        ) : null}
        {situacao === "aprovado" ? <p className="text-sm leading-relaxed text-[var(--ops-v3-body)]">Quando o aparelho estiver na loja, transforme o orçamento em O.S. O cliente, o serviço e o valor já vão junto.</p> : null}
        {situacao === "recusado" ? <p className="text-sm leading-relaxed text-[var(--ops-v3-body)]">O motivo ficou anotado. O orçamento continua guardado, caso ele mude de ideia.</p> : null}
        {erro ? <Erro texto={erro} /> : null}
      </div>
      <footer className={cn(styles.rodape, "grid flex-none grid-cols-2 gap-2 border-t border-[var(--ops-v3-line)] px-4 pt-3")}>
        <ButtonV3 className="h-12 min-w-0 text-[15px]" onClick={onOutro}><Plus className="h-[18px] w-[18px]" aria-hidden />Novo</ButtonV3>
        <ButtonV3 variant={situacao === "aprovado" ? "primary" : "outline"} className="h-12 min-w-0 text-[15px]" onClick={() => (ehOrcamento ? onAbrirOrcamento(os.id) : onAbrirOS(os.id))}>
          <FileText className="h-[18px] w-[18px]" aria-hidden />{situacao === "aprovado" ? "Abrir O.S." : ehOrcamento ? "Ver orçamento" : "Ver O.S."}
        </ButtonV3>
      </footer>
    </>
  );
}
