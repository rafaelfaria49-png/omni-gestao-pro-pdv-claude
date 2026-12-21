"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { DEMO_NOTHING_SAVED } from "./DemoBanner"

/**
 * Botão de ação que ainda não tem API: nunca simula sucesso. Mostra, ao lado, que nada foi gravado.
 * Quando a rota existir, troque por uma chamada real (e trate `LOYALTY_ERROR_MESSAGES_PT[code]`).
 */
export function DemoActionButton({
  children,
  notice = DEMO_NOTHING_SAVED,
  variant = "outline",
  size = "lg",
  disabled,
  className,
}: {
  children: React.ReactNode
  notice?: string
  variant?: React.ComponentProps<typeof Button>["variant"]
  size?: React.ComponentProps<typeof Button>["size"]
  disabled?: boolean
  className?: string
}) {
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <span className="inline-flex min-w-0 flex-col items-start gap-1">
      <Button type="button" variant={variant} size={size} disabled={disabled} className={className} onClick={() => setMsg(notice)}>
        {children}
      </Button>
      <span role="status" aria-live="polite" className={msg ? "max-w-xs text-xs text-muted-foreground" : "sr-only"}>{msg ?? ""}</span>
    </span>
  )
}
