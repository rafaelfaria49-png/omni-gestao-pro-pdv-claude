"use client"

import { useState } from "react"
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { BadgePrioridadePendencia } from "@/components/platform/comercial/badges-status"
import {
  ROTULO_CATEGORIA_PENDENCIA,
  formatarDataHoraCurta,
  type AcaoAdministrativaId,
  type CategoriaPendencia,
  type PendenciaComercial,
} from "@/components/platform/comercial/contratos"

type EstadoTela = "pronto" | "carregando" | "vazio" | "erro"

type Props = {
  pendencias: readonly PendenciaComercial[]
  estadoTela: EstadoTela
  onTentarNovamente?: () => void
  onAbrirOrganizacao: (organizationId: string) => void
  onAbrirAcao: (acao: AcaoAdministrativaId, organizationId: string | null, pendenciaId?: string) => void
}

const CATEGORIAS_FILTRO: (CategoriaPendencia | "todas")[] = [
  "todas",
  "cobranca_divergente",
  "operacao_desconhecida",
  "conciliacao_revisao",
  "webhook_pendente",
  "provisionamento_falha",
  "email_falha",
  "cadastro_nao_verificado",
  "teste_proximo_vencimento",
]

export function CentralPendenciasComercial({
  pendencias,
  estadoTela,
  onTentarNovamente,
  onAbrirOrganizacao,
  onAbrirAcao,
}: Props) {
  const [categoria, setCategoria] = useState<CategoriaPendencia | "todas">("todas")

  const visiveis =
    categoria === "todas" ? pendencias : pendencias.filter((p) => p.categoria === categoria)

  const criticas = pendencias.filter((p) => p.prioridade === "critica").length
  const altas = pendencias.filter((p) => p.prioridade === "alta").length
  const medias = pendencias.filter((p) => p.prioridade === "media").length

  return (
    <section aria-labelledby="central-pendencias-titulo" className="flex min-w-0 flex-col gap-4" data-testid="comercial-central-pendencias">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="central-pendencias-titulo" className="text-lg font-semibold tracking-tight text-foreground">
            Central de pendências operacionais
          </h2>
          <p className="text-sm text-muted-foreground">
            Fila priorizada de incidentes de cadastro, e-mail, cobrança, webhooks e conciliação. Sem exposição de tokens, segredos, payloads brutos ou dados de cartão.
          </p>
        </div>
        {estadoTela === "pronto" ? (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            <Badge variant="outline" className="border-destructive/45 bg-destructive/12 tabular-nums">
              Críticas: {criticas}
            </Badge>
            <Badge variant="outline" className="border-warning/45 bg-warning/15 tabular-nums">
              Altas: {altas}
            </Badge>
            <Badge variant="outline" className="border-info/35 bg-info/12 tabular-nums">
              Médias: {medias}
            </Badge>
          </div>
        ) : null}
      </div>

      {/* Filtros por categoria */}
      <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="Filtrar pendências por categoria">
        {CATEGORIAS_FILTRO.map((cat) => {
          const ativo = categoria === cat
          const rotulo = cat === "todas" ? "Todas" : ROTULO_CATEGORIA_PENDENCIA[cat]
          return (
            <button
              key={cat}
              type="button"
              aria-pressed={ativo}
              onClick={() => setCategoria(cat)}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                ativo
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {rotulo}
            </button>
          )
        })}
      </div>

      {estadoTela === "carregando" ? (
        <div className="flex min-w-0 flex-col gap-2.5" data-testid="pendencias-loading" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="rounded-lg border border-border bg-card p-4">
              <Skeleton className="h-4 w-56" />
              <Skeleton className="mt-2 h-3.5 w-full" />
            </div>
          ))}
        </div>
      ) : null}

      {estadoTela === "erro" ? (
        <div
          role="alert"
          data-testid="pendencias-erro"
          className="flex min-w-0 flex-col items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Não foi possível carregar a fila de pendências</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                A consulta de pendências falhou. Tente novamente em instantes.
              </p>
            </div>
          </div>
          {onTentarNovamente ? (
            <Button type="button" variant="outline" size="sm" onClick={onTentarNovamente}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Tentar novamente
            </Button>
          ) : null}
        </div>
      ) : null}

      {estadoTela === "vazio" || (estadoTela === "pronto" && visiveis.length === 0) ? (
        <div
          data-testid="pendencias-vazio"
          className="flex min-w-0 items-start gap-3 rounded-lg border border-dashed border-border bg-surface/60 p-6"
        >
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Nenhuma pendência nesta categoria</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Sem divergências, falhas ou alertas abertos para o filtro selecionado.
            </p>
          </div>
        </div>
      ) : null}

      {estadoTela === "pronto" && visiveis.length > 0 ? (
        <ul className="flex min-w-0 flex-col gap-2.5" data-testid="pendencias-lista">
          {visiveis.map((item) => (
            <li
              key={item.id}
              className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
              data-testid={`pendencia-${item.categoria}`}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <BadgePrioridadePendencia prioridade={item.prioridade} />
                  <Badge variant="outline">{ROTULO_CATEGORIA_PENDENCIA[item.categoria]}</Badge>
                  <span className="text-xs tabular-nums text-muted-foreground">{formatarDataHoraCurta(item.ocorreuEm)}</span>
                </div>
                <p className="text-sm font-semibold text-foreground">{item.organizacaoNome}</p>
                <p className="text-xs text-muted-foreground">{item.resumoSeguro}</p>
              </div>

              <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">
                {item.organizationId ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onAbrirOrganizacao(item.organizationId!)}
                  >
                    Ver cliente
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onAbrirAcao(item.acaoPrevistaId, item.organizationId, item.id)}
                >
                  {item.acaoPrevistaRotulo}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
