"use client";

// ============================================================================
// Operações V3 — Conversão explícita de Orçamento (pré-OS) aprovado em OS
// ----------------------------------------------------------------------------
// Reusa `converterOrcamentoEmOSV3` (promove o MESMO registro, sem duplicar).
// Exige data real de entrada física do aparelho e envia `previsaoEsperada`
// (CAS obrigatório do contrato).
// ============================================================================

import { useState } from "react";
import { ArrowRightLeft, Loader2, X } from "lucide-react";
import type { OrdemServico } from "@/types/os";
import { converterOrcamentoEmOSV3ComResultado } from "@/lib/operacoes-v3/acoes-tela-resultado-actions";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import {
  campoAgoraV3,
  campoVazioV3,
  esperadoCampoDataV3,
  hojeNaLojaV3,
  lerDatasOSV3,
  montarDataOperacionalV3,
  type CampoDataOperacionalV3,
} from "@/lib/operacoes-v3/datas-operacionais-model";
import { LOCAL_FISICO_V3, PRIORIDADE_V3 } from "@/lib/operacoes-v3/nova-os-model";
import { orcamentoRealV3 } from "@/lib/operacoes-v3/orcamento-model";
import { DataOperacionalCampoV3 } from "./DataOperacionalCampoV3";
import { ButtonV3 } from "./UiV3";
import { formatBRL } from "../lib/format";
import { valorOuErroV3 } from "../lib/resultado";
import { orcamentoTotal } from "../lib/os-derive";
import styles from "../operacoes-v3-skin.module.css";

interface Props {
  open: boolean;
  os: OrdemServico | null;
  storeId: string | null;
  operadorPadrao?: string;
  onClose: () => void;
  onConverted: (osId: string, jaConvertido: boolean) => void;
}

export function ConverterOrcamentoModalV3({ open, os, storeId, operadorPadrao = "", onClose, onConverted }: Props) {
  if (!open || !os) return null;
  return (
    <ConverterConteudo
      key={`${storeId}:${os.id}`}
      os={os}
      storeId={storeId}
      operadorPadrao={operadorPadrao}
      onClose={onClose}
      onConverted={onConverted}
    />
  );
}

