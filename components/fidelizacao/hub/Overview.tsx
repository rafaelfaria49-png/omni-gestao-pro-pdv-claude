"use client"

import Link from "next/link"
import { useState } from "react"
import { AlertTriangle, Clock, Gauge, ShieldAlert, TrendingUp } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { CampaignListItemDTO, HubDashboardDTO, ReferralListItemDTO } from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import { brl, monthLong, monthShort, pctFromBp } from "../shared/format"
import { tierIcon } from "../shared/TierBadge"

const card = "min-w-0 rounded-xl border border-border bg-card p-4 text-card-foreground"

const ALERT_META: Record<HubDashboardDTO["alerts"][number]["kind"], { title: string; icon: typeof AlertTriangle; cls: string; iconCls: string; cta: string }> = {
  MARGEM: { title: "Atenção", icon: AlertTriangle, cls: "border-warning/50 bg-warning/10", iconCls: "text-warning", cta: "Revisar" },
  REVISAO: { title: "Pendente", icon: Clock, cls: "border-border bg-card", iconCls: "text-info", cta: "Reprocessar" },
  ORCAMENTO: { title: "Orçamento", icon: Gauge, cls: "border-border bg-card", iconCls: "text-info", cta: "Ver campanha" },
  VENCIMENTO: { title: "Vencimento", icon: Clock, cls: "border-border bg-card", iconCls: "text-warning", cta: "Ver relatório" },
  FRAUDE: { title: "Anomalia", icon: ShieldAlert, cls: "border-destructive/40 bg-destructive/5", iconCls: "text-destructive", cta: "Analisar" },
}

const BUCKET_LABEL: Record<HubDashboardDTO["outstandingByExpiry"][number]["bucket"], string> = {
  "0_30": "até 30 d",
  "31_60": "31–60 d",
  "61_90": "61–90 d",
  "90_MAIS": "mais de 90 d",
}
/** Sequencial de UM matiz: --chart-1 a 100/60/30%. */
const BUCKET_FILL = ["bg-chart-1", "bg-chart-1/60", "bg-chart-1/30", "bg-chart-1/15"]

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className={card}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1.5 font-display text-2xl font-bold tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

