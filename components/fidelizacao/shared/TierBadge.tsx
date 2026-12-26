import { Crown, Medal, Shield, User, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/** Níveis sem token novo: ícone + nome (user · shield · medal · crown), na ordem de progressão. */
const ICONS: LucideIcon[] = [User, Shield, Medal, Crown]

export function tierIcon(index: number): LucideIcon {
  if (index < 0) return User
  return ICONS[Math.min(index, ICONS.length - 1)]
}

export function TierBadge({ label, index, className }: { label: string; index: number; className?: string }) {
  const Icon = tierIcon(index)
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1 rounded-full border border-border bg-secondary px-2 py-0.5 text-xs font-semibold text-secondary-foreground",
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  )
}

/** Índice do nível pelo código (T0..Tn) — fallback 0. */
export function tierIndexFromCode(code: string, codes: readonly string[]): number {
  const i = codes.indexOf(code)
  return i < 0 ? 0 : i
}
