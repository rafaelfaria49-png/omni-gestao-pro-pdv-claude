"use client"

import { AlertTriangle, CheckCircle2, Clock, HelpCircle, PauseCircle, ShieldAlert, XCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import {
  type AlertaConciliacao,
  type ModoAcessoEfetivo,
  type PrioridadePendencia,
  type SituacaoComercial,
} from "@/components/platform/comercial/contratos"

const SITUACAO_ESTILO: Record<
  SituacaoComercial,
  { rotulo: string; classe: string; Icone: typeof CheckCircle2 }
> = {
  active: {
    rotulo: "Assinatura ativa",
    classe: "border-success/35 bg-success/12 text-foreground",
    Icone: CheckCircle2,
  },
  trialing: {
    rotulo: "Teste ativo",
    classe: "border-info/35 bg-info/12 text-foreground",
    Icone: Clock,
  },
  trial_expired: {
    rotulo: "Teste vencido",
    classe: "border-warning/40 bg-warning/15 text-foreground",
    Icone: AlertTriangle,
  },
  pending_payment: {
    rotulo: "Pagamento pendente",
    classe: "border-warning/40 bg-warning/15 text-foreground",
    Icone: Clock,
  },
  past_due: {
    rotulo: "Inadimplente",
    classe: "border-destructive/40 bg-destructive/12 text-foreground",
    Icone: AlertTriangle,
  },
  canceled: {
    rotulo: "Cancelada",
    classe: "border-border bg-muted text-muted-foreground",
    Icone: XCircle,
  },
  suspended: {
    rotulo: "Suspensa",
    classe: "border-destructive/45 bg-destructive/15 text-foreground",
    Icone: PauseCircle,
  },
}

export function BadgeSituacaoComercial({ situacao }: { situacao: SituacaoComercial }) {
  const cfg = SITUACAO_ESTILO[situacao]
  const Icone = cfg.Icone
  return (
    <Badge variant="outline" className={`gap-1.5 font-medium ${cfg.classe}`}>
      <Icone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.rotulo}</span>
    </Badge>
  )
}

export function BadgeAlertaConciliacao({ alerta }: { alerta: AlertaConciliacao }) {
  if (alerta === "nenhum") return null
  const ehDivergencia = alerta === "divergencia_conciliacao"
  const Icone = ehDivergencia ? ShieldAlert : HelpCircle
  return (
    <Badge
      variant="outline"
      className={
        ehDivergencia
          ? "gap-1 border-destructive/45 bg-destructive/12 text-foreground"
          : "gap-1 border-warning/45 bg-warning/15 text-foreground"
      }
    >
      <Icone className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{ehDivergencia ? "Divergência em conciliação" : "Resultado desconhecido"}</span>
    </Badge>
  )
}

export function BadgeModoAcesso({ modo }: { modo: ModoAcessoEfetivo }) {
  const map: Record<ModoAcessoEfetivo, { rotulo: string; classe: string }> = {
    pleno: { rotulo: "Acesso pleno", classe: "border-success/35 bg-success/10 text-foreground" },
    limitado: { rotulo: "Modo limitado", classe: "border-warning/40 bg-warning/15 text-foreground" },
    bloqueado: { rotulo: "Bloqueado", classe: "border-destructive/45 bg-destructive/15 text-foreground" },
  }
  const item = map[modo]
  return (
    <Badge variant="outline" className={`font-medium ${item.classe}`}>
      {item.rotulo}
    </Badge>
  )
}

export function BadgePrioridadePendencia({ prioridade }: { prioridade: PrioridadePendencia }) {
  const map: Record<PrioridadePendencia, { rotulo: string; classe: string }> = {
    critica: { rotulo: "Crítica", classe: "border-destructive/45 bg-destructive/15 text-foreground" },
    alta: { rotulo: "Alta", classe: "border-warning/45 bg-warning/15 text-foreground" },
    media: { rotulo: "Média", classe: "border-info/35 bg-info/12 text-foreground" },
  }
  const item = map[prioridade]
  return (
    <Badge variant="outline" className={`font-medium ${item.classe}`}>
      {item.rotulo}
    </Badge>
  )
}

export function BadgeStatusCobranca({ status }: { status: string }) {
  const map: Record<string, { rotulo: string; classe: string }> = {
    paga: { rotulo: "Paga", classe: "border-success/35 bg-success/12 text-foreground" },
    pendente: { rotulo: "Pendente", classe: "border-info/35 bg-info/12 text-foreground" },
    vencida: { rotulo: "Vencida", classe: "border-warning/45 bg-warning/15 text-foreground" },
    divergente: { rotulo: "Divergente", classe: "border-destructive/45 bg-destructive/15 text-foreground" },
    estornada: { rotulo: "Estornada", classe: "border-destructive/45 bg-destructive/15 text-foreground" },
    estorno_parcial: { rotulo: "Estorno parcial", classe: "border-destructive/45 bg-destructive/15 text-foreground" },
    contestada: { rotulo: "Contestada", classe: "border-destructive/45 bg-destructive/15 text-foreground" },
    em_analise: { rotulo: "Em análise", classe: "border-warning/45 bg-warning/15 text-foreground" },
    removida: { rotulo: "Removida", classe: "border-border bg-muted text-muted-foreground" },
  }
  const item = map[status] ?? { rotulo: status, classe: "border-border bg-muted text-muted-foreground" }
  return (
    <Badge variant="outline" className={`font-medium ${item.classe}`}>
      {item.rotulo}
    </Badge>
  )
}
