"use client"

import { MAX_PARCELAS_CARTAO } from "@/lib/gastos/recebimentos-contas"
import { cn } from "@/lib/utils"

/** O crédito entra à vista; o operador troca só quando parcelou. Define a taxa da maquininha. */
export function ParcelasCreditoSelect({ value, onChange, id, disabled, className }: {
  value: number | undefined
  onChange: (vezes: number | undefined) => void
  id?: string
  disabled?: boolean
  className?: string
}) {
  return (
    <select
      id={id}
      aria-label="Parcelas no crédito"
      value={value ?? 1}
      disabled={disabled}
      onChange={(e) => {
        const vezes = Number(e.target.value)
        onChange(vezes > 1 ? vezes : undefined)
      }}
      className={cn("h-8 min-w-0 rounded-md border border-border bg-background px-1.5 text-sm font-semibold text-foreground", className)}
    >
      {Array.from({ length: MAX_PARCELAS_CARTAO }, (_, i) => (
        <option key={i + 1} value={i + 1}>{i ? `${i + 1}x` : "À vista"}</option>
      ))}
    </select>
  )
}
