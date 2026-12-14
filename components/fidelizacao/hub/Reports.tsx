import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import type { ReportsView } from "../data/demo-extra"
import { brl, monthLong, pctFromBp } from "../shared/format"
import { StatusPill } from "../shared/StatusPill"

const card = "min-w-0 rounded-xl border border-border bg-card p-4 text-card-foreground"
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const useRate = (used: number, issued: number) => (issued > 0 ? `${Math.round((used * 100) / issued)}%` : "—")

const REPORTS = [
  { id: "movimento", label: "Emitido, usado e expirado", ready: true },
  { id: "custo", label: "Custo por categoria e nível", ready: true },
  { id: "operadores", label: "Adesões e anomalias por operador", ready: true },
  { id: "saldo", label: "Saldo em aberto por vencimento", ready: false },
  { id: "coortes", label: "Coortes de recompra", ready: false },
  { id: "inelegiveis", label: "Produtos inelegíveis", ready: false },
  { id: "controle", label: "Campanhas × grupo de controle", ready: false },
  { id: "perdas", label: "Perdas absorvidas em devoluções", ready: false },
] as const

export function Reports({ data }: { data: ReportsView & { tiers: { code: string; label: string }[] } }) {
  const tot = data.movement.reduce(
    (a, m) => ({ i: a.i + m.issuedCentavos, u: a.u + m.usedCentavos, e: a.e + m.expiredCentavos, r: a.r + m.reversedCentavos }),
    { i: 0, u: 0, e: 0, r: 0 },
  )
  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <nav aria-label="Relatórios disponíveis" className={cn(card, "p-2 lg:sticky lg:top-4")}>
        <ul className="flex flex-col">
          {REPORTS.map((r) => (
            <li key={r.id}>
              {r.ready ? (
                <a href={`#${r.id}`} className="flex min-h-9 items-center rounded-md px-2.5 text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">{r.label}</a>
              ) : (
                <span className="flex min-h-9 items-center justify-between gap-2 px-2.5 text-sm text-muted-foreground">
                  <span className="min-w-0">{r.label}</span>
                  <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide">com a API</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex min-w-0 flex-col gap-4">
        <section id="movimento" className={cn(card, "scroll-mt-24")}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold">Emitido, usado e expirado por mês</h2>
            <span className="text-xs text-muted-foreground">Valores em R$ · tabela do gráfico da Visão geral</span>
          </div>
          <Table className="mt-2">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Mês</TableHead>
                <TableHead scope="col" className="text-right">Emitido</TableHead>
                <TableHead scope="col" className="text-right">Usado</TableHead>
                <TableHead scope="col" className="text-right">Expirado</TableHead>
                <TableHead scope="col" className="text-right">Estornado</TableHead>
                <TableHead scope="col" className="text-right">Taxa de uso</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.movement.map((m, i) => (
                <TableRow key={m.month}>
                  <TableHead scope="row" className="font-medium text-foreground">{monthLong(m.month)}{i === data.movement.length - 1 ? " (parcial)" : ""}</TableHead>
                  <TableCell className="text-right tabular-nums">{reais(m.issuedCentavos)}</TableCell>
                  <TableCell className="text-right tabular-nums">{reais(m.usedCentavos)}</TableCell>
                  <TableCell className="text-right tabular-nums">{reais(m.expiredCentavos)}</TableCell>
                  <TableCell className="text-right tabular-nums">{reais(m.reversedCentavos)}</TableCell>
                  <TableCell className="text-right tabular-nums">{useRate(m.usedCentavos, m.issuedCentavos)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableHead scope="row" className="font-semibold text-foreground">Total</TableHead>
                <TableCell className="text-right font-semibold tabular-nums">{reais(tot.i)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{reais(tot.u)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{reais(tot.e)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{reais(tot.r)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{useRate(tot.u, tot.i)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </section>

        <section id="custo" className={cn(card, "scroll-mt-24")}>
          <h2 className="text-base font-semibold">Custo por categoria e nível</h2>
          <Table className="mt-2">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Categoria</TableHead>
                {data.tiers.map((t) => <TableHead key={t.code} scope="col" className="text-right">{t.label}</TableHead>)}
                <TableHead scope="col" className="text-right">% da receita da categoria</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.costByCategory.map((r) => (
                <TableRow key={r.categoryLabel}>
                  <TableHead scope="row" className="whitespace-normal font-medium text-foreground">{r.categoryLabel}</TableHead>
                  {data.tiers.map((t) => <TableCell key={t.code} className="text-right tabular-nums">{r.byTier[t.code] == null ? "—" : reais(r.byTier[t.code]!)}</TableCell>)}
                  <TableCell className="text-right tabular-nums">{r.revenueShareBp === null ? "—" : pctFromBp(r.revenueShareBp)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>

        <section id="operadores" className={cn(card, "scroll-mt-24")}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold">Adesões e anomalias por operador</h2>
            <span className="text-xs text-muted-foreground">Regras: mais de 6 adesões/h, ajustes sem venda, uso de cashback em carteira própria</span>
          </div>
          <Table className="mt-2">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Operador</TableHead>
                <TableHead scope="col" className="text-right">Adesões</TableHead>
                <TableHead scope="col" className="text-right">Cashback usado</TableHead>
                <TableHead scope="col" className="text-right">Cupons</TableHead>
                <TableHead scope="col" className="text-right">Trocas</TableHead>
                <TableHead scope="col">Sinal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.operators.map((o) => (
                <TableRow key={o.name}>
                  <TableHead scope="row" className="font-medium text-foreground">{o.name}</TableHead>
                  <TableCell className="text-right tabular-nums">{o.enrollments}</TableCell>
                  <TableCell className="text-right tabular-nums">{brl(o.usedCentavos)}</TableCell>
                  <TableCell className="text-right tabular-nums">{o.coupons}</TableCell>
                  <TableCell className="text-right tabular-nums">{o.tradeIns}</TableCell>
                  <TableCell className="whitespace-normal">{o.signal ? <StatusPill tone="warning">{o.signal}</StatusPill> : <StatusPill tone="success">Normal</StatusPill>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </div>
    </div>
  )
}
