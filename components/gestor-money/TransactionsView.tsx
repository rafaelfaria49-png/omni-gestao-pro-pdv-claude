"use client"

import * as React from "react"
import { ChevronDown, ChevronLeft, ChevronRight, Download, List, Loader2, RotateCcw, Search, SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import type { ConsultaFinanceiraSnapshot, OperacaoFeedback } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { periodoEmAberto } from "@/lib/gestor-money/inicio"
import { formatarCentavosBRL, formatarDataBR, hojeSaoPaulo } from "@/lib/gestor-money/money"
import {
  exportarHistoricoCsv,
  filtrarHistoricoMovimentacoes,
  periodoDoMes,
  periodoMovimentacoesAtual,
  rotuloDia,
  rotuloPeriodo,
  rotulosMovimentacao,
  totaisMovimentacoes,
  type FiltrosMovimentacoes,
  type MovimentacaoHistorico,
  type PeriodoMovimentacoes,
} from "@/lib/gestor-money/transactions"
import { cn } from "@/lib/utils"
import { CaixaSelecao, comSinal, EmptyStateCard, FOLHA, VALOR_OCULTO } from "./shared"
import { TransactionRow, TransactionSheet, useMovimentacoes } from "./TransactionSheet"

type Tipo = FiltrosMovimentacoes["tipo"]
const FILTROS_VAZIOS: FiltrosMovimentacoes = { busca: "", contaId: "", categoriaId: "", tipo: "", situacao: "" }
const LIMITE_PAGINA = 30
const TIPOS_RAPIDOS: Array<{ tipo: Tipo; rotulo: string }> = [
  { tipo: "", rotulo: "Tudo" },
  { tipo: "entrada", rotulo: "Entradas" },
  { tipo: "saida", rotulo: "Saídas" },
  { tipo: "a_pagar", rotulo: "A pagar" },
  { tipo: "a_receber", rotulo: "A receber" },
]
const SITUACOES: Array<{ situacao: FiltrosMovimentacoes["situacao"]; rotulo: string }> = [
  { situacao: "", rotulo: "Todas" },
  { situacao: "realizado", rotulo: "Realizada" },
  { situacao: "pendente", rotulo: "Em aberto" },
  { situacao: "vencido", rotulo: "Vencida" },
  { situacao: "estornado", rotulo: "Estornada" },
  { situacao: "cancelado", rotulo: "Cancelada" },
]

const mesmoPeriodo = (a: PeriodoMovimentacoes, b: PeriodoMovimentacoes) => a.dataInicio === b.dataInicio && a.dataFim === b.dataFim
const dataPlausivel = (dia: string) => /^20\d\d-\d\d-\d\d$/.test(dia)

function porDia(linhas: MovimentacaoHistorico[]) {
  const dias = new Map<string, MovimentacaoHistorico[]>()
  for (const linha of linhas) dias.set(linha.dia, [...(dias.get(linha.dia) ?? []), linha])
  return [...dias]
}

export function TransactionsView({ snapshot, gateway, onChanged, tipoInicial = "", oculto = false, podeBaixarPlanilha = true }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
  tipoInicial?: Tipo
  oculto?: boolean
  /** O app Android não salva arquivos gerados na página. */
  podeBaixarPlanilha?: boolean
}) {
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf))
  const [periodo, setPeriodo] = React.useState(() => tipoInicial === "a_pagar" || tipoInicial === "a_receber"
    ? periodoEmAberto(snapshot, tipoInicial) : periodoMovimentacoesAtual(snapshot.asOf))
  const [filtros, setFiltros] = React.useState({ ...FILTROS_VAZIOS, tipo: tipoInicial })
  const [limite, setLimite] = React.useState(LIMITE_PAGINA)
  const [verFuturas, setVerFuturas] = React.useState(false)
  const [filtrosAbertos, setFiltrosAbertos] = React.useState(false)
  const [aberta, setAberta] = React.useState<MovimentacaoHistorico | null>(null)
  const { linhas: todas, erro, tentarNovamente } = useMovimentacoes(snapshot, gateway, periodo)
  const linhas = React.useMemo(() => {
    const filtradas = todas ? filtrarHistoricoMovimentacoes(todas, filtros) : []
    // Obrigações em ordem de vencimento: a mais atrasada primeiro.
    return filtros.tipo === "a_pagar" || filtros.tipo === "a_receber" ? filtradas.reverse() : filtradas
  }, [todas, filtros])
  const faixaTipos = React.useRef<HTMLDivElement>(null)
  // Quem chega pelo Início com "A receber" precisa ver o filtro que está em uso.
  React.useEffect(() => {
    const faixa = faixaTipos.current
    const ativa = faixa?.querySelector<HTMLElement>("[aria-pressed=true]")
    if (faixa && ativa) faixa.scrollLeft = ativa.offsetLeft - (faixa.clientWidth - ativa.offsetWidth) / 2
  }, [filtros.tipo])
  const icones = React.useMemo(() => new Map(snapshot.categorias.map(c => [c.id, c.icone])), [snapshot.categorias])

  // Em "Tudo", o que ainda vai vencer fica recolhido: a lista começa pelo que já aconteceu.
  const futuras = filtros.tipo === "" ? linhas.filter(linha => linha.dia > hoje) : []
  const passadas = futuras.length > 0 ? linhas.filter(linha => linha.dia <= hoje) : linhas
  const recolher = futuras.length > 0 && passadas.length > 0
  const visiveis = recolher ? passadas : linhas
  const totais = totaisMovimentacoes(linhas)
  const soObrigacoes = filtros.tipo === "a_pagar" || filtros.tipo === "a_receber"
  const semObrigacoes = soObrigacoes && linhas.length === 0 && !filtros.busca && !filtros.contaId && !filtros.categoriaId && !filtros.situacao
  const mesAtual = periodoMovimentacoesAtual(snapshot.asOf)
  const filtrosAtivos = [filtros.contaId, filtros.categoriaId, filtros.situacao, !TIPOS_RAPIDOS.some(t => t.tipo === filtros.tipo)].filter(Boolean).length

  const mudarPeriodo = (novo: PeriodoMovimentacoes) => {
    setPeriodo(novo)
    setLimite(LIMITE_PAGINA)
    setVerFuturas(false)
  }
  const mudarFiltro = <K extends keyof FiltrosMovimentacoes>(campo: K, valor: FiltrosMovimentacoes[K]) => {
    setFiltros(atuais => ({ ...atuais, [campo]: valor }))
    setLimite(LIMITE_PAGINA)
  }
  const limpar = () => {
    setFiltros(FILTROS_VAZIOS)
    mudarPeriodo(mesAtual)
  }
  const exportar = () => {
    const url = URL.createObjectURL(new Blob([exportarHistoricoCsv(linhas)], { type: "text/csv;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `movimentacoes-${snapshot.perfil.tipo.toLowerCase()}-${periodo.dataInicio}-${periodo.dataFim}.csv`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const dinheiro = (centavos: bigint) => oculto ? VALOR_OCULTO : comSinal(centavos)
  const semSinal = (centavos: bigint) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)

  const lista = (itens: MovimentacaoHistorico[]) => porDia(itens).map(([dia, doDia]) => {
    // O total do dia considera todos os movimentos dele, mesmo os que ainda não foram mostrados.
    const { resultado, entrou, saiu } = totaisMovimentacoes(linhas.filter(linha => linha.dia === dia))
    return (
      <section key={dia} aria-label={rotuloDia(dia, hoje)}>
        <div className="flex items-baseline justify-between gap-3 px-1 pb-2 pt-4">
          <h3 className="text-[15px] font-semibold">{rotuloDia(dia, hoje)}</h3>
          {(entrou !== BigInt(0) || saiu !== BigInt(0)) && <p className="text-sm tabular-nums text-muted-foreground">{dinheiro(resultado)}</p>}
        </div>
        <div className="divide-y divide-border rounded-[1.25rem] border border-border bg-card px-3.5">
          {doDia.map(linha => <TransactionRow key={linha.id} linha={linha} icones={icones} oculto={oculto} onAbrir={() => setAberta(linha)} />)}
        </div>
      </section>
    )
  })

  return (
    <section className="gm-toque mx-auto min-w-0 max-w-3xl" aria-labelledby="gm-transactions-title" data-testid="gestor-money-movimentacoes">
      <header className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 id="gm-transactions-title" className="font-display text-[1.375rem] font-semibold tracking-tight">Movimentos</h2>
        <div role="group" aria-label="Período" className="-mr-3 ml-auto flex items-center">
          <Button type="button" size="icon" variant="ghost" className="gm-toque-pilula w-12" aria-label="Mês anterior"
            onClick={() => mudarPeriodo(periodoDoMes(periodo.dataInicio.slice(0, 7), -1))}><ChevronLeft className="size-5" /></Button>
          <p aria-live="polite" className="text-[15px] font-semibold">{rotuloPeriodo(periodo, hoje)}</p>
          <Button type="button" size="icon" variant="ghost" className="gm-toque-pilula w-12" aria-label="Próximo mês"
            onClick={() => mudarPeriodo(periodoDoMes(periodo.dataFim.slice(0, 7), 1))}><ChevronRight className="size-5" /></Button>
        </div>
      </header>

      <div className="mt-1.5 flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Buscar movimentos" placeholder="Buscar" className="bg-card pl-11 [--density-control-text:1rem] dark:bg-card"
            value={filtros.busca} onChange={e => mudarFiltro("busca", e.target.value)} />
        </div>
        <Button type="button" size="icon" variant="outline" className="relative w-12 shrink-0 bg-card" onClick={() => setFiltrosAbertos(true)}
          aria-haspopup="dialog" aria-label={filtrosAtivos ? `Filtros (${filtrosAtivos} em uso)` : "Filtros"}>
          <SlidersHorizontal className="size-5" />
          {filtrosAtivos > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] font-bold leading-5 text-primary-foreground">{filtrosAtivos}</span>}
        </Button>
      </div>

      <div ref={faixaTipos} role="group" aria-label="Mostrar" className="gm-toque-pilula relative -mx-3.5 mt-3 flex gap-2 overflow-x-auto px-3.5 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
        {[...TIPOS_RAPIDOS, ...TIPOS_RAPIDOS.some(t => t.tipo === filtros.tipo) ? [] : [{ tipo: filtros.tipo, rotulo: rotulosMovimentacao[filtros.tipo as MovimentacaoHistorico["classe"]] }]]
          .map(({ tipo, rotulo }) => <Pilula key={tipo} ativa={filtros.tipo === tipo} onClick={() => mudarFiltro("tipo", tipo)}>{rotulo}</Pilula>)}
      </div>

      {todas && !erro && linhas.length > 0 && (
        <dl className="mt-3 flex flex-wrap justify-between gap-x-3 gap-y-1.5 px-1">
          {(soObrigacoes
            ? [{ rotulo: "Total em aberto", valor: semSinal(totais.emAberto), positivo: false }]
            : [{ rotulo: "Entrou", valor: semSinal(totais.entrou), positivo: totais.entrou > BigInt(0) },
              { rotulo: "Saiu", valor: semSinal(totais.saiu), positivo: false },
              { rotulo: "Resultado", valor: semSinal(totais.resultado), positivo: false }]
          ).map(({ rotulo, valor, positivo }) => (
            <div key={rotulo}>
              <dt className="text-[13px] text-muted-foreground">{rotulo}</dt>
              <dd className={cn("whitespace-nowrap text-sm font-semibold tabular-nums", positivo && !oculto && "text-primary")}>{valor}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="mt-1">
        {!todas ? (
          <p role="status" className="flex items-center gap-2 px-1 py-6 text-[15px] text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" />Carregando movimentos…
          </p>
        ) : erro ? (
          <div className="pt-4"><EmptyStateCard icon={<List className="size-5" />} title="Histórico indisponível" description="Não foi possível carregar os movimentos deste perfil."
            actionLabel="Tentar novamente" onAction={tentarNovamente} /></div>
        ) : semObrigacoes ? (
          <div className="pt-4"><EmptyStateCard icon={<List className="size-5" />} title={filtros.tipo === "a_pagar" ? "Nenhuma conta a pagar" : "Nenhuma conta a receber"}
            description="Não há nada em aberto neste período." /></div>
        ) : linhas.length === 0 ? (
          <div className="pt-4"><EmptyStateCard icon={<List className="size-5" />} title="Nenhum movimento encontrado"
            description={todas.length > 0 ? "Nada combina com a busca ou os filtros deste período." : "Não há movimentos neste período."}
            actionLabel={todas.length > 0 ? "Limpar filtros" : undefined} onAction={limpar} /></div>
        ) : (
          <>
            <p aria-live="polite" className="sr-only">
              {linhas.length} {linhas.length === 1 ? "movimento" : "movimentos"} de {formatarDataBR(periodo.dataInicio)} a {formatarDataBR(periodo.dataFim)}
            </p>
            {recolher && (
              <>
                <button type="button" aria-expanded={verFuturas} onClick={() => setVerFuturas(!verFuturas)}
                  className="mt-3 flex min-h-13 w-full items-center gap-2 rounded-2xl border border-dashed border-border px-3.5 text-left text-[15px] font-medium focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="min-w-0 flex-1">{futuras.length} {futuras.length === 1 ? "conta" : "contas"} por vencer</span>
                  <ChevronDown aria-hidden="true" className={cn("size-5 shrink-0 text-muted-foreground motion-safe:transition-transform", verFuturas && "rotate-180")} />
                </button>
                {verFuturas && lista([...futuras].reverse())}
              </>
            )}
            {lista(visiveis.slice(0, limite))}
            {visiveis.length > limite && (
              <Button variant="outline" type="button" className="mt-4 w-full bg-card font-semibold" onClick={() => setLimite(n => n + LIMITE_PAGINA)}>Mostrar mais</Button>
            )}
          </>
        )}
      </div>

      <TransactionSheet linha={aberta} onFechar={() => setAberta(null)} snapshot={snapshot} gateway={gateway} onChanged={onChanged} />
      <Sheet open={filtrosAbertos} onOpenChange={setFiltrosAbertos}>
        <SheetContent side="bottom" className={cn(FOLHA, "pb-0 [&>button:last-child]:right-1.5 [&>button:last-child]:top-1.5")} data-testid="transactions-filters">
          <SheetTitle className="font-display text-xl font-semibold tracking-tight">Filtros</SheetTitle>
          <SheetDescription className="sr-only">Período, conta, categoria, tipo e situação dos movimentos.</SheetDescription>
          <FiltroPeriodo periodo={periodo} mesAtual={mesAtual} onMudar={mudarPeriodo} />
          <div className="mt-4 grid grid-cols-2 gap-x-2.5 gap-y-4">
            <Selecao rotulo="Conta" valor={filtros.contaId} onMudar={valor => mudarFiltro("contaId", valor)}
              opcoes={[["", "Todas"], ...snapshot.contas.map(conta => [conta.id, conta.nome])]} />
            <Selecao rotulo="Categoria" valor={filtros.categoriaId} onMudar={valor => mudarFiltro("categoriaId", valor)}
              opcoes={[["", "Todas"], ...snapshot.categorias.map(categoria => [categoria.id, categoria.nome])]} />
            <Selecao className="col-span-2" rotulo="Tipo" valor={filtros.tipo} onMudar={valor => mudarFiltro("tipo", valor as Tipo)}
              opcoes={[["", "Todos"], ["entrada", "Entradas de dinheiro"], ["saida", "Saídas de dinheiro"], ...Object.entries(rotulosMovimentacao)]} />
          </div>
          <Grupo titulo="Situação">
            {SITUACOES.map(({ situacao, rotulo }) => (
              <Pilula key={situacao} ativa={filtros.situacao === situacao} onClick={() => mudarFiltro("situacao", situacao)}>{rotulo}</Pilula>
            ))}
          </Grupo>
          <div className="sticky bottom-0 -mx-4 mt-4 border-t border-border bg-background px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            <Button type="button" className="gm-toque-principal w-full font-semibold" onClick={() => setFiltrosAbertos(false)}>
              {!todas ? "Carregando…" : linhas.length === 0 ? "Nenhum movimento encontrado" : `Ver ${linhas.length} ${linhas.length === 1 ? "movimento" : "movimentos"}`}
            </Button>
            <div className="mt-2 grid auto-cols-fr grid-flow-col gap-2">
              <Button type="button" variant="outline" className="min-w-0 bg-card font-semibold" onClick={limpar}><RotateCcw className="size-4" />Limpar</Button>
              {podeBaixarPlanilha && (
                <Button type="button" variant="outline" className="min-w-0 bg-card px-2 font-semibold" disabled={!linhas.length} onClick={exportar}><Download className="size-4" />Baixar planilha</Button>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </section>
  )
}

function Pilula({ ativa, onClick, children }: { ativa: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" variant={ativa ? "default" : "outline"} aria-pressed={ativa} onClick={onClick}
      className={cn("shrink-0 px-3.5 font-semibold [--density-control-text:0.875rem]", !ativa && "bg-card")}>{children}</Button>
  )
}

function Grupo({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <fieldset className="mt-4 min-w-0">
      <legend className="mb-2 text-sm font-semibold">{titulo}</legend>
      <div className="gm-toque-pilula flex flex-wrap gap-2">{children}</div>
    </fieldset>
  )
}

function Selecao({ rotulo, valor, opcoes, onMudar, className }: {
  rotulo: string
  valor: string
  opcoes: string[][]
  onMudar: (valor: string) => void
  className?: string
}) {
  const id = React.useId()
  return (
    <div className={cn("min-w-0", className)}>
      <Label htmlFor={id} className="mb-2 text-sm font-semibold">{rotulo}</Label>
      <CaixaSelecao id={id} value={valor} onChange={e => onMudar(e.target.value)}>
        {opcoes.map(([opcao, nome]) => <option key={opcao} value={opcao}>{nome}</option>)}
      </CaixaSelecao>
    </div>
  )
}

function FiltroPeriodo({ periodo, mesAtual, onMudar }: {
  periodo: PeriodoMovimentacoes
  mesAtual: PeriodoMovimentacoes
  onMudar: (periodo: PeriodoMovimentacoes) => void
}) {
  const id = React.useId()
  const mes = mesAtual.dataInicio.slice(0, 7)
  const atalhos = [
    { rotulo: "Este mês", periodo: mesAtual },
    { rotulo: "Mês passado", periodo: periodoDoMes(mes, -1) },
    { rotulo: "3 meses", periodo: { dataInicio: periodoDoMes(mes, -2).dataInicio, dataFim: mesAtual.dataFim } },
  ]
  const [escolhendo, setEscolhendo] = React.useState(() => !atalhos.some(a => mesmoPeriodo(a.periodo, periodo)))
  const [datas, setDatas] = React.useState(periodo)
  const invalido = datas.dataInicio > datas.dataFim
  const mudarData = (campo: keyof PeriodoMovimentacoes, dia: string) => {
    const novas = { ...datas, [campo]: dia }
    setDatas(novas)
    if (dataPlausivel(novas.dataInicio) && dataPlausivel(novas.dataFim) && novas.dataInicio <= novas.dataFim) onMudar(novas)
  }
  return (
    <>
      <Grupo titulo="Período">
        {atalhos.map(atalho => (
          <Pilula key={atalho.rotulo} ativa={!escolhendo && mesmoPeriodo(atalho.periodo, periodo)}
            onClick={() => { setEscolhendo(false); onMudar(atalho.periodo) }}>{atalho.rotulo}</Pilula>
        ))}
        <Pilula ativa={escolhendo} onClick={() => { setDatas(periodo); setEscolhendo(true) }}>Escolher datas</Pilula>
      </Grupo>
      {escolhendo && (
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {([["dataInicio", "De"], ["dataFim", "Até"]] as const).map(([campo, rotulo]) => (
            <div key={campo} className="min-w-0">
              <Label htmlFor={`${id}-${campo}`} className="mb-2 text-sm font-semibold">{rotulo}</Label>
              <Input id={`${id}-${campo}`} type="date" className="min-w-0 bg-card px-2 dark:bg-card" value={datas[campo]} onChange={e => mudarData(campo, e.target.value)} />
            </div>
          ))}
          {invalido && <p role="alert" className="col-span-2 text-sm text-destructive">A data “De” precisa vir antes da data “Até”.</p>}
        </div>
      )}
    </>
  )
}
