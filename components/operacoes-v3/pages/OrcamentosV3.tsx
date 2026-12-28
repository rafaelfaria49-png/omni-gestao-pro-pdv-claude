"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Copy,
  Download,
  FileText,
  History,
  LayoutGrid,
  List,
  Plus,
  Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { OrdemServico } from "@/types/os";
import { useLojaAtiva } from "@/lib/loja-ativa";
import {
  classificarVencimentoOrcamentoV3,
  filtrarOrcamentosV3,
  isPreOsOrcamentoAtivoV3,
  limparNomeLojaClienteV3,
  type FiltroPeriodoOrcamentoV3,
  type FiltroTipoOrcamentoV3,
  type FiltroVencimentoOrcamentoV3,
} from "@/lib/operacoes-v3/orcamento-direto-model";
import { computeTotaisV3, lerVersoesV3, orcamentoRealV3 } from "@/lib/operacoes-v3/orcamento-model";
import type { EmpresaPrintInputV3 } from "@/lib/operacoes-v3/print-model";
import { SectionShellV3 } from "../components/SectionShellV3";
import { EmptyStateV3 } from "../components/EmptyStateV3";
import { ButtonV3 } from "../components/UiV3";
import { LoadingBlockV3, NoStoreBlockV3 } from "../components/ScreenStateV3";
import { OrcamentoDetalheDrawerV3 } from "../components/OrcamentoDetalheDrawerV3";
import { ConverterOrcamentoModalV3 } from "../components/ConverterOrcamentoModalV3";
import { PrintPreviewV3 } from "../components/print/PrintPreviewV3";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { useOrdemV3 } from "../hooks/use-ordem-v3";
import { SCREEN_COPY } from "../data/screen-copy";
import { formatBRL } from "../lib/format";
import { agruparPorOrcamento, orcamentoStatusDe, orcamentoTotal, type OrcamentoStatusV3 } from "../lib/os-derive";

const COLUNAS: { id: OrcamentoStatusV3; label: string }[] = [
  { id: "rascunho", label: "Rascunhos" },
  { id: "enviado", label: "Enviados" },
  { id: "aprovado", label: "Aprovados" },
  { id: "recusado", label: "Recusados" },
  { id: "expirado", label: "Expirados" },
];

const VENC_COR: Record<string, string> = {
  vencido: "bg-destructive/15 text-destructive border-destructive/30",
  vence_hoje: "bg-warning/15 text-warning border-warning/35",
  vencendo: "bg-warning/10 text-warning border-warning/25",
  valido: "bg-muted text-muted-foreground border-border",
  sem_validade: "bg-muted text-muted-foreground border-border",
};

function valorLabel(os: OrdemServico): string {
  const orc = orcamentoRealV3(os);
  if (orc) {
    const t = computeTotaisV3(orc);
    if (t.faixa) return `${formatBRL(t.faixa.min)} – ${formatBRL(t.faixa.max)}`;
    return formatBRL(t.total);
  }
  return formatBRL(orcamentoTotal(os));
}

function somaTotais(ordens: OrdemServico[]): number {
  return ordens.reduce((s, o) => s + orcamentoTotal(o), 0);
}

