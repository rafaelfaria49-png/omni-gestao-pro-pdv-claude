"use client"

import * as React from "react"
import Link from "next/link"
import { StudioThemeContext } from "@/components/theme/ThemeProvider"
import {
  BarChart3,
  ArrowLeftRight,
  ArrowLeft,
  Bot,
  CheckCircle2,
  CreditCard,
  FlaskConical,
  LayoutDashboard,
  Menu,
  Moon,
  Paperclip,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  Smartphone,
  Sun,
  Tag,
  Wallet,
} from "lucide-react"
import { cn } from "@/lib/utils"
import type {
  AssistenteWhatsAppConfig,
  ConsultaFinanceiraSnapshot,
  FinanceiroPerfilSeletor,
  IntegrationReadiness,
  OperacaoFeedback,
  PerfilResumo,
  TipoPerfilFinanceiro,
  WhatsAppPairingActions,
} from "@/lib/gestor-money/contracts"
import {
  createRealBoundaryGateway,
  createSyntheticGestorMoneyGateway,
  type GestorMoneyGateway,
} from "@/lib/gestor-money/gateway"
import {
  createSyntheticWhatsAppPairingActions,
  createUnavailableWhatsAppPairingActions,
} from "@/lib/gestor-money/whatsapp-pairing"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ProfileSwitcher } from "./ProfileSwitcher"
import { DashboardView } from "./DashboardView"
import { QuickEntrySheet, type QuickEntryPreset, type QuickEntryTab } from "./QuickEntrySheet"
import { ConnectionsView, type CapturaPendente } from "./ConnectionsView"
import { DebtsView } from "./DebtsView"
import { CreditCardsView } from "./CreditCardsView"
import { AccountsWalletsView } from "./AccountsWalletsView"
import { CategoriesView } from "./CategoriesView"
import { ReportsView } from "./ReportsView"
import { ReceiptsView } from "./ReceiptsView"
import { AssistantSettingsView } from "./AssistantSettingsView"
import { AssistantConversationView } from "./AssistantConversationView"
import { TransactionsView } from "./TransactionsView"
import { DashboardSkeleton } from "./shared"

export type GestorMoneySection =
  | "dashboard"
  | "movimentacoes"
  | "dividas"
  | "cartoes"
  | "contas"
  | "categorias"
  | "comprovantes"
  | "relatorios"
  | "assistente"
  | "conexoes"

const NAV_ITEMS: Array<{
  id: GestorMoneySection
  label: string
  shortLabel: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: "dashboard", label: "Visão geral", shortLabel: "Início", icon: LayoutDashboard },
  { id: "movimentacoes", label: "Movimentações", shortLabel: "Movimentos", icon: ArrowLeftRight },
  { id: "dividas", label: "Dívidas", shortLabel: "Dívidas", icon: Scale },
  { id: "cartoes", label: "Cartões de Crédito", shortLabel: "Cartões", icon: CreditCard },
  { id: "contas", label: "Contas e Carteiras", shortLabel: "Contas", icon: Wallet },
  { id: "categorias", label: "Categorias", shortLabel: "Categorias", icon: Tag },
  { id: "comprovantes", label: "Comprovantes", shortLabel: "Anexos", icon: Paperclip },
  { id: "relatorios", label: "Relatórios", shortLabel: "Relatórios", icon: BarChart3 },
  { id: "assistente", label: "Assistente", shortLabel: "Assistente", icon: Bot },
  { id: "conexoes", label: "Conexões", shortLabel: "Conexões", icon: Smartphone },
]

const MOBILE_MAIS: GestorMoneySection[] = ["dividas", "contas", "categorias", "comprovantes", "relatorios", "assistente", "conexoes"]

function dataSaoPaulo(iso: string): string | undefined {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })
}

const TIPO_PARA_FORMA: Record<string, QuickEntryPreset["formaPagamento"]> = {
  PIX_RECEBIDO: "pix",
  PIX_ENVIADO: "pix",
  COMPRA_CARTAO: "debito",
}

