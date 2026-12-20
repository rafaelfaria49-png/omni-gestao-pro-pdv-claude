import type { ReactNode } from "react"
import Link from "next/link"

/**
 * Moldura das telas públicas do SAAS-001B (cadastro, verificação, senha). Só tokens semânticos
 * do design system (bg-background, card, primary, muted…), responsiva, sem cor fixa.
 */
export function CadastroShell({ children, lateral, largo = false }: { children: ReactNode; lateral?: ReactNode; largo?: boolean }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link href="/gestao-lojas" className="flex min-w-0 items-center gap-2 font-semibold tracking-tight">
            <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v11.25A2.25 2.25 0 006 16.5h12a2.25 2.25 0 002.25-2.25V3M3.75 3h16.5M3.75 3l2.25 9h12l2.25-9" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 20.25h6m-3-4v4" />
              </svg>
            </span>
            <span className="truncate">OmniGestão Pro</span>
          </Link>
          <Link href="/login" className="shrink-0 text-sm text-primary underline-offset-4 hover:underline">Já tenho conta</Link>
        </div>
      </header>
      <main className={`mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-6 lg:py-12 ${lateral ? "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" : ""}`}>
        {lateral ? <aside className="min-w-0 lg:order-1">{lateral}</aside> : null}
        <section className={`min-w-0 lg:order-2 ${lateral ? "" : largo ? "mx-auto w-full max-w-2xl" : "mx-auto w-full max-w-md"}`}>{children}</section>
      </main>
    </div>
  )
}

export function Aviso({ tom = "info", children, role }: { tom?: "info" | "erro" | "sucesso"; children: ReactNode; role?: "status" | "alert" }) {
  const cls =
    tom === "erro" ? "border-destructive/30 bg-destructive/10 text-destructive"
      : tom === "sucesso" ? "border-primary/30 bg-primary/10 text-foreground"
        : "border-border bg-muted text-muted-foreground"
  return <div role={role ?? (tom === "erro" ? "alert" : "status")} className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>{children}</div>
}
