"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useMemo } from "react";
import { PanelLeftClose, Pin } from "lucide-react";
import { cn } from "@/lib/utils";
import { useEnterprisePermissions } from "@/lib/auth/use-enterprise-permissions";
import { useSidebarCollapsed } from "@/hooks/use-sidebar-collapsed";
import { CollapsibleHoverRail } from "@/components/ui/collapsible-hover-rail";
import { WORKSPACE_OVERLAY_PRIORITY } from "@/lib/workspace-overlay-orchestrator";
import { StoreSwitcher } from "./StoreSwitcher";
import { dashboardNavFor, isDashboardRouteActive } from "@/lib/navigation/dashboard-nav-items";

export function Sidebar({ focusMode = false }: { focusMode?: boolean }) {
  const pathname = usePathname();
  const { collapsed, setCollapsed } = useSidebarCollapsed();

  const perms = useEnterprisePermissions();

  const sections = useMemo(() => dashboardNavFor(perms), [perms]);

  const roleSubtitle = perms?.platformAuthority ? "Admin · Plataforma" : "Acesso da loja";

  const rowClasses = (active: boolean) =>
    cn(
      "flex min-h-[33px] min-w-0 items-center rounded-lg px-2.5 text-[13.5px] leading-snug transition-colors duration-150",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/60",
      active ? "bg-primary/10 font-semibold text-[color:color-mix(in_oklab,var(--primary)_72%,var(--sidebar-foreground))]" : "font-medium text-sidebar-foreground hover:bg-sidebar-accent",
    );

  if (focusMode) {
    return (
      <CollapsibleHoverRail
        ariaLabel="Navegação principal"
        compactWidth={56}
        expandedWidth={224}
        overlayId="global-nav"
        overlayGroup="workspace-left"
        priority={WORKSPACE_OVERLAY_PRIORITY["global-nav"]}
        panelClassName="!bg-sidebar"
      >
        {({ expanded, pinned, togglePinned, collapse }) => (
          <div className="flex h-full w-[224px] flex-col text-sidebar-foreground">
            <div className="flex h-14 shrink-0 items-center border-b border-sidebar-border px-3">
              <button
                type="button"
                onClick={togglePinned}
                aria-label={expanded ? (pinned ? "Desafixar menu" : "Fixar menu aberto") : "Expandir menu"}
                aria-pressed={pinned}
                className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-lg ring-1 ring-sidebar-border/80 shadow-xs"
              >
                <Image src="/omni-gestao-pro-icon.svg" alt="OmniGestão" width={28} height={28} className="h-7 w-7" />
              </button>
              <div className={cn("ml-2.5 min-w-0 flex-1 leading-tight transition-opacity", expanded ? "opacity-100" : "opacity-0")}>
                <div className="truncate font-display text-[13px] font-semibold tracking-tight text-sidebar-foreground">
                  OmniGestão Pro
                </div>
                <div className="truncate text-[10.5px] text-muted-foreground">Workspace em foco</div>
              </div>
              {expanded ? (
                <button
                  type="button"
                  onClick={togglePinned}
                  aria-label={pinned ? "Desafixar menu aberto" : "Fixar menu aberto"}
                  aria-pressed={pinned}
                  title={pinned ? "Desafixar" : "Fixar aberto"}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
                >
                  <Pin className={cn("h-3.5 w-3.5", pinned && "fill-current text-primary")} />
                </button>
              ) : null}
            </div>
            <nav className="scroll-elegant min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
              {sections.map((section) => (
                <div key={section.id} className="mb-3">
                  {section.label ? (
                    <div className={cn("truncate px-2.5 pb-1 text-[12.5px] font-semibold text-muted-foreground transition-opacity", expanded ? "opacity-100" : "opacity-0")}>
                      {section.label}
                    </div>
                  ) : null}
                  {section.items.map((item) => {
                    const active = isDashboardRouteActive(pathname || "", item.to);
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.to}
                        href={item.to}
                        onClick={collapse}
                        title={!expanded ? item.label : undefined}
                        aria-current={active ? "page" : undefined}
                        className={rowClasses(active)}
                      >
                        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={active ? 2 : 1.75} />
                        <span className={cn("ml-2.5 min-w-0 flex-1 truncate transition-opacity", expanded ? "opacity-100" : "opacity-0")}>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              ))}
            </nav>
          </div>
        )}
      </CollapsibleHoverRail>
    );
  }

  return (
    <aside
      aria-hidden={collapsed}
      className={cn(
        "hidden lg:flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width,opacity] duration-200 ease-out motion-reduce:transition-none overflow-hidden",
        collapsed ? "w-0 border-r-0 opacity-0 pointer-events-none invisible" : "w-[228px] opacity-100",
      )}
    >
      {/* Container interno com largura fixa impede quebra/reajuste de texto durante a transição expandir↔recolher */}
      <div className="flex h-full w-[228px] flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-sidebar-border px-3">
          <div className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg ring-1 ring-sidebar-border/80 shadow-xs">
            <Image src="/omni-gestao-pro-icon.svg" alt="OmniGestão Logo" width={32} height={32} className="h-8 w-8" />
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate font-display text-[13.5px] font-semibold tracking-tight text-sidebar-foreground">
              OmniGestão Pro
            </div>
            <StoreSwitcher
              fallback={
                <div className="mt-0.5 truncate text-[10.5px] font-medium text-muted-foreground">
                  {roleSubtitle}
                </div>
              }
            />
          </div>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label="Ocultar menu lateral"
            title="Ocultar menu"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/60"
          >
            <PanelLeftClose className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
        </div>

        <nav className="scroll-elegant min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">
          {sections.map((section) => (
            <div key={section.id} className="mb-3">
              {section.label ? <div className="px-2.5 pb-1 text-[12.5px] font-semibold text-muted-foreground">{section.label}</div> : null}
              {section.items.map((item) => {
                const active = isDashboardRouteActive(pathname || "", item.to);
                const Icon = item.icon;
                return (
                  <Link key={item.to} href={item.to} aria-current={active ? "page" : undefined} className={cn(rowClasses(active), "gap-2.5")}>
                    <Icon aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={active ? 2 : 1.75} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
      </div>
    </aside>
  );
}
