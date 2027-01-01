"use client";

// ============================================================================
// Operações V3 — Fase 3A · Retornos & retrabalho (histórico real)
// ----------------------------------------------------------------------------
// Agrega os retornos de todas as OS da unidade (por OS e por cliente), com
// motivo, datas e status. KPIs: total, abertos e taxa de retorno.
// ============================================================================

import { useMemo, useState } from "react";
import { Check, Loader2, RotateCcw } from "lucide-react";
import type { OrdemServico } from "@/types/os";
import { SectionShellV3 } from "../components/SectionShellV3";
import { PosVendaSubNavV3 } from "../components/PosVendaSubNavV3";
import { MetricCardV3 } from "../components/MetricCardV3";
import { EmptyStateV3 } from "../components/EmptyStateV3";
import { LoadingBlockV3, NoStoreBlockV3 } from "../components/ScreenStateV3";
import { ButtonV3 } from "../components/UiV3";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { SCREEN_COPY } from "../data/screen-copy";
import { formatDataHora } from "../lib/format";
import { valorOuErroV3 } from "../lib/resultado";
import { classificarRetornoV3ComResultado } from "@/lib/operacoes-v3/acoes-tela-resultado-actions";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import {
  kpisPosVendaV3,
  lerRetornosV3,
  RETORNO_CLASSIFICACAO_META_V3,
  RETORNO_STATUS_META_V3,
  type RetornoClassificacaoV3,
  type RetornoV3,
} from "@/lib/operacoes-v3/pos-venda-model";

type LinhaRetorno = { retorno: RetornoV3; os: OrdemServico };

