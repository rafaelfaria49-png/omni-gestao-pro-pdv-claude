"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { Menu } from "lucide-react"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { useEnterprisePermissions } from "@/lib/auth/use-enterprise-permissions"
import { useLojaAtiva } from "@/lib/loja-ativa"
import { dashboardNavFor, isDashboardRouteActive } from "@/lib/navigation/dashboard-nav-items"
import { cn } from "@/lib/utils"
import { StoreSwitcher } from "./StoreSwitcher"

export function MobileNavSheet() {
  const pathname = usePathname()
  const { storesLoaded, lojaAtivaId, lojas } = useLojaAtiva()
  const [open, setOpen] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => { setReady(true) }, [])

  const perms = useEnterprisePermissions()
  // A resolução inicial da unidade remonta o workspace de operações. Não aceitar
  // um clique que seria perdido nessa troca, nem abrir itens do contexto anterior.
  const contextReady = storesLoaded && (!!lojaAtivaId || (lojas.length === 0 && perms?.platformAuthority === true))

  const sections = useMemo(() => dashboardNavFor(perms), [perms])

  const path = pathname || ""
  const close = () => setOpen(false)

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        type="button"
        className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-panel text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
        aria-label="Abrir menu de navegação"
        disabled={!ready || !contextReady}
      >
        <Menu className="h-4 w-4" strokeWidth={2} />
      </SheetTrigger>
      <SheetContent side="left" className="w-full gap-0 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground sm:max-w-md [&>button:last-child]:right-3 [&>button:last-child]:top-3 [&>button:last-child]:grid [&>button:last-child]:h-11 [&>button:last-child]:w-11 [&>button:last-child]:place-items-center [&>button:last-child_svg]:size-5">
        <SheetHeader className="gap-1 border-b border-sidebar-border px-5 py-4 pr-16 text-left">
          <SheetTitle className="font-display text-xl font-semibold leading-7 text-sidebar-foreground">Menu</SheetTitle>
          <StoreSwitcher variant="sheet" fallback={null} onSwitched={close} />
        </SheetHeader>
        <nav aria-label="Menu" className="scroll-elegant min-h-0 min-w-0 flex-1 overflow-y-auto px-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          {sections.map((section) => (
            <div key={section.id} className="mb-3 min-w-0">
              {section.label ? <p className="px-3 pb-0.5 text-[13px] font-semibold text-muted-foreground">{section.label}</p> : null}
              <div className="grid min-w-0 grid-cols-2 gap-x-1">
                {section.items.map((item) => {
                  const active = isDashboardRouteActive(path, item.to)
                  const Icon = item.icon
                  return (
                    <Link
                      key={item.to}
                      href={item.to}
                      onClick={close}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-[45px] min-w-0 items-center gap-3 rounded-[10px] px-3 text-[15px] leading-5 transition-colors",
                        active ? "bg-primary/10 font-semibold text-[color:color-mix(in_oklab,var(--primary)_72%,var(--sidebar-foreground))]" : "text-sidebar-foreground hover:bg-sidebar-accent",
                      )}
                    >
                      <Icon aria-hidden="true" className="h-5 w-5 shrink-0" strokeWidth={active ? 2 : 1.75} />
                      <span className="min-w-0 break-words">{item.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  )
}
