"use client";

import { RotateCcw, ShieldCheck, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";
import { useOperacoesV3 } from "../context/OperacoesV3Context";

type PosVendaTab = "garantias" | "retornos" | "servicos";

const TABS: { id: PosVendaTab; label: string; icon: typeof ShieldCheck }[] = [
  { id: "garantias", label: "Garantias", icon: ShieldCheck },
  { id: "retornos", label: "Retornos", icon: RotateCcw },
  { id: "servicos", label: "Serviços observados", icon: Wrench },
];

/** Sub-navegação compacta da área Pós-venda sob os 7 destinos consolidados. */
export function PosVendaSubNavV3({ active }: { active: PosVendaTab }) {
  const { navigate } = useOperacoesV3();
  return (
    <div role="tablist" aria-label="Subáreas de Pós-venda" className="mb-4 inline-flex flex-wrap gap-1 rounded-xl border border-border bg-muted/30 p-1">
      {TABS.map((t) => {
        const Icon = t.icon;
        const selected = active === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => navigate(t.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
              selected
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:bg-card/50 hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
