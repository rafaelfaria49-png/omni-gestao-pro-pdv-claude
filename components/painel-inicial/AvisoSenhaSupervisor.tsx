"use client"

import Link from "next/link"
import { KeyRound } from "lucide-react"
import { configuracoesSectionHref } from "@/components/configuracoes-v3/features/settings/section-routing"
import { canAccessPage } from "@/lib/auth/page-access"
import { useEnterprisePermissions } from "@/lib/auth/use-enterprise-permissions"
import { useSenhaSupervisor } from "@/lib/use-senha-supervisor"

/** Loja de cliente sem nenhum supervisor: avisa quem administra antes que o caixa trave num desconto. */
export function AvisoSenhaSupervisor() {
  const permissoes = useEnterprisePermissions()
  const podeAbrir = canAccessPage(permissoes, "/dashboard/configuracoes")
  const { situacao } = useSenhaSupervisor(podeAbrir)
  if (!podeAbrir || !situacao?.instalado || !situacao.podeLiberar || situacao.supervisores.length > 0) return null
  return (
    <section aria-label="Senha do supervisor" className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <KeyRound aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0">
          <p className="font-medium">Crie a senha do supervisor</p>
          <p className="mt-1 text-sm text-muted-foreground">O caixa pede esta senha para dar desconto, corrigir ou cancelar uma venda.</p>
        </div>
      </div>
      <Link href={configuracoesSectionHref("seguranca")} className="inline-flex h-10 shrink-0 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">Criar agora</Link>
    </section>
  )
}
