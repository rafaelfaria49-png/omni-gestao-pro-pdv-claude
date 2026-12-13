"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Unlock,
  Lock,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Calendar,
  User,
  TrendingDown,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  Printer,
  RotateCcw,
  Search,
  Filter,
  Monitor,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { useLojaAtiva } from "@/lib/loja-ativa"
import {
  blocoRecebimentosDasOperacoes,
  htmlBlocoFechamento,
  htmlBlocosFechamento,
  montarBlocosFechamento,
  dinheiroEsperadoGravado as dinheiroEsperadoDoFechamento,
  normalizarResumoFechamento,
  ORIGEM_VENDA_LABEL,
  type LinhaBloco,
} from "@/lib/caixa/fechamento-blocos"
import { aggregateRecebimentosSessao, classificarRecebimentoCaixa } from "@/lib/caixa/recebimentos-sessao"
import type { RegularizacaoSessaoItem } from "@/lib/pdv/trocas/troca-caixa"
import { AjustesRetroativosSessaoView, type AjustesRetroativosSessao } from "@/components/dashboard/vendas/comercial/ajustes-retroativos-sessao"
import { periodoCaixaParaConsulta } from "@/lib/caixa/historico-periodo"

const CAIXA_HISTORICO_PAGE_SIZE = 50

/** Soma das vendas por forma no ledger legado (sessões sem resumoFechamento premium). */
const LEDGER_VENDAS_KEYS = [
  "vendasDinheiro",
  "vendasPix",
  "vendasCartaoDebito",
  "vendasCartaoCredito",
  "vendasCarne",
  "vendasCreditoVale",
] as const

function vendasDoLedger(ledger: Record<string, number> | null): number {
  if (!ledger) return 0
  return LEDGER_VENDAS_KEYS.reduce((acc, k) => acc + (Number(ledger[k]) || 0), 0)
}

const fmt = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v)

const fmtDt = (d: string) =>
  new Date(d).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })

interface CaixaOperacao {
  id: string
  tipo: string
  valor: number
  motivo: string
  operador: string
  at: string
  /** Origem/forma gravadas pelo fluxo — separam contas × O.S. e formas no relatório. */
  payload?: unknown
}

interface DevolucaoResumo {
  id: string
  localId: string
  tipo: string
  valorTotal: number
  creditoEmitido: number
  clienteNome: string
  operador: string
  at: string
  _count: { itens: number }
}

interface SessaoDetalhe {
  id: string
  storeId: string
  operador: string
  saldoInicial: number
  saldoFinal: number | null
  saldoContado: number | null
  observacao: string
  status: "ABERTA" | "FECHADA"
  abertaEm: string
  fechadaEm: string | null
  terminalId: string | null
  payload: Record<string, unknown> | null
  operacoes: CaixaOperacao[]
  devolucoes: DevolucaoResumo[]
}

interface SessaoItem {
  id: string
  operador: string
  saldoInicial: number
  saldoFinal: number | null
  saldoContado: number | null
  status: "ABERTA" | "FECHADA"
  abertaEm: string
  fechadaEm: string | null
  terminalId: string | null
  _count: { operacoes: number }
}

interface TerminalInfo {
  id: string
  code: string
  name: string
}

type StatusFilter = "todos" | "ABERTA" | "FECHADA"

