"use client";

import { cn } from "@/lib/utils";
import { NAV_ITEMS, PRIMARY_NAV_ITEMS, PRIMARY_NAV_LABELS } from "./data/navigation";
import type { DataLevel, ScreenId } from "./data/types";

const LEVEL_DOT: Record<DataLevel, string> = {
  real: "bg-[var(--ops-v3-success)]",
  parcial: "bg-[var(--ops-v3-warning)]",
  placeholder: "bg-[var(--ops-v3-faint)]",
};

/** Mapeia telas filhas para qual dos 7 destinos principais permanece destacado. */
function destinoPrincipalPara(active: ScreenId): ScreenId {
  if (active === "workspace" || active === "sla" || active === "atendimento") return "fila";
  if (active === "retornos" || active === "servicos") return "garantias";
  if (active === "tecnicos") return "bancada";
  return active;
}

const USE_LEGACY_NAV = process.env.NEXT_PUBLIC_OPS_V3_LEGACY_NAV === "1";

const TOP_ITEMS = (USE_LEGACY_NAV ? NAV_ITEMS : PRIMARY_NAV_ITEMS).map((item) => ({
  ...item,
  topLabel:
    PRIMARY_NAV_LABELS[item.id] ??
    (item.id === "dashboard"
      ? "Visão geral"
      : item.id === "workspace"
        ? "OS"
        : item.short),
}));

export function OperacoesV3TopTabs({
  active,
  onNavigate,
}: {
  active: ScreenId;
  onNavigate: (id: ScreenId) => void;
}) {
  const effectiveActive = USE_LEGACY_NAV ? active : destinoPrincipalPara(active);

  return (
    <nav
      aria-label="Operações"
      data-ops-v3-nav={USE_LEGACY_NAV ? "legacy" : "consolidated-7"}
      className="flex h-11 flex-none items-stretch gap-1 overflow-x-auto border-b border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] px-2 [scrollbar-width:none] [-ms-overflow-style:none] sm:px-4 [&::-webkit-scrollbar]:hidden"
    >
      {TOP_ITEMS.map((item) => {
        const Icon = item.icon;
        const isActive = item.id === effectiveActive;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.id)}
            title={item.description}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              // Protótipo 005: aba ativa = texto ink + sublinhado de marca (único uso do vermelho de marca).
              "relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-3 text-[13px] transition-colors",
              "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-t-sm after:content-['']",
              isActive
                ? "font-semibold text-[var(--ops-v3-ink)] after:bg-[var(--ops-v3-brand)]"
                : "font-medium text-[var(--ops-v3-muted)] after:bg-transparent hover:text-[var(--ops-v3-ink)]",
            )}
          >
            <Icon className={cn("h-4 w-4", isActive ? "opacity-100" : "opacity-80")} aria-hidden />
            <span>{item.topLabel}</span>
            {USE_LEGACY_NAV && item.dataLevel !== "real" ? (
              <span className={cn("h-1.5 w-1.5 rounded-full", LEVEL_DOT[item.dataLevel])} aria-hidden />
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
