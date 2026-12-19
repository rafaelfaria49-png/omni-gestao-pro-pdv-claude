/**
 * Permissões enterprise por papel (Fase 1 — matriz fixa, sem ACL granular no banco).
 * Papéis canônicos: admin | gerente | caixa | tecnico | vendedor
 */

import type { Session } from "next-auth"
import { isPlatformSession, type AccessModule } from "@/lib/auth/access-policy"

/** Papéis canônicos derivados do enum Prisma `UserRole` + legado. */
export type EnterpriseRole =
  | "admin"
  | "gerente"
  | "caixa"
  | "tecnico"
  | "vendedor"

export type EnterprisePermissions = {
  modules?: Partial<Record<AccessModule, boolean>>
  platformAuthority?: boolean
  platformOperatorRole?: "PLATFORM_ADMIN" | "PLATFORM_SUPORTE" | null
  billingAccess?: boolean
  /** Painel / workspace geral */
  workspace: { iaMestre: boolean; omniAgent: boolean }
  /** Hubs de negócio */
  hubs: {
    marketingIa: boolean
    whatsapp: boolean
    operacoes: boolean
    cadastros: boolean
    vendas: boolean
    caixaHistorico: boolean
    marketplace: boolean
    financeiro: boolean
    /** Central `/dashboard/relatorios` (vendas + inteligência; financeiro só com hub financeiro). */
    relatorios: boolean
    /** Contador HUB (`/dashboard/contador`) — documentos, competências e pacote (GOAL 010). */
    contador: boolean
  }
  /** Administração */
  admin: { masterConsole: boolean; unidades: boolean; configuracoes: boolean }
  /**
   * Contador HUB — permissões ESPECÍFICAS do domínio (GOAL 014, ajuste G3).
   * `manageExternalAccess`: gerenciar a identidade EXTERNA do contador (convites,
   * vínculos e suspensão/reativação da identidade). Permissão explícita do
   * domínio — NÃO é derivada de `financeiro.edit` (sem fallback silencioso).
   */
  contador: { manageExternalAccess: boolean }
  /** PDV / operações de caixa (APIs devem revalidar) */
  pdv: {
    abrirCaixa: boolean
    fecharCaixa: boolean
    cancelarVenda: boolean
    devolucao: boolean
    /**
     * A3 · D-CAIXA-1: receber OS (integral/parcial) no caixa — só na própria loja, com a sessão
     * de caixa ABERTA, sem acesso ao HUB Operações, a dados técnicos, desconto, estorno ou a prazo.
     */
    receberOs: boolean
    /** A3 · D-CAIXA-2: entregar OS tecnicamente liberada e aprovada pela guarda financeira oficial. */
    entregarOs: boolean
  }
  /** Financeiro (telas + ações sensíveis) */
  financeiro: { view: boolean; edit: boolean; fecharPeriodo: boolean; conciliacao: boolean }
  /** Operações / OS (API + server actions) */
  operacoes: {
    criarOs: boolean
    editarOs: boolean
    entregarOs: boolean
    cancelarOs: boolean
    gerarCobranca: boolean
    checklist: boolean
    retirada: boolean
    garantia: boolean
    /** SEC-02: visualizar e editar custos internos, lucro e margem da OS. */
    verCustos: boolean
  }
  /** Auditoria / logs sensíveis */
  auditoria: boolean
}

const FULL: EnterprisePermissions = {
  workspace: { iaMestre: true, omniAgent: true },
  hubs: {
    marketingIa: true,
    whatsapp: true,
    operacoes: true,
    cadastros: true,
    vendas: true,
    caixaHistorico: true,
    marketplace: true,
    financeiro: true,
    relatorios: true,
    contador: true,
  },
  admin: { masterConsole: true, unidades: true, configuracoes: true },
  contador: { manageExternalAccess: true },
  pdv: { abrirCaixa: true, fecharCaixa: true, cancelarVenda: true, devolucao: true, receberOs: true, entregarOs: true },
  financeiro: { view: true, edit: true, fecharPeriodo: true, conciliacao: true },
  operacoes: {
    criarOs: true,
    editarOs: true,
    entregarOs: true,
    cancelarOs: true,
    gerarCobranca: true,
    checklist: true,
    retirada: true,
    garantia: true,
    verCustos: true,
  },
  auditoria: true,
}

