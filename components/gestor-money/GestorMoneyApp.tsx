"use client"

import * as React from "react"
import Link from "next/link"
import "./tema.css"
import { StudioThemeContext } from "@/components/theme/ThemeProvider"
import {
  BarChart3,
  ArrowLeftRight,
  ArrowLeft,
  Bell,
  BellRing,
  Fingerprint,
  Bot,
  ChevronRight,
  CalendarSync,
  ChartNoAxesCombined,
  CreditCard,
  FlaskConical,
  House,
  LayoutDashboard,
  LayoutGrid,
  LoaderCircle,
  MessageCircle,
  Mic,
  Moon,
  Paperclip,
  PenLine,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  Smartphone,
  Sun,
  Tag,
  Users,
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
import type { FiltrosMovimentacoes } from "@/lib/gestor-money/transactions"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { EquipeView } from "./EquipeView"
import { ProfilePill, ProfileSwitcher } from "./ProfileSwitcher"
import { DashboardView } from "./DashboardView"
import { QuickEntrySheet, type QuickEntryPreset, type QuickEntryTab } from "./QuickEntrySheet"
import { ConnectionsView, type CapturaPendente } from "./ConnectionsView"
import { DebtsView } from "./DebtsView"
import { CreditCardsView } from "./CreditCardsView"
import { AccountsWalletsView } from "./AccountsWalletsView"
import { CategoriesView } from "./CategoriesView"
import { ContasFixasView } from "./ContasFixasView"
import { PrevisaoView } from "./PrevisaoView"
import { ReportsView } from "./ReportsView"
import { ReceiptsView } from "./ReceiptsView"
import { AssistantSettingsView } from "./AssistantSettingsView"
import { AssistantConversationView } from "./AssistantConversationView"
import { TransactionsView } from "./TransactionsView"
import { versaoDoApp } from "./arquivos"
import { DashboardSkeleton } from "./shared"

export type GestorMoneySection =
  | "dashboard"
  | "movimentacoes"
  | "dividas"
  | "fixas"
  | "previsao"
  | "cartoes"
  | "contas"
  | "categorias"
  | "comprovantes"
  | "relatorios"
  | "assistente"
  | "conexoes"
  | "equipe"

const NAV_ITEMS: Array<{
  id: GestorMoneySection
  label: string
  shortLabel: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: "dashboard", label: "Visão geral", shortLabel: "Início", icon: LayoutDashboard },
  { id: "movimentacoes", label: "Movimentos", shortLabel: "Movimentos", icon: ArrowLeftRight },
  { id: "dividas", label: "Contas a pagar", shortLabel: "A pagar", icon: Scale },
  { id: "fixas", label: "Contas fixas", shortLabel: "Fixas", icon: CalendarSync },
  { id: "previsao", label: "Previsão do mês", shortLabel: "Previsão", icon: ChartNoAxesCombined },
  { id: "cartoes", label: "Cartões de Crédito", shortLabel: "Cartões", icon: CreditCard },
  { id: "contas", label: "Contas e Carteiras", shortLabel: "Contas", icon: Wallet },
  { id: "categorias", label: "Categorias", shortLabel: "Categorias", icon: Tag },
  { id: "comprovantes", label: "Comprovantes", shortLabel: "Anexos", icon: Paperclip },
  { id: "relatorios", label: "Relatórios", shortLabel: "Relatórios", icon: BarChart3 },
  { id: "assistente", label: "Assistente", shortLabel: "Assistente", icon: Bot },
  { id: "conexoes", label: "Conexões", shortLabel: "Conexões", icon: Smartphone },
  { id: "equipe", label: "Quem tem acesso", shortLabel: "Acesso", icon: Users },
]

const MOBILE_MAIS: GestorMoneySection[] = ["dividas", "fixas", "previsao", "contas", "categorias", "comprovantes", "relatorios", "conexoes", "equipe"]
/** Tela de dentro das Conexões: movimentações do banco à espera de conferência. */
const PARA_CONFERIR = "conferir"

