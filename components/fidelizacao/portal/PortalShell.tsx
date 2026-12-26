"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { ArrowLeft, Home, ListOrdered, UserRound, Users } from "lucide-react"
import { cn } from "@/lib/utils"
import { DemoBanner } from "../shared/DemoBanner"

/**
 * Moldura do portal (Variante B · carteira premium escura). O escuro vem do conjunto de tokens do tema
 * `.midnight` aplicado SÓ neste subtree — nenhuma cor fixa e nenhum token global alterado.
 * Mobile-first (base 390 px), alvos ≥ 44 px.
 */
export function PortalFrame({ children, demo }: { children: React.ReactNode; demo: boolean }) {
  return (
    <div className="midnight min-h-dvh bg-background text-foreground [color-scheme:dark]">
      <div className="mx-auto flex min-h-dvh w-full max-w-[430px] min-w-0 flex-col">
        {demo ? <div className="px-4 pt-3"><DemoBanner compact /></div> : null}
        {children}
      </div>
    </div>
  )
}

export function PortalTopBar({ title, back, right }: { title: React.ReactNode; back?: string; right?: React.ReactNode }) {
  return (
    <header className="flex h-15 min-w-0 shrink-0 items-center justify-between gap-2 px-4">
      <div className="flex min-w-0 items-center gap-1">
        {back ? (
          <Link href={back} aria-label="Voltar" className="grid size-11 shrink-0 place-items-center rounded-full outline-none hover:bg-secondary focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <ArrowLeft className="size-5" aria-hidden="true" />
          </Link>
        ) : null}
        <div className="min-w-0 truncate text-base">{title}</div>
      </div>
      {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
    </header>
  )
}

const NAV = [
  { href: "/clube/carteira", label: "Início", icon: Home },
  { href: "/clube/carteira/extrato", label: "Extrato", icon: ListOrdered },
  { href: "/clube/carteira/indicacoes", label: "Indicações", icon: Users },
  { href: "/clube/carteira/perfil", label: "Perfil", icon: UserRound },
] as const

export function PortalBottomNav() {
  const pathname = usePathname() ?? ""
  return (
    <nav aria-label="Navegação do portal" className="sticky bottom-0 mt-auto border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <ul className="grid grid-cols-4">
        {NAV.map((n) => {
          const on = n.href === "/clube/carteira" ? pathname === n.href : pathname.startsWith(n.href)
          const Icon = n.icon
          return (
            <li key={n.href} className="min-w-0">
              <Link href={n.href} aria-current={on ? "page" : undefined}
                className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50", on ? "font-semibold text-primary" : "text-muted-foreground")}>
                <Icon className="size-5" aria-hidden="true" />{n.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export function PortalBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return <main className={cn("flex min-w-0 flex-1 flex-col gap-4 px-5 pb-6 pt-1", className)}>{children}</main>
}