function merge(a: Partial<EnterprisePermissions>, base: EnterprisePermissions = FULL): EnterprisePermissions {
  return {
    workspace: { ...base.workspace, ...a.workspace },
    hubs: { ...base.hubs, ...a.hubs },
    admin: { ...base.admin, ...a.admin },
    contador: { ...base.contador, ...a.contador },
    pdv: { ...base.pdv, ...a.pdv },
    financeiro: { ...base.financeiro, ...a.financeiro },
    operacoes: { ...base.operacoes, ...a.operacoes },
    auditoria: a.auditoria ?? base.auditoria,
  }
}

/** Converte `UserRole` Prisma / string legada para papel canônico. */
export function enterpriseRoleFromUserRole(role: string | undefined | null): EnterpriseRole {
  const r = String(role || "").toUpperCase()
  if (r === "SUPER_ADMIN" || r === "ADMIN") return "admin"
  if (r === "GERENTE") return "gerente"
  if (r === "CAIXA") return "caixa"
  if (r === "TECNICO") return "tecnico"
  if (r === "VENDEDOR") return "vendedor"
  // OPERADOR legado → vendedor (acesso comercial padrão)
  return "vendedor"
}

export function getEnterprisePermissions(role: string | undefined | null): EnterprisePermissions {
  const e = enterpriseRoleFromUserRole(role)
  switch (e) {
    case "admin":
      return FULL
    case "gerente":
      return merge({
        auditoria: true,
        financeiro: { view: true, edit: true, fecharPeriodo: true, conciliacao: true },
        // Capacidade operacional do Contador HUB como permissão EXPLÍCITA do
        // domínio (antes derivada de financeiro.edit — fallback proibido no G3).
        contador: { manageExternalAccess: true },
      })
    case "caixa":
      return merge({
        workspace: { iaMestre: false, omniAgent: false },
        hubs: {
          marketingIa: false,
          whatsapp: true,
          operacoes: false,
          cadastros: false,
          vendas: true,
          caixaHistorico: true,
          marketplace: false,
          financeiro: false,
          relatorios: false,
          contador: false,
        },
        admin: { masterConsole: false, unidades: false, configuracoes: false },
        contador: { manageExternalAccess: false },
        pdv: { abrirCaixa: true, fecharCaixa: true, cancelarVenda: false, devolucao: true, receberOs: true, entregarOs: true },
        financeiro: { view: false, edit: false, fecharPeriodo: false, conciliacao: false },
        operacoes: {
          criarOs: false,
          editarOs: false,
          entregarOs: false,
          cancelarOs: false,
          gerarCobranca: false,
          checklist: false,
          retirada: false,
          garantia: false,
          verCustos: false,
        },
        auditoria: false,
      })
    case "tecnico":
      return merge({
        workspace: { iaMestre: false, omniAgent: false },
        hubs: {
          marketingIa: false,
          whatsapp: false,
          operacoes: true,
          cadastros: true,
          vendas: false,
          caixaHistorico: false,
          marketplace: false,
          financeiro: false,
          relatorios: false,
          contador: false,
        },
        admin: { masterConsole: false, unidades: false, configuracoes: false },
        contador: { manageExternalAccess: false },
        pdv: { abrirCaixa: false, fecharCaixa: false, cancelarVenda: false, devolucao: false, receberOs: false, entregarOs: false },
        financeiro: { view: false, edit: false, fecharPeriodo: false, conciliacao: false },
        operacoes: {
          criarOs: true,
          editarOs: true,
          entregarOs: true,
          cancelarOs: false,
          gerarCobranca: false,
          checklist: true,
          retirada: true,
          garantia: true,
          verCustos: false,
        },
        auditoria: false,
      })
    case "vendedor":
    default:
      return merge({
        // A3 · D-CAIXA: receber/entregar OS no caixa é do Caixa, Gerente e Admin; vendedor não.
        workspace: { iaMestre: false, omniAgent: false },
        hubs: {
          marketingIa: false,
          whatsapp: true,
          operacoes: false,
          cadastros: true,
          vendas: true,
          caixaHistorico: true,
          marketplace: false,
          financeiro: false,
          relatorios: true,
          contador: false,
        },
        admin: { masterConsole: false, unidades: false, configuracoes: false },
        contador: { manageExternalAccess: false },
        pdv: { abrirCaixa: true, fecharCaixa: true, cancelarVenda: false, devolucao: true, receberOs: false, entregarOs: false },
        financeiro: { view: false, edit: false, fecharPeriodo: false, conciliacao: false },
        operacoes: {
          criarOs: false,
          editarOs: false,
          entregarOs: false,
          cancelarOs: false,
          gerarCobranca: false,
          checklist: false,
          retirada: false,
          garantia: false,
          verCustos: false,
        },
        auditoria: false,
      })
  }
}

