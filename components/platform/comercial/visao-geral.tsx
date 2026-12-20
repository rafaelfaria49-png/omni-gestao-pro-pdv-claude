"use client"

import { AlertTriangle, ArrowUpRight, RefreshCw, TrendingUp, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  formatarDataHoraCurta,
  formatarMoedaBrl,
  type PeriodoVisaoGeral,
  type ResumoVisaoGeralComercial,
  type SituacaoComercial,
} from "@/components/platform/comercial/contratos"

type EstadoTela = "pronto" | "carregando" | "vazio" | "erro"

type Props = {
  resumo: ResumoVisaoGeralComercial | null
  periodo: PeriodoVisaoGeral
  onPeriodoChange: (p: PeriodoVisaoGeral) => void
  situacaoFiltro: SituacaoComercial | "todas"
  onSituacaoFiltroChange: (s: SituacaoComercial | "todas") => void
  onIrParaClientesComFiltro: (situacao: SituacaoComercial | "todas") => void
  estadoTela: EstadoTela
  onTentarNovamente?: () => void
  ehDemo: boolean
}

const PERIODOS: { id: PeriodoVisaoGeral; rotulo: string }[] = [
  { id: "7d", rotulo: "7 dias" },
  { id: "30d", rotulo: "30 dias" },
  { id: "90d", rotulo: "90 dias" },
  { id: "mes_atual", rotulo: "Mês atual" },
]

const SITUACOES_FILTRO: { id: SituacaoComercial | "todas"; rotulo: string }[] = [
  { id: "todas", rotulo: "Todas as situações" },
  { id: "trialing", rotulo: "Testes ativos" },
  { id: "trial_expired", rotulo: "Testes vencidos" },
  { id: "pending_payment", rotulo: "Pagamento pendente" },
  { id: "active", rotulo: "Assinaturas ativas" },
  { id: "past_due", rotulo: "Inadimplência" },
  { id: "canceled", rotulo: "Canceladas" },
  { id: "suspended", rotulo: "Suspensas" },
]

