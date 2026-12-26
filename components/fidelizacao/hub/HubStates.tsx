"use client"

import Link from "next/link"
import { useState } from "react"
import { AlertOctagon, CirclePause, Lock, PowerOff, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export type HubStateKind = "vazio" | "carregando" | "erro" | "sem-permissao" | "desligado" | "pausado"

function Shell({ label, children, busy, className }: { label: string; children: React.ReactNode; busy?: boolean; className?: string }) {
  return (
    <section aria-label={label} aria-busy={busy || undefined} className={cn("min-w-0 rounded-xl border border-border bg-card p-6 text-card-foreground", className)}>
      {children}
    </section>
  )
}

const Lbl = ({ children }: { children: React.ReactNode }) => (
  <p className="mb-3 text-[11px] font-semibold tracking-[0.12em] text-muted-foreground">{children}</p>
)

/** Esqueleto com a geometria da Visão geral (sem salto de layout). */
export function HubLoadingSkeleton() {
  return (
    <Shell label="Carregando" busy>
      <Lbl>CARREGANDO</Lbl>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-60 max-w-full" />
        <Skeleton className="h-10 w-full" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 min-w-0" />)}
        </div>
        <Skeleton className="h-56 w-full" />
      </div>
      <span className="sr-only">Carregando a Fidelização…</span>
    </Shell>
  )
}

export function HubState({ kind, errorCode, onRetry }: { kind: HubStateKind; errorCode?: string; onRetry?: () => void }) {
  const [copied, setCopied] = useState(false)
  if (kind === "carregando") return <HubLoadingSkeleton />
  if (kind === "vazio") {
    return (
      <Shell label="Estado vazio">
        <Lbl>PRIMEIRA CONFIGURAÇÃO</Lbl>
        <div className="flex items-start gap-3">
          <Sparkles className="mt-1 size-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Monte o clube da sua loja</h2>
            <p className="mt-1 text-sm text-muted-foreground">Comece pelo modelo sugerido e ajuste depois. Nada vale para os clientes até você publicar.</p>
          </div>
        </div>
        <ol className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          {["Nome e identidade do clube", "Níveis e taxas (modelo pronto)", "Categorias do estoque e custos", "Simular, revisar e publicar"].map((s, i) => (
            <li key={s} className="flex min-w-0 items-center gap-2 rounded-lg border border-border px-3 py-2">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold">{i + 1}</span>
              <span className="min-w-0">{s}</span>
            </li>
          ))}
        </ol>
        <Button asChild className="mt-4" size="lg">
          <Link href="/dashboard/fidelizacao/configuracoes">Começar com o modelo sugerido</Link>
        </Button>
      </Shell>
    )
  }
  if (kind === "erro") {
    const code = errorCode ?? "LOYALTY_READ_FAILED"
    return (
      <Shell label="Erro" className="border-destructive/40">
        <Lbl>ERRO</Lbl>
        <div className="flex items-start gap-3">
          <AlertOctagon className="mt-1 size-5 shrink-0 text-destructive" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Não foi possível carregar a Fidelização</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Vendas e o PDV continuam funcionando normalmente. Os pontos e o cashback das vendas de agora serão calculados quando a conexão voltar.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {onRetry ? <Button size="lg" onClick={onRetry}>Tentar de novo</Button> : null}
              <Button
                size="lg"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => setCopied(false))
                }}
              >
                Copiar código do erro
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">Código: {code}{copied ? " · copiado" : ""}</p>
          </div>
        </div>
      </Shell>
    )
  }
  if (kind === "sem-permissao") {
    return (
      <Shell label="Sem permissão">
        <Lbl>SEM PERMISSÃO</Lbl>
        <div className="flex items-start gap-3">
          <Lock className="mt-1 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Você não tem acesso à Fidelização</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Operadores de caixa usam o Clube direto no PDV. Para ver relatórios ou mudar regras, peça a permissão de gerenciar a Fidelização a um gerente.
            </p>
            <Button asChild className="mt-4" size="lg" variant="outline"><Link href="/dashboard">Voltar ao painel</Link></Button>
          </div>
        </div>
      </Shell>
    )
  }
  if (kind === "desligado") {
    return (
      <Shell label="Módulo desligado">
        <Lbl>MÓDULO DESLIGADO NA LOJA</Lbl>
        <div className="flex items-start gap-3">
          <PowerOff className="mt-1 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">A Fidelização não está ativa nesta loja</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Quando ativada, o menu aparece para quem tem permissão e o PDV passa a mostrar o botão Clube. Com o módulo desligado, nenhuma consulta nova roda no caminho da venda.
            </p>
            <Button asChild className="mt-4" size="lg" variant="outline"><Link href="/dashboard">Voltar ao painel</Link></Button>
          </div>
        </div>
      </Shell>
    )
  }
  return (
    <Shell label="Programa pausado ou encerrando">
      <Lbl>PROGRAMA PAUSADO OU ENCERRANDO</Lbl>
      <div className="flex flex-col gap-2 text-sm">
        <p className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2">
          <CirclePause className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span className="min-w-0"><strong>Acúmulo pausado.</strong> Clientes continuam usando o saldo já liberado até o vencimento de cada lote.</span>
        </p>
        <p className="flex items-start gap-2 rounded-lg border border-border px-3 py-2">
          <CirclePause className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0"><strong>Encerrando em data marcada.</strong> Sem novos membros. Saldos valem até essa data; o portal mostra o aviso a cada cliente.</span>
        </p>
        <p className="text-xs text-muted-foreground">Ativo → Acúmulo pausado → Encerrando → Encerrado. Uma suspensão técnica prorroga os lotes que venceriam durante ela.</p>
      </div>
    </Shell>
  )
}