export function OrcamentosV3() {
  const {
    ordens,
    loading,
    primeiraCarga,
    storeId,
    openOS,
    reload,
    notificar,
    podeVerCustos,
    operadorAtual,
    abrirNovoOrcamento,
    orcamentoDrawerId,
    setOrcamentoDrawerId,
  } = useOperacoesV3();
  const { empresaDocumentos } = useLojaAtiva();

  const [modo, setModo] = useState<"kanban" | "lista">("kanban");
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState<FiltroTipoOrcamentoV3>("todos");
  const [statusFiltro, setStatusFiltro] = useState<OrcamentoStatusV3 | "todos">("todos");
  const [vencimentoFiltro, setVencimentoFiltro] = useState<FiltroVencimentoOrcamentoV3>("todos");
  const [periodo, setPeriodo] = useState<FiltroPeriodoOrcamentoV3>("todos");
  const [printOs, setPrintOs] = useState<OrdemServico | null>(null);
  const [converterOs, setConverterOs] = useState<OrdemServico | null>(null);

  const filtradas = useMemo(
    () =>
      filtrarOrcamentosV3(ordens, {
        busca,
        tipo,
        status: statusFiltro,
        vencimento: vencimentoFiltro,
        periodo,
      }),
    [ordens, busca, tipo, statusFiltro, vencimentoFiltro, periodo],
  );

  const gruposTodos = useMemo(() => agruparPorOrcamento(ordens), [ordens]);
  const grupos = useMemo(() => agruparPorOrcamento(filtradas), [filtradas]);

  const vencendoOuVencidos = useMemo(() => {
    let vencidos = 0;
    let vencendo = 0;
    for (const os of ordens) {
      if (orcamentoStatusDe(os) === "sem-orcamento") continue;
      const v = classificarVencimentoOrcamentoV3(os);
      if (v.situacao === "vencido") vencidos += 1;
      else if (v.situacao === "vence_hoje" || v.situacao === "vencendo") vencendo += 1;
    }
    return { vencidos, vencendo };
  }, [ordens]);

  const { ordem: ordemDetalhe, reload: reloadDetalhe } = useOrdemV3(storeId, orcamentoDrawerId);
  const osListaDrawer = useMemo(
    () => (orcamentoDrawerId ? ordens.find((o) => o.id === orcamentoDrawerId) ?? null : null),
    [ordens, orcamentoDrawerId],
  );
  const osDrawer = ordemDetalhe ?? osListaDrawer;

  // Se o modal de edição/duplicação salvar enquanto o drawer já está aberto,
  // a lista atualiza `atualizadoEm` e disparamos nova hidratação do detalhe.
  const chaveListaDrawer = orcamentoDrawerId
    ? `${orcamentoDrawerId}:${osListaDrawer?.atualizadoEm ?? ""}`
    : "";
  const ultimaChaveListaRef = useRef(chaveListaDrawer);
  useEffect(() => {
    const prev = ultimaChaveListaRef.current;
    ultimaChaveListaRef.current = chaveListaDrawer;
    if (!chaveListaDrawer || !prev) return;
    if (prev.split(":")[0] === chaveListaDrawer.split(":")[0] && prev !== chaveListaDrawer) {
      reloadDetalhe();
    }
  }, [chaveListaDrawer, reloadDetalhe]);

  const empresaPrint = useMemo<EmpresaPrintInputV3>(
    () => ({
      nomeFantasia: limparNomeLojaClienteV3(empresaDocumentos?.nomeFantasia),
      razaoSocial: empresaDocumentos?.razaoSocial,
      cnpj: empresaDocumentos?.cnpj,
      contato: empresaDocumentos?.contato,
      logoUrl: empresaDocumentos?.identidadeVisual?.logoUrl,
    }),
    [empresaDocumentos],
  );

  const acoesTopo = (
    <ButtonV3
      variant="primary"
      disabled={!storeId}
      onClick={() => abrirNovoOrcamento({ modo: "criar" })}
    >
      <Plus className="h-4 w-4" aria-hidden />
      Novo orçamento
    </ButtonV3>
  );

  if (!storeId) {
    return (
      <SectionShellV3
        kicker="Comercial · propostas rápidas"
        titulo={SCREEN_COPY.orcamentos.titulo}
        subtitulo={SCREEN_COPY.orcamentos.subtitulo}
        actions={acoesTopo}
      >
        <NoStoreBlockV3 />
      </SectionShellV3>
    );
  }

  const totalComOrcamento = COLUNAS.reduce((s, c) => s + gruposTodos[c.id].length, 0);
  const emNegociacao = somaTotais([...gruposTodos.rascunho, ...gruposTodos.enviado]);

  const renderCard = (os: OrdemServico) => {
    const preOs = isPreOsOrcamentoAtivoV3(os);
    const st = orcamentoStatusDe(os);
    const venc = classificarVencimentoOrcamentoV3(os);
    const versoes = lerVersoesV3(os).length;
    const aparelho = [os.equipamento?.marca, os.equipamento?.modelo].filter(Boolean).join(" ") || "Aparelho";
    const pdfHref = `/api/ops/orcamentos/${encodeURIComponent(os.id)}/pdf?storeId=${encodeURIComponent(storeId)}&download=1`;

    return (
      <div
        key={os.id}
        className="group rounded-xl border border-border bg-card p-3 shadow-sm transition-colors hover:border-primary/40"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <span className="whitespace-nowrap text-[13px] font-bold tabular-nums text-foreground">{os.codigo}</span>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
              {preOs ? "Pré-OS" : "OS"}
            </span>
            {versoes > 0 ? (
              <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                <History className="h-2.5 w-2.5" aria-hidden />v{versoes}
              </span>
            ) : null}
          </div>
          <span className="shrink-0 whitespace-nowrap text-[12.5px] font-extrabold tabular-nums text-foreground">
            {valorLabel(os)}
          </span>
        </div>

        <p className="mt-1 truncate text-xs font-semibold text-foreground">{os.cliente?.nome ?? "Cliente"}</p>
        <p className="truncate text-[11px] text-muted-foreground">{aparelho}</p>

        {venc.situacao !== "sem_validade" ? (
          <div className="mt-1.5">
            <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium", VENC_COR[venc.situacao])}>
              {venc.situacao === "vencido" || venc.situacao === "vence_hoje" ? (
                <AlertTriangle className="h-2.5 w-2.5" aria-hidden />
              ) : null}
              {venc.label}
            </span>
          </div>
        ) : null}

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <ButtonV3
            variant="outline"
            className="h-7 flex-1 px-2 text-xs"
            onClick={() => setOrcamentoDrawerId(os.id)}
          >
            Ver / Enviar
          </ButtonV3>
          {preOs && st === "aprovado" ? (
            <ButtonV3
              variant="primary"
              className="h-7 px-2 text-xs"
              onClick={() => setConverterOs(os)}
              title="Converter em Ordem de Serviço"
            >
              <ArrowRightLeft className="h-3 w-3" aria-hidden />
              OS
            </ButtonV3>
          ) : null}
          <button
            type="button"
            onClick={() => abrirNovoOrcamento({ modo: "duplicar", osBase: os })}
            title="Duplicar orçamento"
            aria-label={`Duplicar ${os.codigo}`}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground"
          >
            <Copy className="h-3 w-3" aria-hidden />
          </button>
          <a
            href={pdfHref}
            title="Baixar PDF"
            aria-label={`Baixar PDF de ${os.codigo}`}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground"
          >
            <Download className="h-3 w-3" aria-hidden />
          </a>
        </div>
      </div>
    );
  };

  return (
    <SectionShellV3
      kicker="Comercial · propostas rápidas"
      titulo={SCREEN_COPY.orcamentos.titulo}
      subtitulo={SCREEN_COPY.orcamentos.subtitulo}
      actions={acoesTopo}
    >
      {primeiraCarga && loading ? (
        <LoadingBlockV3 />
      ) : totalComOrcamento === 0 ? (
        <EmptyStateV3
          icon={<FileText className="h-8 w-8" />}
          titulo="Nenhum orçamento ainda"
          descricao="Crie um orçamento rápido sem preencher dados de entrada da OS — envie no WhatsApp ou PDF em segundos."
          acao={
            <ButtonV3 variant="primary" onClick={() => abrirNovoOrcamento({ modo: "criar" })}>
              <Plus className="h-4 w-4" aria-hidden /> Criar primeiro orçamento
            </ButtonV3>
          }
        />
      ) : (
        <div className="space-y-4">
          {/* KPIs clicáveis */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <KpiChip
              label="Em negociação"
              value={formatBRL(emNegociacao)}
              sub={`${gruposTodos.rascunho.length + gruposTodos.enviado.length} abertos`}
              active={statusFiltro === "todos" && vencimentoFiltro === "todos"}
              onClick={() => { setStatusFiltro("todos"); setVencimentoFiltro("todos"); }}
            />
            <KpiChip
              label="Rascunhos"
              value={String(gruposTodos.rascunho.length)}
              active={statusFiltro === "rascunho"}
              onClick={() => setStatusFiltro(statusFiltro === "rascunho" ? "todos" : "rascunho")}
            />
            <KpiChip
              label="Enviados"
              value={String(gruposTodos.enviado.length)}
              tone="primary"
              active={statusFiltro === "enviado"}
              onClick={() => setStatusFiltro(statusFiltro === "enviado" ? "todos" : "enviado")}
            />
            <KpiChip
              label="Vencendo (≤2d)"
              value={String(vencendoOuVencidos.vencendo)}
              tone={vencendoOuVencidos.vencendo > 0 ? "warning" : undefined}
              active={vencimentoFiltro === "vencendo"}
              onClick={() => setVencimentoFiltro(vencimentoFiltro === "vencendo" ? "todos" : "vencendo")}
            />
            <KpiChip
              label="Vencidos"
              value={String(vencendoOuVencidos.vencidos)}
              tone={vencendoOuVencidos.vencidos > 0 ? "danger" : undefined}
              active={vencimentoFiltro === "vencidos"}
              onClick={() => setVencimentoFiltro(vencimentoFiltro === "vencidos" ? "todos" : "vencidos")}
            />
            <KpiChip
              label="Aprovados"
              value={String(gruposTodos.aprovado.length)}
              tone="success"
              active={statusFiltro === "aprovado"}
              onClick={() => setStatusFiltro(statusFiltro === "aprovado" ? "todos" : "aprovado")}
            />
          </div>

          {/* Barra de busca, filtros e alternador Kanban / Lista */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar por código, cliente, telefone, aparelho ou serviço…"
                className="h-8 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
              />
            </div>

            <select
              aria-label="Filtrar por tipo"
              value={tipo}
              onChange={(e) => setTipo(e.target.value as FiltroTipoOrcamentoV3)}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="todos">Todos os tipos</option>
              <option value="pre_os">Só Pré-OS (orçamentos)</option>
              <option value="os">Já são OS</option>
            </select>

            <select
              aria-label="Filtrar por vencimento"
              value={vencimentoFiltro}
              onChange={(e) => setVencimentoFiltro(e.target.value as FiltroVencimentoOrcamentoV3)}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="todos">Qualquer validade</option>
              <option value="vencendo">Vencendo (≤ 2 dias)</option>
              <option value="vencidos">Vencidos</option>
            </select>

            <select
              aria-label="Filtrar por período"
              value={periodo}
              onChange={(e) => setPeriodo(e.target.value as FiltroPeriodoOrcamentoV3)}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="todos">Todo período</option>
              <option value="hoje">Hoje</option>
              <option value="7d">Últimos 7 dias</option>
              <option value="30d">Últimos 30 dias</option>
            </select>

            <div className="inline-flex rounded-lg bg-muted p-0.5">
              <button
                type="button"
                onClick={() => setModo("kanban")}
                aria-label="Visualizar em Kanban"
                className={cn("rounded-md p-1.5", modo === "kanban" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => setModo("lista")}
                aria-label="Visualizar em lista"
                className={cn("rounded-md p-1.5", modo === "lista" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}
              >
                <List className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          </div>

          {filtradas.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-xs text-muted-foreground">
              Nenhum orçamento corresponde aos filtros atuais.
            </div>
          ) : modo === "kanban" ? (
            <div className="-mx-1 flex gap-2.5 overflow-x-auto px-1 pb-2">
              {COLUNAS.map((col) => {
                const lista = grupos[col.id];
                return (
                  <div key={col.id} className="flex w-[292px] shrink-0 flex-col rounded-xl border border-border bg-muted/20">
                    <div className="border-b border-border px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-foreground">{col.label}</span>
                        <span className="shrink-0 rounded-full bg-card px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">
                          {lista.length}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">{formatBRL(somaTotais(lista))}</p>
                    </div>
                    <div className="max-h-[540px] min-h-[100px] space-y-2 overflow-y-auto p-2">
                      {lista.length > 0 ? lista.map(renderCard) : <p className="px-2 py-6 text-center text-xs text-muted-foreground">—</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {filtradas.map(renderCard)}
            </div>
          )}
        </div>
      )}

      {/* Drawer dedicado */}
      <OrcamentoDetalheDrawerV3
        os={osDrawer}
        storeId={storeId}
        onClose={() => setOrcamentoDrawerId(null)}
        onUpdated={() => {
          reloadDetalhe();
          reload();
        }}
        onEditar={(target) => abrirNovoOrcamento({ modo: "editar", osBase: target })}
        onDuplicar={(target) => abrirNovoOrcamento({ modo: "duplicar", osBase: target })}
        onImprimir={(target) => setPrintOs(target)}
        onConverter={(target) => setConverterOs(target)}
        onAbrirOS={(osId) => {
          setOrcamentoDrawerId(null);
          openOS(osId);
        }}
      />

      {/* Conversão separada em OS */}
      <ConverterOrcamentoModalV3
        open={Boolean(converterOs)}
        os={converterOs}
        storeId={storeId}
        operadorPadrao={operadorAtual}
        onClose={() => setConverterOs(null)}
        onConverted={(osId, jaConvertido) => {
          setConverterOs(null);
          setOrcamentoDrawerId(null);
          reload();
          notificar(jaConvertido ? "Este orçamento já havia sido convertido — abrindo a OS." : "Orçamento convertido em OS! Complete os dados de entrada.");
          openOS(osId, "entrada");
        }}
      />

      {/* Visualização / Impressão / PDF */}
      <PrintPreviewV3
        tipo={printOs ? "orcamento_cliente" : null}
        os={printOs}
        empresa={empresaPrint}
        onClose={() => setPrintOs(null)}
        podeVerCustos={podeVerCustos}
      />
    </SectionShellV3>
  );
}

function KpiChip({
  label,
  value,
  sub,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "primary" | "warning" | "danger" | "success";
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-xl border bg-card px-3 py-2 text-left transition-colors hover:border-primary/40",
        active ? "border-primary bg-primary/5 ring-1 ring-primary/20" : "border-border",
      )}
    >
      <p className="truncate text-[10.5px] font-medium text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-0.5 text-sm font-extrabold tabular-nums text-foreground",
          tone === "primary" && "text-primary",
          tone === "warning" && "text-warning",
          tone === "danger" && "text-destructive",
          tone === "success" && "text-success",
        )}
      >
        {value}
      </p>
      {sub ? <p className="text-[10px] text-muted-foreground">{sub}</p> : null}
    </button>
  );
}