export function GestorMoneyApp({
  mode = "real",
  customGateway,
  pairingActions,
  gerarCodigoVinculoAction,
  situacaoVinculoAction,
  cancelarPareamentoAction,
  revogarVinculoAction,
  leituraSimulada = false,
}: {
  mode?: "real" | "synthetic"
  customGateway?: GestorMoneyGateway
  pairingActions?: WhatsAppPairingActions
  gerarCodigoVinculoAction?: WhatsAppPairingActions["gerarCodigo"]
  situacaoVinculoAction?: WhatsAppPairingActions["consultarSituacao"]
  cancelarPareamentoAction?: WhatsAppPairingActions["cancelarPareamento"]
  revogarVinculoAction?: WhatsAppPairingActions["revogarVinculo"]
  leituraSimulada?: boolean
}) {
  const gateway = React.useMemo(
    () => customGateway ?? (mode === "synthetic" ? createSyntheticGestorMoneyGateway() : createRealBoundaryGateway()),
    [mode, customGateway]
  )
  const resolvedPairingActions = React.useMemo<WhatsAppPairingActions>(() => {
    if (pairingActions) return pairingActions
    if (
      gerarCodigoVinculoAction &&
      situacaoVinculoAction &&
      cancelarPareamentoAction &&
      revogarVinculoAction
    ) {
      return {
        gerarCodigo: gerarCodigoVinculoAction,
        consultarSituacao: situacaoVinculoAction,
        cancelarPareamento: cancelarPareamentoAction,
        revogarVinculo: revogarVinculoAction,
      }
    }
    return mode === "synthetic"
      ? createSyntheticWhatsAppPairingActions()
      : createUnavailableWhatsAppPairingActions()
  }, [
    pairingActions,
    gerarCodigoVinculoAction,
    situacaoVinculoAction,
    cancelarPareamentoAction,
    revogarVinculoAction,
    mode,
  ])
  const studioTheme = React.useContext(StudioThemeContext)
  const { toast } = useToast()

  const [mounted, setMounted] = React.useState(false)
  const [fallbackDark, setFallbackDark] = React.useState(true)
  const [section, setSection] = React.useState<GestorMoneySection>("dashboard")
  const [loading, setLoading] = React.useState(true)
  const [refreshing, setRefreshing] = React.useState(false)
  const [readiness, setReadiness] = React.useState<IntegrationReadiness | null>(null)
  const [perfis, setPerfis] = React.useState<PerfilResumo[]>([])
  const [perfilTipo, setPerfilTipo] = React.useState<TipoPerfilFinanceiro>("PESSOAL")
  const [snapshot, setSnapshot] = React.useState<ConsultaFinanceiraSnapshot | null>(null)
  const [assistenteConfig, setAssistenteConfig] = React.useState<AssistenteWhatsAppConfig | null>(null)
  const [lastFeedback, setLastFeedback] = React.useState<string | null>(null)
  const [assistantTab, setAssistantTab] = React.useState<"conversa" | "whatsapp">("conversa")
  const perfilEmUso = React.useRef<TipoPerfilFinanceiro>("PESSOAL")
  const ultimaCarga = React.useRef(0)

  // Quick Entry modal & Mobile "More" sheet
  const [quickEntryOpen, setQuickEntryOpen] = React.useState(false)
  const [quickEntryTab, setQuickEntryTab] = React.useState<QuickEntryTab>("despesa")
  const [quickEntryDividaId, setQuickEntryDividaId] = React.useState<string | undefined>(undefined)
  const [mobileMoreOpen, setMobileMoreOpen] = React.useState(false)
  const [quickEntryPreset, setQuickEntryPreset] = React.useState<QuickEntryPreset | undefined>(undefined)
  const [capturaEmLancamento, setCapturaEmLancamento] = React.useState<string | null>(null)
  const [versaoCapturas, setVersaoCapturas] = React.useState(0)

  React.useEffect(() => {
    setMounted(true)
    // Atalho vindo do app Android ("movimentações aguardando confirmação"): abre a central direto.
    if (new URLSearchParams(window.location.search).get("secao") === "conexoes") setSection("conexoes")
  }, [])

  const seletorFromPerfil = React.useCallback((p: PerfilResumo): FinanceiroPerfilSeletor => {
    if (p.tipo === "PESSOAL") {
      return { tipo: "PESSOAL", perfilId: p.perfilId }
    }
    return { tipo: "EMPRESA", perfilId: p.perfilId, storeId: p.storeId }
  }, [])

  const loadData = React.useCallback(
    async (targetTipo: TipoPerfilFinanceiro, isRefresh = false) => {
      if (targetTipo !== perfilEmUso.current) return
      const pedido = ++ultimaCarga.current
      if (isRefresh) setRefreshing(true)
      else setLoading(true)
      try {
        const [rd, listaPerfis] = await Promise.all([gateway.obterReadiness(), gateway.listarPerfis()])
        if (pedido !== ultimaCarga.current) return
        setReadiness(rd)
        setPerfis(listaPerfis)

        const escolhido =
          listaPerfis.find((p) => p.tipo === targetTipo) ?? listaPerfis[0] ?? null
        if (!escolhido) {
          setSnapshot(null)
          setAssistenteConfig(null)
          return
        }

        const sel = seletorFromPerfil(escolhido)
        const [snap, assist] = await Promise.all([
          gateway.obterSnapshot(sel),
          gateway.obterAssistenteConfig(sel).catch(() => null),
        ])
        if (pedido !== ultimaCarga.current) return
        setSnapshot(snap)
        setAssistenteConfig(assist)
      } catch {
        if (pedido === ultimaCarga.current) {
          setSnapshot(null)
          setAssistenteConfig(null)
          setReadiness(null)
        }
      } finally {
        if (pedido === ultimaCarga.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [gateway, seletorFromPerfil]
  )

  React.useEffect(() => {
    void loadData(perfilTipo)
  }, [loadData, perfilTipo])

  const handleSelectProfile = (novoTipo: TipoPerfilFinanceiro) => {
    if (novoTipo === perfilTipo) return
    perfilEmUso.current = novoTipo
    ultimaCarga.current++
    setLoading(true)
    setSnapshot(null)
    setAssistenteConfig(null)
    setQuickEntryOpen(false)
    setPerfilTipo(novoTipo)
    setLastFeedback(null)
    toast({
      title: `Perfil alterado para ${novoTipo === "PESSOAL" ? "Pessoal" : "Empresa"}`,
    })
  }

  const handleOpenQuickEntry = (
    tab: QuickEntryTab = "despesa",
    preset?: { dividaId?: string }
  ) => {
    setQuickEntryTab(tab)
    setQuickEntryDividaId(preset?.dividaId)
    setQuickEntryPreset(undefined)
    setCapturaEmLancamento(null)
    setQuickEntryOpen(true)
  }

  /** Abre o lançamento rápido preenchido com a movimentação capturada; nada é gravado até o usuário salvar. */
  const handleLancarCaptura = (c: CapturaPendente) => {
    setQuickEntryTab(c.direcao === "ENTRADA" ? "receita" : "despesa")
    setQuickEntryDividaId(undefined)
    setQuickEntryPreset({
      descricao: c.descricao ?? `${c.instituicao} · ${c.direcao === "ENTRADA" ? "entrada" : "saída"}`,
      valorCentavos: c.valorCentavos,
      data: dataSaoPaulo(c.ocorridoEm),
      formaPagamento: TIPO_PARA_FORMA[c.tipo],
    })
    setCapturaEmLancamento(c.id)
    setQuickEntryOpen(true)
  }

  const handleQuickEntrySuccess = async (feedback: OperacaoFeedback) => {
    const capturaId = capturaEmLancamento
    setCapturaEmLancamento(null)
    setQuickEntryPreset(undefined)
    if (capturaId) {
      // O lançamento já existe (G004). Ligar a captura a ele; se falhar, ela segue pendente e o usuário vê.
      await fetch(`/api/gestor-money/conexoes/capturas/${capturaId}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao: "CONFIRMAR", operacaoRef: feedback.operacaoId }),
      }).catch(() => undefined)
      setVersaoCapturas((v) => v + 1)
    }
    await handleOperationSuccess(feedback)
  }

  const handleOperationSuccess = async (feedback: OperacaoFeedback) => {
    if (perfilTipo !== perfilEmUso.current) return
    setLastFeedback(feedback.mensagem)
    toast({
      title: "Operação registrada",
      description: feedback.mensagem,
    })
    await loadData(perfilTipo, true)
  }

  const isDark = mounted
    ? studioTheme
      ? !["light", "classic", "soft-ice", "neon-ice", "violet-ice", "coffee-cream"].includes(studioTheme.mode)
      : fallbackDark
    : true

  const toggleTheme = () => {
    if (studioTheme) {
      studioTheme.setMode(isDark ? "soft-ice" : "black")
    } else {
      setFallbackDark((d) => !d)
    }
  }

  const perfilAtivo = snapshot?.perfil ?? perfis.find((p) => p.tipo === perfilTipo) ?? null
  const activeNavItem = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0]

  return (
    <div
      className="flex min-h-screen w-full flex-col bg-background text-foreground"
      data-testid="gestor-money-root"
      data-profile-scope={perfilAtivo?.tipo ?? "NONE"}
    >
      {/* Unmistakable synthetic validation banner — NEVER disguise simulated data as real */}
      {gateway.mode === "synthetic" && (
        <div
          data-testid="synthetic-mode-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-foreground"
        >
          <div className="flex items-center gap-2">
            <FlaskConical className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
            <span>
              <strong>AMBIENTE DE DEMONSTRAÇÃO</strong> · Perfis, valores e operações fictícios.
            </span>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Desktop Sidebar Rail */}
        <aside className="sticky top-0 hidden h-screen w-[272px] shrink-0 flex-col border-r border-border bg-card/70 lg:flex">
          <div className="border-b border-border p-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white shadow-sm">
                <Wallet className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-display text-base font-bold leading-tight tracking-tight text-foreground">
                  Gestor Money
                </h1>
              </div>
            </div>

            <div className="mt-4">
              <ProfileSwitcher
                perfis={perfis}
                ativo={perfilAtivo}
                onSelect={handleSelectProfile}
                disabled={loading || perfis.length === 0}
              />
            </div>

            <Button
              type="button"
              className="mt-3.5 w-full rounded-xl font-semibold shadow-sm"
              disabled={!snapshot}
              data-testid="desktop-quick-entry-btn"
              onClick={() => handleOpenQuickEntry("despesa")}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Lançamento rápido
            </Button>
          </div>

          <nav inert={!mounted} className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3" aria-label="Módulos do Gestor Money">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              const active = section === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setSection(item.id)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all",
                    active
                      ? "bg-primary/12 text-primary shadow-xs"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              )
            })}
          </nav>

          <div className="border-t border-border p-3">
            <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/40 px-3 py-2">
              <span className="text-xs font-medium text-muted-foreground">
                Tema {isDark ? "Escuro" : "Claro"}
              </span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8 rounded-lg"
                onClick={toggleTheme}
                data-testid="theme-toggle-desktop"
                aria-label="Alternar tema claro ou escuro"
              >
                {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
              </Button>
            </div>
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Topbar (Desktop & Mobile) */}
          <header className="sticky top-0 z-30 border-b border-border bg-background/95 px-3.5 backdrop-blur-md sm:px-6">
            <div className="flex h-14 items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-teal-700 text-white lg:hidden">
                  <Wallet className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate font-display text-sm font-bold text-foreground sm:text-base">
                    {activeNavItem.label}
                  </h2>
                  {perfilAtivo && (
                    <p className="hidden truncate text-[11px] text-muted-foreground sm:block">
                      {perfilAtivo.nomeExibicao} · {perfilAtivo.subtitulo}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {mode === "real" && (
                  <Button asChild variant="ghost" size="sm" className="h-9 rounded-xl px-2.5 text-muted-foreground hover:text-foreground">
                    <Link href="/dashboard" data-testid="gm-voltar-erp" aria-label="Voltar ao OmniGestão Pro" title="Voltar ao OmniGestão Pro">
                      <ArrowLeft className="h-4 w-4" />
                      <span className="hidden sm:inline">OmniGestão Pro</span>
                    </Link>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 rounded-xl"
                  disabled={loading || refreshing}
                  onClick={() => void loadData(perfilTipo, true)}
                  aria-label="Atualizar dados"
                >
                  <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 rounded-xl lg:hidden"
                  onClick={toggleTheme}
                  data-testid="theme-toggle-mobile"
                  aria-label="Alternar tema"
                >
                  {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
                </Button>
              </div>
            </div>

            {/* Mobile Profile Switcher Sub-row (zero truncation at 390px) */}
            <div className="pb-2.5 lg:hidden">
              <ProfileSwitcher
                perfis={perfis}
                ativo={perfilAtivo}
                onSelect={handleSelectProfile}
                disabled={loading || perfis.length === 0}
              />
            </div>
          </header>

          {/* Operation Feedback Inline Strip */}
          {lastFeedback && (
            <div
              role="status"
              data-testid="operation-feedback-banner"
              className="mx-3.5 mt-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-foreground sm:mx-6"
            >
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {lastFeedback}
              </span>
              <button
                type="button"
                className="text-[11px] underline opacity-80 hover:opacity-100"
                onClick={() => setLastFeedback(null)}
              >
                Fechar
              </button>
            </div>
          )}

          {/* Main Content */}
          <main className="mx-auto w-full max-w-7xl flex-1 px-3.5 py-5 pb-24 sm:px-6 lg:pb-8">
            {loading ? (
              <DashboardSkeleton />
            ) : !snapshot ? (
              /* Honest Real-Mode Boundary: NEVER shows fake data when foundation PR #405 isn't merged */
              <div className="mx-auto max-w-3xl space-y-5 py-4" data-testid="real-boundary-pending-panel">
                <div className="rounded-2xl border border-amber-500/30 bg-card p-6 shadow-sm">
                  <div className="flex items-start gap-3.5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      <ShieldAlert className="h-5 w-5" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="font-display text-lg font-bold text-foreground">
                        {readiness?.state === "READY"
                          ? "Nenhum perfil financeiro disponível"
                          : readiness?.state === "MODULE_DISABLED"
                            ? "Gestor Money desativado"
                            : "Gestor Money indisponível"}
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        {readiness?.state === "READY"
                          ? "Sua conta ainda não tem acesso a um perfil pessoal ou de empresa."
                          : "Tente atualizar a página ou entre em contato com o administrador."}
                      </p>
                    </div>
                  </div>
                </div>

              </div>
            ) : (
              <>
                {section === "dashboard" && (
                  <DashboardView
                    snapshot={snapshot}
                    onOpenQuickEntry={(t, preset) => handleOpenQuickEntry(t, preset)}
                    onNavigate={(target) => setSection(target)}
                  />
                )}
                {section === "dividas" && (
                  <DebtsView
                    snapshot={snapshot}
                    gateway={gateway}
                    onOpenQuickEntry={(t) => handleOpenQuickEntry(t)}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "cartoes" && (
                  <CreditCardsView
                    snapshot={snapshot}
                    gateway={gateway}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "contas" && (
                  <AccountsWalletsView
                    snapshot={snapshot}
                    gateway={gateway}
                    onOpenQuickEntry={(t) => handleOpenQuickEntry(t)}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "categorias" && (
                  <CategoriesView
                    snapshot={snapshot}
                    gateway={gateway}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "comprovantes" && (
                  <ReceiptsView
                    snapshot={snapshot}
                    gateway={gateway}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "relatorios" && <ReportsView snapshot={snapshot} />}
                {section === "conexoes" && (
                  <ConnectionsView
                    demonstracao={gateway.mode === "synthetic"}
                    perfilNome={snapshot.perfil.nomeExibicao}
                    versaoCapturas={versaoCapturas}
                    onAbrirWhatsApp={() => {
                      setAssistantTab("whatsapp")
                      setSection("assistente")
                    }}
                    onLancarCaptura={handleLancarCaptura}
                  />
                )}
                {section === "movimentacoes" && (
                  <TransactionsView key={snapshot.perfil.perfilId} snapshot={snapshot} gateway={gateway} onChanged={handleOperationSuccess} />
                )}
                {section === "assistente" && (
                  <div className="space-y-4">
                    <div role="group" aria-label="Canais do assistente" className="flex flex-wrap gap-2">
                      <Button type="button" variant={assistantTab === "conversa" ? "default" : "outline"} aria-pressed={assistantTab === "conversa"} onClick={() => setAssistantTab("conversa")}>Conversa no app</Button>
                      <Button type="button" variant={assistantTab === "whatsapp" ? "default" : "outline"} aria-pressed={assistantTab === "whatsapp"} onClick={() => setAssistantTab("whatsapp")}>
                        {gateway.mode === "synthetic" ? "WhatsApp e preferências" : "WhatsApp"}
                      </Button>
                    </div>
                    {assistantTab === "conversa" ? (
                      <AssistantConversationView
                        key={snapshot.perfil.perfilId}
                        perfil={snapshot.perfil}
                        demonstracao={gateway.mode === "synthetic"}
                        leituraSimulada={leituraSimulada}
                        onFinanceUpdated={() => void loadData(perfilTipo, true)}
                      />
                    ) : assistenteConfig ? (
                      <AssistantSettingsView
                        key={snapshot.perfil.perfilId}
                        snapshot={snapshot}
                        perfisAutorizados={perfis}
                        config={assistenteConfig}
                        gateway={gateway}
                        pairingActions={resolvedPairingActions}
                        onSaved={handleOperationSuccess}
                        onPairingChanged={() => loadData(perfilTipo, true)}
                      />
                    ) : <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">As configurações do WhatsApp estão indisponíveis.</p>}
                  </div>
                )}
              </>
            )}
          </main>
        </div>
      </div>

      {/* Mobile Fixed Bottom Navigation + Central Quick-Entry FAB */}
      <nav
        inert={!mounted}
        aria-label="Navegação inferior mobile"
        data-testid="mobile-bottom-nav"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg lg:hidden"
      >
        <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center">
          <button
            type="button"
            data-testid="mobile-nav-dashboard"
            onClick={() => setSection("dashboard")}
            className={cn(
              "flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium",
              section === "dashboard" ? "text-primary" : "text-muted-foreground"
            )}
          >
            <LayoutDashboard className="h-5 w-5" />
            <span>Início</span>
          </button>

          <button
            type="button"
            data-testid="mobile-nav-movimentacoes"
            aria-current={section === "movimentacoes" ? "page" : undefined}
            onClick={() => setSection("movimentacoes")}
            className={cn(
              "flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium",
              section === "movimentacoes" ? "text-primary" : "text-muted-foreground"
            )}
          >
            <ArrowLeftRight className="h-5 w-5" />
            <span>Movimentos</span>
          </button>

          <div className="flex items-center justify-center">
            <button
              type="button"
              disabled={!snapshot}
              data-testid="mobile-fab-quick-entry"
              aria-label="Lançamento rápido"
              onClick={() => handleOpenQuickEntry("despesa")}
              className="flex h-12 w-12 -translate-y-2.5 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg ring-4 ring-background transition-transform active:scale-95 disabled:opacity-45"
            >
              <Plus className="h-6 w-6" />
            </button>
          </div>

          <button
            type="button"
            data-testid="mobile-nav-cartoes"
            onClick={() => setSection("cartoes")}
            className={cn(
              "flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium",
              section === "cartoes" ? "text-primary" : "text-muted-foreground"
            )}
          >
            <CreditCard className="h-5 w-5" />
            <span>Cartões</span>
          </button>

          <button
            type="button"
            data-testid="mobile-nav-mais"
            onClick={() => setMobileMoreOpen(true)}
            className={cn(
              "flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium",
              MOBILE_MAIS.includes(section)
                ? "text-primary"
                : "text-muted-foreground"
            )}
          >
            <Menu className="h-5 w-5" />
            <span>Mais</span>
          </button>
        </div>
      </nav>

      {/* Mobile "Mais" Drawer */}
      <Sheet open={mobileMoreOpen} onOpenChange={setMobileMoreOpen}>
        <SheetContent side="bottom" className="rounded-t-3xl pb-8">
          <SheetHeader className="text-left">
            <SheetTitle className="font-display text-base">Módulos do Gestor Money</SheetTitle>
            <SheetDescription>As seções exibem os dados do perfil selecionado.</SheetDescription>
          </SheetHeader>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {NAV_ITEMS.filter((n) =>
              MOBILE_MAIS.includes(n.id)
            ).map(
              (item) => {
                const Icon = item.icon
                const active = section === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`mobile-more-${item.id}`}
                    onClick={() => {
                      setSection(item.id)
                      setMobileMoreOpen(false)
                    }}
                    className={cn(
                      "flex items-center gap-3 rounded-2xl border p-3.5 text-left text-xs font-semibold transition-colors",
                      active
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border bg-card text-foreground"
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                )
              }
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Quick Entry Sheet */}
      {snapshot && (
        <QuickEntrySheet
          open={quickEntryOpen}
          onOpenChange={setQuickEntryOpen}
          initialTab={quickEntryTab}
          presetDividaId={quickEntryDividaId}
          preset={quickEntryPreset}
          snapshot={snapshot}
          gateway={gateway}
          onSuccess={handleQuickEntrySuccess}
        />
      )}
    </div>
  )
}
