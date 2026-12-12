"use client";

import { cn } from "@/lib/utils";
import { NAV_BY_ID, NAV_ITEMS, PRIMARY_NAV_IDS, PRIMARY_NAV_ITEMS, PRIMARY_NAV_LABELS } from "./data/navigation";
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
      className="flex h-11 flex-none items-center gap-1 overflow-x-auto border-b border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] px-2 [scrollbar-width:none] [-ms-overflow-style:none] sm:px-3 [&::-webkit-scrollbar]:hidden"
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
              "relative inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border px-3 text-[13px] font-semibold transition-colors",
              isActive
                ? "border-[var(--ops-v3-primary-bd)] bg-[var(--ops-v3-primary-bg)] text-[var(--ops-v3-primary)] shadow-[var(--ops-v3-shadow-tab-active)]"
                : "border-transparent bg-transparent text-[var(--ops-v3-muted)] hover:bg-[var(--ops-v3-muted-bg)] hover:text-[var(--ops-v3-ink)]",
            )}
          >
            <Icon className="h-[14px] w-[14px]" aria-hidden />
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

export function OperacoesV3MiniRail({
  active,
  onNavigate,
}: {
  active: ScreenId;
  onNavigate: (id: ScreenId) => void;
}) {
  const effectiveActive = USE_LEGACY_NAV ? active : destinoPrincipalPara(active);
  const railIds: ScreenId[] = USE_LEGACY_NAV
    ? ["dashboard", "fila", "workspace", "bancada", "sla", "pdv-servico", "configuracoes"]
    : PRIMARY_NAV_IDS;

  return (
    <nav
      aria-label="Módulos principais"
      className="hidden w-[64px] shrink-0 flex-col gap-0.5 border-r border-[var(--ops-v3-line)] bg-[var(--ops-v3-soft-2)] py-[7px] xl:flex"
    >
      {railIds.map((id) => {
        const item = NAV_BY_ID[id];
        if (!item) return null;

        const Icon = item.icon;
        const isActive = item.id === effectiveActive;
        const label =
          id === "dashboard"
            ? "Visão"
            : id === "pdv-servico"
              ? "PDV"
              : id === "garantias"
                ? "Pós-v."
                : item.short;

        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.id)}
            title={PRIMARY_NAV_LABELS[item.id] ?? item.description}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "relative mx-[7px] flex min-h-[50px] flex-col items-center justify-center gap-[3px] rounded-[10px] px-0.5 pb-1.5 pt-[7px] transition-colors",
              isActive
                ? "bg-[var(--ops-v3-ink)] text-[var(--ops-v3-surface)] shadow-[var(--ops-v3-shadow-rail-active)]"
                : "text-[var(--ops-v3-subtle)] hover:bg-[var(--ops-v3-muted-bg)] hover:text-[var(--ops-v3-body)]",
            )}
          >
            <Icon className="h-[18px] w-[18px]" aria-hidden />
            <span className="w-full max-w-[52px] text-center text-[10px] font-semibold leading-[11px]">
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