export function VisaoGeralComercial({
  resumo,
  periodo,
  onPeriodoChange,
  situacaoFiltro,
  onSituacaoFiltroChange,
  onIrParaClientesComFiltro,
  estadoTela,
  onTentarNovamente,
  ehDemo,
}: Props) {
  return (
    <section aria-labelledby="visao-geral-titulo" className="flex min-w-0 flex-col gap-5" data-testid="comercial-visao-geral">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="visao-geral-titulo" className="text-lg font-semibold tracking-tight text-foreground">
            Visão geral comercial
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Receita recorrente contratada, valores recebidos e saúde da base de assinaturas separadamente.
          </p>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Período de análise"
            className="inline-flex min-w-0 flex-wrap items-center rounded-md border border-border bg-surface p-0.5"
          >
            {PERIODOS.map((item) => {
              const ativo = periodo === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onPeriodoChange(item.id)}
                  aria-pressed={ativo}
                  className={`rounded-sm px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    ativo
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.rotulo}
                </button>
              )
            })}
          </div>

          <label className="sr-only" htmlFor="visao-geral-situacao">
            Filtrar destaque por situação
          </label>
          <select
            id="visao-geral-situacao"
            value={situacaoFiltro}
            onChange={(e) => onSituacaoFiltroChange(e.target.value as SituacaoComercial | "todas")}
            className="h-8 min-w-0 rounded-md border border-input bg-card px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {SITUACOES_FILTRO.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.rotulo}
              </option>
            ))}
          </select>
        </div>
      </div>

      {estadoTela === "carregando" ? (
        <div className="flex min-w-0 flex-col gap-4" data-testid="visao-geral-loading" aria-busy="true">
          <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="min-w-0 rounded-lg border border-border bg-card p-4">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="mt-3 h-7 w-28" />
                <Skeleton className="mt-2 h-3 w-48" />
              </div>
            ))}
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="min-w-0 rounded-lg border border-border bg-card p-3.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="mt-2.5 h-6 w-12" />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {estadoTela === "erro" ? (
        <div
          role="alert"
          data-testid="visao-geral-erro"
          className="flex min-w-0 flex-col items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Não foi possível carregar os indicadores comerciais</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                A consulta de métricas da plataforma falhou ou expirou. Nenhum valor foi estimado em substituição.
              </p>
            </div>
          </div>
          {onTentarNovamente ? (
            <Button variant="outline" size="sm" onClick={onTentarNovamente}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Tentar novamente
            </Button>
          ) : null}
        </div>
      ) : null}

      {estadoTela === "vazio" || (estadoTela === "pronto" && !resumo) ? (
        <div
          data-testid="visao-geral-vazio"
          className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-surface/60 p-6"
        >
          <p className="text-sm font-semibold text-foreground">Nenhuma organização comercial registrada neste período</p>
          <p className="text-xs text-muted-foreground">
            Quando houver organizações vinculadas em `subscriptions` e cobranças conciliadas, o MRR, a receita recebida e o funil de conversão serão exibidos aqui.
          </p>
        </div>
      ) : null}

      {estadoTela === "pronto" && resumo ? (
        <>
          {/* Faixa 1: Financeiro estritamente separado (Stripe-grade tabular precision) */}
          <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-3" data-testid="visao-geral-financeiro">
            <div className="flex min-w-0 flex-col justify-between rounded-lg border border-border bg-card p-4">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">MRR contratado (ativas)</span>
                <span className="rounded-sm bg-success/12 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                  Recorrente
                </span>
              </div>
              <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground" data-testid="kpi-mrr">
                {formatarMoedaBrl(resumo.mrrContratadoCentavos)}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Soma de <span className="font-medium text-foreground">{resumo.assinaturasAtivas}</span> assinaturas ativas. Testes gratuitos não entram em receita.
              </p>
            </div>

            <div className="flex min-w-0 flex-col justify-between rounded-lg border border-border bg-card p-4">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Receita recebida no período</span>
                <span className="rounded-sm bg-info/12 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                  Liquidada
                </span>
              </div>
              <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground" data-testid="kpi-receita-recebida">
                {formatarMoedaBrl(resumo.receitaRecebidaPeriodoCentavos)}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Apenas cobranças confirmadas (<code className="font-mono text-[11px]">status = paga</code>) liquidadas no recorte.
              </p>
            </div>

            <div className="flex min-w-0 flex-col justify-between rounded-lg border border-border bg-card p-4">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Valores pendentes em aberto</span>
                <span className="rounded-sm bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                  A receber
                </span>
              </div>
              <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground" data-testid="kpi-valores-pendentes">
                {formatarMoedaBrl(resumo.valoresPendentesCentavos)}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Cobranças pendentes ou vencidas; mantidas separadas do MRR e da receita recebida.
                {typeof resumo.estornosEChargebacksCentavos === "number" && resumo.estornosEChargebacksCentavos > 0 ? (
                  <>
                    {" "}Estornos/chargebacks no período:{" "}
                    <strong className="tabular-nums text-destructive" data-testid="kpi-estornos">
                      {formatarMoedaBrl(resumo.estornosEChargebacksCentavos)}
                    </strong>{" "}
                    ({resumo.estornosEChargebacksQtd ?? 0}).
                  </>
                ) : null}
              </p>
            </div>
          </div>

          {/* Detalhamento complementar real (004B): contratadas, carência, cortesia e ambiente isolado */}
          {typeof resumo.assinaturasContratadas === "number" ? (
            <div className="grid min-w-0 grid-cols-2 gap-2.5 sm:grid-cols-4" data-testid="visao-geral-complementar">
              <div className="rounded-md border border-border bg-surface/50 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Contratadas no provedor</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground" data-testid="kpi-contratadas">
                  {resumo.assinaturasContratadas}
                </p>
              </div>
              <div className="rounded-md border border-border bg-surface/50 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Em carência (grace)</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground" data-testid="kpi-em-carencia">
                  {resumo.assinaturasEmCarencia ?? 0}
                </p>
              </div>
              <div className="rounded-md border border-border bg-surface/50 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Acesso só por cortesia</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground" data-testid="kpi-cortesia">
                  {resumo.acessoPorCortesia ?? 0}
                </p>
              </div>
              <div className="rounded-md border border-border bg-surface/50 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Ambiente financeiro</p>
                <p className="mt-0.5 font-mono text-xs font-semibold text-foreground" data-testid="kpi-ambiente">
                  {resumo.ambienteCobranca ?? "producao"}
                </p>
              </div>
            </div>
          ) : null}

          {/* Faixa 2: Matriz de contagem por estado comercial (Linear-grade compact grid) */}
          <div className="rounded-lg border border-border bg-card">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <Users className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-foreground">Saúde da base comercial</h3>
              </div>
              <span className="text-xs text-muted-foreground">
                {ehDemo ? "Base sintética DEMO · " : ""}
                Referência: {formatarDataHoraCurta(resumo.atualizadoEm)}
              </span>
            </div>

            <div className="grid min-w-0 grid-cols-2 divide-y divide-border sm:grid-cols-3 sm:divide-x lg:grid-cols-5">
              <CelulaIndicador
                rotulo="Total de organizações"
                valor={resumo.totalOrganizacoes}
                detalhe={`${resumo.novosCadastrosPeriodo} novos no período`}
                destaque={situacaoFiltro === "todas"}
                onClick={() => onIrParaClientesComFiltro("todas")}
              />
              <CelulaIndicador
                rotulo="Novos cadastros"
                valor={resumo.novosCadastrosPeriodo}
                detalhe="No período selecionado"
                onClick={() => onIrParaClientesComFiltro("todas")}
              />
              <CelulaIndicador
                rotulo="Testes ativos"
                valor={resumo.testesAtivos}
                detalhe="R$ 0,00 em receita"
                destaque={situacaoFiltro === "trialing"}
                onClick={() => onIrParaClientesComFiltro("trialing")}
              />
              <CelulaIndicador
                rotulo="Testes vencendo (48h)"
                valor={resumo.testesProximosVencimento48h}
                detalhe="Prioridade de contato"
                alerta={resumo.testesProximosVencimento48h > 0 ? "warning" : undefined}
                onClick={() => onIrParaClientesComFiltro("trialing")}
              />
              <CelulaIndicador
                rotulo="Testes vencidos"
                valor={resumo.testesVencidos}
                detalhe="Em modo limitado"
                destaque={situacaoFiltro === "trial_expired"}
                onClick={() => onIrParaClientesComFiltro("trial_expired")}
              />
              <CelulaIndicador
                rotulo="Assinaturas ativas"
                valor={resumo.assinaturasAtivas}
                detalhe="Base do MRR contratado"
                destaque={situacaoFiltro === "active"}
                onClick={() => onIrParaClientesComFiltro("active")}
              />
              <CelulaIndicador
                rotulo="Pagamentos pendentes"
                valor={resumo.pagamentosPendentes}
                detalhe="Aguardando confirmação"
                alerta={resumo.pagamentosPendentes > 0 ? "warning" : undefined}
                destaque={situacaoFiltro === "pending_payment"}
                onClick={() => onIrParaClientesComFiltro("pending_payment")}
              />
              <CelulaIndicador
                rotulo="Inadimplência"
                valor={resumo.inadimplentes}
                detalhe="Status past_due"
                alerta={resumo.inadimplentes > 0 ? "destructive" : undefined}
                destaque={situacaoFiltro === "past_due"}
                onClick={() => onIrParaClientesComFiltro("past_due")}
              />
              <CelulaIndicador
                rotulo="Assinaturas canceladas"
                valor={resumo.assinaturasCanceladas}
                detalhe="Acesso até fim do período"
                destaque={situacaoFiltro === "canceled"}
                onClick={() => onIrParaClientesComFiltro("canceled")}
              />
              <CelulaIndicador
                rotulo="Assinaturas suspensas"
                valor={resumo.assinaturasSuspensas}
                detalhe="Suspensão administrativa"
                alerta={resumo.assinaturasSuspensas > 0 ? "destructive" : undefined}
                destaque={situacaoFiltro === "suspended"}
                onClick={() => onIrParaClientesComFiltro("suspended")}
              />
            </div>
          </div>

          {/* Faixa 3: Conversão e Movimentação (sem inventar métrica sem fonte) */}
          <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="flex min-w-0 flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <TrendingUp className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-foreground">Conversão teste → assinatura</h3>
                </div>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {resumo.coorteConvertidosAtivos} / {resumo.coorteTestesEncerrados} na coorte
                </span>
              </div>
              <div className="flex min-w-0 items-baseline gap-3">
                <p className="text-2xl font-semibold tabular-nums text-foreground" data-testid="kpi-conversao">
                  {resumo.taxaConversaoPct !== null ? `${resumo.taxaConversaoPct.toFixed(1)}%` : "Sem base suficiente"}
                </p>
                <span className="text-xs text-muted-foreground">
                  Fórmula explícita: ativas convertidas ÷ testes encerrados (coorte auditável).
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, resumo.taxaConversaoPct ?? 0))}%` }}
                />
              </div>
            </div>

            <div className="flex min-w-0 flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4">
              <h3 className="text-sm font-semibold text-foreground">Cancelamentos e reativações no período</h3>
              <div className="grid min-w-0 grid-cols-2 gap-3">
                <div className="min-w-0 rounded-md border border-border bg-surface p-3">
                  <span className="text-xs text-muted-foreground">Cancelamentos</span>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-foreground" data-testid="kpi-cancelamentos">
                    {resumo.cancelamentosPeriodo}
                  </p>
                  <span className="text-[11px] text-muted-foreground">Transições para canceled</span>
                </div>
                <div className="min-w-0 rounded-md border border-border bg-surface p-3">
                  <span className="text-xs text-muted-foreground">Reativações</span>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-foreground" data-testid="kpi-reativacoes">
                    {resumo.reativacoesPeriodo}
                  </p>
                  <span className="text-[11px] text-muted-foreground">Retornos para active</span>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}

function CelulaIndicador({
  rotulo,
  valor,
  detalhe,
  alerta,
  destaque,
  onClick,
}: {
  rotulo: string
  valor: number
  detalhe: string
  alerta?: "warning" | "destructive"
  destaque?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex min-w-0 flex-col items-start justify-between p-3.5 text-left transition-colors hover:bg-surface/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
        destaque ? "bg-surface/60" : ""
      }`}
    >
      <div className="flex w-full min-w-0 items-center justify-between gap-1">
        <span className="truncate text-xs font-medium text-muted-foreground">{rotulo}</span>
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
      </div>
      <span
        className={`mt-1.5 text-xl font-semibold tabular-nums ${
          alerta === "destructive"
            ? "text-destructive"
            : alerta === "warning"
              ? "text-warning"
              : "text-foreground"
        }`}
      >
        {valor}
      </span>
      <span className="mt-1 line-clamp-1 text-[11px] text-muted-foreground">{detalhe}</span>
    </button>
  )
}