export function hasModule(session: Session | null, module: AccessModule, storeId?: string | null): boolean {
  if (!session?.user?.id || session.user.mustChangePassword) return false
  if (isPlatformSession(session)) return true
  const ids = storeId?.trim() ? [storeId.trim()] : session.user.allowedStoreIds ?? []
  // Sem contexto explícito, nunca herdar os módulos da loja principal para outra.
  return ids.length > 0 && ids.every((sid) => canAccessStore(session, sid) && session.user.storeModules?.[sid]?.includes(module) === true)
}

export function getPermissionsFromSession(session: Session | null, storeId?: string | null): EnterprisePermissions {
  const platform = isPlatformSession(session) && !session?.user?.mustChangePassword
  const base = getEnterprisePermissions(platform ? "ADMIN" : session?.user?.role)
  const allowed = (m: AccessModule) => hasModule(session, m, storeId)
  const service = allowed("service")
  const finance = allowed("finance")
  const settings = allowed("settings")
  return {
    ...base,
    modules: Object.fromEntries((["home", "pdv", "sales", "cash", "catalog", "stock", "reports", "settings", "service", "deviceCatalog", "ai", "agent", "marketing", "marketplace", "accountant", "whatsapp", "finance", "fiscal", "experiments"] as AccessModule[]).map((m) => [m, allowed(m)])),
    platformAuthority: platform,
    platformOperatorRole: session?.user?.mustChangePassword ? null : (session?.user?.platformOperatorRole ?? null),
    billingAccess: platform || (session?.user.billingAccess === true && !session.user.mustChangePassword),
    workspace: { iaMestre: base.workspace.iaMestre && allowed("ai"), omniAgent: base.workspace.omniAgent && allowed("agent") },
    hubs: {
      marketingIa: base.hubs.marketingIa && allowed("marketing"), whatsapp: base.hubs.whatsapp && allowed("whatsapp"),
      operacoes: base.hubs.operacoes && service, cadastros: base.hubs.cadastros && allowed("catalog"),
      vendas: base.hubs.vendas && (allowed("sales") || allowed("pdv")), caixaHistorico: base.hubs.caixaHistorico && allowed("cash"),
      marketplace: base.hubs.marketplace && allowed("marketplace"), financeiro: base.hubs.financeiro && finance,
      relatorios: base.hubs.relatorios && allowed("reports"), contador: base.hubs.contador && allowed("accountant"),
    },
    admin: { masterConsole: platform, unidades: platform, configuracoes: base.admin.configuracoes && settings },
    contador: { manageExternalAccess: base.contador.manageExternalAccess && allowed("accountant") },
    pdv: Object.fromEntries(Object.entries(base.pdv).map(([k, v]) => [k, v && allowed("pdv")])) as EnterprisePermissions["pdv"],
    financeiro: Object.fromEntries(Object.entries(base.financeiro).map(([k, v]) => [k, v && finance])) as EnterprisePermissions["financeiro"],
    operacoes: Object.fromEntries(Object.entries(base.operacoes).map(([k, v]) => [k, v && service])) as EnterprisePermissions["operacoes"],
    auditoria: base.auditoria && settings,
  }
}

export function canUseModule(session: Session | null, module: AccessModule, storeId?: string | null): boolean {
  if (!hasModule(session, module, storeId)) return false
  const p = getPermissionsFromSession(session, storeId)
  const checks: Partial<Record<AccessModule, boolean>> = {
    ai: p.workspace.iaMestre, agent: p.workspace.omniAgent, marketing: p.hubs.marketingIa,
    marketplace: p.hubs.marketplace, accountant: p.hubs.contador, whatsapp: p.hubs.whatsapp,
    finance: p.hubs.financeiro, catalog: p.hubs.cadastros, stock: p.hubs.cadastros,
    service: p.hubs.operacoes, deviceCatalog: p.hubs.cadastros, fiscal: p.admin.configuracoes,
    pdv: p.hubs.vendas, sales: p.hubs.vendas, cash: p.hubs.caixaHistorico,
    reports: p.hubs.relatorios, settings: p.admin.configuracoes,
  }
  return checks[module] !== false
}

/** Escopo de loja na sessão NextAuth (Fase 1). */
export function canAccessStore(session: Session | null, storeId: string | null | undefined): boolean {
  if (!session?.user?.id || !storeId?.trim() || session.user.mustChangePassword) return false
  if (isPlatformSession(session)) return true
  const ids = session.user.allowedStoreIds ?? []
  return ids.includes(storeId)
}
