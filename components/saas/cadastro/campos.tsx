"use client"

import { useState, type InputHTMLAttributes } from "react"
import { Eye, EyeOff } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function Campo({ id, rotulo, erro, ajuda, ...props }: { id: string; rotulo: string; erro?: string; ajuda?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const desc = erro ? `${id}-erro` : ajuda ? `${id}-ajuda` : undefined
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} name={id} aria-invalid={erro ? true : undefined} aria-describedby={desc} {...props} />
      {erro ? <p id={`${id}-erro`} className="text-xs text-destructive">{erro}</p> : ajuda ? <p id={`${id}-ajuda`} className="text-xs text-muted-foreground">{ajuda}</p> : null}
    </div>
  )
}

export function CampoSenha({ id, rotulo, erro, ajuda, ...props }: { id: string; rotulo: string; erro?: string; ajuda?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const [ver, setVer] = useState(false)
  const desc = erro ? `${id}-erro` : ajuda ? `${id}-ajuda` : undefined
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="relative">
        <Input id={id} name={id} type={ver ? "text" : "password"} className="pr-10" aria-invalid={erro ? true : undefined} aria-describedby={desc} {...props} />
        <button
          type="button"
          onClick={() => setVer((v) => !v)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
          aria-label={ver ? `Ocultar ${rotulo.toLowerCase()}` : `Mostrar ${rotulo.toLowerCase()}`}
        >
          {ver ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      {erro ? <p id={`${id}-erro`} className="text-xs text-destructive">{erro}</p> : ajuda ? <p id={`${id}-ajuda`} className="text-xs text-muted-foreground">{ajuda}</p> : null}
    </div>
  )
}

export function BotaoPrimario({ carregando, children, ...props }: { carregando?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      disabled={carregando || props.disabled}
      className="inline-flex w-full items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {children}
    </button>
  )
}

/** Lê o token do FRAGMENTO (`#t=`) uma vez e o remove da barra de endereço (não fica no histórico). */
export function lerTokenDoFragmento(): string | null {
  if (typeof window === "undefined") return null
  const h = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : ""
  const t = new URLSearchParams(h).get("t")
  if (h) window.history.replaceState(null, "", window.location.pathname + window.location.search)
  return t && /^[A-Za-z0-9_-]{43}$/.test(t) ? t : null
}

export async function postJson<T>(url: string, corpo: unknown): Promise<{ status: number; dados: T | null }> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo), cache: "no-store", credentials: "omit" })
    let dados: T | null = null
    try { dados = (await r.json()) as T } catch { dados = null }
    return { status: r.status, dados }
  } catch {
    return { status: 0, dados: null }
  }
}
