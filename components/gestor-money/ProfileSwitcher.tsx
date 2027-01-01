"use client"

import * as React from "react"
import { Building2, Check, ChevronDown, Plus, ShieldCheck, UserRound } from "lucide-react"
import { cn } from "@/lib/utils"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import type { PerfilResumo, TipoPerfilFinanceiro } from "@/lib/gestor-money/contracts"

const PERFIS = [
  { tipo: "PESSOAL", rotulo: "Pessoal", icone: UserRound },
  { tipo: "EMPRESA", rotulo: "Empresa", icone: Building2 },
] as const

function detalhePerfil(perfil: PerfilResumo) {
  return perfil.tipo === "PESSOAL" ? "Perfil pessoal privado" : perfil.nomeExibicao.replace("Empresa · ", "")
}

/** Troca de perfil no celular: um botão com o perfil em uso, sem ocupar uma linha inteira. */
export function ProfilePill({
  perfis,
  ativo,
  onSelect,
  onCriarPessoal,
  disabled,
  semIcone = false,
}: {
  perfis: PerfilResumo[]
  ativo: PerfilResumo | null
  onSelect: (tipo: TipoPerfilFinanceiro) => void
  /** Presente quando a pessoa ainda não tem o perfil pessoal. */
  onCriarPessoal?: () => void
  disabled?: boolean
  semIcone?: boolean
}) {
  const atual = PERFIS.find(p => p.tipo === ativo?.tipo) ?? PERFIS[0]
  const Icone = atual.icone
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          data-testid="profile-pill"
          aria-label={`${atual.rotulo}: trocar de perfil`}
          className={cn(
            "flex h-12 shrink-0 items-center gap-2 rounded-full border border-border bg-card pr-3 text-[15px] font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60",
            semIcone ? "pl-4" : "pl-1.5"
          )}
        >
          {!semIcone && <span className="grid h-9 w-9 place-items-center rounded-full bg-accent text-accent-foreground"><Icone aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" /></span>}
          {atual.rotulo}
          <ChevronDown aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={semIcone ? "end" : "start"} sideOffset={8} className="w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl p-1.5">
        <DropdownMenuRadioGroup value={atual.tipo} onValueChange={tipo => onSelect(tipo as TipoPerfilFinanceiro)} aria-label="Perfil financeiro">
          {PERFIS.map(({ tipo, rotulo, icone: Item }) => {
            const perfil = perfis.find(p => p.tipo === tipo)
            if (!perfil && tipo === "PESSOAL" && onCriarPessoal) return (
              <DropdownMenuItem key={tipo} onSelect={onCriarPessoal} data-testid="profile-menu-criar-pessoal" className="min-h-14 gap-3 rounded-xl px-2.5">
                <Plus aria-hidden="true" className="h-5 w-5 text-accent-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">Criar meu perfil pessoal</span>
                  <span className="block text-sm text-muted-foreground">Só você vê</span>
                </span>
              </DropdownMenuItem>
            )
            return (
              <DropdownMenuRadioItem key={tipo} value={tipo} disabled={!perfil} data-testid={`profile-menu-${tipo.toLowerCase()}`} className="min-h-14 gap-3 rounded-xl px-2.5 [&>span:first-child]:hidden">
                <Item aria-hidden="true" className="h-5 w-5 text-accent-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{rotulo}</span>
                  <span className="block truncate text-sm text-muted-foreground">{perfil ? detalhePerfil(perfil) : "Sem acesso"}</span>
                </span>
                {tipo === atual.tipo && <Check aria-hidden="true" className="h-5 w-5 text-primary" />}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ProfileSwitcher({
  perfis,
  ativo,
  onSelect,
  onCriarPessoal,
  disabled,
  compact = false,
}: {
  perfis: PerfilResumo[]
  ativo: PerfilResumo | null
  onSelect: (tipo: TipoPerfilFinanceiro) => void
  onCriarPessoal?: () => void
  disabled?: boolean
  compact?: boolean
}) {
  const temPessoal = perfis.some((p) => p.tipo === "PESSOAL")
  const temEmpresa = perfis.some((p) => p.tipo === "EMPRESA")

  return (
    <div className={cn("space-y-1.5", compact && "space-y-0")}>
      <div
        role="group"
        aria-label="Perfil financeiro"
        className={cn(
          "grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/60 p-1",
          compact && "w-[196px] sm:w-[224px]"
        )}
      >
        <button
          type="button"
          aria-pressed={ativo?.tipo === "PESSOAL"}
          disabled={disabled || !temPessoal}
          data-testid="profile-switch-pessoal"
          onClick={() => onSelect("PESSOAL")}
          className={cn(
            "flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            ativo?.tipo === "PESSOAL"
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
            (disabled || !temPessoal) && "cursor-not-allowed opacity-50"
          )}
        >
          <UserRound className="h-3.5 w-3.5 shrink-0" />
          <span>Pessoal</span>
        </button>
        <button
          type="button"
          aria-pressed={ativo?.tipo === "EMPRESA"}
          disabled={disabled || !temEmpresa}
          data-testid="profile-switch-empresa"
          onClick={() => onSelect("EMPRESA")}
          className={cn(
            "flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            ativo?.tipo === "EMPRESA"
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
            (disabled || !temEmpresa) && "cursor-not-allowed opacity-50"
          )}
        >
          <Building2 className="h-3.5 w-3.5 shrink-0" />
          <span>Empresa</span>
        </button>
      </div>
      {onCriarPessoal && !temPessoal && (
        <button type="button" disabled={disabled} onClick={onCriarPessoal} data-testid="profile-criar-pessoal"
          className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
          <Plus aria-hidden="true" className="size-3.5" />Criar meu perfil pessoal
        </button>
      )}
      {!compact && ativo && (
        <div
          className={cn(
            "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px]",
            "border-primary/25 bg-primary/8 text-foreground"
          )}
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate font-medium">
            {ativo.tipo === "PESSOAL" ? detalhePerfil(ativo) : `Loja vinculada · ${detalhePerfil(ativo)}`}
          </span>
        </div>
      )}
    </div>
  )
}
