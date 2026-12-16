"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { dateBR } from "../shared/format"
import { useLoyaltyPerms } from "../hub/HubChrome"
import { useConfigDraft, type ConfigMode } from "./ConfigDraft"

const BASE = "/dashboard/fidelizacao/configuracoes"
export const CONFIG_PAGES = [
  { href: BASE, label: "Regras" },
  { href: `${BASE}/beneficios`, label: "Bônus, produtos e identidade" },
  { href: `${BASE}/versoes`, label: "Simulação, versões e publicação" },
] as const

const STEPS = ["Rascunho", "Simulação", "Validação", "Publicação agendada"]

export function ConfigModeToggle() {
  const { mode, setMode } = useConfigDraft()
  const opt = (m: ConfigMode, label: string) => (
    <Button type="button" size="lg" variant={mode === m ? "secondary" : "ghost"} aria-pressed={mode === m} className={cn(mode === m && "border border-primary/50")} onClick={() => setMode(m)}>
      {label}
    </Button>
  )
  return (
    <div role="group" aria-label="Modo de edição" className="inline-flex gap-1 rounded-lg border border-border bg-card p-1">
      {opt("ESSENCIAL", "Essencial")}
      {opt("COMPLETO", "Completo")}
    </div>
  )
}

export function ConfigVersionBar() {
  const { realMode, current, draftNumber, changes, issues, discard, saveDraft, savingDraft, saveMessage } = useConfigDraft()
  const perms = useLoyaltyPerms()
  const pathname = usePathname() ?? BASE
  const step = pathname.startsWith(`${BASE}/versoes`) ? (issues.length ? 1 : 3) : 0
  return (
    <section aria-label="Ciclo da versão" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5 text-sm">
        <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-bold tracking-wide">RASCUNHO v{draftNumber}</span>
        <span className="min-w-0 flex-1">
          {realMode ? "Editando rascunho persistível. " : "Editando um rascunho local. "}
          <strong>A versão vigente (v{current.number}, desde {current.effectiveFrom ? dateBR(current.effectiveFrom) : "—"}) não muda</strong> até a publicação.{" "}
          {changes.length} {changes.length === 1 ? "alteração não publicada" : "alterações não publicadas"}
          {issues.length ? ` · ${issues.length} ${issues.length === 1 ? "erro" : "erros"} para corrigir` : ""}.
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <ol aria-label="Etapas da publicação" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-xs">
          {STEPS.map((s, i) => (
            <li key={s} aria-current={i === step ? "step" : undefined} className={cn("inline-flex items-center gap-1.5", i === step ? "font-semibold text-foreground" : "text-muted-foreground")}>
              <span className={cn("grid size-5 place-items-center rounded-full border text-[10px]", i === step ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{i < step ? "✓" : i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          {saveMessage ? <span role="status" aria-live="polite" className="text-xs text-muted-foreground">{saveMessage}</span> : null}
          {perms.editRules ? <Button type="button" variant="outline" size="lg" disabled={!changes.length || savingDraft} onClick={discard}>Descartar</Button> : null}
          {realMode && perms.editRules ? (
            <Button type="button" variant="secondary" size="lg" disabled={savingDraft || issues.length > 0} onClick={() => void saveDraft()}>
              {savingDraft ? "Salvando…" : "Salvar rascunho"}
            </Button>
          ) : null}
          <Button asChild size="lg"><Link href={`${BASE}/versoes#simulador`}>Simular alterações</Link></Button>
        </div>
      </div>
    </section>
  )
}

export function ConfigSubnav() {
  const pathname = usePathname() ?? BASE
  return (
    <nav aria-label="Páginas da configuração" className="min-w-0 overflow-x-auto">
      <ul className="flex min-w-max gap-1.5">
        {CONFIG_PAGES.map((p) => {
          const on = p.href === BASE ? pathname === BASE : pathname.startsWith(p.href)
          return (
            <li key={p.href}>
              <Button asChild size="sm" variant={on ? "secondary" : "ghost"} className={cn("h-8", on && "border border-primary/50")}>
                <Link href={p.href} aria-current={on ? "page" : undefined}>{p.label}</Link>
              </Button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Índice lateral das seções de uma página (âncoras). */
export function SectionIndex({ items }: { items: { id: string; label: string; advanced?: boolean }[] }) {
  const { mode } = useConfigDraft()
  return (
    <nav aria-label="Seções da configuração" className="min-w-0 rounded-xl border border-border bg-card p-2 lg:sticky lg:top-4">
      <ul className="flex flex-col">
        {items.filter((i) => mode === "COMPLETO" || !i.advanced).map((i) => (
          <li key={i.id}><a href={`#${i.id}`} className="flex min-h-9 items-center rounded-md px-2.5 text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">{i.label}</a></li>
        ))}
      </ul>
    </nav>
  )
}