export function CaixaHistoricoClient() {
  const { lojaAtivaId } = useLojaAtiva()

  const [sessoes, setSessoes] = useState<SessaoItem[]>([])
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [detalhe, setDetalhe] = useState<SessaoDetalhe | null>(null)
  const [detalheRegularizacoes, setDetalheRegularizacoes] = useState<{ itens: RegularizacaoSessaoItem[]; dinheiroLiquido: number } | null>(null)
  const [detalheAjustesRetroativos, setDetalheAjustesRetroativos] = useState<AjustesRetroativosSessao | null>(null)
  const [detalheTerminal, setDetalheTerminal] = useState<TerminalInfo | null>(null)
  const [detalheTotaisTerminal, setDetalheTotaisTerminal] = useState<{
    total: number | null
    count: number | null
  } | null>(null)
  const [loadingDetalhe, setLoadingDetalhe] = useState(false)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("todos")
  const [terminalFilter, setTerminalFilter] = useState<string>("todos") // "todos" | "sem" | id
  const [search, setSearch] = useState("")
  // Período + paginação no servidor (RELATORIOS-FASE-A-001 · A5): antes só as 50 mais recentes.
  const [deData, setDeData] = useState("")
  const [ateData, setAteData] = useState("")
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const periodo = useMemo(() => periodoCaixaParaConsulta(deData, ateData), [deData, ateData])
  const [terminais, setTerminais] = useState<TerminalInfo[]>([])
  const terminalMap = useMemo(
    () => new Map(terminais.map((t) => [t.id, t] as const)),
    [terminais],
  )

  // Carrega a lista de terminais da loja (gracioso se a tabela não existir).
  useEffect(() => {
    if (!lojaAtivaId) return
    let cancelled = false
    void (async () => {
      try {
        // Reaproveita o histórico de vendas para listar terminais (mesmo endpoint).
        const res = await fetch(
          `/api/vendas/historico?storeId=${encodeURIComponent(lojaAtivaId)}&take=1`,
          { headers: { "x-assistec-loja-id": lojaAtivaId }, cache: "no-store" },
        )
        if (!cancelled && res.ok) {
          const data = (await res.json()) as { terminais?: TerminalInfo[] }
          setTerminais(data.terminais ?? [])
        }
      } catch {
        /* ignore */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [lojaAtivaId])

  // Troca de loja volta para a 1ª página (efeito: pode sair uma consulta com a página antiga,
  // descartada pelo guard abaixo). Os filtros zeram a página no próprio evento.
  useEffect(() => {
    setPage(0)
  }, [lojaAtivaId])
  const comPaginaZerada = <T,>(set: (v: T) => void) => (v: T) => {
    setPage(0)
    set(v)
  }
  // Só a resposta da consulta mais recente atualiza a tela (rede fora de ordem não sobrescreve).
  const ultimaConsulta = useRef(0)

  const fetchSessoes = useCallback(async () => {
    if (!lojaAtivaId) return
    const consulta = ++ultimaConsulta.current
    if (!periodo.ok) {
      // Período inválido: nada da consulta anterior fica na tela nem chega depois.
      setSessoes([])
      setTotal(0)
      setFetchError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setFetchError(null)
    try {
      const params = new URLSearchParams({ take: String(CAIXA_HISTORICO_PAGE_SIZE), skip: String(page * CAIXA_HISTORICO_PAGE_SIZE) })
      if (statusFilter !== "todos") params.set("status", statusFilter)
      if (terminalFilter !== "todos") params.set("terminalId", terminalFilter)
      if (periodo.from) params.set("from", periodo.from)
      if (periodo.to) params.set("to", periodo.to)
      const res = await fetch(`/api/ops/caixa/sessoes?${params}`, {
        credentials: "include",
        cache: "no-store",
        headers: { "x-assistec-loja-id": lojaAtivaId },
      })
      if (consulta !== ultimaConsulta.current) return
      if (res.ok) {
        const data = (await res.json()) as { sessoes: SessaoItem[]; total?: number }
        if (consulta !== ultimaConsulta.current) return
        const novoTotal = typeof data.total === "number" ? data.total : (data.sessoes ?? []).length
        setSessoes(data.sessoes ?? [])
        setTotal(novoTotal)
        // Total encolheu (sessões removidas/filtro): volta para a última página que existe.
        const ultimaPagina = Math.max(0, Math.ceil(novoTotal / CAIXA_HISTORICO_PAGE_SIZE) - 1)
        if (page > ultimaPagina) setPage(ultimaPagina)
      } else {
        const errData = await res.json().catch(() => null) as { error?: string } | null
        const msg = errData?.error ?? `HTTP ${res.status}`
        console.error("[caixa/historico] sessoes:", res.status, msg)
        setFetchError(msg)
      }
    } catch (e) {
      if (consulta !== ultimaConsulta.current) return
      const msg = e instanceof Error ? e.message : "Falha de rede"
      console.error("[caixa/historico] sessoes:", msg)
      setFetchError(msg)
    } finally {
      if (consulta === ultimaConsulta.current) setLoading(false)
    }
  }, [lojaAtivaId, statusFilter, terminalFilter, periodo, page])

  useEffect(() => {
    fetchSessoes()
  }, [fetchSessoes])

  const totalPages = Math.max(1, Math.ceil(total / CAIXA_HISTORICO_PAGE_SIZE))
  const filtroAtivo = statusFilter !== "todos" || terminalFilter !== "todos" || deData !== "" || ateData !== "" || search !== ""

  const loadDetalhe = useCallback(
    async (sessaoId: string) => {
      if (!lojaAtivaId) return
      if (expandedId === sessaoId) {
        setExpandedId(null)
        setDetalhe(null)
        setDetalheTerminal(null)
        setDetalheTotaisTerminal(null)
        return
      }
      setExpandedId(sessaoId)
      setLoadingDetalhe(true)
      try {
        const res = await fetch(
          `/api/ops/caixa/sessao-detalhe?sessaoId=${sessaoId}`,
          { headers: { "x-assistec-loja-id": lojaAtivaId } }
        )
        if (res.ok) {
          const data = (await res.json()) as {
            sessao: SessaoDetalhe
            terminal?: TerminalInfo | null
            totais?: { totalVendasTerminal?: number | null; totalVendasCountTerminal?: number | null }
            regularizacoes?: { itens: RegularizacaoSessaoItem[]; dinheiroLiquido: number }
            ajustesRetroativos?: AjustesRetroativosSessao
          }
          setDetalhe(data.sessao ?? null)
          setDetalheRegularizacoes(data.regularizacoes ?? null)
          setDetalheAjustesRetroativos(data.ajustesRetroativos ?? null)
          setDetalheTerminal(data.terminal ?? null)
          setDetalheTotaisTerminal(
            data.totais
              ? {
                  total: data.totais.totalVendasTerminal ?? null,
                  count: data.totais.totalVendasCountTerminal ?? null,
                }
              : null,
          )
        }
      } finally {
        setLoadingDetalhe(false)
      }
    },
    [expandedId, lojaAtivaId]
  )

  const filtradas = sessoes.filter((s) => {
    if (!search) return true
    const q = search.toLowerCase()
    return s.operador.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)
  })

  const handleImprimir = (s: SessaoDetalhe) => {
    const payload = s.payload as Record<string, unknown> | null
    const sangrias = s.operacoes.filter((o) => o.tipo === "sangria").reduce((a, o) => a + o.valor, 0)
    const suprimentos = s.operacoes.filter((o) => o.tipo === "suprimento").reduce((a, o) => a + o.valor, 0)
    const totalDev = s.devolucoes.reduce((a, d) => a + d.valorTotal, 0)

    // Sessão fechada com resumo (premium): os quatro blocos do fechamento — Vendas ×
    // Recebido por origem × Recebido por forma × Gaveta (GOAL 003A). Snapshot antigo
    // recalcula contas × O.S. pelas operações da sessão. Sem resumo (sessão legada):
    // ledger de vendas + recebimentos lidos das operações.
    const resumo = normalizarResumoFechamento(payload?.resumoFechamento)
    const ledger = payload?.ledger as Record<string, number> | null

    let secaoVendas = ""
    if (resumo) {
      secaoVendas = htmlBlocosFechamento(montarBlocosFechamento(resumo, { operacoes: s.operacoes }))
    } else {
      const ledgerHtml = ledger
        ? `<hr><strong>VENDAS DA SESSÃO (REGISTRO ANTIGO)</strong>
      <p>Dinheiro: ${fmt(ledger.vendasDinheiro ?? 0)}</p>
      <p>Pix: ${fmt(ledger.vendasPix ?? 0)}</p>
      <p>Débito: ${fmt(ledger.vendasCartaoDebito ?? 0)}</p>
      <p>Crédito: ${fmt(ledger.vendasCartaoCredito ?? 0)}</p>
      <p>Carnê: ${fmt(ledger.vendasCarne ?? 0)}</p>`
        : ""
      secaoVendas = `${ledgerHtml}${htmlBlocoFechamento(blocoRecebimentosDasOperacoes(s.operacoes))}`
    }

    const html = `<html><head><title>Fechamento de Caixa</title>
    <style>body{font-family:monospace;font-size:12px;margin:16px}</style>
    </head><body>
    <h2>RELATÓRIO DE SESSÃO DE CAIXA</h2>
    <p>Operador: ${s.operador || "—"}</p>
    <p>Terminal: ${s.terminalId ? terminalMap.get(s.terminalId)?.name || terminalMap.get(s.terminalId)?.code || s.terminalId : "Sem terminal"}</p>
    <p>Abertura: ${fmtDt(s.abertaEm)}</p>
    <p>Fechamento: ${s.fechadaEm ? fmtDt(s.fechadaEm) : "Em aberto"}</p>
    <p>Status: ${s.status}</p>
    ${secaoVendas}
    <hr><strong>SESSÃO</strong>
    ${resumo ? "" : `<p>Saldo inicial: ${fmt(s.saldoInicial)}</p>
    <p>Sangrias: ${fmt(sangrias)}</p>
    <p>Suprimentos: ${fmt(suprimentos)}</p>`}
    <p>Saldo final registrado (todas as formas): ${fmt(s.saldoFinal ?? 0)}</p>
    ${s.saldoContado != null ? `<p>Dinheiro contado na gaveta: ${fmt(s.saldoContado)}</p>` : ""}
    <p>Devoluções (informativo): ${fmt(totalDev)}</p>
    <hr style="border-top:2px solid #000">
    <div style="height:14mm" aria-hidden="true"></div>
    </body></html>`
    const w = window.open("", "_blank", "width=500,height=600")
    if (w) { w.document.write(html); w.document.close(); w.print() }
  }

  return (
    <div className="space-y-6 p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Histórico de Caixa</h1>
          <p className="text-sm text-muted-foreground">
            Sessões de abertura e fechamento do PDV
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchSessoes} disabled={loading} className="gap-2">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </Button>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Buscar por operador ou ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 pl-9 bg-secondary border-border"
          />
        </div>
        <Select value={statusFilter} onValueChange={(v) => comPaginaZerada(setStatusFilter)(v as StatusFilter)}>
          <SelectTrigger className="h-9 w-[140px] border-border bg-secondary">
            <Filter className="mr-2 h-4 w-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos</SelectItem>
            <SelectItem value="ABERTA">Abertos</SelectItem>
            <SelectItem value="FECHADA">Fechados</SelectItem>
          </SelectContent>
        </Select>
        <Select value={terminalFilter} onValueChange={comPaginaZerada(setTerminalFilter)}>
          <SelectTrigger className="h-9 w-[180px] border-border bg-secondary">
            <Monitor className="mr-2 h-4 w-4 text-muted-foreground" />
            <SelectValue placeholder="Terminal" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os terminais</SelectItem>
            {terminais.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name || t.code}
              </SelectItem>
            ))}
            <SelectItem value="sem">Sem terminal</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor="caixa-historico-de" className="text-xs text-muted-foreground">De</label>
          <Input
            id="caixa-historico-de"
            type="date"
            value={deData}
            max={ateData || undefined}
            onChange={(e) => comPaginaZerada(setDeData)(e.target.value)}
            className="h-9 w-[150px] bg-secondary border-border"
          />
          <label htmlFor="caixa-historico-ate" className="text-xs text-muted-foreground">Até</label>
          <Input
            id="caixa-historico-ate"
            type="date"
            value={ateData}
            min={deData || undefined}
            onChange={(e) => comPaginaZerada(setAteData)(e.target.value)}
            className="h-9 w-[150px] bg-secondary border-border"
          />
          {(deData || ateData) && (
            <Button variant="ghost" size="sm" className="h-9" onClick={() => { setPage(0); setDeData(""); setAteData("") }}>
              Limpar período
            </Button>
          )}
        </div>
      </div>
      {!periodo.ok && (
        <p role="alert" className="text-sm text-destructive">
          {periodo.motivo === "inicio-depois-do-fim"
            ? "A data inicial é posterior à data final."
            : "Data inválida no período."}
        </p>
      )}

      {/* Lista de sessões */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : fetchError ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-destructive/40 bg-destructive/5 py-16 text-center">
          <AlertTriangle className="mb-3 h-8 w-8 text-destructive/60" />
          <p className="font-medium text-foreground">Erro ao carregar sessões</p>
          <p className="mt-1 text-sm text-muted-foreground">{fetchError}</p>
          <Button variant="outline" size="sm" className="mt-4 gap-2" onClick={fetchSessoes}>
            <RefreshCw className="h-4 w-4" />
            Tentar novamente
          </Button>
        </div>
      ) : filtradas.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/30 py-16 text-center">
          <Lock className="mb-3 h-8 w-8 text-muted-foreground/50" />
          <p className="font-medium text-foreground">Nenhuma sessão encontrada</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {filtroAtivo
              ? "Nenhuma sessão corresponde aos filtros e ao período escolhidos."
              : "As sessões de caixa aparecerão aqui após a primeira abertura."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtradas.map((s) => (
            <div key={s.id} className="overflow-hidden rounded-xl border border-border bg-card">
              {/* Row header */}
              <button
                onClick={() => loadDetalhe(s.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-secondary/50 transition-colors"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-background">
                  {s.status === "ABERTA" ? (
                    <Unlock className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Lock className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1">
                  <div className="flex items-center gap-2">
                    <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-sm font-medium">{fmtDt(s.abertaEm)}</span>
                  </div>
                  {s.operador && (
                    <div className="flex items-center gap-1.5">
                      <User className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-sm text-muted-foreground">{s.operador}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <Monitor className="h-3.5 w-3.5 text-muted-foreground" />
                    {s.terminalId ? (
                      <span className="text-sm text-muted-foreground">
                        {terminalMap.get(s.terminalId)?.code || "PDV"}
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground/70">Sem terminal</span>
                    )}
                  </div>
                  <span className="text-sm">
                    <span className="text-muted-foreground">Abertura: </span>
                    <span className="font-medium">{fmt(s.saldoInicial)}</span>
                  </span>
                  {s.saldoFinal != null && (
                    <span className="text-sm">
                      <span className="text-muted-foreground">Fechamento: </span>
                      <span className="font-medium">{fmt(s.saldoFinal)}</span>
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge
                    variant="outline"
                    className={
                      s.status === "ABERTA"
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
                        : "border-border text-muted-foreground"
                    }
                  >
                    {s.status === "ABERTA" ? "Aberto" : "Fechado"}
                  </Badge>
                  {expandedId === s.id ? (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
              </button>

              {/* Expandido: detalhe */}
              {expandedId === s.id && (
                <div className="border-t border-border px-4 py-4">
                  {loadingDetalhe ? (
                    <div className="space-y-2">
                      <Skeleton className="h-4 w-1/2" />
                      <Skeleton className="h-4 w-1/3" />
                    </div>
                  ) : detalhe && detalhe.id === s.id ? (
                    <SessaoDetalheView
                      sessao={detalhe}
                      terminal={detalheTerminal}
                      totaisTerminal={detalheTotaisTerminal}
                      regularizacoes={detalheRegularizacoes}
                      ajustesRetroativos={detalheAjustesRetroativos}
                      onImprimir={handleImprimir}
                    />
                  ) : null}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {!loading && !fetchError && total > 0 && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span aria-live="polite">
            Página {page + 1} de {totalPages} · {total.toLocaleString("pt-BR")} sessão(ões)
            {search ? " · a busca vale para esta página" : ""}
          </span>
          {totalPages > 1 && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                Anterior
              </Button>
              <Button variant="outline" size="sm" disabled={page >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>
                Próxima
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * P1-003 — o fechamento ORIGINAL (valores gravados) fica como está; as regularizações feitas
 * depois aparecem à parte, com o total recalculado e a diferença. Nunca substitui o original.
 */
function RegularizacoesPosteriores({
  regularizacoes,
  esperadoOriginal,
  saldoFinalOriginal,
  fechadaEm,
}: {
  regularizacoes: { itens: RegularizacaoSessaoItem[]; dinheiroLiquido: number }
  /** Dinheiro esperado GRAVADO no fechamento; `null` em sessão antiga que não o gravou. */
  esperadoOriginal: number | null
  saldoFinalOriginal: number | null
  fechadaEm: string | Date | null
}) {
  const recalculado = esperadoOriginal != null ? Math.round((esperadoOriginal + regularizacoes.dinheiroLiquido) * 100) / 100 : null
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5 text-xs" data-testid="caixa-regularizacoes-posteriores">
      <p className="font-semibold text-foreground">Regularizações registradas depois do fechamento</p>
      <div className="grid min-w-0 gap-1 sm:grid-cols-2">
        <p className="text-muted-foreground" data-testid="regularizacao-esperado-original">
          Dinheiro esperado na gaveta no fechamento original:{" "}
          <span className="font-semibold text-foreground">{esperadoOriginal != null ? fmt(esperadoOriginal) : "indisponível"}</span>
          {fechadaEm ? ` (fechado em ${new Date(fechadaEm).toLocaleString("pt-BR")})` : ""}
        </p>
        <p className="text-muted-foreground">
          Saldo final original (todas as formas, não é dinheiro na gaveta):{" "}
          <span className="font-semibold text-foreground">{saldoFinalOriginal != null ? fmt(saldoFinalOriginal) : "—"}</span>
        </p>
        <p className="text-muted-foreground">
          Regularizado depois (dinheiro): <span className="font-semibold text-foreground">{fmt(regularizacoes.dinheiroLiquido)}</span>
        </p>
        <p className="text-muted-foreground" data-testid="regularizacao-recalculado">
          Dinheiro recalculado (não substitui o original):{" "}
          <span className="font-semibold text-foreground">{recalculado != null ? fmt(recalculado) : "indisponível"}</span>
        </p>
      </div>
      {esperadoOriginal == null && (
        <p className="text-muted-foreground" data-testid="regularizacao-esperado-indisponivel">
          Esta sessão foi fechada sem gravar o dinheiro esperado na gaveta, então não dá para comprovar o valor original em
          dinheiro nem recalculá-lo. O saldo final original e o valor da regularização ficam preservados como foram registrados.
        </p>
      )}
      <ul className="divide-y divide-border/60">
        {regularizacoes.itens.map((r) => (
          <li key={`${r.tipo}-${r.referencia}`} className="min-w-0 py-1.5 text-muted-foreground">
            <span className="font-mono text-foreground">{r.referencia}</span> · {r.tipo === "venda_substituta" ? "venda substituta" : "devolução"} ·
            dinheiro {fmt(r.dinheiro)} · data econômica {r.dataEconomica ? new Date(r.dataEconomica).toLocaleString("pt-BR") : "—"}
            {r.horarioAproximado ? " (horário aproximado)" : ""} · registrada em {r.registradaEm ? new Date(r.registradaEm).toLocaleString("pt-BR") : "—"} por{" "}
            {r.operador || "—"} · {r.justificativa}
          </li>
        ))}
      </ul>
    </div>
  )
}

function SessaoDetalheView({
  sessao,
  terminal,
  totaisTerminal,
  regularizacoes,
  ajustesRetroativos,
  onImprimir,
}: {
  sessao: SessaoDetalhe
  terminal: TerminalInfo | null
  totaisTerminal: { total: number | null; count: number | null } | null
  regularizacoes?: { itens: RegularizacaoSessaoItem[]; dinheiroLiquido: number } | null
  /** ADR-0026: vendas retroativas regularizadas nesta sessão fechada (fechamento original preservado). */
  ajustesRetroativos?: AjustesRetroativosSessao | null
  onImprimir: (s: SessaoDetalhe) => void
}) {
  const sangrias = sessao.operacoes.filter((o) => o.tipo === "sangria")
  const suprimentos = sessao.operacoes.filter((o) => o.tipo === "suprimento")
  const totalSangrias = sangrias.reduce((a, o) => a + o.valor, 0)
  const totalSuprimentos = suprimentos.reduce((a, o) => a + o.valor, 0)
  const totalDev = sessao.devolucoes.reduce((a, d) => a + d.valorTotal, 0)
  const payload = sessao.payload as Record<string, unknown> | null
  const ledger = payload?.ledger as Record<string, number> | null
  const resumo = normalizarResumoFechamento(payload?.resumoFechamento)
  const esperadoDinheiroOriginal = dinheiroEsperadoDoFechamento(payload, resumo)

  // Contas × O.S. × estornos lidos das operações (GOAL 003A). Com resumo: blocos do
  // fechamento; sem resumo (sessão legada): vendas do ledger + recebimentos das operações.
  const recebimentos = aggregateRecebimentosSessao(sessao.operacoes)
  const recebidoContasOs = Math.round((recebimentos.contas.valor + recebimentos.os.valor) * 100) / 100
  const blocos = resumo ? montarBlocosFechamento(resumo, { operacoes: sessao.operacoes }) : null
  const vendasLiquidas = blocos ? blocos.totais.vendasLiquidas : vendasDoLedger(ledger)
  const blocoRecebido = blocos ? blocos.recebidoPorOrigem : blocoRecebimentosDasOperacoes(sessao.operacoes)

  // Gaveta: dinheiro contado × dinheiro esperado (GOAL 003A). `saldoFinal` soma todas as formas —
  // contra ele, toda sessão com PIX/cartão acusava diferença. Sessão antiga sem o esperado em
  // dinheiro gravado mantém a comparação anterior.
  const dinheiroEsperadoGravado = payload?.saldoDinheiroEsperado
  const esperadoGaveta =
    typeof dinheiroEsperadoGravado === "number" && Number.isFinite(dinheiroEsperadoGravado)
      ? dinheiroEsperadoGravado
      : sessao.saldoFinal
  const diferenca =
    sessao.saldoContado != null && esperadoGaveta != null
      ? sessao.saldoContado - esperadoGaveta
      : null

  return (
    <div className="space-y-4">
      {regularizacoes && regularizacoes.itens.length > 0 && (
        <RegularizacoesPosteriores
          regularizacoes={regularizacoes}
          esperadoOriginal={esperadoDinheiroOriginal}
          saldoFinalOriginal={sessao.saldoFinal ?? null}
          fechadaEm={sessao.fechadaEm ?? null}
        />
      )}
      <AjustesRetroativosSessaoView ajustes={ajustesRetroativos} />
      {/* Terminal vinculado (ou aviso de sessão legada sem terminal) */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Monitor className="h-3.5 w-3.5 text-muted-foreground" />
        {terminal ? (
          <>
            <span className="text-muted-foreground">Terminal</span>
            <Badge variant="outline" className="text-[10px]">
              {terminal.code}
              {terminal.name && terminal.name !== terminal.code ? ` · ${terminal.name}` : ""}
            </Badge>
          </>
        ) : (
          <span className="text-muted-foreground/80">
            Sessão sem terminal vinculado (anterior ao multi-terminais)
          </span>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MiniKpi label="Abertura" value={fmt(sessao.saldoInicial)} />
        <MiniKpi
          label="Saldo final · todas as formas"
          value={sessao.saldoFinal != null ? fmt(sessao.saldoFinal) : "—"}
        />
        <MiniKpi
          label="Sangrias"
          value={fmt(totalSangrias)}
          color={totalSangrias > 0 ? "text-red-500" : undefined}
          icon={<TrendingDown className="h-3 w-3" />}
        />
        <MiniKpi
          label="Suprimentos"
          value={fmt(totalSuprimentos)}
          color={totalSuprimentos > 0 ? "text-emerald-500" : undefined}
          icon={<TrendingUp className="h-3 w-3" />}
        />
        {recebidoContasOs > 0 && (
          <MiniKpi
            label="Contas e O.S. recebidas"
            value={fmt(recebidoContasOs)}
            color="text-violet-600 dark:text-violet-400"
            icon={<TrendingUp className="h-3 w-3" />}
          />
        )}
        {recebimentos.estornos.valor > 0 && (
          <MiniKpi
            label="Estornos de recebimento"
            value={`− ${fmt(recebimentos.estornos.valor)}`}
            color="text-destructive"
            icon={<TrendingDown className="h-3 w-3" />}
          />
        )}
      </div>

      {/* Vendas × recebido na sessão (GOAL 003A) — conceitos separados, sem "receita do dia" somada. */}
      {(vendasLiquidas > 0 || blocoRecebido.linhas.some((l) => l.tipo !== "total" && l.valor > 0)) && (
        <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2.5 text-sm">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Vendas e recebido na sessão
          </p>
          <LinhaResumoSessao rotulo={blocos ? "Vendas líquidas" : "Vendas (registro antigo)"} valor={vendasLiquidas} />
          {blocos?.vendas.linhas
            .filter((l) => l.tipo === "info")
            .map((l) => (
              <LinhaResumoSessao key={l.id} rotulo={l.rotulo} valor={l.valor} informativo />
            ))}
          <Separator className="my-1.5 bg-border" />
          {blocoRecebido.linhas.map((l: LinhaBloco) => (
            <LinhaResumoSessao
              key={l.id}
              rotulo={l.rotulo}
              valor={l.tipo === "deducao" ? -l.valor : l.valor}
              total={l.tipo === "total"}
            />
          ))}
        </div>
      )}

      {/* Vendas pelo Venda.terminalId (mais preciso que janela temporal) */}
      {terminal && totaisTerminal && totaisTerminal.total != null && (
        <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-sm">
          <p className="text-xs text-muted-foreground">
            Vendas neste terminal ({totaisTerminal.count ?? 0})
          </p>
          <p className="text-base font-semibold text-primary">{fmt(totaisTerminal.total)}</p>
        </div>
      )}

      {diferenca != null && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
            Math.abs(diferenca) > 0.01
              ? "border-amber-500/30 bg-amber-500/10 text-amber-600"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
          }`}
        >
          {Math.abs(diferenca) > 0.01 ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>
            {Math.abs(diferenca) > 0.01
              ? `Diferença de ${fmt(diferenca)} detectada no fechamento`
              : "Fechamento conferido sem diferença"}
          </span>
        </div>
      )}

      {/* Vendas por origem (consolidação ERP — sessões fechadas com resumo premium) */}
      {resumo && resumo.porOrigem.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Vendas por origem
          </p>
          <div className="grid grid-cols-2 gap-1.5 text-sm sm:grid-cols-3">
            {resumo.porOrigem.map((o, i) => (
              <div key={o.key ?? i} className="rounded-lg border border-border bg-secondary/50 px-2 py-1.5 text-center">
                <p className="text-[10px] text-muted-foreground">
                  {(ORIGEM_VENDA_LABEL as Record<string, string>)[o.key] ?? o.label ?? "—"} ({Number(o.qtdItens) || 0})
                </p>
                <p className="font-semibold">{fmt(Number(o.valorBruto) || 0)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Formas de pagamento do ledger */}
      {ledger && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Vendas por forma de pagamento
          </p>
          <div className="grid grid-cols-2 gap-1.5 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["Dinheiro", "vendasDinheiro"],
              ["Pix", "vendasPix"],
              ["Débito", "vendasCartaoDebito"],
              ["Crédito", "vendasCartaoCredito"],
              ["Carnê", "vendasCarne"],
              ["Vale", "vendasCreditoVale"],
            ].map(([label, key]) =>
              (ledger[key] ?? 0) > 0 ? (
                <div key={key} className="rounded-lg border border-border bg-secondary/50 px-2 py-1.5 text-center">
                  <p className="text-[10px] text-muted-foreground">{label}</p>
                  <p className="font-semibold">{fmt(ledger[key] ?? 0)}</p>
                </div>
              ) : null
            )}
          </div>
        </div>
      )}

      {/* Operações (sangrias/suprimentos) */}
      {sessao.operacoes.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Operações de caixa
          </p>
          <div className="space-y-1.5">
            {sessao.operacoes.map((op) => {
              // Recebimento: conta × O.S. pela mesma classificação do fechamento. Estorno sai
              // com sinal negativo (antes aparecia como entrada). Demais tipos seguem iguais.
              const rec = classificarRecebimentoCaixa(op)
              const saida = op.tipo === "sangria" || rec?.natureza === "estorno"
              const tom =
                op.tipo === "sangria"
                  ? { badge: "border-red-500/30 text-red-500", valor: "text-red-500" }
                  : rec?.natureza === "estorno"
                    ? { badge: "border-destructive/30 text-destructive", valor: "text-destructive" }
                    : rec
                      ? {
                          badge: "border-violet-500/30 text-violet-600 dark:text-violet-400",
                          valor: "text-violet-600 dark:text-violet-400",
                        }
                      : { badge: "border-emerald-500/30 text-emerald-500", valor: "text-emerald-500" }
              const rotulo = !rec
                ? op.tipo
                : rec.natureza === "estorno"
                  ? "Estorno"
                  : rec.origem === "os"
                    ? "O.S. recebida"
                    : "Conta recebida"
              return (
                <div
                  key={op.id}
                  className="flex items-center justify-between rounded-lg border border-border bg-secondary/50 px-3 py-1.5 text-sm"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className={tom.badge}>
                      {rotulo}
                    </Badge>
                    <span className="text-muted-foreground">{op.motivo || "—"}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">{fmtDt(op.at)}</span>
                    <span className={`font-semibold ${tom.valor}`}>
                      {saida ? "−" : "+"}
                      {fmt(op.valor)}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Devoluções */}
      {sessao.devolucoes.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Devoluções ({sessao.devolucoes.length})
          </p>
          <div className="space-y-1.5">
            {sessao.devolucoes.map((dev) => (
              <div
                key={dev.id}
                className="flex items-center justify-between rounded-lg border border-border bg-secondary/50 px-3 py-1.5 text-sm"
              >
                <div className="flex items-center gap-2">
                  <RotateCcw className="h-3.5 w-3.5 text-amber-500" />
                  <span className="font-mono text-xs">{dev.localId}</span>
                  <span className="text-muted-foreground">{dev.clienteNome || "—"}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-muted-foreground">{fmtDt(dev.at)}</span>
                  <span className="font-semibold text-amber-500">{fmt(dev.valorTotal)}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-1 text-right text-xs text-muted-foreground">
            Total devolvido: <span className="font-semibold text-amber-500">{fmt(totalDev)}</span>
          </div>
        </div>
      )}

      <Separator className="bg-border" />

      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" className="gap-2" onClick={() => onImprimir(sessao)}>
          <Printer className="h-4 w-4" />
          Imprimir relatório
        </Button>
      </div>
    </div>
  )
}

/** Linha do cartão "Vendas e recebido na sessão" (valor negativo = dedução). */
function LinhaResumoSessao({
  rotulo,
  valor,
  total = false,
  informativo = false,
}: {
  rotulo: string
  valor: number
  total?: boolean
  informativo?: boolean
}) {
  return (
    <div className={`flex items-center justify-between gap-3 ${informativo ? "pl-3 text-xs" : ""}`}>
      <span className={total ? "font-semibold text-foreground" : "text-muted-foreground"}>{rotulo}</span>
      <span
        className={
          total
            ? "text-base font-bold text-primary"
            : informativo
              ? "tabular-nums text-muted-foreground"
              : "font-medium text-foreground"
        }
      >
        {valor < 0 ? `− ${fmt(-valor)}` : fmt(valor)}
      </span>
    </div>
  )
}

function MiniKpi({
  label,
  value,
  color,
  icon,
}: {
  label: string
  value: string
  color?: string
  icon?: React.ReactNode
}) {
  return (
    <div className="rounded-lg border border-border bg-secondary/50 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-0.5 flex items-center gap-1 font-semibold ${color ?? "text-foreground"}`}>
        {icon}
        {value}
      </p>
    </div>
  )
}