/** App Android 1.1+: a barra nativa saiu e estas ações passaram para a página. */
function comandoAndroid(caminho: "captura" | "seguranca" | "tema/claro" | "tema/escuro") {
  window.location.href = `gestormoney://${caminho}`
}

const CHAVE_OCULTAR = "gm-ocultar-valores"

function lerPreferencia(chave: string) {
  try {
    return window.localStorage.getItem(chave)
  } catch {
    return null
  }
}

/** Onde a pessoa está, guardado no histórico do navegador para o Voltar funcionar. */
type EstadoHistoria = { gmSecao?: GestorMoneySection; gmDetalhe?: string; gmMais?: boolean }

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
  /** Tela de dentro da seção: uma fatura, uma dívida ou a conferência. */
  const [detalhe, setDetalhe] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [refreshing, setRefreshing] = React.useState(false)
  const [readiness, setReadiness] = React.useState<IntegrationReadiness | null>(null)
  const [perfis, setPerfis] = React.useState<PerfilResumo[]>([])
  const [perfilTipo, setPerfilTipo] = React.useState<TipoPerfilFinanceiro>("PESSOAL")
  const [snapshot, setSnapshot] = React.useState<ConsultaFinanceiraSnapshot | null>(null)
  const [assistenteConfig, setAssistenteConfig] = React.useState<AssistenteWhatsAppConfig | null>(null)
  const [assistantTab, setAssistantTab] = React.useState<"conversa" | "whatsapp">("conversa")
  const perfilEmUso = React.useRef<TipoPerfilFinanceiro>("PESSOAL")
  const ultimaCarga = React.useRef(0)

  // Quick Entry modal & Mobile "More" sheet
  const [quickEntryOpen, setQuickEntryOpen] = React.useState(false)
  const [quickEntryTab, setQuickEntryTab] = React.useState<QuickEntryTab>("despesa")
  const [mobileMoreOpen, setMobileMoreOpen] = React.useState(false)
  const [quickEntryPreset, setQuickEntryPreset] = React.useState<QuickEntryPreset | undefined>(undefined)
  const [capturaEmLancamento, setCapturaEmLancamento] = React.useState<string | null>(null)
  const [versaoCapturas, setVersaoCapturas] = React.useState(0)
  const [paraConferir, setParaConferir] = React.useState(0)
  const [versaoApp, setVersaoApp] = React.useState<number | null>(null)
  const [tipoMovimentos, setTipoMovimentos] = React.useState<FiltrosMovimentacoes["tipo"]>("")
  const [valoresOcultos, setValoresOcultos] = React.useState(false)
  const topo = React.useRef<HTMLDivElement>(null)
  const naHistoria = React.useRef<EstadoHistoria>({})
  const rolagemDaLista = React.useRef<number | null>(null)

  React.useEffect(() => {
    setMounted(true)
    setValoresOcultos(lerPreferencia(CHAVE_OCULTAR) === "1")
    setVersaoApp(versaoDoApp())
    // Avisos do app Android abrem direto na conferência do banco ou em Contas a pagar.
    const pedida = new URLSearchParams(window.location.search).get("secao")
    const inicial: EstadoHistoria = pedida === "conexoes" ? { gmSecao: "conexoes", gmDetalhe: PARA_CONFERIR }
      : { gmSecao: pedida === "dividas" ? "dividas" : "dashboard" }
    naHistoria.current = inicial
    setSection(inicial.gmSecao!)
    setDetalhe(inicial.gmDetalhe ?? null)
    // O botão Voltar do celular volta de tela em vez de sair do app.
    const voltar = (event: PopStateEvent) => {
      // Com uma folha aberta, o primeiro Voltar só fecha a folha.
      if (!naHistoria.current.gmMais && document.querySelector('[role="dialog"][data-state="open"]')) {
        window.history.pushState(naHistoria.current, "")
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
        return
      }
      const estado: EstadoHistoria = event.state?.gmSecao ? event.state : inicial
      naHistoria.current = estado
      setSection(estado.gmSecao!)
      setDetalhe(estado.gmDetalhe ?? null)
      setMobileMoreOpen(Boolean(estado.gmMais))
    }
    // O app Android esconde os valores ao trancar (Segurança); outra aba aberta também acompanha.
    const preferenciaMudou = (event: StorageEvent) => {
      if (event.key === CHAVE_OCULTAR) setValoresOcultos(lerPreferencia(CHAVE_OCULTAR) === "1")
    }
    window.addEventListener("popstate", voltar)
    window.addEventListener("storage", preferenciaMudou)
    return () => {
      window.removeEventListener("popstate", voltar)
      window.removeEventListener("storage", preferenciaMudou)
    }
  }, [])

  const registrarNaHistoria = (estado: EstadoHistoria, trocar = false) => {
    naHistoria.current = estado
    if (trocar) window.history.replaceState(estado, "")
    else window.history.pushState(estado, "")
  }

  const irPara = (alvo: GestorMoneySection, { aba = "conversa", detalhe: dentro }: { aba?: "conversa" | "whatsapp"; detalhe?: string } = {}) => {
    if (alvo === "assistente") setAssistantTab(aba)
    if (alvo === "movimentacoes") setTipoMovimentos("")
    const estado: EstadoHistoria = { gmSecao: alvo, ...(dentro ? { gmDetalhe: dentro } : {}) }
    const saindoDoMais = Boolean(window.history.state?.gmMais)
    if (saindoDoMais || alvo !== section || (dentro ?? null) !== detalhe) registrarNaHistoria(estado, saindoDoMais)
    rolagemDaLista.current = null
    setMobileMoreOpen(false)
    setSection(alvo)
    setDetalhe(dentro ?? null)
  }

  const abrirDetalhe = (id: string, trocar = false) => {
    if (!detalhe) rolagemDaLista.current = document.scrollingElement?.scrollTop ?? null
    registrarNaHistoria({ gmSecao: section, gmDetalhe: id }, trocar)
    setDetalhe(id)
  }

  const fecharDetalhe = () => {
    if (window.history.state?.gmDetalhe) window.history.back()
    else setDetalhe(null)
  }

  const abrirMovimentos = (tipo: FiltrosMovimentacoes["tipo"] = "") => {
    irPara("movimentacoes")
    setTipoMovimentos(tipo)
  }

  const alternarValores = () => {
    setValoresOcultos(!valoresOcultos)
    try {
      window.localStorage.setItem(CHAVE_OCULTAR, valoresOcultos ? "0" : "1")
    } catch {
      // Sem armazenamento, a escolha vale até sair da página.
    }
  }

  const abrirMais = () => {
    registrarNaHistoria({ gmSecao: section, gmMais: true })
    setMobileMoreOpen(true)
  }

  const fecharMais = () => {
    if (window.history.state?.gmMais) window.history.back()
    setMobileMoreOpen(false)
  }

  React.useEffect(() => {
    // Ao voltar de uma fatura ou dívida, a lista reaparece onde estava.
    if (!detalhe && rolagemDaLista.current !== null && document.scrollingElement) document.scrollingElement.scrollTop = rolagemDaLista.current
    else topo.current?.scrollIntoView?.({ block: "start" })
    if (!detalhe) rolagemDaLista.current = null
  }, [section, detalhe])

  // Sino: movimentações do banco aguardando conferência. Sem o recurso ligado, fica sem número.
  React.useEffect(() => {
    if (gateway.mode !== "real") return
    let ativo = true
    const contar = async () => {
      if (document.visibilityState === "hidden") return
      const res = await fetch("/api/gestor-money/conexoes", { cache: "no-store", credentials: "same-origin" }).catch(() => null)
      const corpo = res?.ok ? await res.json().catch(() => null) as { capturasPendentes?: number } | null : null
      if (ativo) setParaConferir(corpo?.capturasPendentes ?? 0)
    }
    void contar()
    document.addEventListener("visibilitychange", contar)
    return () => {
      ativo = false
      document.removeEventListener("visibilitychange", contar)
    }
  }, [gateway.mode, versaoCapturas, section])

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
    if (detalhe) registrarNaHistoria({ gmSecao: section }, true)
    setDetalhe(null)
    if (section === "equipe") irPara("dashboard")
    setPerfilTipo(novoTipo)
    toast({
      title: `Perfil alterado para ${novoTipo === "PESSOAL" ? "Pessoal" : "Empresa"}`,
    })
  }

  const handleOpenQuickEntry = (tab: QuickEntryTab = "despesa") => {
    setQuickEntryTab(tab)
    setQuickEntryPreset(undefined)
    setCapturaEmLancamento(null)
    setQuickEntryOpen(true)
  }

  /** Abre o lançamento rápido preenchido com a movimentação capturada; nada é gravado até o usuário salvar. */
  const criarPessoal = async () => {
    try {
      await gateway.criarPerfilPessoal()
      // Sem perfil pessoal, a tela abre no da empresa com "Pessoal" ainda como escolha: basta recarregar.
      if (perfilTipo === "PESSOAL") { await loadData("PESSOAL"); toast({ title: "Seu perfil pessoal está pronto" }) } else handleSelectProfile("PESSOAL")
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : "Não foi possível criar agora. Tente de novo.", variant: "destructive" })
    }
  }
  /** Só depois de carregar: sem lista, a falta do perfil pode ser só falha de conexão. */
  const onCriarPessoal = perfis.length > 0 && !perfis.some((p) => p.tipo === "PESSOAL") ? () => void criarPessoal() : undefined

  const handleLancarCaptura = (c: CapturaPendente) => {
    setQuickEntryTab(c.direcao === "ENTRADA" ? "receita" : "despesa")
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
    toast({ title: feedback.mensagem })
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

  const noAppAndroid = versaoApp !== null && versaoApp >= 101
  /** O app passou a salvar planilhas na versão 1.2. */
  const podeBaixarPlanilha = versaoApp === null || versaoApp >= 102
  const perfilAtivo = snapshot?.perfil ?? perfis.find((p) => p.tipo === perfilTipo) ?? null
  /** Acesso da equipe é só do perfil da empresa; o pessoal é de uma pessoa só. */
  const itensVisiveis = NAV_ITEMS.filter((n) => n.id !== "equipe" || perfilAtivo?.tipo === "EMPRESA")
  const activeNavItem = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0]
  /** No celular a conversa ocupa a tela inteira, sem menu inferior. */
  const emConversa = section === "assistente" && assistantTab === "conversa" && (loading || Boolean(snapshot))

  const emDetalhe = !loading && Boolean(snapshot && detalhe) && (
    section === "dividas" ? snapshot!.dividas.some((d) => d.id === detalhe)
      : section === "cartoes" ? snapshot!.cartoes.some((c) => c.ciclos.some((f) => f.id === detalhe))
        : section === "conexoes" && detalhe === PARA_CONFERIR
  )

  // As barras do sistema acompanham o tema da página.
  React.useEffect(() => {
    if (mounted && noAppAndroid) comandoAndroid(isDark ? "tema/escuro" : "tema/claro")
  }, [mounted, noAppAndroid, isDark])

  const itensMais: Array<{ id: string; rotulo: string; icone: React.ComponentType<{ className?: string }>; ativo?: boolean; abrir: () => void }> = [
    ...MOBILE_MAIS.filter((id) => itensVisiveis.some((n) => n.id === id)).map((id) => {
      const item = NAV_ITEMS.find((n) => n.id === id)!
      return { id, rotulo: item.label, icone: item.icon, ativo: section === id, abrir: () => irPara(id) }
    }),
    { id: "assistente", rotulo: "Assistente no WhatsApp", icone: MessageCircle, ativo: section === "assistente", abrir: () => irPara("assistente", { aba: "whatsapp" }) },
    ...(noAppAndroid ? [{ id: "captura", rotulo: "Avisos do banco", icone: BellRing, abrir: () => comandoAndroid("captura") }] : []),
    // A tranca por digital chegou na versão 1.2 do app.
    ...(versaoApp !== null && versaoApp >= 102 ? [{ id: "seguranca", rotulo: "Segurança", icone: Fingerprint, abrir: () => comandoAndroid("seguranca") }] : []),
  ]

  const itensNavegacao = [
    { id: "dashboard", rotulo: "Início", icone: House, ativo: section === "dashboard", abrir: () => irPara("dashboard") },
    { id: "movimentacoes", rotulo: "Movimentos", icone: ArrowLeftRight, ativo: section === "movimentacoes", abrir: () => irPara("movimentacoes") },
    { id: "assistente", rotulo: "Assistente", icone: Mic, ativo: false, abrir: () => irPara("assistente") },
    { id: "cartoes", rotulo: "Cartões", icone: CreditCard, ativo: section === "cartoes", abrir: () => irPara("cartoes") },
    { id: "mais", rotulo: "Mais", icone: LayoutGrid, ativo: MOBILE_MAIS.includes(section) || section === "assistente", abrir: abrirMais },
  ]

  return (
    <div
      ref={topo}
      className={cn("gm-tema flex min-h-dvh w-full flex-col bg-background text-foreground", emConversa && "max-lg:h-dvh max-lg:min-h-0 max-lg:overflow-hidden")}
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
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                <Wallet className="size-5" />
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
                onCriarPessoal={onCriarPessoal}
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
            {itensVisiveis.map((item) => {
              const Icon = item.icon
              const active = section === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => irPara(item.id)}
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
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Topo do celular: uma linha só. Na conversa, vira o cabeçalho dela. */}
          <header className={cn("gm-toque sticky top-0 z-30 shrink-0 bg-background/95 backdrop-blur-md lg:hidden", emConversa && "border-b border-border bg-card", emDetalhe && "hidden")}>
            <div className={cn("mx-auto flex h-16 items-center gap-2 px-3.5 sm:px-6", emConversa && "max-w-3xl pl-1.5 sm:pl-3")}>
              {emConversa ? (
                <>
                  <Button type="button" size="icon" variant="ghost" className="gm-toque-pilula w-12 shrink-0" aria-label="Voltar" data-testid="mobile-assistente-voltar" onClick={() => { if (window.history.state?.gmSecao) window.history.back(); else setSection("dashboard") }}>
                    <ArrowLeft className="size-6" />
                  </Button>
                  <div className="min-w-0 flex-1">
                    <h1 className="font-display text-lg font-semibold leading-tight tracking-tight">Assistente</h1>
                    <p className="truncate text-[13px] text-muted-foreground">Voz, foto ou texto</p>
                  </div>
                </>
              ) : (
                <h1 className="sr-only">{activeNavItem.label}</h1>
              )}
              <ProfilePill perfis={perfis} ativo={perfilAtivo} onSelect={handleSelectProfile} onCriarPessoal={onCriarPessoal} disabled={loading || perfis.length === 0} semIcone={emConversa} />
              {!emConversa && (
                <Button type="button" size="icon" variant="ghost" data-testid="mobile-sino" className="gm-toque-pilula relative ml-auto w-12" onClick={() => irPara("conexoes", { detalhe: PARA_CONFERIR })}
                  aria-label={paraConferir ? `${paraConferir} ${paraConferir === 1 ? "movimentação" : "movimentações"} do banco para conferir` : "Movimentações do banco"}>
                  <Bell className="size-6" />
                  {paraConferir > 0 && <span aria-hidden="true" className="absolute right-0.5 top-1 min-w-5 rounded-full bg-destructive px-1 text-center text-[11px] font-bold leading-5 text-destructive-foreground">{paraConferir > 99 ? "99+" : paraConferir}</span>}
                </Button>
              )}
            </div>
          </header>

          {/* Topo do computador */}
          <header className="sticky top-0 z-30 hidden border-b border-border bg-background/95 px-6 backdrop-blur-md lg:block">
            <div className="flex h-14 items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="min-w-0">
                  <h2 className="truncate font-display text-sm font-bold text-foreground sm:text-base">
                    {activeNavItem.label}
                  </h2>
                  {perfilAtivo && (
                    <p className="truncate text-[11px] text-muted-foreground">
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
                      <span>OmniGestão Pro</span>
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
              </div>
            </div>
          </header>

          {/* Main Content */}
          <main className={cn("mx-auto w-full max-w-7xl flex-1 px-3.5 pb-28 pt-2 sm:px-6 lg:pb-8 lg:pt-5", emConversa && "max-lg:flex max-lg:min-h-0 max-lg:max-w-none max-lg:flex-col max-lg:p-0")}>
            {loading && emConversa ? (
              <p role="status" className="m-auto flex items-center gap-2 text-[15px] text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-5 motion-safe:animate-spin" />Carregando…</p>
            ) : loading ? (
              <DashboardSkeleton />
            ) : !snapshot ? (
              /* Honest Real-Mode Boundary: NEVER shows fake data when foundation PR #405 isn't merged */
              <div className="mx-auto max-w-3xl space-y-5 py-4" data-testid="real-boundary-pending-panel">
                <div className="rounded-2xl border border-amber-500/30 bg-card p-6 shadow-sm">
                  <div className="flex items-start gap-3.5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      <ShieldAlert className="size-5" />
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
                          ? "Peça o acesso a um administrador da loja. Se ele também não vê, o Gestor Money ainda não foi liberado para ela."
                          : "Tente atualizar a página ou entre em contato com o administrador."}
                      </p>
                    </div>
                  </div>
                </div>

              </div>
            ) : (
              <>
                {(section === "dashboard" || (section === "equipe" && snapshot.perfil.tipo !== "EMPRESA")) && (
                  <DashboardView
                    key={snapshot.perfil.perfilId}
                    snapshot={snapshot}
                    gateway={gateway}
                    paraConferir={paraConferir}
                    oculto={valoresOcultos}
                    onAlternarOculto={alternarValores}
                    onOpenQuickEntry={(t) => handleOpenQuickEntry(t)}
                    onNavigate={(target) => irPara(target, target === "conexoes" ? { detalhe: PARA_CONFERIR } : {})}
                    onAbrirMovimentos={abrirMovimentos}
                    onChanged={handleOperationSuccess}
                  />
                )}
                {section === "dividas" && (
                  <DebtsView
                    key={snapshot.perfil.perfilId}
                    snapshot={snapshot}
                    gateway={gateway}
                    oculto={valoresOcultos}
                    detalhe={emDetalhe ? detalhe : null}
                    onAbrirDetalhe={abrirDetalhe}
                    onVoltar={fecharDetalhe}
                    onOpenQuickEntry={(t) => handleOpenQuickEntry(t)}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "fixas" && (
                  <ContasFixasView key={snapshot.perfil.perfilId} snapshot={snapshot} gateway={gateway} oculto={valoresOcultos} onMutationSuccess={handleOperationSuccess} />
                )}
                {section === "previsao" && (
                  <PrevisaoView key={snapshot.perfil.perfilId} snapshot={snapshot} oculto={valoresOcultos} onContasFixas={() => irPara("fixas")} />
                )}
                {section === "cartoes" && (
                  <CreditCardsView
                    key={snapshot.perfil.perfilId}
                    snapshot={snapshot}
                    gateway={gateway}
                    oculto={valoresOcultos}
                    detalhe={emDetalhe ? detalhe : null}
                    onAbrirDetalhe={abrirDetalhe}
                    onVoltar={fecharDetalhe}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "contas" && (
                  <AccountsWalletsView
                    key={snapshot.perfil.perfilId}
                    snapshot={snapshot}
                    gateway={gateway}
                    oculto={valoresOcultos}
                    onOpenQuickEntry={(t) => handleOpenQuickEntry(t)}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "categorias" && (
                  <CategoriesView
                    key={snapshot.perfil.perfilId}
                    snapshot={snapshot}
                    gateway={gateway}
                    oculto={valoresOcultos}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "comprovantes" && (
                  <ReceiptsView
                    key={snapshot.perfil.perfilId}
                    snapshot={snapshot}
                    gateway={gateway}
                    oculto={valoresOcultos}
                    onMutationSuccess={handleOperationSuccess}
                  />
                )}
                {section === "relatorios" && <ReportsView key={snapshot.perfil.perfilId} snapshot={snapshot} gateway={gateway} oculto={valoresOcultos} podeBaixarPlanilha={podeBaixarPlanilha} />}
                {section === "conexoes" && (
                  <ConnectionsView
                    demonstracao={gateway.mode === "synthetic"}
                    perfilNome={snapshot.perfil.nomeExibicao}
                    versaoCapturas={versaoCapturas}
                    onAbrirWhatsApp={() => irPara("assistente", { aba: "whatsapp" })}
                    onLancarCaptura={handleLancarCaptura}
                    oculto={valoresOcultos}
                    conferindo={emDetalhe}
                    onConferir={() => abrirDetalhe(PARA_CONFERIR)}
                    onVoltar={fecharDetalhe}
                    onAvisosDoBanco={noAppAndroid ? () => comandoAndroid("captura") : undefined}
                  />
                )}
                {section === "equipe" && snapshot.perfil.tipo === "EMPRESA" && <EquipeView key={snapshot.perfil.perfilId} storeId={snapshot.perfil.storeId} gateway={gateway} />}
                {section === "movimentacoes" && (
                  <TransactionsView key={`${snapshot.perfil.perfilId}:${tipoMovimentos}`} snapshot={snapshot} gateway={gateway} onChanged={handleOperationSuccess}
                    tipoInicial={tipoMovimentos} oculto={valoresOcultos} podeBaixarPlanilha={podeBaixarPlanilha} />
                )}
                {section === "assistente" && (
                  <div className={cn("space-y-4", emConversa && "max-lg:flex max-lg:min-h-0 max-lg:flex-1 max-lg:flex-col max-lg:space-y-0")}>
                    <div role="group" aria-label="Canais do assistente" className={cn("gm-toque gm-toque-menor gm-toque-pilula flex flex-wrap gap-2", emConversa && "max-lg:hidden")}>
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
                        onLancarManual={() => handleOpenQuickEntry("despesa")}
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

      {/* Menu inferior do celular: o Assistente no centro, que é a ação mais usada */}
      <nav
        inert={!mounted}
        aria-label="Navegação inferior mobile"
        data-testid="mobile-bottom-nav"
        className={cn("fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card px-1 pb-[env(safe-area-inset-bottom)] lg:hidden", (emConversa || emDetalhe) && "hidden")}
      >
        <div className="mx-auto grid h-[4.5rem] max-w-md grid-cols-[1fr_1.2fr_1.1fr_1.2fr_1fr]">
          {itensNavegacao.map(({ id, rotulo, icone: Icone, ativo, abrir }) => (
            <button
              key={id}
              type="button"
              data-testid={`mobile-nav-${id}`}
              aria-current={ativo && id !== "mais" ? "page" : undefined}
              aria-haspopup={id === "mais" ? "dialog" : undefined}
              onClick={abrir}
              className={cn(
                "flex min-w-0 flex-col items-center justify-end gap-1 pb-2.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                ativo ? "font-semibold text-primary" : "text-muted-foreground",
                id === "assistente" && "font-semibold text-foreground"
              )}
            >
              {id === "assistente" ? (
                <span className="-mt-7 grid h-14 w-14 shrink-0 place-items-center rounded-[1.35rem] bg-primary text-primary-foreground shadow-lg shadow-primary/25 ring-4 ring-background transition-transform active:scale-95 motion-reduce:transition-none">
                  <Icone className="h-7 w-7" />
                </span>
              ) : (
                <Icone className="h-6 w-6 shrink-0" />
              )}
              <span>{rotulo}</span>
            </button>
          ))}
        </div>
      </nav>

      {/* "Mais" do celular */}
      <Sheet open={mobileMoreOpen} onOpenChange={(aberto) => { if (!aberto) fecharMais() }}>
        <SheetContent side="bottom" className="gm-toque max-h-[92dvh] gap-3 overflow-y-auto rounded-t-3xl px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 dark:bg-background lg:hidden [&>button:last-child]:p-3.5 [&>button:last-child]:right-1 [&>button:last-child]:top-1">
          <SheetHeader className="p-0 text-left">
            <SheetTitle className="font-display text-xl font-semibold tracking-tight">Mais</SheetTitle>
            <SheetDescription className="sr-only">Outras telas e ajustes do Gestor Money.</SheetDescription>
          </SheetHeader>
          <Button type="button" disabled={!snapshot} data-testid="mobile-lancar-manual" className="gm-toque-principal w-full shrink-0 font-semibold" onClick={() => { fecharMais(); handleOpenQuickEntry("despesa") }}>
            <PenLine className="size-5" />Lançar manualmente
          </Button>
          <ul className="shrink-0 divide-y divide-border rounded-2xl border border-border bg-card px-3.5">
            {itensMais.map(({ id, rotulo, icone: Icone, ativo, abrir }) => (
              <li key={id}>
                <button
                  type="button"
                  data-testid={`mobile-more-${id}`}
                  aria-current={ativo ? "page" : undefined}
                  onClick={abrir}
                  className={cn("flex h-13 w-full items-center gap-3 text-left text-[15px] font-medium focus-visible:outline-2 focus-visible:outline-ring", ativo && "font-semibold text-primary")}
                >
                  <Icone className="h-5 w-5 shrink-0 text-accent-foreground" />
                  <span className="min-w-0 flex-1 truncate">{rotulo}</span>
                  <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
          <div className="grid shrink-0 auto-cols-fr grid-flow-col gap-2 [--density-control-h:4rem] [--density-control-text:0.8125rem] [&>*]:min-w-0 [&>*]:flex-col [&>*]:bg-card">
            <Button type="button" variant="outline" disabled={loading || refreshing} onClick={() => { fecharMais(); void loadData(perfilTipo, true) }}><RefreshCw className="size-5" />Atualizar</Button>
            <Button type="button" variant="outline" data-testid="theme-toggle-mobile" onClick={toggleTheme}>{isDark ? <Sun className="size-5" /> : <Moon className="size-5" />}{isDark ? "Tema claro" : "Tema escuro"}</Button>
            {mode === "real" && (
              <Button asChild variant="outline">
                <Link href="/dashboard" aria-label="Voltar ao OmniGestão Pro"><ArrowLeft className="size-5" />OmniGestão</Link>
              </Button>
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
          preset={quickEntryPreset}
          snapshot={snapshot}
          gateway={gateway}
          onSuccess={handleQuickEntrySuccess}
          onCriarConta={() => { setQuickEntryOpen(false); irPara("contas") }}
        />
      )}
    </div>
  )
}
