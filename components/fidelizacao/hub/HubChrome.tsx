"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { createContext, useContext, useMemo } from "react"
import { useEnterprisePermissions } from "@/lib/auth/use-enterprise-permissions"
import { loyaltyPermissionsFrom, type LoyaltyPermissions, type LoyaltyProgramStatus } from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import { DemoBanner } from "../shared/DemoBanner"
import { StatusPill } from "../shared/StatusPill"
import { HubState } from "./HubStates"

const BASE = "/dashboard/fidelizacao"

export const HUB_AREAS = [
  { href: BASE, label: "Visão geral" },
  { href: `${BASE}/membros`, label: "Membros e CRM" },
  { href: `${BASE}/campanhas`, label: "Campanhas, cupons e indicações" },
  { href: `${BASE}/relatorios`, label: "Relatórios" },
  { href: `${BASE}/configuracoes`, label: "Configurações" },
  { href: `${BASE}/auditoria`, label: "Auditoria e integrações" },
] as const

/** Todas as ações ligadas quando a sessão ainda carrega; a API sempre revalida no servidor. */
const ALL_FALSE: LoyaltyPermissions = { viewHub: false, viewMargins: false, useAtCounter: false, adjustBalance: false, editRules: false, publishRules: false, manageCampaigns: false, viewAudit: false }

const PermsContext = createContext<LoyaltyPermissions>(ALL_FALSE)
export const useLoyaltyPerms = () => useContext(PermsContext)

/**
 * Moldura do HUB: aliases de série dos gráficos (por papel, nunca por posição), faixa de demonstração
 * e o estado "sem permissão". As permissões só escondem botões; a rota segue fechada por `canAccessPage`.
 */
export function HubFrame({ demo, children }: { demo: boolean; children: React.ReactNode }) {
  const p = useEnterprisePermissions()
  const perms = useMemo(() => (p ? loyaltyPermissionsFrom(p) : ALL_FALSE), [p])
  const denied = p !== null && !perms.viewHub
  return (
    <div
      className="mx-auto flex w-full min-w-0 max-w-[1240px] flex-col gap-5 px-4 py-6 lg:px-8"
      style={{ ["--loyalty-series-emitido" as string]: "var(--chart-1)", ["--loyalty-series-usado" as string]: "var(--purple)" }}
    >
      {demo ? <DemoBanner /> : null}
      {denied ? <HubState kind="sem-permissao" /> : <PermsContext.Provider value={perms}>{children}</PermsContext.Provider>}
    </div>
  )
}

export function HubTabs() {
  const pathname = usePathname() ?? BASE
  const active = (href: string) => (href === BASE ? pathname === BASE || pathname === `${BASE}/` : pathname === href || pathname.startsWith(`${href}/`))
  return (
    <nav aria-label="Áreas da Fidelização" className="-mb-px min-w-0 overflow-x-auto border-b border-border">
      <ul className="flex min-w-max gap-6">
        {HUB_AREAS.map((a) => {
          const on = active(a.href)
          return (
            <li key={a.href} className="min-w-0">
              <Link
                href={a.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "inline-flex h-10 items-center whitespace-nowrap border-b-2 px-0.5 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  on ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {a.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export function ProgramStatusPill({ status, redeemEnabled = true }: { status: LoyaltyProgramStatus; redeemEnabled?: boolean }) {
  switch (status) {
    case "ATIVO":
      return redeemEnabled
        ? <StatusPill tone="success">Ativo · acúmulo e resgate ligados</StatusPill>
        : <StatusPill tone="success">Ativo · acúmulo ligado · resgate aguarda parecer fiscal</StatusPill>
    case "ACUMULO_PAUSADO":
      return <StatusPill tone="warning">Acúmulo pausado · resgate continua</StatusPill>
    case "ENCERRANDO":
      return <StatusPill tone="warning">Encerrando · sem novos membros</StatusPill>
    case "ENCERRADO":
      return <StatusPill tone="muted">Encerrado</StatusPill>
  }
}

export function HubPageHeader({
  title,
  eyebrow,
  subtitle,
  actions,
}: {
  title: string
  eyebrow?: string
  subtitle?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <p className="mb-1.5 text-[11px] font-semibold tracking-[0.12em] text-muted-foreground">{eyebrow}</p> : null}
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{title}</h1>
        {subtitle ? <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground">{subtitle}</div> : null}
      </div>
      {actions ? <div className="flex min-w-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  )
}