function ConverterConteudo({ os, storeId, operadorPadrao, onClose, onConverted }: Omit<Props, "open" | "os"> & { os: OrdemServico }) {
  const datas = lerDatasOSV3(os);
  const temEntrada = Boolean(datas.entrada);
  const orc = orcamentoRealV3(os);
  const escolhida = [...(orc?.servicos ?? []), ...(orc?.pecas ?? [])].find((l) => l.selecionadaV3 === true);

  const [entradaCampo, setEntradaCampo] = useState<CampoDataOperacionalV3>(() => campoAgoraV3());
  const [previsaoCampo, setPrevisaoCampo] = useState<CampoDataOperacionalV3>(() =>
    datas.previsao
      ? { dia: datas.previsao.dia, hora: datas.previsao.precisao === "data_hora" ? datas.previsao.iso.slice(11, 16) : "", horaAutomatica: false }
      : campoVazioV3(),
  );
  const [prioridade, setPrioridade] = useState<string>("media");
  const [localFisico, setLocalFisico] = useState<string>("balcao");
  const [recebidoPor, setRecebidoPor] = useState<string>(operadorPadrao ?? "");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const confirmar = async () => {
    const sid = (storeId ?? "").trim();
    if (!sid) {
      setErro("Selecione uma unidade ativa.");
      return;
    }
    setErro(null);

    let dataEntradaPayload: { iso: string; meta: { precisao: "dia" | "data_hora"; dia: string } } | undefined;
    if (!temEntrada) {
      const rEntrada = montarDataOperacionalV3(entradaCampo);
      if (!rEntrada.ok) {
        setErro(rEntrada.mensagem);
        return;
      }
      dataEntradaPayload = rEntrada.valor;
    }

    let previsaoPayload: { iso: string; meta: { precisao: "dia" | "data_hora"; dia: string } } | undefined;
    if (previsaoCampo.dia) {
      const rPrev = montarDataOperacionalV3(previsaoCampo);
      if (!rPrev.ok) {
        setErro(rPrev.mensagem);
        return;
      }
      previsaoPayload = rPrev.valor;
    }

    const previsaoEsperada = datas.previsao
      ? esperadoCampoDataV3(datas.previsao.iso, datas.previsao.precisao)
      : "";

    setBusy(true);
    try {
      const res = valorOuErroV3(await converterOrcamentoEmOSV3ComResultado(sid, os.id, {
        prioridade,
        localFisico,
        recebidoPor: recebidoPor.trim() || undefined,
        ...(dataEntradaPayload ? { dataEntrada: dataEntradaPayload } : {}),
        ...(previsaoPayload ? { previsaoEntrega: previsaoPayload.iso, previsaoEntregaMeta: previsaoPayload.meta } : {}),
        previsaoEsperada,
      }));
      onConverted(res.osId, res.jaConvertido);
    } catch (e) {
      setErro(mensagemErroCadastro(e, "Não foi possível converter o orçamento em O.S."));
    } finally {
      setBusy(false);
    }
  };

  const aparelho = [os.equipamento?.marca, os.equipamento?.modelo].filter(Boolean).join(" ") || "Aparelho";

  return (
    <div className="fixed inset-0 z-[75] flex items-end justify-center sm:items-center sm:p-4">
      <button type="button" aria-label="Fechar" tabIndex={-1} className="absolute inset-0 bg-foreground/45 backdrop-blur-sm" onClick={() => !busy && onClose()} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="converter-orc-titulo"
        className={`${styles.popIn} relative flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl sm:rounded-2xl`}
      >
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 id="converter-orc-titulo" className="flex items-center gap-2 text-base font-bold text-foreground">
              <ArrowRightLeft className="h-4 w-4 text-primary" aria-hidden />
              Converter em Ordem de Serviço
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Promove o mesmo registro <strong>{os.codigo}</strong> sem duplicar. Em seguida você abre a Entrada da OS para IMEI, senha, fotos e assinatura.
            </p>
          </div>
          <button
            type="button"
            onClick={() => !busy && onClose()}
            disabled={busy}
            aria-label="Fechar"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{os.cliente?.nome || "Cliente"}</span>
              <span className="font-bold tabular-nums text-primary">{formatBRL(orcamentoTotal(os))}</span>
            </div>
            <p className="mt-0.5 text-muted-foreground">{aparelho}</p>
            {escolhida?.varianteV3?.rotulo ? (
              <p className="mt-1 font-medium text-foreground">Opção aprovada: {escolhida.varianteV3.rotulo}</p>
            ) : null}
          </div>

          {erro ? (
            <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {erro}
            </div>
          ) : null}

          {!temEntrada ? (
            <DataOperacionalCampoV3
              id="conv-orc-entrada"
              rotulo="Data de entrada física do aparelho"
              valor={entradaCampo}
              onChange={setEntradaCampo}
              obrigatorio
              maxDia={hojeNaLojaV3()}
            />
          ) : (
            <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              Este registro já possui entrada física registrada — ela será preservada na conversão.
            </p>
          )}

          <DataOperacionalCampoV3
            id="conv-orc-previsao"
            rotulo="Previsão de entrega (opcional)"
            valor={previsaoCampo}
            onChange={setPrevisaoCampo}
            minDia={temEntrada ? datas.entrada?.dia : entradaCampo.dia || undefined}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="conv-orc-prio" className="mb-1 block text-xs font-medium text-muted-foreground">
                Prioridade
              </label>
              <select
                id="conv-orc-prio"
                value={prioridade}
                onChange={(e) => setPrioridade(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {PRIORIDADE_V3.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="conv-orc-local" className="mb-1 block text-xs font-medium text-muted-foreground">
                Localização inicial
              </label>
              <select
                id="conv-orc-local"
                value={localFisico}
                onChange={(e) => setLocalFisico(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {LOCAL_FISICO_V3.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="conv-orc-recebido" className="mb-1 block text-xs font-medium text-muted-foreground">
              Recebido por
            </label>
            <input
              id="conv-orc-recebido"
              value={recebidoPor}
              onChange={(e) => setRecebidoPor(e.target.value)}
              placeholder={operadorPadrao || "Nome do atendente"}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-muted/20 px-5 py-3">
          <ButtonV3 variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </ButtonV3>
          <ButtonV3 variant="primary" onClick={() => void confirmar()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ArrowRightLeft className="h-4 w-4" aria-hidden />}
            {busy ? "Convertendo…" : "Confirmar conversão em OS"}
          </ButtonV3>
        </footer>
      </div>
    </div>
  );
}