export function Overview({ dashboard: d, campaigns, referrals }: { dashboard: HubDashboardDTO; campaigns: CampaignListItemDTO[]; referrals: ReferralListItemDTO[] }) {
  const [showTable, setShowTable] = useState(false)
  const max = Math.max(1, ...d.monthly.flatMap((m) => [m.issuedCentavos, m.usedCentavos]))
  const lastMonth = d.monthly[d.monthly.length - 1]
  const first = d.monthly[0]
  const totalMembers = d.tierDistribution.reduce((a, t) => a + t.members, 0) || 1
  const maxTier = Math.max(1, ...d.tierDistribution.map((t) => t.members))
  const buckets = d.outstandingByExpiry.filter((b) => b.centavos > 0)
  const bucketTotal = buckets.reduce((a, b) => a + b.centavos, 0) || 1
  const converted = referrals.filter((r) => r.status === "CONVERTIDA").length
  const pendingRef = referrals.filter((r) => r.status === "COMPRA_PENDENTE" || r.status === "ADERIU").length
  const tradeIns = campaigns.filter((c) => c.def.params.kind === "TROCA_CAPINHA").reduce((a, c) => a + c.usage.grants, 0)
  const active = campaigns.filter((c) => c.def.status === "ATIVA").slice(0, 4)

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {d.alerts.length ? (
        <section aria-label="Alertas" className="grid min-w-0 grid-cols-1 gap-2.5 md:grid-cols-2">
          {d.alerts.map((a, i) => {
            const m = ALERT_META[a.kind]
            const Icon = m.icon
            return (
              <div key={i} className={cn("flex min-w-0 items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm", m.cls)}>
                <Icon className={cn("mt-0.5 size-4 shrink-0", m.iconCls)} aria-hidden="true" />
                <span className="min-w-0 flex-1"><strong>{m.title} ·</strong> {a.text}</span>
                {a.href ? (
                  <Button asChild variant="link" size="sm" className="h-8 shrink-0 px-1 font-semibold">
                    <Link href={a.href}>{m.cta}</Link>
                  </Button>
                ) : null}
              </div>
            )
          })}
        </section>
      ) : null}

      <section aria-label="Indicadores do período" className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Membros ativos" value={d.kpis.activeMembers.toLocaleString("pt-BR")} hint={`+${d.kpis.newMembersInPeriod} no período`} />
        <Kpi label={`Cashback emitido · ${monthShort(lastMonth?.month ?? "2026-12")}`} value={brl(d.kpis.issuedCentavos)} hint={`${brl(d.kpis.usedCentavos)} usado`} />
        <Kpi label="Saldo em aberto" value={brl(d.kpis.outstandingCentavos)} hint={`${brl(d.kpis.expiring30dCentavos)} vence em 30 dias`} />
        <Kpi label="Pendente de liberação" value={brl(d.kpis.pendingCentavos)} hint="em carência; libera sozinho" />
        <Kpi label="Vendas de membros" value={pctFromBp(d.kpis.memberRevenueShareBp)} hint="do faturamento elegível" />
        <Kpi label="Orçamento promocional" value={pctFromBp(d.kpis.budgetUsedBp)} hint="usado no mês" />
        <Kpi label="Indicações convertidas" value={String(converted)} hint={`${pendingRef} aguardando liberação`} />
        <Kpi label="Capinhas usadas recebidas" value={`${tradeIns} un.`} hint="indicador, sem estoque" />
      </section>

      <section className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3">
        <figure className={cn(card, "m-0 lg:col-span-2")}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-3">
            <figcaption className="text-sm font-semibold">Cashback emitido × usado · últimos {d.monthly.length} meses</figcaption>
            <div className="flex flex-wrap items-center gap-3.5 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-[var(--loyalty-series-emitido)]" />Emitido</span>
              <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-[var(--loyalty-series-usado)]" />Usado</span>
              <Button variant="link" size="sm" className="h-8 px-1" aria-expanded={showTable} onClick={() => setShowTable((v) => !v)}>
                {showTable ? "Ver gráfico" : "Ver tabela"}
              </Button>
            </div>
          </div>
          {showTable ? (
            <Table className="mt-3">
              <TableHeader>
                <TableRow><TableHead scope="col">Mês</TableHead><TableHead scope="col" className="text-right">Emitido</TableHead><TableHead scope="col" className="text-right">Usado</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {d.monthly.map((m) => (
                  <TableRow key={m.month}>
                    <TableCell className="font-medium">{monthLong(m.month)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(m.issuedCentavos)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(m.usedCentavos)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <>
              <div
                role="img"
                aria-label={first && lastMonth ? `Emitido foi de ${brl(first.issuedCentavos)} em ${monthLong(first.month)} para ${brl(lastMonth.issuedCentavos)} em ${monthLong(lastMonth.month)}; usado foi de ${brl(first.usedCentavos)} para ${brl(lastMonth.usedCentavos)}.` : "Sem dados"}
                className="mt-3.5 grid h-48 grid-cols-6 items-end gap-2 border-b border-border px-1 sm:gap-4"
                style={{ gridTemplateColumns: `repeat(${d.monthly.length}, minmax(0, 1fr))` }}
              >
                {d.monthly.map((m) => (
                  <div key={m.month} className="flex h-full min-w-0 flex-col justify-end">
                    <span className="mb-1 truncate text-center text-[10px] font-semibold tabular-nums text-foreground">{(m.issuedCentavos / 100).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}</span>
                    <div className="flex min-h-0 flex-1 items-end justify-center gap-0.5">
                      <span title={`${monthLong(m.month)} · emitido ${brl(m.issuedCentavos)}`} className="w-3.5 rounded-t bg-[var(--loyalty-series-emitido)] sm:w-4.5" style={{ height: `${(m.issuedCentavos / max) * 100}%` }} />
                      <span title={`${monthLong(m.month)} · usado ${brl(m.usedCentavos)}`} className="w-3.5 rounded-t bg-[var(--loyalty-series-usado)] sm:w-4.5" style={{ height: `${(m.usedCentavos / max) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid gap-2 px-1 pt-1.5 text-center text-[11px] text-muted-foreground sm:gap-4" style={{ gridTemplateColumns: `repeat(${d.monthly.length}, minmax(0, 1fr))` }}>
                {d.monthly.map((m, i) => <span key={m.month} className="min-w-0 truncate">{monthShort(m.month)}{i === d.monthly.length - 1 ? " (parcial)" : ""}</span>)}
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">Valores em reais sobre as barras de emitido. Use “Ver tabela” para os valores exatos.</p>
            </>
          )}
        </figure>

        <div className="flex min-w-0 flex-col gap-3">
          <figure className={cn(card, "m-0")}>
            <figcaption className="text-sm font-semibold">Saldo em aberto por vencimento</figcaption>
            <div role="img" aria-label={buckets.map((b) => `${brl(b.centavos)} ${BUCKET_LABEL[b.bucket]}`).join(", ")} className="mt-3.5 mb-2.5 flex h-3.5 gap-0.5 overflow-hidden rounded">
              {buckets.map((b, i) => <span key={b.bucket} className={BUCKET_FILL[i]} style={{ flex: b.centavos / bucketTotal }} />)}
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-xs">
              {buckets.map((b) => (
                <span key={b.bucket} className="min-w-0"><strong className="block tabular-nums">{brl(b.centavos)}</strong><span className="text-muted-foreground">{BUCKET_LABEL[b.bucket]}</span></span>
              ))}
            </div>
          </figure>
          <figure className={cn(card, "m-0")}>
            <figcaption className="text-sm font-semibold">Membros por nível</figcaption>
            <div className="mt-3 flex flex-col gap-2.5 text-xs">
              {d.tierDistribution.map((t, i) => {
                const Icon = tierIcon(i)
                return (
                  <div key={t.tierCode} className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)_4.5rem] items-center gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5"><Icon className="size-3.5 shrink-0" aria-hidden="true" /><span className="truncate">{t.tierLabel}</span></span>
                    <span className="h-2 rounded bg-secondary"><span className="block h-full rounded bg-chart-1" style={{ width: `${(t.members / maxTier) * 100}%` }} /></span>
                    <span className="text-right tabular-nums">{t.members} · {Math.round((t.members * 100) / totalMembers)}%</span>
                  </div>
                )
              })}
            </div>
          </figure>
        </div>
      </section>

      <section aria-label="Campanhas ativas" className={card}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">Campanhas ativas</h2>
          <Button asChild variant="link" size="sm" className="h-8 px-1 font-semibold"><Link href="/dashboard/fidelizacao/campanhas">Gerenciar campanhas</Link></Button>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {active.map((c) => (
            <div key={c.def.id} className="min-w-0 rounded-lg border border-border p-3">
              <strong className="block truncate">{c.def.label}</strong>
              <span className="text-muted-foreground">{c.usage.grants} concessões · {brl(c.usage.grantedCentavos)}</span>
              <div className="mt-2.5 h-1.5 rounded bg-secondary" role="progressbar" aria-label={`Orçamento usado de ${c.def.label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(c.budgetUsedBp / 100)}>
                <div className="h-full rounded bg-chart-1" style={{ width: `${Math.min(100, c.budgetUsedBp / 100)}%` }} />
              </div>
              <span className="text-[11px] text-muted-foreground">{pctFromBp(c.budgetUsedBp)} do orçamento</span>
            </div>
          ))}
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
          <TrendingUp className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          A receita de membros inclui compras que aconteceriam sem o programa. Para medir o efeito real, compare com o grupo de controle em Relatórios.
        </p>
      </section>
    </div>
  )
}
