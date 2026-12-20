import {
  LayoutDashboard,
  Sparkles,
  Megaphone,
  Crown,
  ShoppingCart,
  Activity,
  Wallet,
  Network,
  Settings,
  Store,
  MessageCircle,
  Database,
  Bot,
  History,
  BarChart3,
  ClipboardCheck,
  Calculator,
  ScanSearch,
  Package,
  WalletCards,
  HeartHandshake,
  type LucideIcon,
} from "lucide-react"
import { usesClientExperience } from "@/lib/navigation/client-experience"
import { financeiroV2Enabled, roadmapHubsEnabled } from "@/lib/feature-flags"
import type { EnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import { canAccessPage } from "@/lib/auth/page-access"
import { loyaltyHubNavEnabled } from "@/lib/loyalty/flags"

export type DashboardNavItem = {
  to: string
  label: string
  icon: LucideIcon
  badge?: string
  /** Subtítulo curto opcional exibido abaixo do título sem truncar o rótulo principal. */
  subtitle?: string
  visible?: (p: EnterprisePermissions) => boolean
  experimental?: boolean
}

export type DashboardNavSection = {
  id: string
  label: string
  items: DashboardNavItem[]
}

export const workspaceNavItems: DashboardNavItem[] = [
  { to: "/dashboard", label: "Painel Inicial", icon: LayoutDashboard },
  {
    to: "/dashboard/ia-mestre",
    label: "IA Mestre",
    icon: Sparkles,
    badge: "AI",
    visible: (p) => p.workspace.iaMestre,
  },
  {
    to: "/dashboard/omni-agent",
    label: "Omni Agent HUB",
    icon: Bot,
    badge: "AI",
    visible: (p) => p.workspace.omniAgent,
  },
]

export const hubsNavItems: DashboardNavItem[] = [
  { to: "/dashboard/vendas", label: "PDV Clássico", icon: ShoppingCart, visible: (p) => p.hubs.vendas },
  {
    to: "/dashboard/operacoes-v3",
    label: "Operações HUB",
    icon: Activity,
    badge: "V3",
    visible: (p) => p.hubs.operacoes,
  },
  {
    to: "/dashboard/operacoes-v4-preview",
    label: "Operações V4",
    icon: Activity,
    badge: "Beta",
    visible: (p) => p.hubs.operacoes,
  },
  {
    to: "/dashboard/operacoes-v2",
    label: "Operações V2",
    icon: Activity,
    badge: "Legado",
    visible: (p) => p.hubs.operacoes,
  },
  {
    to: "/dashboard/marketing-ia",
    label: "Marketing IA",
    icon: Megaphone,
    badge: "AI",
    visible: (p) => p.hubs.marketingIa,
    experimental: true,
  },
  { to: "/dashboard/whatsapp", label: "WhatsApp HUB", icon: MessageCircle, visible: (p) => p.hubs.whatsapp },
  { to: "/dashboard/cadastros-v2", label: "Cadastros HUB", icon: Database, visible: (p) => p.hubs.cadastros },
  {
    // Consulta de estoque do cliente; a navegação interna continua sem esta entrada.
    to: "/dashboard/estoque",
    label: "Estoque",
    icon: Package,
    visible: (p) => usesClientExperience(p) === true,
  },
  {
    to: "/dashboard/estoque/inventario",
    label: "Inventário Assistido",
    icon: ClipboardCheck,
    visible: (p) => p.hubs.cadastros,
  },
  {
    to: "/dashboard/catalogo-aparelhos",
    // COMPAT-PROFISSIONAL-001 — HUB Compat (películas + capinhas). Rota mantida.
    label: "Compat",
    subtitle: "Películas · Capinhas",
    icon: ScanSearch,
    visible: (p) => p.hubs.cadastros,
  },
  { to: "/dashboard/vendas-hub", label: "Vendas HUB", icon: ShoppingCart, visible: (p) => p.hubs.vendas },
  {
    to: "/dashboard/caixa/historico",
    label: "Histórico de Caixa",
    icon: History,
    visible: (p) => p.hubs.caixaHistorico,
  },
  {
    to: "/dashboard/marketplace",
    label: "Marketplace",
    icon: Store,
    visible: (p) => p.hubs.marketplace,
    experimental: true,
  },
  ...(financeiroV2Enabled
    ? [
        {
          to: "/dashboard/financeiro-v2",
          label: "Financeiro HUB",
          icon: Wallet,
          visible: (p: EnterprisePermissions) => p.hubs.financeiro,
        } satisfies DashboardNavItem,
      ]
    : [
        {
          to: "/dashboard/financeiro",
          label: "Financeiro HUB",
          icon: Wallet,
          visible: (p: EnterprisePermissions) => p.hubs.financeiro,
        } satisfies DashboardNavItem,
      ]),
  {
    to: "/dashboard/gestor-money",
    label: "Gestor Money",
    icon: WalletCards,
    subtitle: "Finanças pessoais e empresariais",
    // Atalho apenas: mesma permissão que `canAccessPage` já exige da rota. A autorização real
    // (dono do perfil PESSOAL; membro/loja/módulo/piloto do perfil EMPRESA) é server-side em
    // `lib/gastos/access.ts`; com GESTOR_MONEY_ENABLED desligado as APIs respondem 404.
    visible: (p) => p.hubs.financeiro,
  },
  {
    to: "/dashboard/contador",
    label: "Contador HUB",
    icon: Calculator,
    badge: "Preview",
    // Contador HUB (interno) é finance-adjacent: reusa a permissão de Financeiro
    // sem tocar no modelo de permissões. Rota nova em /dashboard/contador — NÃO é
    // o portal externo antigo /contador.
    visible: (p) => p.hubs.financeiro,
  },
  // OMNI-LOYALTY C0 — atalho OCULTO por padrão (NEXT_PUBLIC_LOYALTY_HUB_NAV=1 para mostrar). A rota
  // segue fechada por `canAccessPage` até a regra de acesso ser autorizada; as APIs revalidam a loja.
  ...(loyaltyHubNavEnabled
    ? [
        {
          to: "/dashboard/fidelizacao",
          label: "Fidelização",
          subtitle: "Clube de vantagens",
          icon: HeartHandshake,
          badge: "Piloto",
          visible: (p: EnterprisePermissions) => p.admin.configuracoes,
        } satisfies DashboardNavItem,
      ]
    : []),
  {
    to: "/dashboard/relatorios",
    label: "Relatórios",
    icon: BarChart3,
    visible: (p) => p.hubs.relatorios,
  },
]

export const administrationNavItems: DashboardNavItem[] = [
  { to: "/dashboard/plataforma", label: "Clientes piloto", icon: Store, visible: (p) => p.platformAuthority === true },
  {
    to: "/dashboard/master-console",
    label: "Master Console",
    icon: Crown,
    visible: (p) => p.admin.masterConsole,
  },
  {
    to: "/dashboard/unidades",
    label: "Gestão da Rede",
    icon: Network,
    visible: (p) => p.admin.unidades,
  },
  {
    to: "/dashboard/configuracoes",
    label: "Configurações",
    icon: Settings,
    visible: (p) => p.admin.configuracoes,
  },
]

export const dashboardNavSections: DashboardNavSection[] = [
  { id: "workspace", label: "Workspace", items: workspaceNavItems },
  { id: "hubs", label: "Hubs", items: hubsNavItems },
  { id: "admin", label: "Administração", items: administrationNavItems },
]

export function filterDashboardNav(
  items: DashboardNavItem[],
  perms: EnterprisePermissions | null,
): DashboardNavItem[] {
  return items.filter((i) => {
    if (i.experimental && !roadmapHubsEnabled) return false
    if (!perms || !canAccessPage(perms, i.to)) return false
    return i.visible ? i.visible(perms) : true
  })
}

export function isDashboardRouteActive(path: string, to: string): boolean {
  if (to === "/vendas-hub")
    return path.startsWith("/vendas-hub") || path.startsWith("/dashboard/vendas-hub")
  if (to === "/dashboard/relatorios") return path === to || path.startsWith(`${to}/`)
  return path === to || (to !== "/dashboard" && to !== "/" && path.startsWith(`${to}/`))
}
