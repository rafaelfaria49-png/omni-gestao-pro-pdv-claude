import { useSearchParams } from "next/navigation";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useFinanceiroReal,
  type CarteiraPublica,
  FinanceiroRealProvider,
  type StatusReceber,
  type StatusPagar,
  type ContaReceber,
  type ContaPagar,
  type NovoReceberInput,
  type NovoPagarInput,
  type TipoCarteira,
  type DREMensal,
  type FechamentoPublico,
  type ConciliacaoPublica,
  type PresetPeriodo,
  type FiltrosFinanceiros,
  type RegistrarMovimentacaoCarteiraInput,
  type OrigemPagamento,
} from "../context/FinanceiroRealContext";
import { toast } from "sonner";
import { distribuirRecebimentoPorVencimento, formatDateBR, parseDateStringSafe } from "@/lib/financeiro/contracts/valores";
import type { MeioPagamentoGasto } from "@/lib/gestor-money/contracts";
import { contaEmEspecie, contaParaMeio, hojeSaoPaulo, meioDoRotulo, meioParaConta, rotuloMeioPagamento } from "@/lib/gestor-money/money";
import {
  Wallet,
  ArrowDownCircle,
  ArrowUpCircle,
  TrendingUp,
  AlertTriangle,
  Plus,
  Receipt,
  RotateCcw,
  History,
  Filter,
  Mic,
  ArrowRightLeft,
  CreditCard,
  Banknote,
  Building2,
  Store,
  User,
  CheckCircle2,
  Clock,
  XCircle,
  PiggyBank,
  BarChart3,
  Settings,
  LayoutDashboard,
  ArrowDownLeft,
  ArrowUpRight,
  Landmark,
  FileText,
  Edit,
  Trash2,
  Zap,
  Repeat,
  ShoppingCart,
  Wrench,
  CalendarClock,
  TrendingDown,
  Percent,
  Printer,
  Download,
  Copy,
  AlertCircle,
  ShieldCheck,
  Lock,
  Unlock,
  RefreshCw,
  CalendarCheck,
  Scale,
  ListChecks,
  Package,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Line,
  PieChart,
  Pie,
  Cell,
  Legend,
  ComposedChart,
  Area,
  ReferenceLine,
} from "recharts";
import { EmptyState } from "@/components/ui/states/EmptyState";
import { LoadingState } from "@/components/ui/states/LoadingState";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers";
import { parseValorBR, RECEBIMENTO_LOTE_UI_MAX_ITENS } from "@/lib/contas-receber-lote";
import { normalizeNomeCliente } from "@/lib/contas-receber-cliente-match";
import { chaveClienteTitulo, type RecebimentoHubItemPedido } from "@/lib/financeiro/recebimento-hub-client";
import { FORMAS_RECEBIMENTO_HUB } from "@/lib/financeiro/formas-recebimento-hub";
import { ComprovanteRecebimentoPainel, SegundaViaRecebimentoDialog } from "@/components/financeiro/recebimento/comprovante-recebimento";
import { useEnvioRecebimento } from "@/components/financeiro/recebimento/use-envio-recebimento";
import { isOrigemTransferenciaInterna } from "@/lib/financeiro/services/movimentacao-financeira-classify";

export const Route = createFileRoute("/financeiro" as never)({
  head: () => ({
    meta: [
      { title: "Financeiro HUB — OmniGestão Pro" },
      {
        name: "description",
        content:
          "Hub financeiro completo: visão geral, contas a pagar e receber, fluxo de caixa, carteiras e relatórios.",
      },
    ],
  }),
  component: FinanceiroHub,
});

const fmt = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Evita R$ 0,00 quando não há base de dados carregada para o indicador. */
const fmtOrDash = (n: number | null | undefined, show: boolean): string => {
  if (!show) return "—";
  if (n == null || !Number.isFinite(n)) return "—";
  return fmt(n);
};

// StatusReceber, StatusPagar, ContaReceber, ContaPagar imported from FinanceiroRealContext

const statusBadge = (s: StatusReceber | StatusPagar) => {
  const map: Record<string, { label: string; cls: string; icon: any }> = {
    pendente: {
      label: "Pendente",
      cls: "bg-muted text-muted-foreground border-border",
      icon: Clock,
    },
    atrasado: {
      label: "Atrasado",
      cls: "bg-destructive/10 text-destructive border-destructive/30",
      icon: XCircle,
    },
    pago: {
      label: "Pago",
      cls: "bg-success/10 text-success border-success/30",
      icon: CheckCircle2,
    },
    parcial: {
      label: "Parcial",
      cls: "bg-warning/10 text-warning border-warning/30",
      icon: Clock,
    },
    cancelado: {
      label: "Cancelado",
      cls: "bg-muted text-muted-foreground border-border opacity-70",
      icon: XCircle,
    },
  };
  const it = map[s] ?? map.pendente;
  const Icon = it.icon;
  return (
    <Badge variant="outline" className={`gap-1 ${it.cls}`}>
      <Icon className="h-3 w-3" />
      {it.label}
    </Badge>
  );
};

// Mapeamento de tipo de carteira → ícone Lucide
function tipoToIcon(tipo: string) {
  switch (tipo) {
    case "banco": return Landmark;
    case "pix": return Zap;
    case "dinheiro": return Banknote;
    case "credito":
    case "debito": return CreditCard;
    case "investimento": return TrendingUp;
    default: return Store; // caixa
  }
}

// Tipo minimal para seleção em modais
type CarteiraRef = { id: string; nome: string };

type FluxoPeriodoTab = "hoje" | "semana" | "mes" | "personalizado";

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function fluxoTabDateRange(
  period: FluxoPeriodoTab,
  customIni?: string,
  customFim?: string,
): { start: Date; end: Date } {
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  const start = new Date();
  if (period === "hoje") {
    start.setHours(0, 0, 0, 0);
  } else if (period === "semana") {
    start.setTime(end.getTime());
    start.setDate(end.getDate() - 6);
    start.setHours(0, 0, 0, 0);
  } else if (period === "mes") {
    start.setFullYear(end.getFullYear(), end.getMonth(), 1);
    start.setHours(0, 0, 0, 0);
  } else {
    const a = customIni?.trim()
      ? new Date(`${customIni.trim()}T00:00:00`)
      : (() => {
          const t = new Date(end);
          t.setDate(end.getDate() - 29);
          return t;
        })();
    a.setHours(0, 0, 0, 0);
    const b = customFim?.trim()
      ? new Date(`${customFim.trim()}T23:59:59.999`)
      : new Date(end.getTime());
    return { start: a, end: b };
  }
  return { start, end };
}

type MovPrismaRow = {
  id: string;
  descricao: string;
  tipo: string;
  valor: number;
  createdAt: string;
  /** Quando o dinheiro andou, se for diferente do momento do lançamento. */
  ocorridoEm?: string | null;
  origem?: string | null;
};

const quandoOcorreu = (m: MovPrismaRow) => new Date(m.ocorridoEm ?? m.createdAt);

function buildFluxoChartFromMovs(
  movs: MovPrismaRow[],
  start: Date,
  end: Date,
): { label: string; entrada: number; saida: number }[] {
  const startKey = ymd(start);
  const endKey = ymd(end);
  const map = new Map<string, { entrada: number; saida: number }>();
  for (const m of movs) {
    if (isOrigemTransferenciaInterna(m.origem)) continue;
    const dKey = ymd(quandoOcorreu(m));
    if (dKey < startKey || dKey > endKey) continue;
    const cur = map.get(dKey) ?? { entrada: 0, saida: 0 };
    if (m.tipo === "entrada") cur.entrada += m.valor;
    else if (m.tipo === "saida") cur.saida += m.valor;
    map.set(dKey, cur);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([data, v]) => ({
      label: `${data.slice(8, 10)}/${data.slice(5, 7)}`,
      entrada: v.entrada,
      saida: v.saida,
    }));
}

// receber[] and pagar[] removed — data now comes from FinanceiroRealProvider via useFinanceiroReal()
// fluxoMensal, movimentacoes, receitasOrigem, despesasCategoria, resultadoLoja now come from analytics via useFinanceiroReal()

const CHART_COLORS = [
  "var(--color-primary)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
];

// Cores de domínio financeiro nos gráficos: entrada = success, saída = destructive
// (tokens do tema — verde/vermelho em todos os temas). Séries neutras seguem a paleta.
const CHART_POS = "var(--color-success)";
const CHART_NEG = "var(--color-destructive)";

const CHART_TOOLTIP_STYLE = {
  background: "var(--color-popover)",
  border: "1px solid var(--color-border)",
  borderRadius: 10,
  color: "var(--color-popover-foreground)",
  boxShadow: "0 8px 24px -12px rgb(0 0 0 / 0.25)",
  fontSize: 12,
} as const;

