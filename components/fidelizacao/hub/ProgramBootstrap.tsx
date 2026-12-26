"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function ProgramBootstrap({ storeId }: { storeId: string }) {
  const router = useRouter()
  const [name, setName] = useState("Clube de Fidelidade")
  const [regVersion, setRegVersion] = useState("v1")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/loyalty/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          regulamentoVersion: regVersion.trim() || "v1",
          timezone: "America/Sao_Paulo",
        }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) {
        setError(json?.error ?? "Não foi possível criar o programa inicial.")
        return
      }
      router.refresh()
    } catch {
      setError("Erro de conexão ao criar o programa.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Configuração inicial do Clube" className="mx-auto my-8 max-w-lg rounded-xl border border-border bg-card p-6 text-card-foreground">
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary">
          <Sparkles className="size-5 text-primary" aria-hidden="true" />
        </span>
        <div>
          <h1 className="font-display text-xl font-bold">Nenhum programa configurado nesta loja</h1>
          <p className="text-xs text-muted-foreground">Unidade autorizada ({storeId}) · criação manual explícita</p>
        </div>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">
        Nenhuma loja existente recebe o Clube automaticamente. Preencha os dados abaixo para criar a versão inicial (v1) das regras nesta unidade.
      </p>
      <form onSubmit={(e) => void submit(e)} className="mt-4 flex flex-col gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="boot-club-name">Nome do Clube</Label>
          <Input id="boot-club-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="boot-reg-ver">Versão inicial do regulamento</Label>
          <Input id="boot-reg-ver" value={regVersion} onChange={(e) => setRegVersion(e.target.value)} required minLength={1} maxLength={40} />
        </div>
        {error ? <p role="alert" className="text-xs font-medium text-destructive">{error}</p> : null}
        <Button type="submit" size="lg" disabled={busy || name.trim().length < 2}>
          {busy ? "Criando programa…" : "Criar programa inicial (v1)"}
        </Button>
      </form>
    </section>
  )
}
