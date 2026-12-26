"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { DemoActionButton } from "../shared/DemoActionButton"

export function ReconcileButton({
  realMode,
  label = "Reprocessar pendências",
  size = "lg",
}: {
  realMode: boolean
  label?: string
  size?: "default" | "lg" | "sm"
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  if (!realMode) return <DemoActionButton size={size}>{label}</DemoActionButton>

  const run = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/loyalty/reconcile", { method: "POST" })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { reconcile?: { status?: string; issues?: unknown[] } } } | null
      if (!res.ok || !json?.ok) {
        setMsg(json?.error ?? "Não foi possível reprocessar.")
        return
      }
      const st = json.data?.reconcile?.status ?? "OK"
      setMsg(`Reconciliação concluída (${st}).`)
      router.refresh()
    } catch {
      setMsg("Erro de conexão ao reprocessar.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size={size} disabled={busy} onClick={() => void run()}>
        {busy ? "Processando…" : label}
      </Button>
      {msg ? <span role="status" aria-live="polite" className="text-xs text-muted-foreground">{msg}</span> : null}
    </span>
  )
}
