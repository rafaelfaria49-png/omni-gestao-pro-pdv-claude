import {
  LayoutDashboard,
  Sparkles,
  Megaphone,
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
  Receipt,
  BarChart3,
  ClipboardCheck,
  Calculator,
  ScanSearch,
  Package,
  WalletCards,
  HeartHandshake,
  Wrench,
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
  visible?: (p: EnterprisePermissions) => boolean
  experimental?: boolean
}

export type DashboardNavSection = {
  id: string
  /** O Painel abre o menu sozinho, sem título. */
  label?: string
  items: DashboardNavItem[]
}

const painelNavItems: DashboardNavItem[] = [{ to: "/dashboard", label: "Painel", icon: LayoutDashboard }]

const atendimentoNavItems: DashboardNavItem[] = [
  { to: "/dashboard/vendas", label: "PDV", icon: ShoppingCart, visible: (p) => p.hubs.vendas },
  // Só para quem recebe O.S. no caixa e não entra em Operações (login do caixa).
  { to: "/dashboard/vendas/receber-os", label: "Receber O.S.", icon: Wrench, visible: (p) => p.pdv.receberOs && !p.hubs.operacoes && p.modules?.service === true },
  // Operações V2 e V4 saíram do menu; os endereços continuam abrindo.
  { to: "/dashboard/operacoes-v3", label: "Operações", icon: Activity, visible: (p) => p.hubs.operacoes },
  { to: "/dashboard/vendas-hub", label: "Vendas", icon: Receipt, visible: (p) => p.hubs.vendas },
  { to: "/dashboard/caixa/historico", label: "Histórico de caixa", icon: History, visible: (p) => p.hubs.caixaHistorico },
  { to: "/dashboard/whatsapp", label: "WhatsApp", icon: MessageCircle, visible: (p) => p.hubs.whatsapp },
  // O Marketing IA antigo (/dashboard/marketing-ia) saiu do menu; o endereço continua abrindo.
  { to: "/dashboard/marketing/estudio", label: "Marketing", icon: Megaphone, visible: (p) => p.hubs.marketingIa },
  { to: "/dashboard/marketplace", label: "Marketplace", icon: Store, visible: (p) => p.hubs.marketplace, experimental: true },
  // OMNI-LOYALTY C0 — atalho OCULTO por padrão (NEXT_PUBLIC_LOYALTY_HUB_NAV=1 para mostrar). A rota
  // segue fechada por `canAccessPage` até a regra de acesso ser autorizada; as APIs revalidam a loja.
  ...(loyaltyHubNavEnabled
    ? [{ to: "/dashboard/fidelizacao", label: "Fidelização", icon: HeartHandshake, visible: (p: EnterprisePermissions) => p.admin.configuracoes } satisfies DashboardNavItem]
    : []),
]

const cadastrosNavItems: DashboardNavItem[] = [
  { to: "/dashboard/cadastros-v2", label: "Cadastros", icon: Database, visible: (p) => p.hubs.cadastros },
  // Consulta de estoque do cliente; a navegação interna continua sem esta entrada.
  { to: "/dashboard/estoque", label: "Estoque", icon: Package, visible: (p) => usesClientExperience(p) === true },
  { to: "/dashboard/estoque/inventario", label: "Inventário", icon: ClipboardCheck, visible: (p) => p.hubs.cadastros },
  // COMPAT-PROFISSIONAL-001 — HUB Compat (películas + capinhas). Rota mantida.
  { to: "/dashboard/catalogo-aparelhos", label: "Compat", icon: ScanSearch, visible: (p) => p.hubs.cadastros },
]

const dinheiroNavItems: DashboardNavItem[] = [
  { to: financeiroV2Enabled ? "/dashboard/financeiro-v2" : "/dashboard/financeiro", label: "Financeiro", icon: Wallet, visible: (p) => p.hubs.financeiro },
  // Atalho apenas: mesma permissão que `canAccessPage` já exige da rota. A autorização real
  // (dono do perfil PESSOAL; membro/loja/módulo/piloto do perfil EMPRESA) é server-side em
  // `lib/gastos/access.ts`; com GESTOR_MONEY_ENABLED desligado as APIs respondem 404.
  { to: "/dashboard/gestor-money", label: "Gestor Money", icon: WalletCards, visible: (p) => p.hubs.financeiro },
  { to: "/dashboard/relatorios", label: "Relatórios", icon: BarChart3, visible: (p) => p.hubs.relatorios },
  // Contador HUB (interno) é finance-adjacent: reusa a permissão de Financeiro sem tocar no modelo
  // de permissões. Rota nova em /dashboard/contador — NÃO é o portal externo antigo /contador.
  { to: "/dashboard/contador", label: "Contador", icon: Calculator, visible: (p) => p.hubs.financeiro },
]

const assistentesNavItems: DashboardNavItem[] = [
  { to: "/dashboard/ia-mestre", label: "IA Mestre", icon: Sparkles, visible: (p) => p.workspace.iaMestre },
  { to: "/dashboard/omni-agent", label: "Omni Agent", icon: Bot, visible: (p) => p.workspace.omniAgent },
]

/** Atividades do dia a dia da loja, também usadas no início de quem não vê o painel de gestão. */
export const hubsNavItems: DashboardNavItem[] = [...atendimentoNavItems, ...cadastrosNavItems, ...dinheiroNavItems]

export const administrationNavItems: DashboardNavItem[] = [
  { to: "/dashboard/plataforma", label: "Clientes piloto", icon: Store, visible: (p) => p.platformAuthority === true },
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

/** Fonte única do menu: lateral, foco, celular e busca do topo. */
export const dashboardNavSections: DashboardNavSection[] = [
  { id: "painel", items: painelNavItems },
  { id: "atendimento", label: "Atendimento", items: atendimentoNavItems },
  { id: "cadastros", label: "Cadastros e estoque", items: cadastrosNavItems },
  { id: "dinheiro", label: "Dinheiro", items: dinheiroNavItems },
  { id: "assistentes", label: "Assistentes", items: assistentesNavItems },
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

/** O menu já sem o que a pessoa não pode abrir; grupo vazio não aparece. */
export function dashboardNavFor(perms: EnterprisePermissions | null): DashboardNavSection[] {
  return dashboardNavSections
    .map((s) => ({ ...s, items: filterDashboardNav(s.items, perms) }))
    .filter((s) => s.items.length > 0)
}

export function isDashboardRouteActive(path: string, to: string): boolean {
  if (to === "/vendas-hub")
    return path.startsWith("/vendas-hub") || path.startsWith("/dashboard/vendas-hub")
  // "Receber O.S." mora dentro do endereço do PDV, mas é outro item do menu.
  if (to === "/dashboard/vendas" && path.startsWith("/dashboard/vendas/receber-os")) return false
  if (to === "/dashboard/relatorios") return path === to || path.startsWith(`${to}/`)
  return path === to || (to !== "/dashboard" && to !== "/" && path.startsWith(`${to}/`))
}
