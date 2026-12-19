"use client"

import { useEffect, useId, useState } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { brl, parseBrlToCentavos, parseIntSafe, parsePercentToBp, pctFromBp } from "../shared/format"
import { useConfigDraft } from "./ConfigDraft"

export type FieldKind = "int" | "percentBp" | "brl" | "milli"

export function formatField(kind: FieldKind, v: number): string {
  if (kind === "percentBp") return (v / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })
  if (kind === "brl") return brl(v).replace("R$ ", "")
  if (kind === "milli") return (v / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 3 })
  return String(v)
}

export function parseField(kind: FieldKind, raw: string, min?: number, max?: number): number | null {
  if (kind === "percentBp") return parsePercentToBp(raw)
  if (kind === "brl") return parseBrlToCentavos(raw)
  if (kind === "milli") {
    const s = raw.trim().replace(",", ".")
    if (!/^\d+(\.\d{1,3})?$/.test(s)) return null
    const n = Math.round(Number(s) * 1000)
    return n <= 10_000 ? n : null
  }
  return parseIntSafe(raw, min ?? 0, max)
}

export function formatChange(kind: FieldKind, v: unknown): string {
  if (typeof v !== "number") return v === undefined ? "—" : String(v)
  if (kind === "percentBp") return pctFromBp(v)
  if (kind === "brl") return brl(v)
  if (kind === "milli") return formatField("milli", v)
  return String(v)
}

/**
 * Selo "ALTERADO" (texto + borda, nunca só cor). Tom `info` semântico com contraste >= 4,5:1
 * nos temas Claro, Midnight e Black Edition sem alterar `app/globals.css`.
 */
export function ChangedTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "rounded border border-info/50 bg-info/15 px-1 py-px text-[9px] font-bold tracking-wide text-foreground",
        className,
      )}
    >
      ALTERADO
    </span>
  )
}

/**
 * Campo numérico do rascunho: texto livre (vírgula), confirma no blur/Enter; inválido fica destacado
 * e não entra no rascunho. Mostra "ALTERADO" quando difere da versão vigente.
 */
export function NumberField({
  label,
  kind,
  value,
  onCommit,
  path,
  unit,
  prefix,
  hint,
  min,
  max,
  compact,
  ariaLabel,
  disabled,
}: {
  label?: string
  kind: FieldKind
  value: number
  onCommit: (v: number) => void
  path?: string
  unit?: string
  prefix?: string
  hint?: string
  min?: number
  max?: number
  compact?: boolean
  ariaLabel?: string
  disabled?: boolean
}) {
  const { changedAt, issuesAt } = useConfigDraft()
  const [raw, setRaw] = useState(formatField(kind, value))
  const [bad, setBad] = useState(false)
  const id = useId()
  useEffect(() => { setRaw(formatField(kind, value)); setBad(false) }, [kind, value])
  const change = path ? changedAt(path) : null
  const issues = path ? issuesAt(path) : []
  const invalid = bad || issues.length > 0
  const message = bad ? "Valor inválido" : issues[0]?.message
  const commit = () => {
    const n = parseField(kind, raw, min, max)
    if (n === null || (min !== undefined && n < min) || (max !== undefined && n > max)) { setBad(true); return }
    setBad(false)
    if (n !== value) onCommit(n)
  }
  const a11y = `${ariaLabel ?? label ?? ""}${change ? `, alterado de ${formatChange(kind, change.from)} para ${formatChange(kind, change.to)}` : ""}`
  const input = (
    <span className={cn("relative inline-flex min-w-0 items-center gap-1.5", !compact && "w-full")}>
      {prefix ? <span className="text-sm text-muted-foreground">{prefix}</span> : null}
      <Input
        id={id}
        value={raw}
        disabled={disabled}
        inputMode="decimal"
        onChange={(e) => setRaw(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit() } }}
        aria-label={label && !compact ? undefined : a11y}
        aria-invalid={invalid || undefined}
        aria-describedby={message || hint ? `${id}-h` : undefined}
        className={cn("h-8 text-right tabular-nums", compact ? "w-16 px-2" : "min-w-0 flex-1", change && "border-info ring-1 ring-info/40")}
      />
      {unit ? <span className="shrink-0 text-xs text-muted-foreground">{unit}</span> : null}
      {change && compact ? <ChangedTag className="absolute -top-2.5 left-1" /> : null}
    </span>
  )
  if (compact) {
    return (
      <span className="inline-flex flex-col items-end gap-0.5">
        {input}
        {message ? <span id={`${id}-h`} className="text-[10px] text-destructive">{message}</span> : null}
      </span>
    )
  }
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
        <span className="min-w-0">{label}</span>
        {change ? <ChangedTag /> : null}
      </label>
      {input}
      {message || hint ? <span id={`${id}-h`} className={cn("text-xs", message ? "text-destructive" : "text-muted-foreground")}>{message ?? hint}</span> : null}
    </div>
  )
}

/** Valor fixo pelo contrato (não editável nesta versão). */
export function FixedField({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex h-8 min-w-0 items-center rounded-md border border-border bg-secondary px-2.5 text-sm">{value}</span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  )
}

export function Section({ id, title, description, actions, children, className }: { id?: string; title: string; description?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={title} className={cn("min-w-0 scroll-mt-24 rounded-xl border border-border bg-card p-4 text-card-foreground", className)}>
      <div className="mb-3 flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {description ? <p className="mt-1 text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}