export function RetornosV3() {
  const { ordens, loading, primeiraCarga, storeId, openOS, reload, notificar } = useOperacoesV3();
  const [editId, setEditId] = useState<string | null>(null);
  const [clsSel, setClsSel] = useState<RetornoClassificacaoV3>("aguardando_analise");
  const [justificativa, setJustificativa] = useState("");
  const [salvando, setSalvando] = useState(false);

  const salvarClassificacao = async (osId: string, retornoId: string) => {
    if (!storeId || salvando) return;
    setSalvando(true);
    try {
      valorOuErroV3(
        await classificarRetornoV3ComResultado(storeId, osId, retornoId, {
          classificacao: clsSel,
          justificativa,
        }),
      );
      setEditId(null);
      setJustificativa("");
      reload();
      notificar("Classificação técnica do retorno atualizada.");
    } catch (e) {
      notificar(mensagemErroCadastro(e, "Não foi possível classificar o retorno."));
    } finally {
      setSalvando(false);
    }
  };

  const { linhas, kpis } = useMemo(() => {
    const acc: LinhaRetorno[] = [];
    for (const os of ordens) {
      for (const retorno of lerRetornosV3(os)) acc.push({ retorno, os });
    }
    acc.sort((a, b) => Date.parse(b.retorno.criadoEm || "") - Date.parse(a.retorno.criadoEm || ""));
    return { linhas: acc, kpis: kpisPosVendaV3(ordens) };
  }, [ordens]);

  if (!storeId) {
    return (
      <SectionShellV3 titulo={SCREEN_COPY.retornos.titulo} subtitulo={SCREEN_COPY.retornos.subtitulo}>
        <NoStoreBlockV3 />
      </SectionShellV3>
    );
  }

  return (
    <SectionShellV3 titulo={SCREEN_COPY.retornos.titulo} subtitulo={SCREEN_COPY.retornos.subtitulo}>
      <PosVendaSubNavV3 active="retornos" />
      {primeiraCarga && loading ? (
        <LoadingBlockV3 />
      ) : linhas.length === 0 ? (
        <EmptyStateV3
          icon={<RotateCcw className="h-8 w-8" />}
          titulo="Nenhum retorno registrado"
          descricao="Quando um aparelho voltar em garantia, abra o retorno no prontuário da OS — o histórico e a taxa de retorno aparecem aqui."
        />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MetricCardV3 label="Total de retornos" value={kpis.totalRetornos} tone="neutral" icon={<RotateCcw className="h-4 w-4" />} />
            <MetricCardV3 label="Em aberto" value={kpis.retornosAbertos} tone="warning" />
            <MetricCardV3 label="OS com retorno" value={kpis.osComRetorno} tone="info" />
            <MetricCardV3 label="Taxa de retorno" value={`${kpis.taxaRetorno}%`} hint="OS com retorno ÷ OS entregues" tone="neutral" />
          </div>

          <ul className="space-y-2">
            {linhas.map(({ retorno, os }) => {
              const m = RETORNO_STATUS_META_V3[retorno.status];
              const cls = RETORNO_CLASSIFICACAO_META_V3[retorno.classificacao ?? "aguardando_analise"];
              const editando = editId === retorno.id;
              return (
                <li key={retorno.id} className="rounded-xl border border-border bg-card p-3 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openOS(os.id)}
                      className="min-w-0 flex-1 text-left hover:underline"
                    >
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {os.codigo} · {os.cliente?.nome ?? "Cliente"}
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-foreground">{retorno.motivo}</span>
                    </button>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                        {cls.label}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          m.tone === "warning" ? "border-warning/30 bg-warning/10 text-warning" : "border-success/30 bg-success/10 text-success"
                        }`}
                      >
                        {m.label}
                      </span>
                      <ButtonV3
                        variant="outline"
                        onClick={() => {
                          if (editando) {
                            setEditId(null);
                          } else {
                            setEditId(retorno.id);
                            setClsSel(retorno.classificacao ?? "aguardando_analise");
                            setJustificativa(retorno.classificacaoJustificativa ?? "");
                          }
                        }}
                      >
                        {editando ? "Fechar" : "Classificar"}
                      </ButtonV3>
                    </div>
                  </div>

                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {[os.equipamento?.marca, os.equipamento?.modelo].filter(Boolean).join(" ") || os.equipamento?.tipo || "Equipamento"}
                    {" · aberto "}
                    {formatDataHora(retorno.criadoEm)}
                    {retorno.criadoPor ? ` · ${retorno.criadoPor}` : ""}
                    {retorno.garantiaAtivaNaAbertura === false ? " · cobertura registrada vencida/inativa (sujeita à análise técnica)" : ""}
                    {retorno.classificacaoJustificativa ? ` · Parecer: ${retorno.classificacaoJustificativa}` : ""}
                    {retorno.status === "finalizado" && retorno.finalizadoEm ? ` · finalizado ${formatDataHora(retorno.finalizadoEm)}` : ""}
                  </p>

                  {editando ? (
                    <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium text-muted-foreground">Parecer após avaliação técnica (BE-06)</span>
                          <select
                            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                            value={clsSel}
                            onChange={(e) => setClsSel(e.target.value as RetornoClassificacaoV3)}
                          >
                            {(Object.keys(RETORNO_CLASSIFICACAO_META_V3) as RetornoClassificacaoV3[]).map((k) => (
                              <option key={k} value={k}>
                                {RETORNO_CLASSIFICACAO_META_V3[k].label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="flex items-end text-[11px] text-muted-foreground">
                          {RETORNO_CLASSIFICACAO_META_V3[clsSel].descricao}
                        </div>
                      </div>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">
                          Justificativa técnica {RETORNO_CLASSIFICACAO_META_V3[clsSel].exigeJustificativa ? "(obrigatória · mín. 10 caracteres)" : "(opcional)"}
                        </span>
                        <textarea
                          rows={2}
                          className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                          value={justificativa}
                          onChange={(e) => setJustificativa(e.target.value)}
                          placeholder="Descreva o nexo causal verificado na bancada…"
                        />
                      </label>
                      <div className="flex justify-end gap-2">
                        <ButtonV3 variant="ghost" onClick={() => setEditId(null)}>Cancelar</ButtonV3>
                        <ButtonV3
                          variant="primary"
                          disabled={
                            salvando ||
                            (RETORNO_CLASSIFICACAO_META_V3[clsSel].exigeJustificativa && justificativa.trim().length < 10)
                          }
                          onClick={() => void salvarClassificacao(os.id, retorno.id)}
                        >
                          {salvando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          Salvar classificação
                        </ButtonV3>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </SectionShellV3>
  );
}