const compactBRL = (v: number) =>
  Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}k` : String(Math.round(v));

// Tons semânticos dos KPIs: positivo = success (verde), nunca text-primary —
// no tema padrão o primary é o vermelho da marca e confunde sinal financeiro.
const STAT_TONES = {
  positive: { text: "text-success", chip: "bg-success/10 text-success" },
  negative: { text: "text-destructive", chip: "bg-destructive/10 text-destructive" },
  warning: { text: "text-warning", chip: "bg-warning/10 text-warning" },
  default: { text: "text-foreground", chip: "bg-muted text-muted-foreground" },
} as const;

function StatCard({
  title,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  title: string;
  value: string;
  hint?: string;
  icon: any;
  tone?: "default" | "positive" | "negative" | "warning";
}) {
  const t = STAT_TONES[tone ?? "default"];
  return (
    <Card className="rounded-xl transition-shadow hover:shadow-md">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {title}
            </p>
            <p className={`text-2xl font-semibold tracking-tight tabular-nums ${t.text}`}>
              {value}
            </p>
            {hint && <p className="truncate text-xs text-muted-foreground">{hint}</p>}
          </div>
          <div className={`shrink-0 rounded-lg p-2 ${t.chip}`}>
            <Icon className="h-4 w-4" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// Helpers DRE
function crescBadge(pct: number) {
  if (Math.abs(pct) < 1) return null;
  const up = pct >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${up ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
      <Icon className="h-3 w-3" />
      {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

function DRECard({
  title,
  value,
  hint,
  icon: Icon,
  tone,
  badge,
}: {
  title: string;
  value: string;
  hint?: string;
  icon: any;
  tone?: "default" | "positive" | "negative" | "warning";
  badge?: React.ReactNode;
}) {
  const t = STAT_TONES[tone ?? "default"];
  return (
    <Card className="rounded-xl transition-shadow hover:shadow-md">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground truncate">{title}</p>
              {badge}
            </div>
            <p className={`text-xl font-semibold tracking-tight tabular-nums ${t.text}`}>{value}</p>
            {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
          </div>
          <div className={`shrink-0 rounded-lg p-2 ${t.chip}`}>
            <Icon className="h-4 w-4" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function VisaoGeral() {
  const {
    summaryR,
    summaryP,
    analytics,
    receber,
    pagar,
    fluxoCaixa,
    saldoTotalCarteiras,
    carteiras: listaCarteiras,
    dre,
    loadingDRE,
    loading,
    error,
  } = useFinanceiroReal();

  const hasCoreFinance = fluxoCaixa != null || summaryR != null || summaryP != null;
  const showMoneyKpis = loading || hasCoreFinance;

  // Preferência: fluxo-caixa real → fallback analytics/summaryR/P
  const totalReceber = fluxoCaixa?.totalReceberAberto ?? summaryR?.totalAberto ?? 0;
  const totalPagar = fluxoCaixa?.totalPagarAberto ?? summaryP?.totalAberto ?? 0;
  const entradas = fluxoCaixa?.entradasMes ?? analytics?.fluxoMensal?.at(-1)?.entrada ?? summaryR?.totalPago ?? 0;
  const saidas = fluxoCaixa?.saidasMes ?? analytics?.fluxoMensal?.at(-1)?.saida ?? summaryP?.totalPago ?? 0;
  const sobra = entradas - saidas;
  const saldoReal = fluxoCaixa?.saldoAtual ?? null;
  const fluxoMensal = analytics?.fluxoMensal ?? [];
  const receitasOrigem = analytics?.receitasOrigem ?? [];
  const recebidoOS = receitasOrigem.find((x) => x.name === "Ordem de Serviço")?.value;
  const recebidoPDV = receitasOrigem.find((x) => x.name === "PDV")?.value;
  const atrasados = (fluxoCaixa?.totalVencidosReceber ?? 0) + (fluxoCaixa?.totalVencidosPagar ?? 0);
  const mesAtual = analytics?.fluxoMensal?.at(-1);
  const periodoResultado =
    mesAtual?.mes?.trim() ||
    new Date().toLocaleDateString("pt-BR", { month: "short", year: "numeric" });

  // DRE dados
  const drePeriodo = dre?.periodo.label ?? periodoResultado;
  const lucroMes = dre?.lucro ?? null;
  const lucroAtual = lucroMes?.atual ?? null;
  const semLucro = dre && !lucroMes ? "Não deu para calcular agora" : undefined;
  const metaMes = dre?.metaFaturamento ?? 0;
  const faturadoMes = lucroAtual?.receita ?? dre?.receitaBruta ?? 0;
  const metaPct = metaMes > 0 ? Math.max(0, Math.round((faturadoMes / metaMes) * 100)) : 0;
  const dreTendencia = lucroMes?.tendencia ?? "estavel";
  const dreHistorico = lucroMes?.historico6Meses ?? [];

  // Alertas: fluxo-caixa + DRE gerencial, urgentes primeiro
  type AlertItem = { msg: string; val: string; urgente?: boolean };
  const alertItems: AlertItem[] = [
    ...(fluxoCaixa?.alertas?.map((a) => ({
      msg: a.mensagem,
      val: a.valor != null ? fmt(a.valor) : "",
      urgente: a.urgente,
    })) ?? (
      [
        summaryP && summaryP.totalVencido > 0
          ? { msg: `${summaryP.quantidade} contas a pagar — ${fmt(summaryP.totalVencido)} em atraso`, val: fmt(summaryP.totalVencido), urgente: true }
          : null,
        summaryR && summaryR.totalVencido > 0
          ? { msg: `A receber — ${fmt(summaryR.totalVencido)} vencido de clientes`, val: fmt(summaryR.totalVencido), urgente: false }
          : null,
      ] as Array<AlertItem | null>
    ).filter((x): x is AlertItem => x !== null)),
    ...(dre?.alertas?.map((a) => ({
      msg: a.mensagem,
      val: a.valor != null ? `${Math.abs(a.valor).toFixed(1)}${a.tipo.includes("margem") || a.tipo.includes("despesa") ? "%" : ""}` : "",
      urgente: a.urgente,
    })) ?? []),
  ].sort((a, b) => Number(b.urgente) - Number(a.urgente));

  return (
    <div className="space-y-4">
      {/* ── Saldo + receber/pagar + resultado ── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {saldoReal !== null
          ? <StatCard title="Saldo realizado" value={fmt(saldoReal)} hint="Entradas − saídas efetivadas" icon={Wallet} tone={saldoReal >= 0 ? "positive" : "negative"} />
          : <StatCard title="Saldo em carteiras" value={showMoneyKpis ? fmt(saldoTotalCarteiras) : "—"} hint={`${listaCarteiras.filter(c => c.ativo).length} carteiras ativas`} icon={Wallet} />
        }
        <StatCard title="A receber" value={fmtOrDash(totalReceber, showMoneyKpis)} hint="Em aberto" icon={ArrowDownCircle} tone="positive" />
        <StatCard title="A pagar" value={fmtOrDash(totalPagar, showMoneyKpis)} hint="Em aberto" icon={ArrowUpCircle} tone="negative" />
        <StatCard title="Sobra do mês" value={fmtOrDash(sobra, showMoneyKpis)} hint={`Entrou − saiu · ${periodoResultado}`} icon={TrendingUp} tone={sobra >= 0 ? "positive" : "negative"} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard title="Entradas mês" value={fmtOrDash(entradas, showMoneyKpis)} icon={ArrowDownLeft} tone="positive" />
        <StatCard title="Saídas mês" value={fmtOrDash(saidas, showMoneyKpis)} icon={ArrowUpRight} tone="negative" />
        <StatCard
          title="Em atraso"
          value={fmtOrDash(atrasados, showMoneyKpis)}
          hint="Vencidos a receber + a pagar"
          icon={AlertTriangle}
          tone={atrasados > 0 ? "warning" : "default"}
        />
      </div>

      {/* ── Resultado Gerencial (DRE) ── */}
      <div className="flex items-center gap-2 pt-1">
        <BarChart3 className="h-4 w-4 text-primary" />
        <p className="text-sm font-semibold text-foreground">Resultado Gerencial</p>
        <Badge variant="outline" className="text-[10px] gap-1">
          {dreTendencia === "positiva" ? <TrendingUp className="h-3 w-3 text-primary" /> : dreTendencia === "negativa" ? <TrendingDown className="h-3 w-3 text-destructive" /> : <Percent className="h-3 w-3" />}
          {dreTendencia === "positiva" ? "Tendência positiva" : dreTendencia === "negativa" ? "Tendência negativa" : "Estável"}
        </Badge>
        {loadingDRE && <span className="text-xs text-muted-foreground animate-pulse">calculando...</span>}
      </div>

      {metaMes > 0 ? (
        <Card className="rounded-xl">
          <CardContent className="min-w-0 space-y-2 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-sm font-medium text-foreground">Meta do mês: {fmt(metaMes)}</p>
              <p className="text-sm tabular-nums text-muted-foreground">
                {faturadoMes >= metaMes ? "Meta batida" : `Faltam ${fmt(metaMes - faturadoMes)}`} · {metaPct}%
              </p>
            </div>
            <div role="progressbar" aria-label="Meta do mês" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, metaPct)} className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, metaPct)}%` }} />
            </div>
          </CardContent>
        </Card>
      ) : null}

      {!loadingDRE && !dre ? (
        <Alert>
          <AlertTitle>Sem dados de DRE</AlertTitle>
          <AlertDescription>
            Não há resultado gerencial calculado para a loja e período atuais. Quando o serviço retornar DRE, os indicadores aparecerão aqui.
          </AlertDescription>
        </Alert>
      ) : (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <DRECard
          title="Receita líquida"
          value={dre ? fmt(lucroAtual?.receita ?? dre.receitaBruta) : "—"}
          hint={drePeriodo}
          icon={ArrowDownCircle}
          tone={dre && dre.receitaBruta > 0 ? "positive" : "default"}
          badge={lucroMes ? crescBadge(lucroMes.receitaCrescimento) : undefined}
        />
        <DRECard
          title="Produtos e peças"
          value={lucroAtual ? fmt(lucroAtual.custo) : "—"}
          hint={semLucro ?? (lucroAtual?.itensSemCusto ? `${lucroAtual.itensSemCusto} ${lucroAtual.itensSemCusto === 1 ? "item saiu" : "itens saíram"} sem custo cadastrado` : "Custo do que foi vendido e usado nas O.S.")}
          icon={Package}
          tone={lucroAtual?.itensSemCusto ? "warning" : "default"}
        />
        <DRECard
          title="Despesas"
          value={lucroAtual ? fmt(lucroAtual.despesas) : "—"}
          hint={semLucro ?? (lucroAtual?.comprasMercadoria ? `Fora ${fmt(lucroAtual.comprasMercadoria)} em compras de mercadoria` : "Sem as compras de mercadoria")}
          icon={ArrowUpCircle}
          tone="default"
        />
        <DRECard
          title="Lucro líquido"
          value={lucroAtual ? fmt(lucroAtual.lucro) : "—"}
          hint={semLucro ?? (lucroMes ? `Receita − custo − despesas · Ant.: ${fmt(lucroMes.anterior.lucro)}` : undefined)}
          icon={PiggyBank}
          tone={lucroAtual && lucroAtual.lucro > 0 ? "positive" : lucroAtual && lucroAtual.lucro < 0 ? "negative" : "default"}
          badge={lucroMes ? crescBadge(lucroMes.lucroCrescimento) : undefined}
        />
        <DRECard
          title="Margem líquida"
          value={lucroAtual ? `${lucroAtual.margem.toFixed(1)}%` : "—"}
          hint={semLucro ?? (!lucroAtual || lucroAtual.receita <= 0 ? undefined : lucroAtual.margem >= 10 ? "Saudável (≥10%)" : lucroAtual.margem > 0 ? "Atenção (<10%)" : "Prejuízo")}
          icon={Percent}
          tone={!lucroAtual || lucroAtual.receita <= 0 ? "default" : lucroAtual.margem >= 15 ? "positive" : lucroAtual.margem > 0 ? "warning" : "negative"}
        />
        <DRECard
          title="Ticket médio"
          value={dre ? fmt(dre.ticketMedio) : "—"}
          hint={dre ? `${dre.totalTransacoes} ${dre.totalTransacoes === 1 ? "venda" : "vendas"} no mês` : undefined}
          icon={Receipt}
          tone="default"
        />
      </div>
      )}

      {/* ── Alertas financeiros ── */}
      <Card className="rounded-xl">
        <CardHeader>
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-destructive" />
            <CardTitle className="text-base">Alertas financeiros</CardTitle>
          </div>
          <CardDescription>Itens que exigem sua atenção</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {alertItems.length === 0 ? (
            <EmptyState
              compact
              dashboardLink={false}
              title="Nenhum alerta no momento"
              description="Não há itens que exijam atenção com base nos dados atuais da loja."
            />
          ) : (
            alertItems.map((a, i) => (
              <div
                key={i}
                className={`flex items-center justify-between rounded-lg border p-3 ${a.urgente ? "border-destructive/30 bg-destructive/5" : "border-border bg-muted/40"}`}
              >
                <div className="flex items-center gap-3">
                  <div className={`rounded-md p-1.5 ${a.urgente ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-600"}`}>
                    <AlertTriangle className="h-4 w-4" />
                  </div>
                  <p className="text-sm text-foreground">{a.msg}</p>
                </div>
                {a.val && <span className="text-sm font-medium text-muted-foreground">{a.val}</span>}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* ── Gráficos: DRE mensal + evolução entradas/saídas ── */}
      <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
        {dreHistorico.length > 0 && (
          <Card className="rounded-xl">
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-primary" />
                <CardTitle className="text-base">Receita · Custos · Lucro</CardTitle>
              </div>
              <CardDescription>Últimos 6 meses, já com o custo das peças</CardDescription>
            </CardHeader>
            <CardContent className="h-64 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={dreHistorico} margin={{ top: 5, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                  <XAxis dataKey="mes" stroke="var(--color-muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--color-muted-foreground)" fontSize={11} tickLine={false} axisLine={false} tickFormatter={compactBRL} width={44} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} formatter={(value: number) => [fmt(value)]} cursor={{ fill: "var(--color-muted)", opacity: 0.4 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                  <Bar dataKey="receita" name="Receita" fill={CHART_POS} opacity={0.9} radius={[5, 5, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="despesa" name="Custo e despesas" fill={CHART_NEG} opacity={0.75} radius={[5, 5, 0, 0]} maxBarSize={28} />
                  <Line type="monotone" dataKey="lucro" name="Lucro" stroke="var(--color-primary)" strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                  <ReferenceLine y={0} stroke="var(--color-border)" strokeDasharray="4 2" />
                </ComposedChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        )}

        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">Evolução — entradas vs. saídas</CardTitle>
            </div>
            <CardDescription>Últimos 6 meses</CardDescription>
          </CardHeader>
          <CardContent className="h-64 min-w-0">
            {fluxoMensal.length === 0 ? (
              <EmptyState
                compact
                dashboardLink={false}
                title="Sem dados de evolução"
                description="Não há série mensal de entradas e saídas para exibir. Verifique se há movimentações no período ou se a loja ativa está correta."
              />
            ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={fluxoMensal} margin={{ top: 5, right: 8, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="finGradEntrada" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART_POS} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={CHART_POS} stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="finGradSaida" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART_NEG} stopOpacity={0.3} />
                    <stop offset="100%" stopColor={CHART_NEG} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                <XAxis dataKey="mes" stroke="var(--color-muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="var(--color-muted-foreground)" fontSize={11} tickLine={false} axisLine={false} tickFormatter={compactBRL} width={44} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} formatter={(value: number) => [fmt(value)]} />
                <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                <Area type="monotone" dataKey="entrada" name="Entradas" stroke={CHART_POS} strokeWidth={2.5} fill="url(#finGradEntrada)" dot={false} activeDot={{ r: 4 }} />
                <Area type="monotone" dataKey="saida" name="Saídas" stroke={CHART_NEG} strokeWidth={2.5} fill="url(#finGradSaida)" dot={false} activeDot={{ r: 4 }} />
              </ComposedChart>
            </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Fluxo automático ── */}
      <Card className="rounded-xl">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">Fluxo automático</CardTitle>
          </div>
          <CardDescription>Lançamentos integrados ao PDV, OS e recorrências</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: "Recebido OS", val: (recebidoOS ?? 0) > 0 ? fmt(recebidoOS as number) : "—", icon: Wrench, tone: (recebidoOS ?? 0) > 0 ? "success" : "muted" },
              { label: "Recebido PDV", val: (recebidoPDV ?? 0) > 0 ? fmt(recebidoPDV as number) : "—", icon: ShoppingCart, tone: (recebidoPDV ?? 0) > 0 ? "success" : "muted" },
              { label: "Despesas em aberto", val: fmtOrDash(totalPagar, showMoneyKpis), icon: Repeat, tone: "muted" },
              {
                label: "Próx. 7 dias",
                val:
                  fluxoCaixa != null
                    ? fmt(fluxoCaixa.proximosRecebimentos7Dias.total + fluxoCaixa.proximosPagamentos7Dias.total)
                    : "—",
                icon: CalendarClock,
                tone: "muted",
              },
              { label: "Em atraso", val: fmtOrDash(atrasados, showMoneyKpis), icon: TrendingDown, tone: atrasados > 0 ? "destructive" : "muted" },
              {
                label: "Entradas hoje",
                val: fluxoCaixa != null ? fmt(fluxoCaixa.entradasHoje) : "—",
                icon: Percent,
                tone: fluxoCaixa != null && fluxoCaixa.entradasHoje > 0 ? "success" : "muted",
              },
            ].map((c) => {
              const Icon = c.icon;
              const ring =
                c.tone === "success"
                  ? "border-success/30 bg-success/5"
                  : c.tone === "destructive"
                    ? "border-destructive/30 bg-destructive/5"
                    : "border-border bg-muted/30";
              const text =
                c.tone === "success"
                  ? "text-success"
                  : c.tone === "destructive"
                    ? "text-destructive"
                    : "text-foreground";
              return (
                <div key={c.label} className={`rounded-xl border p-3 ${ring}`}>
                  <div className={`mb-2 inline-flex rounded-md p-1.5 ${text} bg-background/60`}>
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{c.label}</p>
                  <p className={`text-sm font-semibold ${text}`}>{c.val}</p>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ContaReceber type imported from FinanceiroRealContext

/** Saldo em aberto de um título — mesma conta usada na tabela e no fluxo "Receber de cliente". */
function saldoAbertoReceber(c: ContaReceber): number {
  return Math.max(0, c.valor - c.recebido);
}

const RECEBER_FILTER_CHIPS: { v: string; label: string }[] = [
  { v: "todos", label: "Todos" },
  { v: "pendente", label: "Pendentes" },
  { v: "atrasado", label: "Atrasados" },
  { v: "parcial", label: "Parciais" },
  { v: "pago", label: "Recebidos" },
  { v: "cancelado", label: "Cancelados" },
];

/** Vindo da ficha do cliente: `?receber=<cliente>&titulo=<conta>` abre "Receber de cliente" já nele. */
type ReceberDoLink = { clienteId: string; titulo: string };
function lerReceberDoLink(p: { get(nome: string): string | null } | null): ReceberDoLink | null {
  const clienteId = p?.get("receber")?.trim() ?? "";
  return clienteId ? { clienteId, titulo: p?.get("titulo")?.trim() ?? "" } : null;
}

function ContasReceber({ doLink = null }: { doLink?: ReceberDoLink | null }) {
  const { receber, summaryR, loading, error, reload, estornarReceber, criarReceber, getActiveStoreId } = useFinanceiroReal();
  const [filter, setFilter] = useState<string>("todos");
  const [openNovo, setOpenNovo] = useState(false);
  const [openReceberCliente, setOpenReceberCliente] = useState(doLink !== null);
  useEffect(() => {
    if (!doLink) return;
    // Recarregar a página não reabre a janela.
    const url = new URL(window.location.href);
    url.searchParams.delete("receber");
    url.searchParams.delete("titulo");
    window.history.replaceState(window.history.state, "", url.toString());
  }, [doLink]);
  const [selected, setSelected] = useState<ContaReceber | null>(null);
  const [modal, setModal] = useState<"receber" | "recibo" | "estorno" | "historico" | "renegociar" | null>(null);
  const [busy, setBusy] = useState(false);

  const open = (m: typeof modal, item: ContaReceber) => {
    setSelected(item);
    setModal(m);
  };

  const handleEstorno = async (motivo: string) => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await estornarReceber(selected.id, motivo);
      toast.success("Recebimento estornado");
      setModal(null);
    } catch (e) {
      // Sem resposta (rede): o servidor pode ou não ter gravado — não afirmar nenhum dos dois.
      toast.error(
        e instanceof TypeError
          ? "Sem conexão com o servidor: o estorno não foi confirmado. Atualize a lista antes de tentar de novo."
          : e instanceof Error ? e.message : "Falha ao estornar",
      );
    } finally {
      setBusy(false);
    }
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = { todos: receber.length, pendente: 0, atrasado: 0, parcial: 0, pago: 0, cancelado: 0 };
    for (const r of receber) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [receber]);

  const totalRecebido = useMemo(
    () => receber.reduce((s, r) => s + (r.status === "cancelado" ? 0 : r.recebido), 0),
    [receber],
  );

  const list = receber.filter((r) => filter === "todos" || r.status === filter);

  if (loading) return <LoadingState message="Carregando títulos a receber…" />;
  if (error) return (
    <div className="space-y-3 py-8 text-center">
      <p className="text-sm text-destructive">{error}</p>
      <button className="text-xs text-primary underline" onClick={reload}>Tentar novamente</button>
    </div>
  );

  return (
    <div className="min-w-0 space-y-4">
      {/* Resumo — em aberto, vencido e o total já recebido (onde os recebimentos "vão parar") */}
      <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Em aberto" value={fmt(summaryR?.totalAberto ?? 0)} hint={`${counts.pendente + counts.atrasado + counts.parcial} títulos`} icon={ArrowDownCircle} />
        <StatCard title="Vencido" value={fmt(summaryR?.totalVencido ?? 0)} hint={`${counts.atrasado} em atraso`} icon={AlertTriangle} tone={(summaryR?.totalVencido ?? 0) > 0 ? "warning" : "default"} />
        <StatCard title="Recebido" value={fmt(summaryR?.totalPago ?? totalRecebido)} hint={`${counts.pago} quitados — veja o filtro Recebidos`} icon={CheckCircle2} tone="positive" />
        <StatCard title="Títulos" value={String(summaryR?.quantidade ?? receber.length)} hint="Total nesta unidade" icon={FileText} />
      </div>

      <Card className="rounded-xl">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Contas a Receber</CardTitle>
            <CardDescription>
              Títulos em aberto, parciais, recebidos e cancelados — baixas, recibos, estornos e histórico
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="gap-1" onClick={() => setOpenReceberCliente(true)}>
              <User className="h-4 w-4" /> Receber de cliente
            </Button>
            <Button size="sm" variant="outline" className="gap-1" onClick={() => setOpenNovo(true)}>
              <Plus className="h-4 w-4" /> Nova conta a receber
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {RECEBER_FILTER_CHIPS.map((f) => (
              <button
                key={f.v}
                type="button"
                onClick={() => setFilter(f.v)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  filter === f.v
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-muted/70"
                }`}
              >
                {f.label}
                <span className="ml-1 opacity-70 tabular-nums">{counts[f.v] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="min-w-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Título</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Parcela</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead className="text-right">Recebido</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground">
                      {receber.length === 0
                        ? "Nenhum título a receber registrado nesta unidade."
                        : filter === "pago"
                          ? "Nenhum recebimento registrado ainda — baixas de títulos aparecem aqui."
                          : "Nenhum título atende ao filtro selecionado."}
                    </TableCell>
                  </TableRow>
                ) : null}
                {list.map((r) => {
                  const saldoAberto = saldoAbertoReceber(r)
                  const cancelado = r.status === "cancelado"
                  return (
                  <TableRow key={r.id} className={cancelado ? "opacity-60" : undefined}>
                    <TableCell className="max-w-[260px] truncate text-sm" title={r.descricao || r.id}>
                      {r.descricao || <span className="font-mono text-xs text-muted-foreground">{r.id}</span>}
                    </TableCell>
                    <TableCell>{r.cliente}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{r.parcela ?? "—"}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDateBR(r.venc, "Sem vencimento")}
                    </TableCell>
                    <TableCell>{statusBadge(r.status)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{fmt(r.valor)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${!cancelado && r.recebido > 0 ? "text-success" : "text-muted-foreground"}`}>
                      {cancelado ? "—" : fmt(r.recebido)}
                      {!cancelado && saldoAberto > 0 && r.recebido > 0 ? (
                        <div className="text-[10px] text-muted-foreground">saldo {fmt(saldoAberto)}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        {!cancelado && (
                          <>
                            {saldoAberto > 0 && (
                              <Button size="icon" variant="ghost" title="Receber" onClick={() => open("receber", r)}>
                                <CheckCircle2 className="h-4 w-4" />
                              </Button>
                            )}
                            <Button size="icon" variant="ghost" title="Comprovantes (reimprimir)" aria-label="Comprovantes de recebimento" onClick={() => open("recibo", r)}>
                              <Receipt className="h-4 w-4" />
                            </Button>
                            <Button size="icon" variant="ghost" title="Renegociar" onClick={() => open("renegociar", r)}>
                              <FileText className="h-4 w-4" />
                            </Button>
                            <Button size="icon" variant="ghost" title="Estornar" onClick={() => open("estorno", r)}>
                              <RotateCcw className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                        <Button size="icon" variant="ghost" title="Histórico" onClick={() => open("historico", r)}>
                          <History className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      <NovoRecebimentoModal open={openNovo} onOpenChange={setOpenNovo} onSave={criarReceber} />
      <ReceberClienteModal
        open={openReceberCliente}
        onOpenChange={setOpenReceberCliente}
        receber={receber}
        doLink={doLink}
        onSelectTitulo={(item) => {
          setOpenReceberCliente(false);
          open("receber", item);
        }}
      />
      <ReceberContaModal
        open={modal === "receber"}
        onOpenChange={(v) => !v && setModal(null)}
        conta={selected}
      />
      <SegundaViaRecebimentoDialog
        open={modal === "recibo"}
        onOpenChange={(v) => !v && setModal(null)}
        localKey={selected?.id ?? null}
        titulo={selected ? `${parseTituloDisplay(selected.descricao, selected.id).principal} · ${selected.cliente}` : ""}
        storeId={getActiveStoreId()}
      />
      <EstornoModal
        open={modal === "estorno"}
        onOpenChange={(v) => !v && setModal(null)}
        conta={selected}
        onConfirm={handleEstorno}
      />
      <HistoricoModal open={modal === "historico"} onOpenChange={(v) => !v && setModal(null)} conta={selected} />
      <RenegociarModal
        open={modal === "renegociar"}
        onOpenChange={(v) => !v && setModal(null)}
        conta={selected}
      />
    </div>
  );
}

// ContaPagar type imported from FinanceiroRealContext

const PAGAR_FILTER_CHIPS: { v: string; label: string }[] = [
  { v: "todos", label: "Todos" },
  { v: "pendente", label: "Pendentes" },
  { v: "atrasado", label: "Atrasados" },
  { v: "pago", label: "Pagos" },
  { v: "cancelado", label: "Cancelados" },
];

function ContasPagar() {
  const { pagar, summaryP, loading, error, reload, carteiras, pagarPedeConta, liquidarPagar, pagarParcial, estornarPagar, excluirPagar, criarPagar } = useFinanceiroReal();
  const [filter, setFilter] = useState<string>("todos");
  const [openNovo, setOpenNovo] = useState(false);
  const [selected, setSelected] = useState<ContaPagar | null>(null);
  const [modal, setModal] = useState<"pagar" | "historico" | "estorno" | "excluir" | null>(null);
  const [busy, setBusy] = useState(false);

  const handlePagar = async (valor: number, total: boolean, origem?: OrigemPagamento) => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      if (total) {
        await liquidarPagar(selected.id, undefined, origem);
        toast.success("Pagamento total registrado");
      } else {
        await pagarParcial(selected.id, valor, undefined, origem);
        toast.success("Pagamento parcial registrado");
      }
      setModal(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao registrar pagamento");
    } finally {
      setBusy(false);
    }
  };

  const handleEstorno = async (motivo: string) => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await estornarPagar(selected.id, motivo || undefined);
      toast.success("Pagamento estornado");
      setModal(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao estornar");
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicar = (item: ContaPagar) => {
    criarPagar({
      fornecedor: item.fornecedor || "—",
      descricao: item.descricao || item.fornecedor || "Conta duplicada",
      categoria: item.categoria || undefined,
      valor: item.valor,
      vencimento: item.venc,
    })
      .then(() => toast.success("Conta duplicada"))
      .catch(() => toast.error("Falha ao duplicar"));
  };

  const handleExcluir = async (motivo: string) => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await excluirPagar(selected.id, motivo || undefined);
      toast.success("Conta excluída. Ela fica guardada em Cancelados.");
      setModal(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao excluir");
    } finally {
      setBusy(false);
    }
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = { todos: pagar.length, pendente: 0, atrasado: 0, pago: 0, cancelado: 0 };
    for (const r of pagar) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [pagar]);

  const list = pagar.filter((r) => filter === "todos" || r.status === filter);

  if (loading) return <LoadingState message="Carregando títulos a pagar…" />;
  if (error) return (
    <div className="space-y-3 py-8 text-center">
      <p className="text-sm text-destructive">{error}</p>
      <button className="text-xs text-primary underline" onClick={reload}>Tentar novamente</button>
    </div>
  );

  return (
    <div className="min-w-0 space-y-4">
    {/* Resumo — em aberto, vencido e o total já pago */}
    <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard title="Em aberto" value={fmt(summaryP?.totalAberto ?? 0)} hint={`${counts.pendente + counts.atrasado} títulos`} icon={ArrowUpCircle} />
      <StatCard title="Vencido" value={fmt(summaryP?.totalVencido ?? 0)} hint={`${counts.atrasado} em atraso`} icon={AlertTriangle} tone={(summaryP?.totalVencido ?? 0) > 0 ? "warning" : "default"} />
      <StatCard title="Pago" value={fmt(summaryP?.totalPago ?? 0)} hint={`${counts.pago} quitados — veja o filtro Pagos`} icon={CheckCircle2} tone="positive" />
      <StatCard title="Títulos" value={String(summaryP?.quantidade ?? pagar.length)} hint="Total nesta unidade" icon={FileText} />
    </div>

    <Card className="rounded-xl">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base">Contas a Pagar</CardTitle>
          <CardDescription>Despesas, fornecedores e vencimentos</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="gap-1" onClick={() => setOpenNovo(true)}>
            <Plus className="h-4 w-4" /> Nova conta
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {PAGAR_FILTER_CHIPS.map((f) => (
            <button
              key={f.v}
              type="button"
              onClick={() => setFilter(f.v)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                filter === f.v
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/70"
              }`}
            >
              {f.label}
              <span className="ml-1 opacity-70 tabular-nums">{counts[f.v] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="min-w-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Título</TableHead>
                <TableHead>Fornecedor</TableHead>
                <TableHead>Categoria</TableHead>
                <TableHead>Parcela</TableHead>
                <TableHead>Vencimento</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead className="text-right">Pago</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-sm text-muted-foreground">
                    {pagar.length === 0
                      ? "Nenhuma conta a pagar registrada nesta unidade."
                      : "Nenhuma conta atende ao filtro selecionado."}
                  </TableCell>
                </TableRow>
              ) : null}
              {list.map((p) => {
                const saldo = Math.max(0, p.valor - p.pago)
                const cancelado = p.status === "cancelado"
                return (
                <TableRow key={p.id} className={cancelado ? "opacity-60" : undefined}>
                  <TableCell className="max-w-[240px] truncate text-sm" title={p.descricao || p.id}>
                    {p.descricao || <span className="font-mono text-xs text-muted-foreground">{p.id}</span>}
                  </TableCell>
                  <TableCell>{p.fornecedor || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="max-w-[160px] truncate text-xs text-muted-foreground" title={p.categoria || ""}>
                    {p.categoria || "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{p.parcela ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDateBR(p.venc, "Sem vencimento")}
                  </TableCell>
                  <TableCell>{statusBadge(p.status)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{fmt(p.valor)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${!cancelado && p.pago > 0 ? "text-success" : "text-muted-foreground"}`}>
                    {cancelado ? "—" : fmt(p.pago)}
                    {!cancelado && saldo > 0 && p.pago > 0 ? (
                      <div className="text-[10px] text-muted-foreground">saldo {fmt(saldo)}</div>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {!cancelado && saldo > 0 && (
                        <Button size="icon" variant="ghost" title="Pagar" onClick={() => { setSelected(p); setModal("pagar"); }}>
                          <CheckCircle2 className="h-4 w-4" />
                        </Button>
                      )}
                      {!cancelado && p.pago > 0 && (
                        <Button size="icon" variant="ghost" title="Estornar" onClick={() => { setSelected(p); setModal("estorno"); }}>
                          <RotateCcw className="h-4 w-4" />
                        </Button>
                      )}
                      <Button size="icon" variant="ghost" title="Histórico" onClick={() => { setSelected(p); setModal("historico"); }}>
                        <History className="h-4 w-4" />
                      </Button>
                      <Button size="icon" variant="ghost" title="Duplicar" onClick={() => handleDuplicar(p)}>
                        <Copy className="h-4 w-4" />
                      </Button>
                      {!cancelado && (
                        <Button size="icon" variant="ghost" title="Excluir" onClick={() => {
                          if (p.pago > 0) { toast.info("Esta conta tem pagamento. Estorne o pagamento antes de excluir."); return; }
                          setSelected(p); setModal("excluir");
                        }}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
    <NovaContaModal open={openNovo} onOpenChange={setOpenNovo} onSave={criarPagar} />
    <PagarContaModal
      open={modal === "pagar"}
      onOpenChange={(v) => !v && !busy && setModal(null)}
      conta={selected}
      contas={pagarPedeConta ? carteiras.filter((c) => c.ativo && c.tipo !== "credito") : null}
      enviando={busy}
      onConfirm={handlePagar}
    />
    <MotivoPagarModal
      open={modal === "estorno" || modal === "excluir"}
      onOpenChange={(v) => !v && !busy && setModal(null)}
      conta={selected}
      acao={modal === "excluir" ? "excluir" : "estorno"}
      enviando={busy}
      onConfirm={modal === "excluir" ? handleExcluir : handleEstorno}
    />
    <HistoricoPagarModal open={modal === "historico"} onOpenChange={(v) => !v && setModal(null)} conta={selected} />
    </div>
  );
}

function FluxoCaixa() {
  const { fluxoCaixa, loadingFluxoCaixa, refreshFluxoCaixa, getActiveStoreId } = useFinanceiroReal();
  const [periodo, setPeriodo] = useState<FluxoPeriodoTab>("mes");
  const [customIni, setCustomIni] = useState("");
  const [customFim, setCustomFim] = useState("");
  const [movRows, setMovRows] = useState<MovPrismaRow[]>([]);
  const [loadingMovs, setLoadingMovs] = useState(false);

  const range = useMemo(
    () => fluxoTabDateRange(periodo, customIni, customFim),
    [periodo, customIni, customFim],
  );

  const loadMovs = useCallback(async () => {
    const di = ymd(range.start);
    const df = ymd(range.end);
    const sid = getActiveStoreId();
    if (!sid) {
      setMovRows([]);
      setLoadingMovs(false);
      return;
    }
    setLoadingMovs(true);
    try {
      const res = await fetch(
        `/api/financeiro/movimentacoes?dataInicial=${encodeURIComponent(di)}&dataFinal=${encodeURIComponent(df)}&take=500`,
        { headers: { [ASSISTEC_LOJA_HEADER]: sid } },
      );
      const json = (await res.json()) as Record<string, unknown>;
      if (json.ok && Array.isArray(json.rows)) {
        setMovRows(json.rows as MovPrismaRow[]);
      } else {
        setMovRows([]);
      }
    } catch {
      setMovRows([]);
    } finally {
      setLoadingMovs(false);
    }
  }, [range.start, range.end, getActiveStoreId]);

  useEffect(() => {
    void loadMovs();
  }, [loadMovs]);

  const movsAgregacao = useMemo(
    () => movRows.filter((m) => !isOrigemTransferenciaInterna(m.origem)),
    [movRows],
  );

  const totEntrada = movsAgregacao
    .filter((m) => m.tipo === "entrada")
    .reduce((a, m) => a + m.valor, 0);
  const totSaida = movsAgregacao
    .filter((m) => m.tipo === "saida")
    .reduce((a, m) => a + m.valor, 0);

  const chartData = useMemo(() => {
    const startKey = ymd(range.start);
    const endKey = ymd(range.end);
    const fromFluxo = fluxoCaixa?.fluxoDiarioUltimos30Dias?.filter(
      (d) => d.data >= startKey && d.data <= endKey,
    );
    if (periodo !== "personalizado" && fromFluxo && fromFluxo.length > 0) {
      return fromFluxo.map((d) => ({ mes: d.label, entrada: d.entrada, saida: d.saida }));
    }
    return buildFluxoChartFromMovs(movsAgregacao, range.start, range.end);
  }, [fluxoCaixa, range.start, range.end, movsAgregacao, periodo]);

  const listaMovs = useMemo(() => {
    return [...movsAgregacao]
      .sort((a, b) => quandoOcorreu(b).getTime() - quandoOcorreu(a).getTime())
      .slice(0, 80)
      .map((m) => ({
        id: m.id,
        desc: m.descricao,
        tipo: m.tipo === "saida" ? "saida" as const : "entrada" as const,
        valor: m.valor,
        data: quandoOcorreu(m).toLocaleString("pt-BR", {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        }),
      }));
  }, [movsAgregacao]);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="gap-1"
          onClick={() => {
            void refreshFluxoCaixa();
            void loadMovs();
          }}
          disabled={loadingFluxoCaixa && loadingMovs}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingFluxoCaixa || loadingMovs ? "animate-spin" : ""}`} />
          Atualizar
        </Button>
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {loadingFluxoCaixa && !fluxoCaixa ? (
          <>
            <StatCard title="Saldo consolidado" value="—" hint="Carregando…" icon={Wallet} />
            <StatCard title="Entradas hoje" value="—" icon={ArrowDownLeft} />
            <StatCard title="Saídas hoje" value="—" icon={ArrowUpRight} />
            <StatCard title="A receber (aberto)" value="—" icon={ArrowDownCircle} />
          </>
        ) : (
          <>
            <StatCard
              title="Saldo consolidado"
              value={fluxoCaixa != null ? fmt(fluxoCaixa.saldoAtual) : "—"}
              hint="Movimentações realizadas"
              icon={Wallet}
              tone={fluxoCaixa != null && fluxoCaixa.saldoAtual >= 0 ? "positive" : "negative"}
            />
            <StatCard
              title="Entradas hoje"
              value={fluxoCaixa != null ? fmt(fluxoCaixa.entradasHoje) : "—"}
              icon={ArrowDownLeft}
              tone="positive"
            />
            <StatCard
              title="Saídas hoje"
              value={fluxoCaixa != null ? fmt(fluxoCaixa.saidasHoje) : "—"}
              icon={ArrowUpRight}
              tone="negative"
            />
            <StatCard
              title="A receber (aberto)"
              value={fluxoCaixa != null ? fmt(fluxoCaixa.totalReceberAberto) : "—"}
              icon={ArrowDownCircle}
            />
          </>
        )}
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          title="Entradas (período filtrado)"
          value={loadingMovs ? "—" : fmt(totEntrada)}
          icon={ArrowDownLeft}
          tone="positive"
        />
        <StatCard
          title="Saídas (período filtrado)"
          value={loadingMovs ? "—" : fmt(totSaida)}
          icon={ArrowUpRight}
          tone="negative"
        />
        <StatCard
          title="Saldo do período (filtrado)"
          value={loadingMovs ? "—" : fmt(totEntrada - totSaida)}
          icon={Wallet}
          tone={totEntrada - totSaida >= 0 ? "positive" : "negative"}
        />
      </div>

      {fluxoCaixa && (
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="rounded-xl">
            <CardHeader>
              <CardTitle className="text-base">Próximos recebimentos (7 dias)</CardTitle>
              <CardDescription>Total {fmt(fluxoCaixa.proximosRecebimentos7Dias.total)}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 max-h-56 overflow-y-auto">
              {fluxoCaixa.proximosRecebimentos7Dias.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sem recebimentos previstos neste intervalo.</p>
              ) : (
                fluxoCaixa.proximosRecebimentos7Dias.items.map((it) => (
                  <div key={it.id} className="flex justify-between gap-2 text-sm border-b border-border/50 pb-2">
                    <span className="truncate">{it.descricao}</span>
                    <span className="shrink-0 font-medium">{fmt(it.valor)}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
          <Card className="rounded-xl">
            <CardHeader>
              <CardTitle className="text-base">Próximos pagamentos (7 dias)</CardTitle>
              <CardDescription>Total {fmt(fluxoCaixa.proximosPagamentos7Dias.total)}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 max-h-56 overflow-y-auto">
              {fluxoCaixa.proximosPagamentos7Dias.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sem pagamentos previstos neste intervalo.</p>
              ) : (
                fluxoCaixa.proximosPagamentos7Dias.items.map((it) => (
                  <div key={it.id} className="flex justify-between gap-2 text-sm border-b border-border/50 pb-2">
                    <span className="truncate">{it.descricao}</span>
                    <span className="shrink-0 font-medium">{fmt(it.valor)}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {fluxoCaixa && fluxoCaixa.alertas.length > 0 && (
        <Card className="rounded-xl border-destructive/30">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-destructive" />
              Alertas operacionais
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {fluxoCaixa.alertas.map((a, i) => (
              <div
                key={i}
                className={`rounded-lg border p-3 text-sm ${a.urgente ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/30"}`}
              >
                {a.mensagem}
                {a.valor != null && <span className="ml-2 font-medium">{fmt(a.valor)}</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="rounded-xl">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Fluxo de Caixa</CardTitle>
            <CardDescription>Período e movimentações reais (API)</CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-muted-foreground" />
              <Select value={periodo} onValueChange={(v) => setPeriodo(v as FluxoPeriodoTab)}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hoje">Hoje</SelectItem>
                  <SelectItem value="semana">Semana (7 dias)</SelectItem>
                  <SelectItem value="mes">Mês corrente</SelectItem>
                  <SelectItem value="personalizado">Personalizado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {periodo === "personalizado" && (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="date"
                  className="w-40"
                  value={customIni}
                  onChange={(e) => setCustomIni(e.target.value)}
                />
                <span className="text-xs text-muted-foreground">até</span>
                <Input
                  type="date"
                  className="w-40"
                  value={customFim}
                  onChange={(e) => setCustomFim(e.target.value)}
                />
                <Button type="button" size="sm" variant="secondary" onClick={() => void loadMovs()}>
                  Aplicar
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="min-h-72 min-w-0">
          {loadingMovs && chartData.length === 0 ? (
            <LoadingState message="Carregando série do período…" />
          ) : chartData.length === 0 ? (
            <EmptyState
              compact
              dashboardLink={false}
              title="Sem movimentações no período"
              description="Ajuste o filtro ou registre lançamentos em Carteiras."
            />
          ) : (
            <div className="h-72 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 5, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                  <XAxis dataKey="mes" stroke="var(--color-muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--color-muted-foreground)" fontSize={11} tickLine={false} axisLine={false} tickFormatter={compactBRL} width={44} />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(value: number) => [fmt(value)]}
                    cursor={{ fill: "var(--color-muted)", opacity: 0.4 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                  <Bar dataKey="entrada" name="Entradas" fill={CHART_POS} radius={[5, 5, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="saida" name="Saídas" fill={CHART_NEG} opacity={0.8} radius={[5, 5, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-xl">
        <CardHeader>
          <CardTitle className="text-base">Movimentações do período</CardTitle>
          <CardDescription>Ordenadas por data (mais recentes primeiro)</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {loadingMovs ? (
            <LoadingState message="Carregando movimentações…" inline />
          ) : listaMovs.length === 0 ? (
            <EmptyState
              compact
              dashboardLink={false}
              title="Nenhuma movimentação"
              description="Não há lançamentos no intervalo selecionado."
            />
          ) : (
            listaMovs.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`rounded-md p-1.5 shrink-0 ${
                      m.tipo === "entrada"
                        ? "bg-success/10 text-success"
                        : "bg-destructive/10 text-destructive"
                    }`}
                  >
                    {m.tipo === "entrada" ? (
                      <ArrowDownLeft className="h-4 w-4" />
                    ) : (
                      <ArrowUpRight className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{m.desc}</p>
                    <p className="text-xs text-muted-foreground">{m.data}</p>
                  </div>
                </div>
                <span
                  className={`text-sm font-semibold shrink-0 tabular-nums ${
                    m.tipo === "entrada" ? "text-success" : "text-destructive"
                  }`}
                >
                  {m.tipo === "entrada" ? "+" : "-"}
                  {fmt(m.valor)}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function GestaoCarteiras() {
  const { carteiras, loadingCarteiras, saldoTotalCarteiras, transferirEntreCarteiras, registrarMovimentacaoCarteira } = useFinanceiroReal();
  const [openNova, setOpenNova] = useState(false);
  const [openTransfer, setOpenTransfer] = useState(false);
  const [movModal, setMovModal] = useState<{ tipo: "entrada" | "saida"; carteiraId: string } | null>(null);

  const ativas = carteiras.filter((c) => c.ativo);
  const ativasRef: CarteiraRef[] = ativas.map((c) => ({ id: c.id, nome: c.nome }));
  const negativas = ativas.filter((c) => c.saldoAtual < 0).length;

  const handleTransfer = async (origem: string, destino: string, valor: number) => {
    try {
      await transferirEntreCarteiras({ origemId: origem, destinoId: destino, valor });
      toast.success("Transferência realizada com sucesso!");
      setOpenTransfer(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro na transferência");
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          title="Saldo consolidado"
          value={fmt(saldoTotalCarteiras)}
          hint="Soma das carteiras ativas"
          icon={Wallet}
          tone={saldoTotalCarteiras >= 0 ? "positive" : "negative"}
        />
        <StatCard title="Carteiras ativas" value={String(ativas.length)} icon={Landmark} />
        <StatCard
          title="Negativas"
          value={String(negativas)}
          icon={AlertTriangle}
          tone={negativas > 0 ? "warning" : "default"}
        />
        <StatCard title="Tipos" value={String(new Set(ativas.map((c) => c.tipo)).size)} hint="Banco, caixa, PIX…" icon={CreditCard} />
      </div>

      <Card className="rounded-xl">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Carteiras</CardTitle>
            <CardDescription>Por loja, banco, caixa, cartão e pessoal</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="gap-1" onClick={() => toast.info("Captura por voz em breve")}>
              <Mic className="h-4 w-4" /> Voz
            </Button>
            <Button size="sm" variant="outline" className="gap-1" onClick={() => setOpenTransfer(true)}>
              <ArrowRightLeft className="h-4 w-4" /> Transferir
            </Button>
            <Button size="sm" className="gap-1" onClick={() => setOpenNova(true)}>
              <Plus className="h-4 w-4" /> Nova carteira
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loadingCarteiras ? (
            <LoadingState message="Carregando carteiras…" />
          ) : carteiras.filter((c) => c.ativo).length === 0 ? (
            <EmptyState
              compact
              dashboardLink={false}
              title="Nenhuma carteira cadastrada"
              description="Crie uma carteira para consolidar saldos por loja, banco ou caixa."
              action={{ label: "Criar primeira carteira", onClick: () => setOpenNova(true) }}
            />
          ) : (
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {carteiras.filter((c) => c.ativo).map((c) => {
                const Icon = tipoToIcon(c.tipo);
                const negativo = c.saldoAtual < 0;
                return (
                  <div key={c.id} className="rounded-xl border border-border bg-card p-4 transition-shadow hover:shadow-md">
                    <div className="mb-3 flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        <div
                          className="rounded-lg p-2"
                          style={{ backgroundColor: `${c.cor}22`, color: c.cor }}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold">{c.nome}</p>
                          <p className="text-xs text-muted-foreground capitalize">{c.tipo}</p>
                        </div>
                      </div>
                      {negativo && (
                        <Badge variant="destructive" className="text-xs">Negativo</Badge>
                      )}
                    </div>
                    <p className={`text-2xl font-semibold tracking-tight tabular-nums ${negativo ? "text-destructive" : ""}`}>
                      {fmt(c.saldoAtual)}
                    </p>
                    <div className="mt-3 flex gap-2">
                      <Button size="sm" variant="outline" className="flex-1 gap-1" onClick={() => setMovModal({ tipo: "entrada", carteiraId: c.id })}>
                        <ArrowDownLeft className="h-3.5 w-3.5" /> Entrada
                      </Button>
                      <Button size="sm" variant="outline" className="flex-1 gap-1" onClick={() => setMovModal({ tipo: "saida", carteiraId: c.id })}>
                        <ArrowUpRight className="h-3.5 w-3.5" /> Saída
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      <NovaCarteiraModal open={openNova} onOpenChange={setOpenNova} />
      <TransferenciaModal
        open={openTransfer}
        onOpenChange={setOpenTransfer}
        carteiras={ativasRef}
        onConfirm={handleTransfer}
      />
      <MovimentacaoModal
        open={movModal !== null}
        onOpenChange={(v) => !v && setMovModal(null)}
        tipo={movModal?.tipo ?? "entrada"}
        carteiraId={movModal?.carteiraId ?? ""}
        carteiras={ativasRef}
        onConfirm={async (payload) => {
          try {
            await registrarMovimentacaoCarteira(payload);
            toast.success(payload.tipo === "entrada" ? "Entrada registrada" : "Saída registrada");
            setMovModal(null);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Falha ao registrar movimentação");
          }
        }}
      />
    </div>
  );
}

// ── Filtros de período ────────────────────────────────────────────────────────

const PRESETS: { v: PresetPeriodo; label: string }[] = [
  { v: "hoje", label: "Hoje" },
  { v: "ontem", label: "Ontem" },
  { v: "7dias", label: "7 dias" },
  { v: "30dias", label: "30 dias" },
  { v: "estemes", label: "Este mês" },
  { v: "mespassado", label: "Mês passado" },
  { v: "personalizado", label: "Personalizado" },
];

function FiltrosPeriodo() {
  const { filtrosFinanceiros, setFiltrosFinanceiros, refreshRelatorios, loadingRelatorios } = useFinanceiroReal();

  function handlePreset(v: PresetPeriodo) {
    const newF = { ...filtrosFinanceiros, preset: v };
    setFiltrosFinanceiros(newF);
    void refreshRelatorios(newF);
  }
  function handleDates(field: "dataInicio" | "dataFim", v: string) {
    const newF = { ...filtrosFinanceiros, [field]: v, preset: "personalizado" as PresetPeriodo };
    setFiltrosFinanceiros(newF);
  }
  function handleApply() { void refreshRelatorios(filtrosFinanceiros); }

  return (
    <div className="flex flex-wrap items-center gap-2 mb-4">
      {PRESETS.map((p) => (
        <button
          key={p.v}
          onClick={() => handlePreset(p.v)}
          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${filtrosFinanceiros.preset === p.v ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/70"}`}
        >
          {p.label}
        </button>
      ))}
      {filtrosFinanceiros.preset === "personalizado" && (
        <div className="flex items-center gap-2">
          <Input type="date" value={filtrosFinanceiros.dataInicio ?? ""} onChange={(e) => handleDates("dataInicio", e.target.value)} className="h-7 w-36 text-xs" />
          <span className="text-xs text-muted-foreground">até</span>
          <Input type="date" value={filtrosFinanceiros.dataFim ?? ""} onChange={(e) => handleDates("dataFim", e.target.value)} className="h-7 w-36 text-xs" />
          <Button size="sm" onClick={handleApply} disabled={loadingRelatorios} className="h-7 px-3 text-xs">
            <RefreshCw className={`h-3 w-3 mr-1 ${loadingRelatorios ? "animate-spin" : ""}`} />Aplicar
          </Button>
        </div>
      )}
      {loadingRelatorios && filtrosFinanceiros.preset !== "personalizado" && (
        <RefreshCw className="h-3 w-3 animate-spin text-muted-foreground" />
      )}
    </div>
  );
}

// ── Botões de exportação ──────────────────────────────────────────────────────

function ExportButton({ tipo, label, filtros }: { tipo: string; label: string; filtros?: FiltrosFinanceiros }) {
  const { exportarRelatorio, filtrosFinanceiros } = useFinanceiroReal();
  const f = filtros ?? filtrosFinanceiros;
  return (
    <div className="flex min-w-0 items-center gap-1" title={label.trim() ? undefined : `Exportar ${tipo}`}>
      {label.trim() ? <span className="text-xs text-muted-foreground w-36 truncate">{label}</span> : null}
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2 text-xs gap-1"
        type="button"
        aria-label={`Exportar ${tipo} em CSV`}
        onClick={() => exportarRelatorio(tipo, "csv", f)}
      >
        <Download className="h-3 w-3" />CSV
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2 text-xs gap-1"
        type="button"
        aria-label={`Exportar ${tipo} em Excel`}
        onClick={() => exportarRelatorio(tipo, "xlsx", f)}
      >
        <Download className="h-3 w-3" />XLSX
      </Button>
    </div>
  );
}

// ── StatKPI ────────────────────────────────────────────────────────────────────

function KPICard({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="rounded-xl border border-border bg-muted/30 p-4 transition-colors hover:bg-muted/50">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">{label}</p>
      <p className={`text-xl font-bold tabular-nums ${color ?? ""}`}>{value}</p>
      {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
    </div>
  );
}

function Relatorios() {
  const { analytics, summaryR, summaryP, receber, relatorios, loadingRelatorios, filtrosFinanceiros, refreshRelatorios } = useFinanceiroReal();

  // Load on mount
  useEffect(() => { void refreshRelatorios(); }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  const fmt = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n);
  const pctStr = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;

  const ind = relatorios.resumo?.indicadores;
  const comparativoMensal = relatorios.comparativoMensal;
  const topR = relatorios.topReceitas;
  const topD = relatorios.topDespesas;
  const analiseCarteiras = relatorios.analiseCarteiras;
  const receitasCat = relatorios.resumo?.receitasPorCategoria ?? [];
  const despesasCat = relatorios.resumo?.despesasPorCategoria ?? [];

  // Fallback: dados do DRE/analytics existente para gráficos
  const receitasOrigem = analytics?.receitasOrigem ?? [];
  const despesasCategoria = analytics?.despesasCategoria ?? [];

  // Fallback inadimplência do context existente
  const vencidas = summaryR?.totalVencido ?? 0;
  const atrasosByCliente = useMemo(() => {
    const m = new Map<string, { cliente: string; total: number }>();
    for (const r of receber) {
      if (r.status !== "atrasado") continue;
      const nome = r.cliente || "Cliente";
      m.set(nome, { cliente: nome, total: (m.get(nome)?.total ?? 0) + Math.max(0, r.valor - r.recebido) });
    }
    return Array.from(m.values()).sort((a, b) => b.total - a.total).slice(0, 3);
  }, [receber]);
  const clientesAtraso = atrasosByCliente.length;
  const denom = (summaryR?.totalPago ?? 0) + (summaryR?.totalAberto ?? 0) + (summaryR?.totalVencido ?? 0);
  const taxa = denom > 0 ? (vencidas / denom) * 100 : 0;

  const receitaBruta = ind?.receitaTotal ?? summaryR?.totalPago ?? 0;
  const despesas = ind?.despesaTotal ?? summaryP?.totalPago ?? 0;
  // Lucro com o custo do que saiu; com uma carteira escolhida só existe o que entrou menos o que saiu.
  const lucroReal = relatorios.resumo?.lucro ?? null;
  const lucroLiquido = lucroReal?.lucro ?? ind?.lucroLiquido ?? receitaBruta - despesas;
  const margem = lucroReal?.margem ?? ind?.margemLiquida ?? (receitaBruta > 0 ? (lucroLiquido / receitaBruta) * 100 : 0);
  const contaDoLucro = lucroReal
    ? `Custo ${fmt(lucroReal.custo)} · despesas ${fmt(lucroReal.despesas)}${lucroReal.itensSemCusto ? ` · ${lucroReal.itensSemCusto} sem custo cadastrado` : ""}`
    : "Entrou − saiu, sem o custo das peças";

  const hasRelKpiBase = relatorios.resumo != null || summaryR != null || summaryP != null;

  const TTSTYLE = { background: "var(--color-popover)", border: "1px solid var(--color-border)", borderRadius: 8 };

  return (
    <div className="space-y-5 min-w-0">
      {/* Filtros globais */}
      <FiltrosPeriodo />

      {/* 1. KPIs Executivos */}
      <div>
        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Visão Executiva</h3>
        {loadingRelatorios ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 animate-pulse">
            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-20 rounded-xl bg-muted" />)}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <KPICard label="Receita total" value={hasRelKpiBase ? fmt(receitaBruta) : "—"} color="text-success" sub={ind?.crescimentoMensal !== undefined ? `${pctStr(ind.crescimentoMensal)} vs mês ant.` : undefined} />
            <KPICard label="Despesa total" value={hasRelKpiBase ? fmt(despesas) : "—"} color="text-destructive" sub={lucroReal?.comprasMercadoria ? `Com ${fmt(lucroReal.comprasMercadoria)} em compras de mercadoria` : undefined} />
            <KPICard label={lucroReal ? "Lucro líquido" : "Sobra"} value={hasRelKpiBase ? fmt(lucroLiquido) : "—"} color={lucroLiquido >= 0 ? "text-success" : "text-destructive"} sub={hasRelKpiBase ? contaDoLucro : undefined} />
            <KPICard label={lucroReal ? "Margem líquida" : "Margem da sobra"} value={hasRelKpiBase ? `${margem.toFixed(1)}%` : "—"} color={margem >= 20 ? "text-success" : margem >= 0 ? "text-warning" : "text-destructive"} />
            <KPICard label="Ticket médio" value={ind?.ticketMedio != null ? fmt(ind.ticketMedio) : "—"} />
            <KPICard label="Saldo consolidado" value={ind?.saldoConsolidado != null ? fmt(ind.saldoConsolidado) : "—"} />
            <KPICard label="A receber" value={ind?.receberPendente != null ? fmt(ind.receberPendente) : "—"} />
            <KPICard label="A pagar" value={ind?.pagarPendente != null ? fmt(ind.pagarPendente) : "—"} color="text-warning" />
          </div>
        )}
      </div>

      {/* 2. Comparativo Mensal */}
      <Card className="rounded-2xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center justify-between">
            Comparativo Mensal
            <ExportButton tipo="movimentacoes" label="" />
          </CardTitle>
          <CardDescription className="text-xs">Últimos 12 meses — o que entrou, o que saiu e a sobra</CardDescription>
        </CardHeader>
        <CardContent className="h-72 min-w-0">
          {comparativoMensal.length === 0 ? (
            <EmptyState
              compact
              dashboardLink={false}
              title="Sem dados para comparativo"
              description="Aplique os filtros de período ou aguarde movimentações no financeiro."
            />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={comparativoMensal} margin={{ top: 5, right: 10, bottom: 5, left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="mesLabel" stroke="var(--color-muted-foreground)" fontSize={11} />
                <YAxis stroke="var(--color-muted-foreground)" fontSize={11} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip contentStyle={TTSTYLE} formatter={(v: number) => fmt(v)} />
                <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                <Bar dataKey="entrada" name="Receita" fill={CHART_POS} radius={[4, 4, 0, 0]} opacity={0.9} maxBarSize={26} />
                <Bar dataKey="saida" name="Despesa" fill={CHART_NEG} radius={[4, 4, 0, 0]} opacity={0.8} maxBarSize={26} />
                <Line type="monotone" dataKey="lucro" name="Sobra" stroke="var(--color-primary)" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>

      {/* 3. Fluxo de período */}
      {relatorios.fluxo.length > 0 && (
        <Card className="rounded-2xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Fluxo de Caixa Acumulado</CardTitle>
            <CardDescription className="text-xs">Evolução mês a mês no período selecionado</CardDescription>
          </CardHeader>
          <CardContent className="h-64 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={relatorios.fluxo} margin={{ top: 5, right: 10, bottom: 5, left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="label" stroke="var(--color-muted-foreground)" fontSize={11} />
                <YAxis stroke="var(--color-muted-foreground)" fontSize={11} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip contentStyle={TTSTYLE} formatter={(v: number) => fmt(v)} />
                <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                <Bar dataKey="entrada" name="Entradas" fill={CHART_POS} radius={[4, 4, 0, 0]} opacity={0.9} maxBarSize={26} />
                <Bar dataKey="saida" name="Saídas" fill={CHART_NEG} radius={[4, 4, 0, 0]} opacity={0.8} maxBarSize={26} />
                <Line type="monotone" dataKey="acumulado" name="Acumulado" stroke="var(--color-primary)" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* 4. Rankings */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="rounded-2xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><TrendingUp className="h-4 w-4 text-success" />Top Receitas</CardTitle>
          </CardHeader>
          <CardContent>
            {topR.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum dado.</p> : (
              <div className="space-y-2">
                {topR.map((r, i) => (
                  <div key={i} className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs truncate font-medium">{r.label}</p>
                      <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div className="h-full rounded-full bg-success" style={{ width: `${Math.min(100, r.percentual)}%` }} />
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-semibold text-success">{fmt(r.valor)}</p>
                      <p className="text-[10px] text-muted-foreground">{r.percentual.toFixed(1)}%</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="rounded-2xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><TrendingDown className="h-4 w-4 text-destructive" />Top Despesas</CardTitle>
          </CardHeader>
          <CardContent>
            {topD.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum dado.</p> : (
              <div className="space-y-2">
                {topD.map((r, i) => (
                  <div key={i} className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs truncate font-medium">{r.label}</p>
                      <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div className="h-full rounded-full bg-destructive" style={{ width: `${Math.min(100, r.percentual)}%` }} />
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-semibold text-destructive">{fmt(r.valor)}</p>
                      <p className="text-[10px] text-muted-foreground">{r.percentual.toFixed(1)}%</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 5. Categorias */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="rounded-2xl">
          <CardHeader className="pb-3"><CardTitle className="text-base">Receitas por Categoria</CardTitle></CardHeader>
          <CardContent className="h-64 min-w-0">
            {receitasCat.length === 0 && receitasOrigem.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem dados.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={receitasCat.length > 0 ? receitasCat.map((c) => ({ name: c.categoria, value: c.total })) : receitasOrigem} dataKey="value" nameKey="name" innerRadius={45} outerRadius={85} paddingAngle={2}>
                    {(receitasCat.length > 0 ? receitasCat : receitasOrigem).map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={TTSTYLE} formatter={(v: number) => fmt(v)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card className="rounded-2xl">
          <CardHeader className="pb-3"><CardTitle className="text-base">Despesas por Categoria</CardTitle></CardHeader>
          <CardContent className="h-64 min-w-0">
            {despesasCat.length === 0 && despesasCategoria.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem dados.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={despesasCat.length > 0 ? despesasCat.map((c) => ({ name: c.categoria, value: c.total })) : despesasCategoria} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis type="number" stroke="var(--color-muted-foreground)" fontSize={11} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                  <YAxis dataKey="name" type="category" stroke="var(--color-muted-foreground)" fontSize={11} width={80} />
                  <Tooltip contentStyle={TTSTYLE} formatter={(v: number) => fmt(v)} />
                  <Bar dataKey="value" fill="var(--color-destructive)" radius={[0, 4, 4, 0]} opacity={0.85} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 6. Análise de Carteiras */}
      {analiseCarteiras.length > 0 && (
        <Card className="rounded-2xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><Wallet className="h-4 w-4 text-primary" />Análise de Carteiras</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full text-sm min-w-[560px]">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="text-left py-2 pr-4 font-medium">Carteira</th>
                    <th className="text-right py-2 pr-4 font-medium">Saldo Atual</th>
                    <th className="text-right py-2 pr-4 font-medium">Entradas</th>
                    <th className="text-right py-2 pr-4 font-medium">Saídas</th>
                    <th className="text-right py-2 pr-4 font-medium">Movimentações</th>
                    <th className="text-right py-2 font-medium">Part. %</th>
                  </tr>
                </thead>
                <tbody>
                  {analiseCarteiras.map((c) => (
                    <tr key={c.id} className="border-b border-border/50 hover:bg-muted/30">
                      <td className="py-2 pr-4 font-medium">{c.nome}</td>
                      <td className={`py-2 pr-4 text-right font-semibold ${c.saldoAtual < 0 ? "text-destructive" : ""}`}>{fmt(c.saldoAtual)}</td>
                      <td className="py-2 pr-4 text-right text-success">{fmt(c.totalEntradas)}</td>
                      <td className="py-2 pr-4 text-right text-destructive">{fmt(c.totalSaidas)}</td>
                      <td className="py-2 pr-4 text-right text-muted-foreground">{c.qtdMovimentacoes}</td>
                      <td className="py-2 text-right text-muted-foreground">{c.participacao.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 7. Inadimplência */}
      <Card className="rounded-2xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Inadimplência</CardTitle>
          <CardDescription className="text-xs">Contas vencidas e clientes em atraso</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <KPICard label="Vencidas" value={fmt(vencidas)} color="text-destructive" />
            <KPICard label="Clientes" value={String(clientesAtraso)} />
            <KPICard label="Taxa" value={`${taxa.toFixed(1)}%`} color={taxa > 10 ? "text-destructive" : taxa > 5 ? "text-warning" : ""} />
          </div>
          {atrasosByCliente.length > 0 && (
            <div className="space-y-2 mt-2">
              {atrasosByCliente.map((i) => (
                <div key={i.cliente} className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-2.5">
                  <div>
                    <p className="text-sm font-medium">{i.cliente}</p>
                    <p className="text-xs text-muted-foreground">Em atraso</p>
                  </div>
                  <span className="text-sm font-semibold text-destructive">{fmt(i.total)}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 8. Exportação */}
      <Card className="rounded-2xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2"><Download className="h-4 w-4 text-primary" />Exportar Relatórios</CardTitle>
          <CardDescription className="text-xs">Baixe os dados do período selecionado em CSV ou XLSX.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            <ExportButton tipo="movimentacoes" label="Movimentações" />
            <ExportButton tipo="receber" label="Contas a Receber" />
            <ExportButton tipo="pagar" label="Contas a Pagar" />
            <ExportButton tipo="conciliacoes" label="Conciliações" />
            <ExportButton tipo="auditoria" label="Log de Auditoria" />
            <ExportButton tipo="fluxo" label="Fluxo de Caixa" />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ── helpers de status ─────────────────────────────────────────────────────────

function FechamentoBadge({ status }: { status: string }) {
  if (status === "fechado") return <Badge className="bg-destructive/10 text-destructive border-0 text-xs font-medium"><Lock className="h-3 w-3 mr-1" />Fechado</Badge>;
  if (status === "reaberto") return <Badge className="bg-warning/10 text-warning border-0 text-xs font-medium"><Unlock className="h-3 w-3 mr-1" />Reaberto</Badge>;
  return <Badge variant="outline" className="text-xs">Aberto</Badge>;
}

function ConciliacaoBadge({ status }: { status: string }) {
  if (status === "conciliado") return <Badge className="bg-success/10 text-success border-0 text-xs"><CheckCircle2 className="h-3 w-3 mr-1" />Conciliado</Badge>;
  if (status === "divergente") return <Badge className="bg-destructive/10 text-destructive border-0 text-xs"><AlertCircle className="h-3 w-3 mr-1" />Divergente</Badge>;
  return <Badge variant="outline" className="text-xs text-muted-foreground"><Clock className="h-3 w-3 mr-1" />Pendente</Badge>;
}

function fmtDate(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

// ── Modal de fechamento ───────────────────────────────────────────────────────

function FecharModal({
  tipo, open, onClose,
}: { tipo: "dia" | "mes"; open: boolean; onClose: () => void }) {
  const { fecharDia, fecharMes } = useFinanceiroReal();
  const [loading, setLoading] = useState(false);
  const [obs, setObs] = useState("");
  const now = new Date();

  async function handleConfirm() {
    if (loading) return;
    setLoading(true);
    try {
      if (tipo === "dia") {
        await fecharDia({ observacao: obs || undefined });
        toast.success("Dia fechado com sucesso.");
      } else {
        await fecharMes(now.getMonth() + 1, now.getFullYear(), { observacao: obs || undefined });
        toast.success("Mês fechado com sucesso.");
      }
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao fechar período.");
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-background p-6 shadow-2xl border border-border">
        <h3 className="text-lg font-semibold mb-1">
          {tipo === "dia" ? "Fechar dia de hoje" : `Fechar mês ${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`}
        </h3>
        <p className="text-sm text-muted-foreground mb-4">
          Após o fechamento, alterações neste período serão bloqueadas até reabertura manual.
        </p>
        <div className="mb-4">
          <label className="text-xs font-medium text-muted-foreground">Observação (opcional)</label>
          <Input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex: Conferência realizada, sem divergências." className="mt-1" />
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>Cancelar</Button>
          <Button size="sm" variant="destructive" onClick={handleConfirm} disabled={loading}>
            <Lock className="h-4 w-4 mr-1" />{loading ? "Fechando..." : "Confirmar Fechamento"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── Modal de reabertura ───────────────────────────────────────────────────────

function ReopenModal({
  fechamento, open, onClose,
}: { fechamento: FechamentoPublico | null; open: boolean; onClose: () => void }) {
  const { reabrirFechamento } = useFinanceiroReal();
  const [loading, setLoading] = useState(false);
  const [motivo, setMotivo] = useState("");

  async function handleConfirm() {
    if (loading || !fechamento) return;
    if (motivo.trim().length < 5) { toast.error("Informe o motivo (mín. 5 caracteres)."); return; }
    setLoading(true);
    try {
      await reabrirFechamento(fechamento.id, motivo.trim());
      toast.success("Fechamento reaberto.");
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reabrir.");
    } finally {
      setLoading(false);
    }
  }

  if (!open || !fechamento) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-background p-6 shadow-2xl border border-border">
        <h3 className="text-lg font-semibold mb-1">Reabrir Fechamento</h3>
        <p className="text-sm text-muted-foreground mb-1">
          {fechamento.tipo === "diario" ? `Dia ${fechamento.dataReferencia}` : `Mês ${String(fechamento.mes).padStart(2, "0")}/${fechamento.ano}`}
        </p>
        <p className="text-xs text-muted-foreground mb-4">Informe o motivo da reabertura para registro de auditoria.</p>
        <div className="mb-4">
          <label className="text-xs font-medium text-muted-foreground">Motivo <span className="text-destructive">*</span></label>
          <Input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex: Lançamento esquecido, estorno necessário..." className="mt-1" />
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>Cancelar</Button>
          <Button size="sm" onClick={handleConfirm} disabled={loading} className="bg-amber-600 hover:bg-amber-700 text-white">
            <Unlock className="h-4 w-4 mr-1" />{loading ? "Reabrindo..." : "Confirmar Reabertura"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── Modal de conciliação ──────────────────────────────────────────────────────

function ConciliarModal({
  carteiras, open, onClose,
}: { carteiras: { id: string; nome: string; saldoAtual: number }[]; open: boolean; onClose: () => void }) {
  const { conciliarCarteira } = useFinanceiroReal();
  const [loading, setLoading] = useState(false);
  const [carteiraId, setCarteiraId] = useState("");
  const [saldo, setSaldo] = useState("");
  const [obs, setObs] = useState("");

  async function handleConfirm() {
    if (!carteiraId) { toast.error("Selecione uma carteira."); return; }
    const val = parseFloat(saldo.replace(",", "."));
    if (!Number.isFinite(val)) { toast.error("Informe um saldo válido."); return; }
    setLoading(true);
    try {
      const result = await conciliarCarteira(carteiraId, val, { observacao: obs || undefined });
      if (result.status === "conciliado") toast.success("Carteira conciliada. Sem divergências.");
      else toast.warning(`Divergência de ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Math.abs(result.diferenca))}`);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na conciliação.");
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-background p-6 shadow-2xl border border-border">
        <h3 className="text-lg font-semibold mb-1">Conciliar Carteira</h3>
        <p className="text-sm text-muted-foreground mb-4">Informe o saldo real da carteira para comparação com o sistema.</p>
        <div className="mb-3">
          <label className="text-xs font-medium text-muted-foreground">Carteira <span className="text-destructive">*</span></label>
          <select value={carteiraId} onChange={(e) => setCarteiraId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm">
            <option value="">Selecionar...</option>
            {carteiras.map((c) => (
              <option key={c.id} value={c.id}>{c.nome} (sistema: {new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(c.saldoAtual)})</option>
            ))}
          </select>
        </div>
        <div className="mb-3">
          <label className="text-xs font-medium text-muted-foreground">Saldo Informado (R$) <span className="text-destructive">*</span></label>
          <Input value={saldo} onChange={(e) => setSaldo(e.target.value)} placeholder="0,00" type="number" step="0.01" className="mt-1" />
        </div>
        <div className="mb-4">
          <label className="text-xs font-medium text-muted-foreground">Observação</label>
          <Input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional" className="mt-1" />
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>Cancelar</Button>
          <Button size="sm" onClick={handleConfirm} disabled={loading} className="bg-primary text-primary-foreground">
            <Scale className="h-4 w-4 mr-1" />{loading ? "Conciliando..." : "Conciliar"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── AuditoriaFechamento ───────────────────────────────────────────────────────

function AuditoriaFechamento() {
  const {
    auditoriaFinanceira, conciliacoes, fechamentos, resumoConciliacao,
    loadingAuditoria, loadingConciliacao, loadingFechamentos,
    refreshAuditoria, refreshConciliacao, refreshFechamentos,
    carteiras: listaCarteiras,
  } = useFinanceiroReal();
  const fmt = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n);

  const [showFecharDia, setShowFecharDia] = useState(false);
  const [showFecharMes, setShowFecharMes] = useState(false);
  const [reopenTarget, setReopenTarget] = useState<FechamentoPublico | null>(null);
  const [showConciliar, setShowConciliar] = useState(false);

  // Alertas derivados
  const alertas: { tipo: string; msg: string; urgente: boolean }[] = [];
  const hoje = new Date().toISOString().slice(0, 10);
  const mesAtual = new Date().getMonth() + 1;
  const anoAtual = new Date().getFullYear();

  const fechadoHoje = fechamentos.find((f) => f.tipo === "diario" && f.dataReferencia === hoje && f.status === "fechado");
  const fechadoMes = fechamentos.find((f) => f.tipo === "mensal" && f.mes === mesAtual && f.ano === anoAtual && f.status === "fechado");
  const reabertoRecente = fechamentos.find((f) => f.status === "reaberto" && f.reabertoEm && (Date.now() - new Date(f.reabertoEm).getTime()) < 24 * 60 * 60 * 1000);
  const divergentes = conciliacoes.filter((c) => c.status === "divergente");

  if (!fechadoHoje) alertas.push({ tipo: "fechamento_pendente", msg: "Fechamento do dia ainda não realizado.", urgente: false });
  if (divergentes.length > 0) alertas.push({ tipo: "divergencia", msg: `${divergentes.length} carteira(s) com divergência de saldo.`, urgente: true });
  if (fechadoMes) alertas.push({ tipo: "periodo_fechado", msg: `Mês ${String(mesAtual).padStart(2,"0")}/${anoAtual} está fechado. Operações bloqueadas.`, urgente: false });
  if (reabertoRecente) alertas.push({ tipo: "reaberto", msg: `Fechamento reaberto recentemente: ${reabertoRecente.observacao ?? "sem motivo"}`, urgente: true });

  const acaoLabel: Record<string, string> = {
    criar: "Criou", editar: "Editou", excluir: "Excluiu", liquidar: "Liquidou",
    estornar: "Estornou", fechar: "Fechou", reabrir: "Reabriu", conciliar: "Conciliou",
    transferir: "Transferiu", cancelar: "Cancelou",
  };
  const entidadeLabel: Record<string, string> = {
    movimentacao: "Movimentação", receber: "Conta a receber", pagar: "Conta a pagar",
    carteira: "Carteira", dre: "DRE", fechamento: "Fechamento", conciliacao: "Conciliação",
    os: "Ordem de serviço",
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Modals */}
      <FecharModal tipo="dia" open={showFecharDia} onClose={() => { setShowFecharDia(false); void refreshFechamentos(); }} />
      <FecharModal tipo="mes" open={showFecharMes} onClose={() => { setShowFecharMes(false); void refreshFechamentos(); }} />
      <ReopenModal fechamento={reopenTarget} open={!!reopenTarget} onClose={() => { setReopenTarget(null); void refreshFechamentos(); }} />
      <ConciliarModal
        carteiras={listaCarteiras.filter((c) => c.ativo).map((c) => ({ id: c.id, nome: c.nome, saldoAtual: c.saldoAtual }))}
        open={showConciliar}
        onClose={() => { setShowConciliar(false); void refreshConciliacao(); }}
      />

      {/* Alertas */}
      {alertas.length > 0 && (
        <div className="space-y-2">
          {alertas.map((a, i) => (
            <div key={i} className={`flex items-start gap-3 rounded-xl p-3 border text-sm ${a.urgente ? "bg-destructive/10 border-destructive/30 text-destructive" : "bg-warning/10 border-warning/30 text-warning"}`}>
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{a.msg}</span>
            </div>
          ))}
        </div>
      )}

      {/* 1. Card de Fechamento */}
      <Card className="rounded-2xl">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="flex items-center gap-2 text-base"><CalendarCheck className="h-4 w-4 text-primary" />Fechamento Financeiro</CardTitle>
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" variant="outline" onClick={() => setShowFecharDia(true)} disabled={!!fechadoHoje} className="text-xs">
                <Lock className="h-3 w-3 mr-1" />Fechar Dia
              </Button>
              <Button size="sm" variant="outline" onClick={() => setShowFecharMes(true)} disabled={!!fechadoMes} className="text-xs">
                <Lock className="h-3 w-3 mr-1" />Fechar Mês
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void refreshFechamentos()} className="text-xs text-muted-foreground" title="Atualizar">
                <RefreshCw className={`h-3 w-3 ${loadingFechamentos ? "animate-spin" : ""}`} />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loadingFechamentos ? (
            <LoadingState message="Carregando fechamentos…" inline />
          ) : fechamentos.length === 0 ? (
            <EmptyState
              compact
              dashboardLink={false}
              title="Nenhum fechamento registrado"
              description="Os fechamentos diários e mensais aparecerão aqui quando forem concluídos."
            />
          ) : (
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full text-sm min-w-[480px]">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="text-left py-2 pr-4 font-medium">Tipo</th>
                    <th className="text-left py-2 pr-4 font-medium">Referência</th>
                    <th className="text-right py-2 pr-4 font-medium">Saldo Sistema</th>
                    <th className="text-right py-2 pr-4 font-medium">Diferença</th>
                    <th className="text-left py-2 pr-4 font-medium">Status</th>
                    <th className="text-left py-2 font-medium">Fechado em</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {fechamentos.slice(0, 10).map((f) => (
                    <tr key={f.id} className="border-b border-border/50 hover:bg-muted/30 transition-colors">
                      <td className="py-2 pr-4">
                        <Badge variant="outline" className="text-xs capitalize">{f.tipo}</Badge>
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs">{f.tipo === "diario" ? f.dataReferencia : `${String(f.mes).padStart(2,"0")}/${f.ano}`}</td>
                      <td className="py-2 pr-4 text-right font-medium">{fmt(f.saldoSistema)}</td>
                      <td className={`py-2 pr-4 text-right text-xs ${f.diferenca !== 0 ? "text-destructive" : "text-success"}`}>
                        {f.diferenca === 0 ? "—" : fmt(f.diferenca)}
                      </td>
                      <td className="py-2 pr-4"><FechamentoBadge status={f.status} /></td>
                      <td className="py-2 text-xs text-muted-foreground">{fmtDate(f.fechadoEm)}</td>
                      <td className="py-2 pl-2">
                        {f.status === "fechado" && (
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-amber-600 hover:text-amber-700"
                            onClick={() => setReopenTarget(f)}>
                            <Unlock className="h-3 w-3 mr-1" />Reabrir
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Card de Conciliação */}
      <Card className="rounded-2xl">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="flex items-center gap-2 text-base"><Scale className="h-4 w-4 text-primary" />Conciliação de Carteiras</CardTitle>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowConciliar(true)} className="text-xs">
                <Scale className="h-3 w-3 mr-1" />Nova Conciliação
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void refreshConciliacao()} className="text-xs text-muted-foreground" title="Atualizar">
                <RefreshCw className={`h-3 w-3 ${loadingConciliacao ? "animate-spin" : ""}`} />
              </Button>
            </div>
          </div>
          {resumoConciliacao && (
            <div className="flex gap-4 text-xs text-muted-foreground mt-1 flex-wrap">
              <span className="flex items-center gap-1"><CheckCircle2 className="h-3 w-3 text-success" />{resumoConciliacao.conciliadas} conciliadas</span>
              <span className="flex items-center gap-1"><AlertCircle className="h-3 w-3 text-destructive" />{resumoConciliacao.divergentes} divergentes</span>
              {resumoConciliacao.totalDivergencia > 0 && (
                <span className="text-destructive font-medium">Divergência total: {fmt(resumoConciliacao.totalDivergencia)}</span>
              )}
            </div>
          )}
        </CardHeader>
        <CardContent>
          {loadingConciliacao ? (
            <LoadingState message="Carregando conciliações…" inline />
          ) : conciliacoes.length === 0 ? (
            <EmptyState
              compact
              dashboardLink={false}
              title="Nenhuma conciliação registrada"
              description='Clique em "Nova conciliação" para iniciar o processo.'
            />
          ) : (
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full text-sm min-w-[520px]">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="text-left py-2 pr-4 font-medium">Carteira</th>
                    <th className="text-left py-2 pr-4 font-medium">Data</th>
                    <th className="text-right py-2 pr-4 font-medium">Saldo Sistema</th>
                    <th className="text-right py-2 pr-4 font-medium">Saldo Informado</th>
                    <th className="text-right py-2 pr-4 font-medium">Diferença</th>
                    <th className="text-left py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {conciliacoes.slice(0, 15).map((c: ConciliacaoPublica) => (
                    <tr key={c.id} className="border-b border-border/50 hover:bg-muted/30 transition-colors">
                      <td className="py-2 pr-4 font-medium">{c.carteiraNome}</td>
                      <td className="py-2 pr-4 text-xs text-muted-foreground font-mono">{c.dataReferencia}</td>
                      <td className="py-2 pr-4 text-right">{fmt(c.saldoSistema)}</td>
                      <td className="py-2 pr-4 text-right">{fmt(c.saldoInformado)}</td>
                      <td className={`py-2 pr-4 text-right text-xs font-medium ${c.diferenca !== 0 ? "text-destructive" : "text-success"}`}>
                        {c.diferenca === 0 ? "✓" : fmt(c.diferenca)}
                      </td>
                      <td className="py-2"><ConciliacaoBadge status={c.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Card de Auditoria */}
      <Card className="rounded-2xl">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="flex items-center gap-2 text-base"><ListChecks className="h-4 w-4 text-primary" />Log de Auditoria</CardTitle>
            <Button size="sm" variant="ghost" onClick={() => void refreshAuditoria()} className="text-xs text-muted-foreground" title="Atualizar">
              <RefreshCw className={`h-3 w-3 ${loadingAuditoria ? "animate-spin" : ""}`} />
            </Button>
          </div>
          <CardDescription className="text-xs">Últimas 30 operações financeiras registradas.</CardDescription>
        </CardHeader>
        <CardContent>
          {loadingAuditoria ? (
            <LoadingState message="Carregando auditoria…" inline />
          ) : auditoriaFinanceira.length === 0 ? (
            <EmptyState
              compact
              dashboardLink={false}
              title="Nenhuma operação na auditoria"
              description="As movimentações sensíveis aparecerão aqui quando houver registros."
            />
          ) : (
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full text-sm min-w-[480px]">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="text-left py-2 pr-4 font-medium">Ação</th>
                    <th className="text-left py-2 pr-4 font-medium">Entidade</th>
                    <th className="text-left py-2 pr-4 font-medium">Usuário</th>
                    <th className="text-left py-2 font-medium">Data</th>
                  </tr>
                </thead>
                <tbody>
                  {auditoriaFinanceira.slice(0, 20).map((a) => (
                    <tr key={a.id} className="border-b border-border/50 hover:bg-muted/30 transition-colors">
                      <td className="py-2 pr-4">
                        <Badge variant="outline" className="text-xs capitalize">{acaoLabel[a.acao] ?? a.acao}</Badge>
                      </td>
                      <td className="py-2 pr-4 text-muted-foreground text-xs">{entidadeLabel[a.entidade] ?? a.entidade}</td>
                      <td className="py-2 pr-4 text-xs">{a.usuarioNome ?? <span className="text-muted-foreground">Sistema</span>}</td>
                      <td className="py-2 text-xs text-muted-foreground whitespace-nowrap">
                        {new Date(a.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Configuracoes() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card className="rounded-xl border-dashed">
        <CardHeader>
          <CardTitle className="text-base">Preferências do Financeiro</CardTitle>
          <CardDescription>
            Categorias, formas de pagamento, carteira padrão, regras de vencimento e integrações PDV/OS ainda não possuem persistência nesta tela.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            Em uma próxima entrega, estas opções serão salvas na loja (sem alterar o fluxo já real de contas, movimentações e carteiras).
          </p>
          <Badge variant="secondary" className="text-[10px] uppercase tracking-wide">Em breve</Badge>
        </CardContent>
      </Card>
    </div>
  );
}

function FinanceiroHub() {
  return (
    <FinanceiroRealProvider>
      <FinanceiroHubInner />
    </FinanceiroRealProvider>
  );
}

function FinanceiroHubInner() {
  const { error } = useFinanceiroReal();
  const parametros = useSearchParams();
  const [doLink] = useState(() => lerReceberDoLink(parametros));

  const tabs = useMemo(
    () =>
      [
        { v: "visao", label: "Visão geral", icon: LayoutDashboard, comp: <VisaoGeral /> },
        { v: "receber", label: "A receber", icon: ArrowDownCircle, comp: <ContasReceber doLink={doLink} /> },
        { v: "pagar", label: "A pagar", icon: ArrowUpCircle, comp: <ContasPagar /> },
        { v: "fluxo", label: "Fluxo de caixa", icon: BarChart3, comp: <FluxoCaixa /> },
        { v: "carteiras", label: "Carteiras", icon: Wallet, comp: <GestaoCarteiras /> },
        { v: "auditoria", label: "Auditoria", icon: ShieldCheck, comp: <AuditoriaFechamento /> },
        { v: "relatorios", label: "Relatórios", icon: FileText, comp: <Relatorios /> },
        { v: "config", label: "Configurações", icon: Settings, comp: <Configuracoes />, hubBadge: "Em breve" as const },
      ] as const,
    [doLink],
  );

  return (
    <div className="w-full min-w-0 max-w-full overflow-x-hidden bg-background text-foreground antialiased">
      <div className="mx-auto w-full max-w-7xl min-w-0 px-4 py-4 sm:px-8 sm:py-6">
        <header className="mb-4 flex min-w-0 flex-col gap-2 sm:mb-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              OmniGestão Pro
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Financeiro HUB
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Títulos, carteiras, fluxo de caixa, auditoria e relatórios da loja ativa — dados reais.
            </p>
          </div>
          <div className="flex min-w-0 flex-col items-end gap-2">
            <Badge variant="outline" className="w-fit gap-1">
              <Store className="h-3 w-3" /> Multi-loja
            </Badge>
          </div>
        </header>

        {error ? (
          <Alert variant={error.includes("Nenhuma loja") ? "default" : "destructive"} className="mb-4">
            <AlertTitle>{error.includes("Nenhuma loja") ? "Loja ativa" : "Erro ao carregar"}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <Tabs defaultValue={doLink ? "receber" : "visao"} className="w-full min-w-0">
          <TabsList className="mb-5 flex h-auto w-full min-w-0 flex-wrap items-center justify-start gap-1 rounded-xl p-1">
            {tabs.map((t) => {
              const Icon = t.icon;
              const badge = "hubBadge" in t ? t.hubBadge : undefined;
              return (
                <TabsTrigger key={t.v} value={t.v} className="shrink-0 gap-1.5 rounded-lg px-3 py-1.5 text-xs">
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                  {badge ? (
                    <Badge
                      variant="secondary"
                      className="hidden h-5 shrink-0 px-1.5 py-0 text-[9px] font-normal uppercase tracking-wide text-muted-foreground sm:inline-flex"
                    >
                      {badge}
                    </Badge>
                  ) : null}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {tabs.map((t) => (
            <TabsContent key={t.v} value={t.v} className="space-y-4 min-w-0 overflow-x-hidden">
              {t.comp}
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </div>
  );
}

/** Extrai identificador do documento (ex.: "OS OS-2026-00010", "Venda PDV cuid...") da descrição
 *  livre do título, separando do restante ("Faturamento", "À prazo 1/3") pelo travessão. */
function parseTituloDisplay(descricao: string, id: string): { principal: string; secundaria: string } {
  const texto = (descricao || "").trim();
  if (!texto) return { principal: id, secundaria: "" };
  const partes = texto.split(" — ");
  if (partes.length > 1) {
    return { principal: partes[0].trim(), secundaria: partes.slice(1).join(" — ").trim() };
  }
  return { principal: texto, secundaria: "" };
}

type GrupoClienteReceber = {
  chave: string;
  nome: string;
  /** Sem `Cliente.id` e com homônimo na loja: não juntar títulos num recebimento só. */
  ambiguo: boolean;
  clienteId: string | null;
  titulos: ContaReceber[];
  total: number;
};

/**
 * "Receber de cliente" — valor avulso (distribuído do mais antigo para o mais novo) ou
 * títulos marcados, gravados numa ÚNICA operação atômica e idempotente
 * (`POST /api/financeiro/receber-lote`). Substitui o laço de N baixas independentes que
 * deixava parte gravada quando uma falhava, e o agrupamento por nome digitado, que
 * juntava dívidas de clientes homônimos.
 */
function ReceberClienteModal({
  open,
  onOpenChange,
  receber,
  doLink = null,
  onSelectTitulo,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  receber: ContaReceber[];
  doLink?: ReceberDoLink | null;
  onSelectTitulo: (conta: ContaReceber) => void;
}) {
  const { receberTitulos, nomesAmbiguos } = useFinanceiroReal();
  const envio = useEnvioRecebimento(receberTitulos);
  const [busca, setBusca] = useState("");
  const [chave, setChave] = useState<string | null>(null);
  const [valorRecebido, setValorRecebido] = useState("");
  const [formaPagamento, setFormaPagamento] = useState("");
  const [observacao, setObservacao] = useState("");
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const busy = envio.busy;
  const { reset: resetEnvio } = envio;

  useEffect(() => {
    if (!open) return;
    setBusca("");
    setChave(null);
    setValorRecebido("");
    setFormaPagamento("");
    setObservacao("");
    setSelecionados(new Set());
    resetEnvio();
  }, [open, resetEnvio]);

  const grupos = useMemo(() => {
    const m = new Map<string, GrupoClienteReceber>();
    for (const r of receber) {
      if (r.status === "cancelado" || saldoAbertoReceber(r) <= 0.009) continue;
      const { chave: k, ambiguo } = chaveClienteTitulo(r, nomesAmbiguos);
      const g = m.get(k) ?? { chave: k, nome: r.cliente, ambiguo, clienteId: r.clienteId ?? null, titulos: [], total: 0 };
      g.titulos.push(r);
      g.total = Math.round((g.total + saldoAbertoReceber(r)) * 100) / 100;
      m.set(k, g);
    }
    const lista = [...m.values()];
    for (const g of lista) {
      g.titulos.sort((a, b) => {
        const ta = parseDateStringSafe(a.venc)?.getTime() ?? Number.POSITIVE_INFINITY;
        const tb = parseDateStringSafe(b.venc)?.getTime() ?? Number.POSITIVE_INFINITY;
        return ta - tb;
      });
    }
    return lista.sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, "pt-BR"));
  }, [receber, nomesAmbiguos]);

  /** Nomes exibidos que aparecem em 2+ grupos: a UI mostra de qual cadastro é cada um. */
  const nomesRepetidos = useMemo(() => {
    const c = new Map<string, number>();
    for (const g of grupos) {
      const n = normalizeNomeCliente(g.nome);
      c.set(n, (c.get(n) ?? 0) + 1);
    }
    return c;
  }, [grupos]);

  const rotuloGrupo = (g: GrupoClienteReceber) => {
    if ((nomesRepetidos.get(normalizeNomeCliente(g.nome)) ?? 0) < 2 && !g.ambiguo) return null;
    return g.clienteId ? `cadastro …${g.clienteId.slice(-4)}` : "sem cadastro vinculado";
  };

  // Cliente que veio da ficha entra escolhido; trocou ou fechou, a janela volta a funcionar como sempre.
  const [seguirLink, setSeguirLink] = useState(doLink !== null);
  const grupoDoLink = !seguirLink || !doLink ? undefined
    : grupos.find((g) => g.titulos.some((t) => t.id === doLink.titulo)) ?? grupos.find((g) => g.clienteId === doLink.clienteId);

  const buscaNorm = normalizeNomeCliente(busca);
  const gruposFiltrados = buscaNorm ? grupos.filter((g) => normalizeNomeCliente(g.nome).includes(buscaNorm)) : grupos;
  const grupo = grupos.find((g) => g.chave === chave) ?? grupoDoLink ?? null;
  const titulosDoCliente = useMemo(() => grupo?.titulos ?? [], [grupo]);
  const loteBloqueado = !!grupo && grupo.ambiguo && grupo.titulos.length > 1;

  const valorNum = parseValorBR(valorRecebido) ?? 0;
  const plano = useMemo(
    () =>
      distribuirRecebimentoPorVencimento(
        titulosDoCliente.map((t) => ({ id: t.id, saldoAberto: saldoAbertoReceber(t), vencimento: t.venc })),
        valorNum,
      ),
    [titulosDoCliente, valorNum],
  );

  const selecionadosValidos = useMemo(
    () => titulosDoCliente.filter((t) => selecionados.has(t.id)),
    [titulosDoCliente, selecionados],
  );
  const modoSelecao = selecionadosValidos.length > 0;
  const totalSelecionado = useMemo(
    () => Math.round(selecionadosValidos.reduce((s, t) => s + saldoAbertoReceber(t), 0) * 100) / 100,
    [selecionadosValidos],
  );
  const toggleSelecionado = (id: string, checked: boolean) => {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleClose = (v: boolean) => {
    if (!v && envio.emVoo()) return;
    if (!v) setSeguirLink(false);
    onOpenChange(v);
  };

  const escolherCliente = (g: GrupoClienteReceber | null) => {
    setSeguirLink(false);
    setChave(g?.chave ?? null);
    setSelecionados(new Set());
    setValorRecebido("");
    envio.setAviso(null);
  };

  const handleReceberValor = async () => {
    if (busy || !grupo || loteBloqueado) return;
    if (!formaPagamento) {
      toast.error("Selecione a forma de pagamento.");
      return;
    }
    const porId = new Map(titulosDoCliente.map((t) => [t.id, t]));
    let itens: RecebimentoHubItemPedido[];
    if (modoSelecao) {
      itens = selecionadosValidos.map((t) => {
        const saldo = saldoAbertoReceber(t);
        return { localKey: t.id, saldoEsperado: saldo, valorReceber: saldo };
      });
    } else {
      if (!plano.ok) {
        toast.error(
          plano.erro === "valor_maior_que_saldo"
            ? "O valor recebido não pode ser maior que o saldo em aberto do cliente."
            : "Informe um valor recebido maior que zero.",
        );
        return;
      }
      itens = plano.baixas.map((b) => ({
        localKey: b.id,
        saldoEsperado: saldoAbertoReceber(porId.get(b.id)!),
        valorReceber: b.valor,
      }));
    }
    if (itens.length > RECEBIMENTO_LOTE_UI_MAX_ITENS) {
      toast.error(`Máximo de ${RECEBIMENTO_LOTE_UI_MAX_ITENS} títulos por recebimento. Receba em partes.`);
      return;
    }
    // A escolha fica fixa: quitada a conta do link, a janela não passa para outra dívida.
    setSeguirLink(false);
    setChave(grupo.chave);
    const out = await envio.submeter({ formaPagamento, observacao: observacao.trim() || undefined, itens });
    if (out?.kind === "recusado") toast.error(out.mensagem);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        className="flex max-h-[92vh] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-4xl"
        onEscapeKeyDown={(e) => { if (envio.emVoo()) e.preventDefault(); }}
        onInteractOutside={(e) => { if (envio.emVoo()) e.preventDefault(); }}
      >
        <DialogHeader className="border-b border-border bg-muted/30 px-8 py-5">
          <DialogTitle className="flex items-center gap-3 text-lg font-semibold tracking-tight">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10">
              <User className="h-5 w-5 text-primary" />
            </span>
            Receber de cliente
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            Receba um valor do cliente (baixado nos títulos mais antigos primeiro) ou os títulos marcados — tudo numa
            operação só: ou grava inteiro, ou nada grava.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
          {envio.resultado ? (
            <ComprovanteRecebimentoPainel resultado={envio.resultado} onConcluir={() => onOpenChange(false)} />
          ) : !grupo ? (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="receber-cliente-busca" className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Cliente com título em aberto
                </Label>
                <Input
                  id="receber-cliente-busca"
                  placeholder="Filtrar por nome…"
                  className="h-11 rounded-lg text-sm"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  autoFocus
                />
              </div>
              {grupos.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-muted/20 px-6 py-10 text-center text-sm text-muted-foreground">
                  Nenhum título em aberto nesta unidade.
                </p>
              ) : gruposFiltrados.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-muted/20 px-6 py-10 text-center text-sm text-muted-foreground">
                  Nenhum cliente com título em aberto corresponde a “{busca.trim()}”.
                </p>
              ) : (
                <ul className="space-y-1">
                  {gruposFiltrados.slice(0, 50).map((g) => {
                    const extra = rotuloGrupo(g);
                    return (
                      <li key={g.chave}>
                        <button
                          type="button"
                          className="flex w-full min-w-0 items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-left hover:bg-muted/50"
                          onClick={() => escolherCliente(g)}
                        >
                          <User className="h-4 w-4 shrink-0 text-primary" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{g.nome}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {g.titulos.length === 1 ? "1 título em aberto" : `${g.titulos.length} títulos em aberto`}
                              {extra ? ` · ${extra}` : ""}
                            </span>
                          </span>
                          <span className="shrink-0 font-semibold tabular-nums">{fmt(g.total)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{grupo.nome}</p>
                  {rotuloGrupo(grupo) ? <p className="text-xs text-muted-foreground">{rotuloGrupo(grupo)}</p> : null}
                </div>
                <Button size="sm" variant="outline" onClick={() => escolherCliente(null)} disabled={busy}>
                  Trocar cliente
                </Button>
              </div>

              {loteBloqueado ? (
                <Alert>
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Cliente homônimo sem vínculo de cadastro</AlertTitle>
                  <AlertDescription>
                    Há mais de um cadastro com este nome e estes títulos não apontam para nenhum deles. Para não receber a
                    dívida de outra pessoa, receba título a título pelo botão “Receber”.
                  </AlertDescription>
                </Alert>
              ) : null}

              <section className="overflow-hidden rounded-xl border border-primary/20">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-primary/15 bg-primary/5 px-5 py-3">
                  <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">Receber valor do cliente</h3>
                  <p className="flex items-baseline gap-2">
                    <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Total em aberto</span>
                    <span className="text-lg font-semibold tracking-tight tabular-nums text-foreground">{fmt(grupo.total)}</span>
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-4 bg-card px-5 py-5 sm:grid-cols-[1fr_1fr_1.4fr]">
                  <div className="space-y-2">
                    <Label htmlFor="receber-cliente-valor" className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      Valor recebido (R$)
                    </Label>
                    <Input
                      id="receber-cliente-valor"
                      inputMode="decimal"
                      placeholder="0,00"
                      className="h-10 rounded-lg text-base font-semibold"
                      value={modoSelecao ? totalSelecionado.toFixed(2).replace(".", ",") : valorRecebido}
                      onChange={(e) => setValorRecebido(e.target.value)}
                      disabled={busy || modoSelecao || loteBloqueado}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="receber-cliente-forma" className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      Forma de pagamento
                    </Label>
                    <Select value={formaPagamento} onValueChange={setFormaPagamento} disabled={busy || loteBloqueado}>
                      <SelectTrigger id="receber-cliente-forma" className="h-10 w-full rounded-lg">
                        <SelectValue placeholder="Selecione" />
                      </SelectTrigger>
                      <SelectContent>
                        {FORMAS_RECEBIMENTO_HUB.map((f) => (
                          <SelectItem key={f.id} value={f.id}>{f.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="receber-cliente-obs" className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      Observação (opcional)
                    </Label>
                    <Input
                      id="receber-cliente-obs"
                      placeholder="Ex.: pagamento parcial combinado"
                      className="h-10 rounded-lg"
                      maxLength={500}
                      value={observacao}
                      onChange={(e) => setObservacao(e.target.value)}
                      disabled={busy || loteBloqueado}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-primary/15 bg-primary/5 px-5 py-3">
                  <p className="text-xs text-muted-foreground">
                    {modoSelecao
                      ? `${selecionadosValidos.length} título(s) selecionado(s) serão quitados integralmente.`
                      : !valorRecebido.trim()
                        ? "O valor será distribuído nos títulos mais antigos primeiro — ou marque abaixo os títulos que deseja receber."
                        : plano.ok
                          ? `Esse recebimento quitará ${plano.quitados} título(s) e fará baixa parcial em ${plano.parciais} título(s).`
                          : plano.erro === "valor_maior_que_saldo"
                            ? "O valor recebido não pode ser maior que o saldo em aberto do cliente."
                            : "Informe um valor maior que zero."}
                  </p>
                  <Button
                    className="h-9 rounded-lg px-6"
                    onClick={() => void handleReceberValor()}
                    disabled={busy || loteBloqueado || !formaPagamento || (!modoSelecao && !plano.ok)}
                  >
                    {busy ? "Registrando…" : modoSelecao ? `Receber selecionados (${fmt(totalSelecionado)})` : "Receber valor"}
                  </Button>
                </div>
              </section>

              {envio.aviso ? (
                <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {envio.aviso}
                </p>
              ) : null}

              <div className="min-w-0 overflow-hidden rounded-xl border border-border">
                <div className="flex items-center justify-between border-b border-border bg-muted/30 px-4 py-3">
                  <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">Títulos em aberto</h3>
                  <span className="text-xs text-muted-foreground">
                    {modoSelecao ? (
                      <>
                        {selecionadosValidos.length} selecionado(s) ·{" "}
                        <span className="font-semibold tabular-nums text-success">{fmt(totalSelecionado)}</span>
                      </>
                    ) : (
                      `${titulosDoCliente.length} título(s)`
                    )}
                  </span>
                </div>
                <Table className="table-fixed">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-10">
                        <span className="sr-only">Selecionar</span>
                      </TableHead>
                      <TableHead className="text-[11px] uppercase tracking-wide">Título</TableHead>
                      <TableHead className="w-28 text-[11px] uppercase tracking-wide">Vencimento</TableHead>
                      <TableHead className="w-28 text-right text-[11px] uppercase tracking-wide">Saldo aberto</TableHead>
                      <TableHead className="w-24 text-right text-[11px] uppercase tracking-wide">Ação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {titulosDoCliente.map((t) => {
                      const { principal, secundaria } = parseTituloDisplay(t.descricao, t.id);
                      const selecionado = selecionados.has(t.id);
                      const baixa = !modoSelecao && valorNum > 0 && plano.ok ? plano.baixas.find((b) => b.id === t.id) : undefined;
                      const previewLabel = modoSelecao
                        ? selecionado
                          ? `Quita ${fmt(saldoAbertoReceber(t))}`
                          : null
                        : !(valorNum > 0)
                          ? null
                          : baixa
                            ? baixa.total
                              ? `Quita ${fmt(baixa.valor)}`
                              : `Parcial ${fmt(baixa.valor)}`
                            : plano.ok
                              ? "Não alcançado"
                              : null;
                      return (
                        <TableRow key={t.id} className={selecionado ? "bg-primary/5" : undefined}>
                          <TableCell className="w-10">
                            <Checkbox
                              checked={selecionado}
                              onCheckedChange={(v) => toggleSelecionado(t.id, v === true)}
                              disabled={busy || loteBloqueado}
                              aria-label={`Selecionar ${principal}`}
                            />
                          </TableCell>
                          <TableCell className="max-w-0">
                            <div className="truncate text-sm font-medium" title={t.descricao || t.id}>{principal}</div>
                            {secundaria ? (
                              <div className="truncate text-xs text-muted-foreground" title={secundaria}>{secundaria}</div>
                            ) : null}
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                              {statusBadge(t.status)}
                              {previewLabel ? (
                                <span
                                  className={
                                    (modoSelecao && selecionado) || baixa?.total
                                      ? "text-[10px] font-medium text-success"
                                      : baixa
                                        ? "text-[10px] font-medium text-warning"
                                        : "text-[10px] text-muted-foreground"
                                  }
                                >
                                  {previewLabel}
                                </span>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">{formatDateBR(t.venc, "Sem vencimento")}</TableCell>
                          <TableCell className="text-right">
                            <span className="font-semibold">{fmt(saldoAbertoReceber(t))}</span>
                            {t.recebido > 0 ? <div className="text-[10px] text-muted-foreground">de {fmt(t.valor)}</div> : null}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => onSelectTitulo(t)}>
                              Receber
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>

        {envio.resultado ? null : (
          <DialogFooter className="border-t border-border bg-muted/30 px-8 py-4">
            <Button variant="outline" className="rounded-lg px-6" onClick={() => handleClose(false)} disabled={busy}>
              Fechar
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function NovoRecebimentoModal({
  open,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSave: (data: NovoReceberInput) => Promise<void>;
}) {
  const { receber, carteiras: listaCarteiras } = useFinanceiroReal();
  const clientesUnicos = useMemo(
    () => Array.from(new Set(receber.map((r) => r.cliente).filter(Boolean))).sort(),
    [receber],
  );
  const [saving, setSaving] = useState(false);
  const [maisOpcoes, setMaisOpcoes] = useState(false);
  const [cliente, setCliente] = useState("");
  const [descricao, setDescricao] = useState("");
  const [valor, setValor] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [origem, setOrigem] = useState<"manual" | "venda" | "os" | "crediario" | "ajuste">("manual");
  const [numeroDocumento, setNumeroDocumento] = useState("");
  const [competencia, setCompetencia] = useState("");
  const [formaPagamento, setFormaPagamento] = useState("");
  const [carteiraId, setCarteiraId] = useState("");
  const [observacao, setObservacao] = useState("");

  const reset = () => {
    setCliente(""); setDescricao(""); setValor(""); setVencimento("");
    setOrigem("manual"); setNumeroDocumento(""); setCompetencia("");
    setFormaPagamento(""); setCarteiraId(""); setObservacao("");
    setMaisOpcoes(false);
  };

  const handleClose = (v: boolean) => {
    if (saving) return;
    onOpenChange(v);
    if (!v) reset();
  };

  const handleSave = async () => {
    const cli = cliente.trim();
    const desc = descricao.trim();
    const val = parseFloat(valor.replace(",", "."));
    if (!cli || !val || !vencimento) {
      toast.error("Preencha cliente, valor e vencimento");
      return;
    }
    setSaving(true);
    try {
      await onSave({
        cliente: cli,
        descricao: desc || cli,
        valor: val,
        vencimento,
        origem,
        numeroDocumento: numeroDocumento.trim() || undefined,
        competencia: competencia.trim() || undefined,
        formaPagamento: formaPagamento || undefined,
        carteiraId: carteiraId || undefined,
        observacao: observacao.trim() || undefined,
      });
      toast.success("Conta a receber criada");
      handleClose(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar");
    } finally {
      setSaving(false);
    }
  };

  const carteirasAtivas = listaCarteiras.filter((c) => c.ativo);

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border px-6 py-4">
          <DialogTitle className="flex items-center gap-2 text-base">
            <ArrowDownCircle className="h-4 w-4 text-primary" />
            Nova conta a receber
          </DialogTitle>
          <DialogDescription className="text-xs">
            Cria um título manual novo. Para receber um título já existente, use "Receber de cliente".
            Cliente, valor e vencimento são obrigatórios. Demais campos são opcionais e persistidos em payload.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {/* Bloco 1 — Dados principais */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="h-4 w-1 rounded-full bg-primary" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Dados principais</h3>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="rec-cliente">Cliente *</Label>
                <Input
                  id="rec-cliente"
                  list="clientes-list-novo"
                  placeholder="Buscar cliente..."
                  value={cliente}
                  onChange={(e) => setCliente(e.target.value)}
                  autoFocus
                />
                <datalist id="clientes-list-novo">
                  {clientesUnicos.map((c) => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="rec-descricao">Título / descrição</Label>
                <Input
                  id="rec-descricao"
                  placeholder="Ex.: OS #882 — troca de óleo"
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                />
                <p className="text-[10px] text-muted-foreground">Em branco usa o nome do cliente.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-valor">Valor (R$) *</Label>
                <Input
                  id="rec-valor"
                  type="number"
                  step="0.01"
                  placeholder="0,00"
                  value={valor}
                  onChange={(e) => setValor(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-venc">Vencimento *</Label>
                <Input
                  id="rec-venc"
                  type="date"
                  value={vencimento}
                  onChange={(e) => setVencimento(e.target.value)}
                />
              </div>
            </div>
          </section>

          {/* Bloco 2 — Mais opções (recolhível) */}
          <section className="mt-5">
            <button
              type="button"
              onClick={() => setMaisOpcoes((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50"
              aria-expanded={maisOpcoes}
            >
              <span className="flex items-center gap-2">
                <Settings className="h-3.5 w-3.5" />
                Mais opções
              </span>
              <span className="text-[10px]">{maisOpcoes ? "Recolher" : "Expandir"}</span>
            </button>
            {maisOpcoes && (
              <div className="mt-3 space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Origem</Label>
                    <Select value={origem} onValueChange={(v) => setOrigem(v as typeof origem)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="manual">Manual</SelectItem>
                        <SelectItem value="venda">Venda</SelectItem>
                        <SelectItem value="os">OS</SelectItem>
                        <SelectItem value="crediario">Crediário</SelectItem>
                        <SelectItem value="ajuste">Ajuste</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Forma de recebimento</Label>
                    <Select value={formaPagamento} onValueChange={setFormaPagamento}>
                      <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Dinheiro">Dinheiro</SelectItem>
                        <SelectItem value="PIX">PIX</SelectItem>
                        <SelectItem value="Cartão de crédito">Cartão de crédito</SelectItem>
                        <SelectItem value="Cartão de débito">Cartão de débito</SelectItem>
                        <SelectItem value="Boleto">Boleto</SelectItem>
                        <SelectItem value="Transferência">Transferência</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Carteira destino</Label>
                    <Select value={carteiraId} onValueChange={setCarteiraId}>
                      <SelectTrigger><SelectValue placeholder={carteirasAtivas.length === 0 ? "Nenhuma carteira ativa" : "Selecione"} /></SelectTrigger>
                      <SelectContent>
                        {carteirasAtivas.map((c) => (
                          <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Competência</Label>
                    <Input type="date" value={competencia} onChange={(e) => setCompetencia(e.target.value)} />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Número do documento / NF</Label>
                    <Input
                      placeholder="Ex.: NF 1234, Pedido #882"
                      value={numeroDocumento}
                      onChange={(e) => setNumeroDocumento(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Observações</Label>
                    <Textarea
                      rows={3}
                      placeholder="Notas internas..."
                      value={observacao}
                      onChange={(e) => setObservacao(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>

        <DialogFooter className="border-t border-border bg-muted/20 px-6 py-3">
          <Button variant="outline" onClick={() => handleClose(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? "Salvando..." : "Salvar conta"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NovaContaModal({
  open,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSave: (data: NovoPagarInput) => Promise<void>;
}) {
  const { pagar, carteiras: listaCarteiras } = useFinanceiroReal();
  const fornecedoresUnicos = useMemo(
    () => Array.from(new Set(pagar.map((p) => p.fornecedor).filter(Boolean))).sort(),
    [pagar],
  );
  const categoriasUnicas = useMemo(
    () => Array.from(new Set(pagar.map((p) => p.categoria).filter(Boolean))).sort(),
    [pagar],
  );
  const [saving, setSaving] = useState(false);
  const [maisOpcoes, setMaisOpcoes] = useState(false);

  const [fornecedor, setFornecedor] = useState("");
  const [descricao, setDescricao] = useState("");
  const [categoria, setCategoria] = useState("");
  const [valor, setValor] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [numeroDocumento, setNumeroDocumento] = useState("");
  const [competencia, setCompetencia] = useState("");
  const [centroCusto, setCentroCusto] = useState("");
  const [formaPagamento, setFormaPagamento] = useState("");
  const [carteiraId, setCarteiraId] = useState("");
  const [observacao, setObservacao] = useState("");
  // Controles visuais — não persistidos hoje (marcados como "Em breve")
  const [parcelar, setParcelar] = useState(false);
  const [fixa, setFixa] = useState(false);

  const reset = () => {
    setFornecedor(""); setDescricao(""); setCategoria(""); setValor(""); setVencimento("");
    setNumeroDocumento(""); setCompetencia(""); setCentroCusto("");
    setFormaPagamento(""); setCarteiraId(""); setObservacao("");
    setParcelar(false); setFixa(false); setMaisOpcoes(false);
  };

  const handleClose = (v: boolean) => {
    if (saving) return;
    onOpenChange(v);
    if (!v) reset();
  };

  const handleSave = async () => {
    const forn = fornecedor.trim();
    const desc = descricao.trim();
    const val = parseFloat(valor.replace(",", "."));
    if (!forn || !val || !vencimento) {
      toast.error("Preencha fornecedor, valor e vencimento");
      return;
    }
    setSaving(true);
    try {
      await onSave({
        fornecedor: forn,
        descricao: desc || forn,
        valor: val,
        vencimento,
        categoria: categoria.trim() || undefined,
        numeroDocumento: numeroDocumento.trim() || undefined,
        competencia: competencia.trim() || undefined,
        centroCusto: centroCusto.trim() || undefined,
        formaPagamento: formaPagamento || undefined,
        carteiraId: carteiraId || undefined,
        observacao: observacao.trim() || undefined,
      });
      toast.success("Conta a pagar criada");
      handleClose(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar");
    } finally {
      setSaving(false);
    }
  };

  const carteirasAtivas = listaCarteiras.filter((c) => c.ativo);

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="flex max-h-[92vh] max-w-4xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border px-6 py-4">
          <DialogTitle className="flex items-center gap-2 text-base">
            <ArrowUpCircle className="h-4 w-4 text-destructive" />
            Nova conta a pagar
          </DialogTitle>
          <DialogDescription className="text-xs">
            Fornecedor, valor e vencimento são obrigatórios. Os demais campos são opcionais e gravados no payload (sem alteração de schema).
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Bloco 1 — Dados principais */}
            <section className="space-y-3 lg:col-span-2">
              <div className="flex items-center gap-2">
                <div className="h-4 w-1 rounded-full bg-primary" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Dados principais</h3>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cp-forn">Fornecedor *</Label>
                  <Input
                    id="cp-forn"
                    list="fornecedores-list-novo"
                    placeholder="Buscar fornecedor..."
                    value={fornecedor}
                    onChange={(e) => setFornecedor(e.target.value)}
                    autoFocus
                  />
                  <datalist id="fornecedores-list-novo">
                    {fornecedoresUnicos.map((f) => <option key={f} value={f} />)}
                  </datalist>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cp-desc">Descrição</Label>
                  <Input
                    id="cp-desc"
                    placeholder="Ex.: Compra de peças NF 1234"
                    value={descricao}
                    onChange={(e) => setDescricao(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cp-valor">Valor (R$) *</Label>
                  <Input
                    id="cp-valor"
                    type="number"
                    step="0.01"
                    placeholder="0,00"
                    value={valor}
                    onChange={(e) => setValor(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cp-venc">Vencimento *</Label>
                  <Input
                    id="cp-venc"
                    type="date"
                    value={vencimento}
                    onChange={(e) => setVencimento(e.target.value)}
                  />
                </div>
              </div>
            </section>

            {/* Bloco 2 — Classificação financeira */}
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="h-4 w-1 rounded-full bg-primary" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Classificação</h3>
              </div>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="cp-cat">Categoria / Plano de contas</Label>
                  <Input
                    id="cp-cat"
                    list="categorias-list-novo"
                    placeholder="Ex.: Aluguel, Compras, Folha..."
                    value={categoria}
                    onChange={(e) => setCategoria(e.target.value)}
                  />
                  <datalist id="categorias-list-novo">
                    {categoriasUnicas.map((c) => <option key={c} value={c} />)}
                  </datalist>
                  <p className="text-[10px] text-muted-foreground">Sugestões vindas das contas já cadastradas.</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cp-cc">Centro de custo</Label>
                  <Input
                    id="cp-cc"
                    placeholder="Ex.: Loja Centro, Frota..."
                    value={centroCusto}
                    onChange={(e) => setCentroCusto(e.target.value)}
                  />
                </div>
              </div>
            </section>

            {/* Bloco 3 — Pagamento e controle */}
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="h-4 w-1 rounded-full bg-primary" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Pagamento</h3>
              </div>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Forma de pagamento</Label>
                  <Select value={formaPagamento} onValueChange={setFormaPagamento}>
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Dinheiro à Vista">Dinheiro à Vista</SelectItem>
                      <SelectItem value="Dinheiro Parcelado">Dinheiro Parcelado</SelectItem>
                      <SelectItem value="PIX">PIX</SelectItem>
                      <SelectItem value="Cartão de Crédito">Cartão de Crédito</SelectItem>
                      <SelectItem value="Cartão de Débito">Cartão de Débito</SelectItem>
                      <SelectItem value="Boleto">Boleto</SelectItem>
                      <SelectItem value="A Combinar">A Combinar</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Carteira de origem</Label>
                  <Select value={carteiraId} onValueChange={setCarteiraId}>
                    <SelectTrigger><SelectValue placeholder={carteirasAtivas.length === 0 ? "Nenhuma carteira ativa" : "Selecione"} /></SelectTrigger>
                    <SelectContent>
                      {carteirasAtivas.map((c) => (
                        <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </section>

            {/* Bloco 4 — Mais opções (recolhível) */}
            <section className="lg:col-span-2">
              <button
                type="button"
                onClick={() => setMaisOpcoes((v) => !v)}
                className="flex w-full items-center justify-between rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50"
                aria-expanded={maisOpcoes}
              >
                <span className="flex items-center gap-2">
                  <Settings className="h-3.5 w-3.5" />
                  Mais opções (documento, competência, recorrência, observações)
                </span>
                <span className="text-[10px]">{maisOpcoes ? "Recolher" : "Expandir"}</span>
              </button>
              {maisOpcoes && (
                <div className="mt-3 space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="cp-numdoc">Número do documento / NF</Label>
                      <Input
                        id="cp-numdoc"
                        placeholder="Ex.: NF 1234, Boleto 998..."
                        value={numeroDocumento}
                        onChange={(e) => setNumeroDocumento(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cp-comp">Competência</Label>
                      <Input
                        id="cp-comp"
                        type="date"
                        value={competencia}
                        onChange={(e) => setCompetencia(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-medium">
                          Despesa fixa
                          <Badge variant="outline" className="px-1.5 py-0 text-[9px] uppercase">Em breve</Badge>
                        </p>
                        <p className="text-xs text-muted-foreground">Repete todo período</p>
                      </div>
                      <Switch checked={fixa} onCheckedChange={setFixa} disabled />
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-medium">
                          Parcelar
                          <Badge variant="outline" className="px-1.5 py-0 text-[9px] uppercase">Em breve</Badge>
                        </p>
                        <p className="text-xs text-muted-foreground">Gera múltiplas parcelas</p>
                      </div>
                      <Switch checked={parcelar} onCheckedChange={setParcelar} disabled />
                    </div>
                  </div>

                  <div className="rounded-lg border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">
                    <p className="font-medium text-foreground">Baixa parcial / histórico</p>
                    <p className="mt-1">
                      A baixa é registrada após a conta ser criada — clique no ícone de pagamento na linha da conta. Mostra valor pago, saldo restante e histórico de pagamentos.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cp-obs">Observações</Label>
                    <Textarea
                      id="cp-obs"
                      rows={3}
                      placeholder="Notas internas..."
                      value={observacao}
                      onChange={(e) => setObservacao(e.target.value)}
                    />
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2 text-xs">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <FileText className="h-3.5 w-3.5" />
                      Anexar comprovante / boleto
                    </span>
                    <Badge variant="outline" className="px-1.5 py-0 text-[9px] uppercase">Em breve</Badge>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>

        <DialogFooter className="border-t border-border bg-muted/20 px-6 py-3">
          <Button variant="outline" onClick={() => handleClose(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? "Salvando..." : "Salvar conta a pagar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const CORES_CARTEIRA = [
  { label: "Índigo", value: "#6366f1" },
  { label: "Verde", value: "#22c55e" },
  { label: "Azul", value: "#3b82f6" },
  { label: "Laranja", value: "#f97316" },
  { label: "Rosa", value: "#ec4899" },
  { label: "Roxo", value: "#a855f7" },
  { label: "Âmbar", value: "#f59e0b" },
  { label: "Ciano", value: "#06b6d4" },
];

function NovaCarteiraModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { criarCarteira } = useFinanceiroReal();
  const [nome, setNome] = useState("");
  const [tipo, setTipo] = useState<TipoCarteira>("caixa");
  const [saldoInicial, setSaldoInicial] = useState(0);
  const [cor, setCor] = useState("#6366f1");
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setNome("");
    setTipo("caixa");
    setSaldoInicial(0);
    setCor("#6366f1");
  };

  const handleSave = async () => {
    if (!nome.trim()) { toast.error("Nome da carteira é obrigatório."); return; }
    setSaving(true);
    try {
      await criarCarteira({ nome: nome.trim(), tipo, saldoInicial, cor });
      toast.success("Carteira criada com sucesso!");
      onOpenChange(false);
      reset();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao criar carteira");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!saving) { onOpenChange(v); if (!v) reset(); } }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Nova carteira</DialogTitle>
          <DialogDescription>
            Cadastre uma carteira financeira para movimentar entradas e saídas.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Nome da carteira *</Label>
            <Input
              placeholder="Ex.: Banco Inter PJ, Caixa Loja..."
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              disabled={saving}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Tipo</Label>
            <Select value={tipo} onValueChange={(v) => setTipo(v as TipoCarteira)} disabled={saving}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="caixa">Caixa</SelectItem>
                <SelectItem value="banco">Banco</SelectItem>
                <SelectItem value="pix">PIX</SelectItem>
                <SelectItem value="dinheiro">Dinheiro</SelectItem>
                <SelectItem value="credito">Cartão de Crédito</SelectItem>
                <SelectItem value="debito">Cartão de Débito</SelectItem>
                <SelectItem value="investimento">Investimento</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Saldo inicial (R$)</Label>
            <Input
              type="number"
              step="0.01"
              min={0}
              value={saldoInicial}
              onChange={(e) => setSaldoInicial(Number(e.target.value))}
              disabled={saving}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Cor da carteira</Label>
            <div className="flex flex-wrap gap-2">
              {CORES_CARTEIRA.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  title={c.label}
                  onClick={() => setCor(c.value)}
                  className="h-7 w-7 rounded-full border-2 transition-transform hover:scale-110"
                  style={{
                    backgroundColor: c.value,
                    borderColor: cor === c.value ? "var(--color-foreground)" : "transparent",
                  }}
                />
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { onOpenChange(false); reset(); }} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={handleSave} disabled={saving || !nome.trim()}>
            {saving ? "Salvando..." : "Criar carteira"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ===================== Receber / Recibo / Estorno / Histórico / Renegociar ===================== */

/**
 * Baixa de UM título pelo Financeiro HUB. Grava pelo endpoint atômico/idempotente
 * (`POST /api/financeiro/receber-lote`, 1 item) e só mostra sucesso — com comprovante —
 * depois da confirmação do servidor.
 *
 * Controles removidos por não terem persistência no servidor: desconto, juros, multa,
 * data retroativa, carteira destino (a carteira vem do próprio título) e anexo de
 * comprovante. Ficaram forma (gravada no histórico) e observação (gravada no histórico).
 */
function ReceberContaModal({
  open,
  onOpenChange,
  conta,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conta: ContaReceber | null;
}) {
  const { receberTitulos } = useFinanceiroReal();
  const envio = useEnvioRecebimento(receberTitulos);
  const [parcial, setParcial] = useState(false);
  const [valorDigitado, setValorDigitado] = useState("");
  const [forma, setForma] = useState("");
  const [observacao, setObservacao] = useState("");
  const { reset: resetEnvio } = envio;

  useEffect(() => {
    if (!open) return;
    setParcial(false);
    setValorDigitado("");
    setForma("");
    setObservacao("");
    resetEnvio();
  }, [open, conta?.id, resetEnvio]);

  if (!conta) return null;
  const restanteAtual = saldoAbertoReceber(conta);
  const valorParcial = parseValorBR(valorDigitado);
  const valorAgora = parcial ? (valorParcial ?? 0) : restanteAtual;
  const valorInvalido = parcial && (valorParcial == null || valorParcial <= 0.009);
  const excede = valorAgora > restanteAtual + 0.009;
  const saldoFinal = Math.max(0, Math.round((restanteAtual - valorAgora) * 100) / 100);
  const podeConfirmar = !envio.busy && !!forma && restanteAtual > 0.009 && !valorInvalido && !excede;

  const fechar = (v: boolean) => {
    if (!v && envio.emVoo()) return;
    onOpenChange(v);
  };

  const confirmar = async () => {
    if (!podeConfirmar) return;
    const out = await envio.submeter({
      formaPagamento: forma,
      observacao: observacao.trim() || undefined,
      itens: [{ localKey: conta.id, saldoEsperado: restanteAtual, valorReceber: Math.round(valorAgora * 100) / 100 }],
    });
    if (out?.kind === "recusado") toast.error(out.mensagem);
  };

  return (
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent
        className="flex max-h-[92vh] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-2xl"
        onEscapeKeyDown={(e) => { if (envio.emVoo()) e.preventDefault(); }}
        onInteractOutside={(e) => { if (envio.emVoo()) e.preventDefault(); }}
      >
        <DialogHeader className="border-b border-border bg-muted/30 px-8 py-5">
          <DialogTitle className="flex items-center gap-3 text-lg font-semibold tracking-tight">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10">
              <ArrowDownCircle className="h-5 w-5 text-primary" />
            </span>
            Receber conta
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {parseTituloDisplay(conta.descricao, conta.id).principal} · {conta.cliente}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-8 py-6">
          {envio.resultado ? (
            <ComprovanteRecebimentoPainel resultado={envio.resultado} onConcluir={() => onOpenChange(false)} />
          ) : (
            <>
              <div className="grid grid-cols-3 overflow-hidden rounded-xl border border-border">
                <div className="border-r border-border bg-muted/20 px-4 py-3 text-center">
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Total</p>
                  <p className="mt-0.5 text-base font-semibold tracking-tight">{fmt(conta.valor)}</p>
                </div>
                <div className="border-r border-border bg-muted/20 px-4 py-3 text-center">
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Já recebido</p>
                  <p className="mt-0.5 text-base font-semibold tracking-tight text-success">{fmt(conta.recebido)}</p>
                </div>
                <div className="bg-muted/20 px-4 py-3 text-center">
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Pendente</p>
                  <p className="mt-0.5 text-base font-semibold tracking-tight tabular-nums text-warning">{fmt(restanteAtual)}</p>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border bg-muted/20 px-5 py-4">
                <div>
                  <p className="text-sm font-medium">Baixa parcial</p>
                  <p className="text-xs text-muted-foreground">Desligado = quita o saldo pendente inteiro</p>
                </div>
                <Switch checked={parcial} onCheckedChange={setParcial} disabled={envio.busy} aria-label="Baixa parcial" />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="receber-conta-valor" className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Valor recebido agora
                  </Label>
                  <Input
                    id="receber-conta-valor"
                    inputMode="decimal"
                    className="h-10 rounded-lg text-base font-semibold"
                    value={parcial ? valorDigitado : restanteAtual.toFixed(2).replace(".", ",")}
                    disabled={!parcial || envio.busy}
                    placeholder="0,00"
                    onChange={(e) => setValorDigitado(e.target.value)}
                    aria-invalid={parcial && (excede || (valorDigitado.trim() !== "" && valorInvalido))}
                  />
                  {parcial && excede ? (
                    <p className="text-xs text-destructive">Maior que o saldo pendente ({fmt(restanteAtual)}).</p>
                  ) : null}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="receber-conta-forma" className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Forma de recebimento
                  </Label>
                  <Select value={forma} onValueChange={setForma} disabled={envio.busy}>
                    <SelectTrigger id="receber-conta-forma" className="h-10 w-full rounded-lg">
                      <SelectValue placeholder="Selecione" />
                    </SelectTrigger>
                    <SelectContent>
                      {FORMAS_RECEBIMENTO_HUB.map((f) => (
                        <SelectItem key={f.id} value={f.id}>{f.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="receber-conta-obs" className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Observação (gravada no histórico do título)
                  </Label>
                  <Textarea
                    id="receber-conta-obs"
                    rows={2}
                    maxLength={500}
                    className="rounded-lg"
                    placeholder="Ex.: pago no balcão"
                    value={observacao}
                    onChange={(e) => setObservacao(e.target.value)}
                    disabled={envio.busy}
                  />
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-primary/20">
                <div className="space-y-1.5 bg-primary/5 px-5 py-4 text-sm">
                  <div className="flex items-baseline justify-between">
                    <span className="text-muted-foreground">Recebendo agora</span>
                    <span className="text-lg font-semibold tracking-tight tabular-nums text-success">{fmt(valorAgora)}</span>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-muted-foreground">Saldo restante</span>
                    <span className="font-semibold tabular-nums">{fmt(saldoFinal)}</span>
                  </div>
                  <div className="flex items-baseline justify-between border-t border-primary/15 pt-1.5 text-xs">
                    <span className="text-muted-foreground">Status final</span>
                    <span className="font-medium">{saldoFinal <= 0.009 ? "Pago" : "Parcial"}</span>
                  </div>
                </div>
              </div>

              {envio.aviso ? (
                <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {envio.aviso}
                </p>
              ) : null}
            </>
          )}
        </div>

        {envio.resultado ? null : (
          <DialogFooter className="border-t border-border bg-muted/30 px-8 py-4">
            <Button variant="outline" className="rounded-lg px-6" onClick={() => fechar(false)} disabled={envio.busy}>
              Cancelar
            </Button>
            <Button className="rounded-lg px-6" onClick={() => void confirmar()} disabled={!podeConfirmar}>
              {envio.busy ? "Registrando…" : "Confirmar recebimento"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EstornoModal({
  open,
  onOpenChange,
  conta,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conta: ContaReceber | null;
  onConfirm: (motivo: string) => void;
}) {
  const [motivo, setMotivo] = useState("Erro de lançamento");
  const [observacao, setObservacao] = useState("");
  useEffect(() => {
    if (open) { setMotivo("Erro de lançamento"); setObservacao(""); }
  }, [open]);
  if (!conta) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Estornar recebimento</DialogTitle>
          <DialogDescription>{conta.cliente} — {conta.id}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>O último recebimento desta conta será desfeito por inteiro. Já recebido até agora: {fmt(conta.recebido)}.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="estorno-receber-motivo">Motivo</Label>
            <Select value={motivo} onValueChange={setMotivo}>
              <SelectTrigger id="estorno-receber-motivo" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Erro de lançamento">Erro de lançamento</SelectItem>
                <SelectItem value="Devolução ao cliente">Devolução ao cliente</SelectItem>
                <SelectItem value="Pagamento duplicado">Pagamento duplicado</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="estorno-receber-obs">Observação</Label>
            <Textarea id="estorno-receber-obs" rows={2} maxLength={500} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="destructive" onClick={() => onConfirm([motivo, observacao.trim()].filter(Boolean).join(" — "))}>Confirmar estorno</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type HistoricoEvento = {
  at?: string;
  tipo?: string;
  userLabel?: string;
  valor?: number;
  observacao?: string;
  motivo?: string;
  formaPagamento?: string;
  [k: string]: unknown;
};

function fmtEvtLabel(tipo?: string): string {
  const map: Record<string, string> = {
    liquidacao: "Liquidação total",
    pagamento: "Pagamento",
    cancelamento: "Cancelamento",
    estorno_titulo: "Estorno do título",
    estorno_pagamento: "Estorno de pagamento",
  };
  return map[tipo ?? ""] ?? (tipo ? tipo.replace(/_/g, " ") : "Evento");
}

function fmtEvtDate(at?: string): string {
  if (!at) return "—";
  try {
    return new Date(at).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return at;
  }
}

function HistoricoModal({
  open,
  onOpenChange,
  conta,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conta: ContaReceber | null;
}) {
  const { getActiveStoreId } = useFinanceiroReal();
  const [eventos, setEventos] = useState<HistoricoEvento[]>([]);
  const [loadingHist, setLoadingHist] = useState(false);

  useEffect(() => {
    if (!open || !conta) return;
    const sid = getActiveStoreId();
    if (!sid) {
      setEventos([]);
      setLoadingHist(false);
      return;
    }
    setLoadingHist(true);
    void fetch(`/api/financeiro/receber?localKey=${encodeURIComponent(conta.id)}`, {
      headers: { [ASSISTEC_LOJA_HEADER]: sid },
    })
      .then((r) => r.json())
      .then((j: Record<string, unknown>) => {
        const hist = Array.isArray((j.titulo as { historico?: unknown })?.historico)
          ? (j.titulo as { historico: HistoricoEvento[] }).historico
          : [];
        setEventos(hist.length > 0 ? hist : [{ tipo: "criacao", at: undefined, userLabel: "Sistema", observacao: `Conta registrada — valor ${fmt(conta.valor)}` }]);
      })
      .catch(() => setEventos([{ tipo: "criacao", at: undefined, userLabel: "Sistema", observacao: `Conta registrada — valor ${fmt(conta.valor)}` }]))
      .finally(() => setLoadingHist(false));
  }, [open, conta, getActiveStoreId]);

  if (!conta) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Histórico — {conta.id}</DialogTitle>
          <DialogDescription>{conta.cliente}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {loadingHist ? (
            <p className="text-sm text-muted-foreground">Carregando histórico...</p>
          ) : (
            eventos.map((e, i) => (
              <div key={i} className="flex gap-3 rounded-lg border border-border bg-muted/30 p-3">
                <div className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" />
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">{fmtEvtLabel(e.tipo)}</p>
                    <span className="text-xs text-muted-foreground">{fmtEvtDate(e.at)}</span>
                  </div>
                  {e.userLabel ? <p className="text-xs text-muted-foreground">por {e.userLabel}</p> : null}
                  {(e.valor != null || e.observacao || e.motivo || e.formaPagamento) && (
                    <p className="mt-1 text-sm">{e.valor != null ? fmt(e.valor) : ""}{e.formaPagamento ? ` · ${e.formaPagamento}` : ""}{e.observacao ? ` — ${e.observacao}` : ""}{e.motivo ? ` — ${e.motivo}` : ""}</p>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RenegociarModal({
  open,
  onOpenChange,
  conta,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conta: ContaReceber | null;
}) {
  if (!conta) return null;
  const saldo = conta.valor - conta.recebido;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Renegociação</DialogTitle>
          <DialogDescription>
            Saldo em aberto: {fmt(saldo)}. O fluxo de renegociação (novo valor, parcelas, juros) ainda não está disponível no servidor.
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
          Em preparação: quando liberado, as alterações passarão por confirmação e auditoria como as demais operações financeiras.
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Fechar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ===================== Pagar / Estorno / Histórico (contas a pagar) ===================== */

/** Sem descrição própria, a conta repete o nome do fornecedor: mostra uma vez só. */
const identificacaoPagar = (c: ContaPagar) => [...new Set([c.fornecedor, c.descricao].filter(Boolean))].join(" — ");

const MEIOS_PAGAR: MeioPagamentoGasto[] = ["pix", "dinheiro", "debito", "transferencia", "boleto"];

function PagarContaModal({
  open,
  onOpenChange,
  conta,
  ...resto
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conta: ContaPagar | null;
  /** Contas de onde o dinheiro pode sair; `null` quando esta loja só registra o valor. */
  contas: CarteiraPublica[] | null;
  enviando: boolean;
  onConfirm: (valor: number, total: boolean, origem?: OrigemPagamento) => void;
}) {
  if (!conta) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Registrar pagamento</DialogTitle>
          <DialogDescription>{identificacaoPagar(conta)}</DialogDescription>
        </DialogHeader>
        {/* O conteúdo desmonta ao fechar: cada abertura começa limpa. */}
        <PagarContaFormulario key={conta.id} conta={conta} onCancelar={() => onOpenChange(false)} {...resto} />
      </DialogContent>
    </Dialog>
  );
}

function PagarContaFormulario({
  conta,
  contas,
  enviando,
  onCancelar,
  onConfirm,
}: {
  conta: ContaPagar;
  contas: CarteiraPublica[] | null;
  enviando: boolean;
  onCancelar: () => void;
  onConfirm: (valor: number, total: boolean, origem?: OrigemPagamento) => void;
}) {
  const restante = Math.round((conta.valor - conta.pago) * 100) / 100;
  const hoje = hojeSaoPaulo();
  const [valor, setValor] = useState(restante);
  const [parcial, setParcial] = useState(false);
  const [contaEscolhida, setContaEscolhida] = useState<string | null>(null);
  const [meioEscolhido, setMeioEscolhido] = useState<MeioPagamentoGasto | null>(null);
  const [dia, setDia] = useState(hoje);

  const opcoes = contas ?? [];
  // Sugere o que foi escolhido no cadastro; com uma conta só, não há o que perguntar.
  const contaId = contaEscolhida ?? opcoes.find((c) => c.id === conta.carteiraId)?.id ?? (opcoes.length === 1 ? opcoes[0].id : "");
  const meio = meioEscolhido ?? meioDoRotulo(conta.formaPagamento) ?? null;
  const pagando = parcial ? valor : restante;
  const saldoConta = opcoes.find((c) => c.id === contaId)?.saldoAtual;
  const valorOk = pagando > 0 && pagando <= restante;
  const origemOk = !contas || (!!contaId && !!meio && !!dia && dia <= hoje);

  const escolherConta = (id: string) => {
    setContaEscolhida(id);
    if (meio) setMeioEscolhido(meioParaConta(opcoes, id, meio));
    else if (contaEmEspecie(opcoes, id)) setMeioEscolhido("dinheiro");
  };
  const escolherMeio = (m: MeioPagamentoGasto) => {
    setMeioEscolhido(m);
    setContaEscolhida(contaParaMeio(opcoes, contaId, m));
  };
  const confirmar = () => {
    if (!valorOk || !origemOk || enviando) return;
    onConfirm(pagando, !parcial, contas && meio ? { carteiraId: contaId, formaPagamento: meio, dataPagamento: dia } : undefined);
  };

  return (
    <>
      <div className="rounded-lg border border-border bg-muted/40 p-3">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="min-w-0">
            <p className="text-[10px] uppercase text-muted-foreground">Total</p>
            <p className="text-sm font-semibold tabular-nums">{fmt(conta.valor)}</p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase text-muted-foreground">Pago</p>
            <p className="text-sm font-semibold tabular-nums text-success">{fmt(conta.pago)}</p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase text-muted-foreground">Falta pagar</p>
            <p className="text-sm font-semibold tabular-nums text-destructive">{fmt(restante)}</p>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:col-span-2">
          <div className="min-w-0">
            <p className="text-sm font-medium">Pagar só uma parte</p>
            <p className="text-xs text-muted-foreground">Desligado, paga tudo o que falta</p>
          </div>
          <Switch aria-label="Pagar só uma parte" checked={parcial} onCheckedChange={setParcial} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="pagar-valor">Valor pago</Label>
          <Input id="pagar-valor" type="number" step="0.01" min="0.01" max={restante} value={parcial ? valor : restante} disabled={!parcial} onChange={(e) => setValor(Number(e.target.value))} />
          {!valorOk ? <p className="text-xs text-destructive">Informe um valor entre R$ 0,01 e {fmt(restante)}.</p> : null}
        </div>
        {contas ? (
          <>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="pagar-dia">Quando foi pago</Label>
              <Input id="pagar-dia" type="date" max={hoje} value={dia} onChange={(e) => setDia(e.target.value)} />
              {dia > hoje ? <p className="text-xs text-destructive">O dia não pode ser depois de hoje.</p> : null}
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="pagar-meio">Como foi pago</Label>
              <Select value={meio ?? ""} onValueChange={(v) => escolherMeio(v as MeioPagamentoGasto)}>
                <SelectTrigger id="pagar-meio" className="w-full"><SelectValue placeholder="Escolha" /></SelectTrigger>
                <SelectContent>
                  {MEIOS_PAGAR.map((m) => <SelectItem key={m} value={m}>{rotuloMeioPagamento(m)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="pagar-conta">De qual conta saiu</Label>
              <Select value={contaId} onValueChange={escolherConta} disabled={opcoes.length === 0}>
                <SelectTrigger id="pagar-conta" className="w-full"><SelectValue placeholder="Escolha" /></SelectTrigger>
                <SelectContent>
                  {opcoes.map((c) => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}
                </SelectContent>
              </Select>
              {saldoConta != null ? (
                <p className={`text-xs ${saldoConta < pagando ? "text-destructive" : "text-muted-foreground"}`}>
                  Saldo: {fmt(saldoConta)}{saldoConta < pagando ? " — não cobre este pagamento" : ""}
                </p>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
      {!contas ? (
        <p className="text-xs text-muted-foreground">Fica registrado o valor e se a conta foi paga inteira ou em parte.</p>
      ) : opcoes.length === 0 ? (
        <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
          Nenhuma conta cadastrada. Cadastre em Carteiras de onde o dinheiro sai (banco ou dinheiro) para registrar o pagamento.
        </p>
      ) : null}
      <DialogFooter>
        <Button variant="outline" onClick={onCancelar} disabled={enviando}>Cancelar</Button>
        <Button onClick={confirmar} disabled={!valorOk || !origemOk || enviando}>{enviando ? "Registrando…" : "Confirmar pagamento"}</Button>
      </DialogFooter>
    </>
  );
}

const TEXTOS_MOTIVO_PAGAR = {
  estorno: {
    titulo: "Estornar pagamento",
    aviso: "O último pagamento desta conta será desfeito por inteiro: o dinheiro volta para a conta de onde saiu e o valor fica em aberto de novo.",
    confirmar: "Confirmar estorno",
  },
  excluir: {
    titulo: "Excluir conta",
    aviso: "A conta sai das contas em aberto e não entra mais nos totais. Ela fica guardada em Cancelados, com o motivo.",
    confirmar: "Excluir conta",
  },
} as const;

/** Estornar e excluir pedem a mesma coisa: conferir a conta e dizer o porquê, que fica no histórico. */
function MotivoPagarModal({
  open,
  onOpenChange,
  conta,
  acao,
  enviando,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conta: ContaPagar | null;
  acao: keyof typeof TEXTOS_MOTIVO_PAGAR;
  enviando: boolean;
  onConfirm: (motivo: string) => void;
}) {
  const [motivo, setMotivo] = useState("");
  useEffect(() => {
    if (open) setMotivo("");
  }, [open]);
  if (!conta) return null;
  const texto = TEXTOS_MOTIVO_PAGAR[acao];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{texto.titulo}</DialogTitle>
          <DialogDescription>{identificacaoPagar(conta)} — {fmt(conta.valor)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="min-w-0">{texto.aviso}{acao === "estorno" ? ` Já pago até agora: ${fmt(conta.pago)}.` : ""}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pagar-motivo">Motivo (opcional)</Label>
            <Textarea id="pagar-motivo" rows={3} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="destructive" disabled={enviando} onClick={() => onConfirm(motivo.trim())}>{texto.confirmar}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoricoPagarModal({
  open,
  onOpenChange,
  conta,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conta: ContaPagar | null;
}) {
  const { getActiveStoreId } = useFinanceiroReal();
  const [eventos, setEventos] = useState<HistoricoEvento[]>([]);
  const [loadingHist, setLoadingHist] = useState(false);

  useEffect(() => {
    if (!open || !conta) return;
    const sid = getActiveStoreId();
    if (!sid) {
      setEventos([]);
      setLoadingHist(false);
      return;
    }
    setLoadingHist(true);
    void fetch(`/api/financeiro/pagar?localKey=${encodeURIComponent(conta.id)}`, {
      headers: { [ASSISTEC_LOJA_HEADER]: sid },
    })
      .then((r) => r.json())
      .then((j: Record<string, unknown>) => {
        const hist = Array.isArray((j.titulo as { historico?: unknown })?.historico)
          ? (j.titulo as { historico: HistoricoEvento[] }).historico
          : [];
        setEventos(hist.length > 0 ? hist : [{ tipo: "criacao", at: undefined, userLabel: "Sistema", observacao: `Conta registrada — valor ${fmt(conta.valor)}` }]);
      })
      .catch(() => setEventos([{ tipo: "criacao", at: undefined, userLabel: "Sistema", observacao: `Conta registrada — valor ${fmt(conta.valor)}` }]))
      .finally(() => setLoadingHist(false));
  }, [open, conta, getActiveStoreId]);

  if (!conta) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Histórico — {conta.id}</DialogTitle>
          <DialogDescription>{conta.fornecedor}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {loadingHist ? (
            <p className="text-sm text-muted-foreground">Carregando histórico...</p>
          ) : (
            eventos.map((e, i) => (
              <div key={i} className="flex gap-3 rounded-lg border border-border bg-muted/30 p-3">
                <div className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" />
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">{fmtEvtLabel(e.tipo)}</p>
                    <span className="text-xs text-muted-foreground">{fmtEvtDate(e.at)}</span>
                  </div>
                  {e.userLabel ? <p className="text-xs text-muted-foreground">por {e.userLabel}</p> : null}
                  {(e.valor != null || e.observacao || e.motivo || e.formaPagamento) && (
                    <p className="mt-1 text-sm">{e.valor != null ? fmt(e.valor) : ""}{e.formaPagamento ? ` · ${e.formaPagamento}` : ""}{e.observacao ? ` — ${e.observacao}` : ""}{e.motivo ? ` — ${e.motivo}` : ""}</p>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ===================== Carteiras: Movimentação / Transferência ===================== */

type CarteiraItem = CarteiraRef;

function MovimentacaoModal({
  open,
  onOpenChange,
  tipo,
  carteiraId,
  carteiras: lista,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  tipo: "entrada" | "saida";
  carteiraId: string;
  carteiras: CarteiraItem[];
  onConfirm: (payload: RegistrarMovimentacaoCarteiraInput) => void | Promise<void>;
}) {
  const [valor, setValor] = useState(0);
  const [carteira, setCarteira] = useState(carteiraId);
  const [descricao, setDescricao] = useState("");
  const [observacao, setObservacao] = useState("");
  const [data, setData] = useState(() => new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setCarteira(carteiraId);
      setValor(0);
      setDescricao("");
      setObservacao("");
      setData(new Date().toISOString().slice(0, 10));
    }
  }, [open, carteiraId]);

  const submit = async () => {
    if (!carteira || busy) return;
    if (!descricao.trim()) {
      toast.error("Informe a descrição");
      return;
    }
    if (!(valor > 0)) {
      toast.error("Informe um valor maior que zero");
      return;
    }
    setBusy(true);
    try {
      const payload: RegistrarMovimentacaoCarteiraInput = {
        tipo,
        valor,
        descricao: descricao.trim(),
        carteiraId: carteira,
        data: data || undefined,
        observacao: observacao.trim() || undefined,
      };
      await onConfirm(payload);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{tipo === "entrada" ? "Nova entrada" : "Nova saída"}</DialogTitle>
          <DialogDescription>
            {tipo === "entrada" ? "Crédito na carteira (persistido)" : "Débito na carteira (persistido)"}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>{tipo === "entrada" ? "Carteira destino" : "Carteira origem"}</Label>
            <Select value={carteira} onValueChange={setCarteira}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {lista.map((c) => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Valor (R$)</Label>
            <Input type="number" step="0.01" value={valor || ""} onChange={(e) => setValor(Number(e.target.value))} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Descrição *</Label>
            <Input value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Suprimento de caixa" />
          </div>
          <div className="space-y-1.5">
            <Label>Data do lançamento</Label>
            <Input type="date" value={data} onChange={(e) => setData(e.target.value)} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Observação (opcional)</Label>
            <Textarea rows={2} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-2 rounded-md border border-border bg-muted/30 p-2">
            Categoria, forma de pagamento e anexo: em breve. O lançamento acima grava em movimentações financeiras e atualiza o saldo da carteira.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? "Salvando…" : "Confirmar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TransferenciaModal({
  open,
  onOpenChange,
  carteiras: lista,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  carteiras: CarteiraItem[];
  onConfirm: (origem: string, destino: string, valor: number) => void;
}) {
  const [origem, setOrigem] = useState(lista[0]?.id ?? "");
  const [destino, setDestino] = useState(lista[1]?.id ?? "");
  const [valor, setValor] = useState(0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Transferência entre carteiras</DialogTitle>
          <DialogDescription>Movimentação interna sem afetar resultado</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Carteira origem</Label>
            <Select value={origem} onValueChange={setOrigem}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {lista.map((c) => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Carteira destino</Label>
            <Select value={destino} onValueChange={setDestino}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {lista.map((c) => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Valor</Label>
            <Input type="number" step="0.01" value={valor} onChange={(e) => setValor(Number(e.target.value))} />
          </div>
          <div className="space-y-1.5">
            <Label>Taxa (R$)</Label>
            <Input type="number" step="0.01" defaultValue={0} />
          </div>
          <div className="space-y-1.5">
            <Label>Data</Label>
            <Input type="date" defaultValue={new Date().toISOString().slice(0, 10)} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Observação</Label>
            <Textarea rows={2} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button
            disabled={origem === destino || valor <= 0}
            onClick={() => onConfirm(origem, destino, valor)}
          >
            Confirmar transferência
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
