"use client"

import { cn } from "@/lib/utils"
import { Loader2, type LucideIcon } from "lucide-react"

export function AiAnalyzingPulse({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg border border-violet-500/25 bg-violet-500/5 px-3 py-2 text-xs text-violet-700 dark:text-violet-200",
        className
      )}
    >
      <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-500" />
      <span className="font-medium">IA analisando conversa…</span>
    </div>
  )
}

export function HubStatCard({
  label,
  value,
  hint,
  icon: Icon,
  trend,
}: {
  label: string
  value: string | number
  hint?: string
  icon: LucideIcon
  trend?: "up" | "down" | "neutral"
}) {
  return (
    <div className="glass-card rounded-xl p-4 transition-colors hover:border-primary/30">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        <Icon className="h-4 w-4 text-primary" />
      </div>
      <div className="text-2xl font-bold tracking-tight text-foreground">{value}</div>
      {hint && (
        <p
          className={cn(
            "mt-1 text-[11px]",
            trend === "up" && "text-emerald-600 dark:text-emerald-400",
            trend === "down" && "text-red-600 dark:text-red-400",
            !trend && "text-muted-foreground"
          )}
        >
          {hint}
        </p>
      )}
    </div>
  )
}
