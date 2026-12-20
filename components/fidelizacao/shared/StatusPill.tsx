import { AlertTriangle, CheckCircle2, CircleDashed, CirclePause, CircleSlash, Clock, Info, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type PillTone = "success" | "warning" | "info" | "destructive" | "muted"

const TONE: Record<PillTone, { cls: string; icon: LucideIcon }> = {
  success: { cls: "border-success/40 bg-success/10", icon: CheckCircle2 },
  warning: { cls: "border-warning/50 bg-warning/10", icon: AlertTriangle },
  info: { cls: "border-info/40 bg-info/10", icon: Info },
  destructive: { cls: "border-destructive/40 bg-destructive/10", icon: CircleSlash },
  muted: { cls: "border-border bg-secondary", icon: CircleDashed },
}

const ICON_TONE: Record<PillTone, string> = {
  success: "text-success",
  warning: "text-warning",
  info: "text-info",
  destructive: "text-destructive",
  muted: "text-muted-foreground",
}

/** Estado sempre com ícone + rótulo (cor nunca sozinha). */
export function StatusPill({ tone, children, icon, className }: { tone: PillTone; children: React.ReactNode; icon?: LucideIcon; className?: string }) {
  const Icon = icon ?? TONE[tone].icon
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium text-foreground", TONE[tone].cls, className)}>
      <Icon className={cn("size-3.5 shrink-0", ICON_TONE[tone])} aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </span>
  )
}

export const PauseIcon = CirclePause
export const ClockIcon = Clock
