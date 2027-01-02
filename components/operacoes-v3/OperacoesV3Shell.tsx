"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useSession } from "next-auth/react";
import { Plus, RefreshCw, Search } from "lucide-react";
import { useLojaAtiva } from "@/lib/loja-ativa";
import { getPermissionsFromSession } from "@/lib/auth/enterprise-permissions";
import { cn } from "@/lib/utils";
import { mudarStatusOSV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions";
import { statusMetaV3, type OperacaoStatusV3 } from "@/lib/operacoes-v3/status-machine";
import type { OrdemServico } from "@/types/os";
import type { AbaOSV3 } from "@/lib/operacoes-v3/os-abas-model";
import { OperacoesV3Context, type AbrirNovoOrcamentoOptionsV3, type OperacoesV3ContextValue } from "./context/OperacoesV3Context";
import { NovaOSEnterpriseModalV3, type NovaOSModoV3 } from "./components/NovaOSEnterpriseModalV3";
import { NovoOrcamentoModalV3 } from "./components/NovoOrcamentoModalV3";
import { NovoAtendimentoSeletorV3 } from "./components/NovoAtendimentoSeletorV3";
import { RetornoOrigemV3Modal } from "./components/RetornoOrigemV3Modal";
import { AtendimentoFaladoV3 } from "./components/atendimento-falado/AtendimentoFaladoV3";
import type { NovoAtendimentoModalidadeV3 } from "@/lib/operacoes-v3/novo-atendimento-seletor";
import { OperacoesV3TopTabs } from "./OperacoesV3Nav";
import { useOrdensV3 } from "./hooks/use-ordens-v3";
import type { ScreenId } from "./data/types";
import { ButtonV3 } from "./components/UiV3";
import styles from "./operacoes-v3-skin.module.css";

import { DashboardV3 } from "./pages/DashboardV3";
import { FilaOSV3 } from "./pages/FilaOSV3";
import { AtendimentoRapidoV3 } from "./pages/AtendimentoRapidoV3";
import { BancadaV3 } from "./pages/BancadaV3";
import { SlaAtrasosV3 } from "./pages/SlaAtrasosV3";
import { OSWorkspaceV3 } from "./pages/OSWorkspaceV3";
import { PdvServicoV3 } from "./pages/PdvServicoV3";
import { OrcamentosV3 } from "./pages/OrcamentosV3";
import { GarantiasV3 } from "./pages/GarantiasV3";
import { RetornosV3 } from "./pages/RetornosV3";
import { PortalClienteV3 } from "./pages/PortalClienteV3";
import { NotificacoesV3 } from "./pages/NotificacoesV3";
import { ServicosV3 } from "./pages/ServicosV3";
import { PecasPedidosV3 } from "./pages/PecasPedidosV3";
import { RastreioFisicoV3 } from "./pages/RastreioFisicoV3";
import { TecnicosV3 } from "./pages/TecnicosV3";
import { HistoricoClientesV3 } from "./pages/HistoricoClientesV3";
import { RelatoriosV3 } from "./pages/RelatoriosV3";
import { ConfiguracoesV3 } from "./pages/ConfiguracoesV3";

const SCREENS: Record<ScreenId, ComponentType> = {
  dashboard: DashboardV3,
  fila: FilaOSV3,
  atendimento: AtendimentoRapidoV3,
  bancada: BancadaV3,
  sla: SlaAtrasosV3,
  workspace: OSWorkspaceV3,
  "pdv-servico": PdvServicoV3,
  orcamentos: OrcamentosV3,
  garantias: GarantiasV3,
  retornos: RetornosV3,
  portal: PortalClienteV3,
  notificacoes: NotificacoesV3,
  servicos: ServicosV3,
  pecas: PecasPedidosV3,
  rastreio: RastreioFisicoV3,
  tecnicos: TecnicosV3,
  historico: HistoricoClientesV3,
  relatorios: RelatoriosV3,
  configuracoes: ConfiguracoesV3,
};

interface ToastItem {
  id: number;
  msg: string;
}

export function OperacoesV3Shell() {
  const { data: session } = useSession();
  const { lojaAtivaId, empresaDocumentos } = useLojaAtiva();
  const storeId = (lojaAtivaId ?? "").trim() || null;
  // Exibição em "Recebido por" (Nova OS); o servidor grava o mesmo rótulo quando o campo fica em branco.
  const operadorAtual = (session?.user?.name || session?.user?.email || "").trim();
  const podeVerCustos = useMemo(
    () => getPermissionsFromSession(session ?? null, storeId).operacoes.verCustos,
    [session, storeId],
  );
  const { ordens, loading, primeiraCarga, error, reload } = useOrdensV3(storeId);

  const [activeScreen, setActiveScreen] = useState<ScreenId>("dashboard");
  const [selectedOsId, setSelectedOsId] = useState<string | null>(null);
  const [osAbaInicial, setOsAbaInicial] = useState<AbaOSV3 | null>(null);
  const [novaOSOpen, setNovaOSOpen] = useState(false);
  // GOAL OPERACOES-V3-NOVA-OS-SELETOR-003: "Nova OS" abre o seletor (Nova OS / Orçamento / Retorno).
  const [seletorOpen, setSeletorOpen] = useState(false);
  const [novaOSModo, setNovaOSModo] = useState<NovaOSModoV3>("os");
  const [retornoOpen, setRetornoOpen] = useState(false);
  const [faladoOpen, setFaladoOpen] = useState(false);
  const [orcamentoModalState, setOrcamentoModalState] = useState<{
    open: boolean;
    modo: "criar" | "editar" | "duplicar";
    osBase: OrdemServico | null;
  }>({ open: false, modo: "criar", osBase: null });
  const [orcamentoDrawerId, setOrcamentoDrawerId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [novaOSClienteId, setNovaOSClienteId] = useState<string | null>(null);

  const mainRef = useRef<HTMLElement>(null);

  const navigate = useCallback((screen: ScreenId, osId?: string | null) => {
    setActiveScreen(screen);
    if (osId !== undefined) setSelectedOsId(osId);
  }, []);

  const openOS = useCallback((osId: string, abaInicial?: AbaOSV3) => {
    setOsAbaInicial(abaInicial ?? null);
    setSelectedOsId(osId);
    setActiveScreen("workspace");
  }, []);

  const consumirOsAbaInicial = useCallback(() => {
    setOsAbaInicial(null);
  }, []);

  const notificar = useCallback((msg: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg }].slice(-2));
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2800);
  }, []);

  const abrirNovaOS = useCallback(() => {
    if (!storeId) {
      notificar("Selecione uma unidade ativa para abrir uma OS.");
      return;
    }
    setSeletorOpen(true);
  }, [storeId, notificar]);

  const abrirNovoOrcamento = useCallback(
    (opts?: AbrirNovoOrcamentoOptionsV3) => {
      if (!storeId) {
        notificar("Selecione uma unidade ativa para criar um orçamento.");
        return;
      }
      setOrcamentoModalState({
        open: true,
        modo: opts?.modo ?? "criar",
        osBase: opts?.osBase ?? null,
      });
    },
    [storeId, notificar],
  );

  const escolherNovoAtendimento = useCallback((id: NovoAtendimentoModalidadeV3) => {
    setSeletorOpen(false);
    if (id === "retorno") {
      setRetornoOpen(true);
      return;
    }
    if (id === "orcamento") {
      setOrcamentoModalState({ open: true, modo: "criar", osBase: null });
      return;
    }
    setNovaOSModo("os");
    setNovaOSOpen(true);
  }, []);

  const onOrcamentoSaved = useCallback(
    (osId: string, modo: "criar" | "editar" | "duplicar") => {
      setOrcamentoModalState({ open: false, modo: "criar", osBase: null });
      reload();
      setActiveScreen("orcamentos");
      setOrcamentoDrawerId(osId);
      if (modo === "editar") {
        notificar("Orçamento atualizado (versão anterior preservada no histórico).");
      } else if (modo === "duplicar") {
        notificar("Orçamento duplicado como novo rascunho.");
      } else {
        notificar("Orçamento criado! Agora escolha enviar no WhatsApp, copiar ou baixar PDF.");
      }
    },
    [reload, notificar],
  );

  const onOSCriada = useCallback(
    (osId: string) => {
      setNovaOSOpen(false);
      setNovaOSClienteId(null);
      reload();
      notificar(novaOSModo === "orcamento" ? "Orçamento registrado. Monte e envie a proposta no painel de orçamento." : "OS criada com sucesso.");
      openOS(osId);
    },
    [reload, notificar, openOS, novaOSModo],
  );

  const onRetornoAberto = useCallback(
    (atendimentoId: string, situacao: "criado" | "recuperado") => {
      setRetornoOpen(false);
      reload();
      notificar(situacao === "criado" ? "Retorno aberto e vinculado à OS original." : "Este retorno já estava aberto — abrindo o atendimento existente.");
      openOS(atendimentoId);
    },
    [reload, notificar, openOS],
  );

  const abrirOSDoRetorno = useCallback(
    (osId: string) => {
      setRetornoOpen(false);
      openOS(osId);
    },
    [openOS],
  );

  // Vindo da ficha do cliente: `?os=<id>` abre a O.S. e `?novaOs=1&cliente=<id>` começa uma nova.
  // `?atender=1` é o atalho do ícone do aplicativo: abre direto no falar ou digitar. Vale uma vez.
  useEffect(() => {
    if (!storeId) return;
    const url = new URL(window.location.href);
    const os = url.searchParams.get("os");
    const nova = url.searchParams.get("novaOs") === "1";
    const atender = url.searchParams.get("atender") === "1";
    if (!os && !nova && !atender) return;
    const cliente = url.searchParams.get("cliente");
    for (const p of ["os", "novaOs", "cliente", "atender"]) url.searchParams.delete(p);
    window.history.replaceState(window.history.state, "", url.toString());
    if (os) {
      openOS(os);
      return;
    }
    if (atender) {
      setFaladoOpen(true);
      return;
    }
    setNovaOSClienteId(cliente);
    setNovaOSModo("os");
    setNovaOSOpen(true);
  }, [storeId, openOS]);

  const acaoEmConstrucao = useCallback(
    (label?: string) => {
      notificar(label ? `${label} — disponível na próxima fase.` : "Ação disponível na próxima fase.");
    },
    [notificar],
  );

  const mudarStatus = useCallback(
    async (osId: string, to: OperacaoStatusV3): Promise<boolean> => {
      if (!storeId) {
        notificar("Selecione uma unidade ativa para alterar o status.");
        return false;
      }
      try {
        // A2-001 · F13: recusa devolvida (legível em produção), não lançada.
        const r = await mudarStatusOSV3ComResultado(storeId, osId, to);
        if (!r.ok) throw new Error(r.mensagem);
        reload();
        notificar(`Status atualizado para "${statusMetaV3(to).label}".`);
        return true;
      } catch (e) {
        notificar(e instanceof Error ? e.message : "Não foi possível alterar o status.");
        return false;
      }
    },
    [storeId, reload, notificar],
  );

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [activeScreen, selectedOsId]);

  const ctx: OperacoesV3ContextValue = useMemo(
    () => ({
      storeId,
      activeScreen,
      selectedOsId,
      navigate,
      openOS,
      osAbaInicial,
      consumirOsAbaInicial,
      ordens,
      loading,
      primeiraCarga,
      error,
      reload,
      mudarStatus,
      abrirNovaOS,
      abrirNovoOrcamento,
      orcamentoDrawerId,
      setOrcamentoDrawerId,
      notificar,
      podeVerCustos,
      operadorAtual,
      acaoEmConstrucao,
    }),
    [
      storeId,
      activeScreen,
      selectedOsId,
      navigate,
      openOS,
      osAbaInicial,
      consumirOsAbaInicial,
      ordens,
      loading,
      primeiraCarga,
      error,
      reload,
      mudarStatus,
      abrirNovaOS,
      abrirNovoOrcamento,
      orcamentoDrawerId,
      notificar,
      podeVerCustos,
      operadorAtual,
      acaoEmConstrucao,
    ],
  );

  const ActiveScreen = SCREENS[activeScreen];

  // Com uma O.S. aberta, a tela é só dela: o cabeçalho e as abas de Operações saem de cima.
  const osAberta = activeScreen === "workspace" && selectedOsId !== null && selectedOsId !== "";

  const unidade = empresaDocumentos?.nomeFantasia?.trim() || storeId || null;

  return (
    <OperacoesV3Context.Provider value={ctx}>
      <div className={cn(styles.skin, "flex h-full min-h-0 min-w-0 flex-col overflow-hidden text-[var(--ops-v3-ink)]", osAberta ? "max-sm:-mx-4 max-sm:-mt-[clamp(12px,2vh,24px)] max-sm:max-w-none! sm:w-full" : "w-full rounded-[12px] border border-[var(--ops-v3-line)] bg-[var(--ops-v3-app)]")}>

        {/* ── Top bar (40 px, slim — vive dentro do AppShell real) ────────── */}
        {osAberta ? null : (
        <header className="flex h-10 flex-none items-center gap-2 border-b border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] px-2 sm:gap-3 sm:px-3">
          {/* Identidade */}
          <div className="flex flex-none items-center gap-2">
            <span className="inline-flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-md bg-[var(--ops-v3-action)] text-[12px] font-bold text-[var(--ops-v3-action-fg)]">
              O
            </span>
            <span className="hidden text-[13px] font-semibold text-[var(--ops-v3-body)] sm:inline">OmniGestão</span>
            <span className="hidden whitespace-nowrap text-[11.5px] text-[var(--ops-v3-subtle)] md:inline">
              Operações <span className="font-semibold text-[var(--ops-v3-primary)]">V3</span>
            </span>
          </div>

          {/* Busca global — barra que cresce (flex-1, até 380px) abre o Picker do workspace */}
          <button
            type="button"
            onClick={() => navigate("workspace", null)}
            title="Buscar ordem de serviço"
            aria-label="Buscar ordem de serviço"
            className="flex h-7 min-w-0 max-w-[380px] flex-1 items-center gap-2 rounded-lg border border-[var(--ops-v3-line)] bg-[var(--ops-v3-muted-bg)] px-2.5 text-[12.5px] text-[var(--ops-v3-subtle)] transition-colors hover:bg-[var(--ops-v3-muted-bg-2)] hover:text-[var(--ops-v3-body)]"
          >
            <Search className="h-[13px] w-[13px] shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-left">Ir para OS, cliente, IMEI…</span>
            <kbd className="hidden shrink-0 rounded border border-[var(--ops-v3-input)] bg-[var(--ops-v3-surface)] px-1 py-px text-[10px] font-medium text-[var(--ops-v3-subtle)] sm:inline">⌘K</kbd>
          </button>

          {/* Grupo direito */}
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            {unidade ? (
              <span className="hidden max-w-[7rem] truncate text-[11.5px] text-[var(--ops-v3-muted)] xl:inline-block 2xl:max-w-[22rem]" title={unidade}>
                {unidade}
              </span>
            ) : null}
            <ButtonV3 variant="outline" onClick={reload} disabled={!storeId} className="h-7 px-2.5 text-xs">
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} aria-hidden />
              <span className="hidden sm:inline">Atualizar</span>
            </ButtonV3>
            <ButtonV3 variant="primary" onClick={abrirNovaOS} disabled={!storeId} className="h-7 px-3 text-xs">
              <Plus className="h-3.5 w-3.5" aria-hidden />
              <span className="hidden sm:inline">Nova OS</span>
            </ButtonV3>
          </div>
        </header>
        )}

        {osAberta ? null : <OperacoesV3TopTabs active={activeScreen} onNavigate={(id) => navigate(id)} />}

        {/* ── Cockpit body ────────────────────────────────────────────────── */}
        <div className="flex min-h-0 flex-1 overflow-hidden">

          {/* Centro: conteúdo principal — navegação única é a barra horizontal superior (sem rail interno) */}
          <main ref={mainRef} className={cn("min-w-0 flex-1 overflow-y-auto overflow-x-hidden", !osAberta && "bg-[var(--ops-v3-app)]")}>
            <div className={cn("mx-auto w-full max-w-[1580px] min-w-0 px-3", osAberta ? "pb-3 sm:px-0" : "py-3 sm:px-5 sm:py-4 xl:px-6")}>
              <div key={`${activeScreen}-${selectedOsId ?? "none"}`} className={styles.viewEnter}>
                <ActiveScreen />
              </div>
            </div>
          </main>

        </div>

        {/* ── Toasts (topo-centro compacto, máximo 2, nunca obstruem rodapés) ── */}
        {toasts.length > 0 ? (
          <div className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex flex-col items-center gap-1.5 px-4" role="status" aria-live="polite">
            {toasts.slice(novaOSOpen || seletorOpen || retornoOpen || faladoOpen || orcamentoModalState.open ? -1 : -2).map((t) => (
              <div
                key={t.id}
                className={`${styles.toastIn} pointer-events-auto max-w-md rounded-full border border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] px-4 py-1.5 text-center text-[12.5px] font-medium text-[var(--ops-v3-body)] shadow-[var(--ops-v3-shadow-toast)]`}
              >
                {t.msg}
              </div>
            ))}
          </div>
        ) : null}

        <NovoAtendimentoSeletorV3 open={seletorOpen} onClose={() => setSeletorOpen(false)} onEscolher={escolherNovoAtendimento} onFalar={() => { setSeletorOpen(false); setFaladoOpen(true); }} />

        <AtendimentoFaladoV3
          open={faladoOpen}
          storeId={storeId}
          onClose={() => setFaladoOpen(false)}
          onSalvo={reload}
          onAbrirOrcamento={(osId) => { setFaladoOpen(false); setActiveScreen("orcamentos"); setOrcamentoDrawerId(osId); }}
          onAbrirOS={(osId) => { setFaladoOpen(false); openOS(osId); }}
        />

        <NovoOrcamentoModalV3
          open={orcamentoModalState.open}
          storeId={storeId}
          modo={orcamentoModalState.modo}
          osBase={orcamentoModalState.osBase}
          onClose={() => setOrcamentoModalState({ open: false, modo: "criar", osBase: null })}
          onSaved={onOrcamentoSaved}
        />

        <NovaOSEnterpriseModalV3
          open={novaOSOpen}
          storeId={storeId}
          modo={novaOSModo}
          clienteId={novaOSClienteId}
          onClose={() => { setNovaOSOpen(false); setNovaOSClienteId(null); }}
          onCreated={onOSCriada}
        />

        <RetornoOrigemV3Modal
          open={retornoOpen}
          storeId={storeId}
          onClose={() => setRetornoOpen(false)}
          onAbrirOS={abrirOSDoRetorno}
          onRetornoAberto={onRetornoAberto}
        />
      </div>
    </OperacoesV3Context.Provider>
  );
}
