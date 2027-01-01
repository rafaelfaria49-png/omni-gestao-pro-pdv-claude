"use client"

import * as React from "react"
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronRight, Eye, EyeOff, Inbox, LoaderCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ConsultaFinanceiraSnapshot, OperacaoFeedback, ProximoVencimentoItem } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { contasDoMes, maioresGastos, rotuloPrazo } from "@/lib/gestor-money/inicio"
import { limitesDoMes } from "@/lib/gestor-money/limites"
import { centavosParaReais, formatarCentavosBRL, hojeSaoPaulo, parseBigIntCentavos } from "@/lib/gestor-money/money"
import { nomeDoMes, type FiltrosMovimentacoes, type MovimentacaoHistorico } from "@/lib/gestor-money/transactions"
import { Button } from "@/components/ui/button"
import { usePagarConta } from "./ContaEmAberto"
import { BarraLimite, CARTAO, Secao } from "./pecas"
import { VALOR_OCULTO, ValorGrande } from "./shared"
import { TransactionRow, TransactionSheet, useMovimentacoes } from "./TransactionSheet"
import type { QuickEntryTab } from "./QuickEntrySheet"

const ACOES: Array<{ aba: QuickEntryTab; rotulo: string; icone: React.ComponentType<{ className?: string }> }> = [
  { aba: "despesa", rotulo: "Gasto", icone: ArrowUpRight },
  { aba: "receita", rotulo: "Entrada", icone: ArrowDownLeft },
  { aba: "transferencia", rotulo: "Transferir", icone: ArrowLeftRight },
]

export function DashboardView({ snapshot, gateway, paraConferir, oculto, onAlternarOculto, onOpenQuickEntry, onNavigate, onAbrirMovimentos, onChanged }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  /** Movimentações do banco aguardando conferência. */
  paraConferir: number
  oculto: boolean
  onAlternarOculto: () => void
  onOpenQuickEntry: (tab: QuickEntryTab) => void
  onNavigate: (section: "cartoes" | "categorias" | "conexoes" | "previsao" | "relatorios") => void
  onAbrirMovimentos: (tipo?: FiltrosMovimentacoes["tipo"]) => void
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const resumo = React.useMemo(() => contasDoMes(snapshot), [snapshot])
  const valor = (centavos: string) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)
  const { pagar, folha } = usePagarConta({ snapshot, gateway, onPronto: onChanged })
  const abrirConta = (conta: ProximoVencimentoItem) => {
    const divida = conta.origem === "DIVIDA" ? snapshot.dividas.find(d => d.id === (conta.dividaId ?? conta.id)) : undefined
    if (divida) pagar(divida)
    else if (conta.origem === "FATURA") onNavigate("cartoes")
    else onAbrirMovimentos("a_pagar")
  }

  return (
    <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8" data-testid="gestor-money-dashboard">
      <div className="min-w-0">
        <Saldo resumo={resumo} saldoCentavos={snapshot.saldoDisponivelCentavos} oculto={oculto} onAlternarOculto={onAlternarOculto} onPrevisao={() => onNavigate("previsao")} />

        <div className="gm-toque mt-3 flex gap-2 [--density-control-text:0.875rem]">
          {ACOES.map(({ aba, rotulo, icone: Icone }) => (
            <Button key={aba} type="button" variant="outline" className="min-w-0 flex-auto gap-1.5 bg-card px-1.5 font-semibold has-[>svg]:px-1.5" onClick={() => onOpenQuickEntry(aba)}>
              <Icone className="size-[1.125rem] text-primary" />{rotulo}
            </Button>
          ))}
        </div>

        {paraConferir > 0 && (
          <button type="button" data-testid="aviso-conferir" onClick={() => onNavigate("conexoes")}
            className="mt-3 flex min-h-16 w-full items-center gap-3 rounded-2xl bg-(--gm-aviso) px-4 py-2 text-left text-(--gm-aviso-texto) focus-visible:outline-2 focus-visible:outline-ring">
            <Inbox aria-hidden="true" className="size-6 shrink-0" />
            <span className="min-w-0 flex-1 text-sm"><strong className="block text-base font-semibold">{paraConferir} para conferir</strong>Do seu banco</span>
            <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
          </button>
        )}

        <ProximasContas contas={resumo.contas} valor={valor} aReceberCentavos={snapshot.contasReceberCentavos}
          onAbrir={abrirConta} onAReceber={() => onAbrirMovimentos("a_receber")} />
        <Limites snapshot={snapshot} oculto={oculto} onCategorias={() => onNavigate("categorias")} />
      </div>

      <div className="min-w-0">
        <UltimosMovimentos snapshot={snapshot} gateway={gateway} oculto={oculto} onVerTudo={() => onAbrirMovimentos()}
          onLancar={() => onOpenQuickEntry("despesa")} onChanged={onChanged} />
        <PorCategoria snapshot={snapshot} valor={valor} />
        <PorMes snapshot={snapshot} valor={valor} oculto={oculto} onRelatorios={() => onNavigate("relatorios")} />
      </div>
      {folha}
    </div>
  )
}

function Saldo({ resumo, saldoCentavos, oculto, onAlternarOculto, onPrevisao }: {
  resumo: ReturnType<typeof contasDoMes>
  saldoCentavos: string
  oculto: boolean
  onAlternarOculto: () => void
  onPrevisao: () => void
}) {
  const Olho = oculto ? EyeOff : Eye
  const falta = resumo.sobraCentavos.startsWith("-")
  const partes = [
    { rotulo: `A pagar até ${resumo.ate}`, centavos: resumo.aPagarCentavos },
    { rotulo: falta ? "Falta para pagar" : "Sobra depois", centavos: resumo.sobraCentavos.replace("-", "") },
  ]
  return (
    <section aria-label="Saldo" className="rounded-[1.75rem] bg-(--gm-destaque) px-5 pb-5 pt-2 text-(--gm-destaque-texto)">
      <div className="flex items-center justify-between">
        <p className="text-[15px] text-(--gm-destaque-suave)">Saldo disponível</p>
        <button type="button" data-testid="ocultar-valores" aria-label={oculto ? "Mostrar valores" : "Esconder valores"} onClick={onAlternarOculto}
          className="-mr-3 grid size-12 place-items-center rounded-full text-(--gm-destaque-suave) focus-visible:outline-2 focus-visible:outline-current">
          <Olho className="size-[1.375rem]" />
        </button>
      </div>
      <div data-testid="kpi-saldo">
        <ValorGrande centavos={saldoCentavos} oculto={oculto} className={cn("leading-tight", saldoCentavos.length > 8 ? "text-4xl" : "text-[2.75rem]")}
          classeCifra="text-2xl text-(--gm-destaque-suave)" />
      </div>
      {resumo.aPagarCentavos === "0" ? (
        <p className="mt-2 text-[15px] text-(--gm-destaque-suave)">Nada a pagar até {resumo.ate}</p>
      ) : (
        <>
          <div role="img" className="mt-3.5 flex h-2.5 gap-[3px] overflow-hidden rounded-full"
            aria-label={oculto ? "Parte do saldo já comprometida" : `${Math.round(resumo.comprometidoPercentual)}% do saldo já está comprometido até ${resumo.ate}`}>
            <span className="rounded-r-[3px] bg-(--gm-comprometido)" style={{ width: oculto ? "50%" : `${Math.max(3, resumo.comprometidoPercentual)}%` }} />
            {resumo.comprometidoPercentual < 100 && <span className="min-w-0 flex-1 rounded-l-[3px] bg-(--gm-livre)" />}
          </div>
          <dl className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-2">
            {partes.map(({ rotulo, centavos }) => (
              <div key={rotulo} className="min-w-0">
                <dt className="text-sm text-(--gm-destaque-suave)">{rotulo}</dt>
                <dd className="text-lg font-semibold tabular-nums">{oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <button type="button" data-testid="abrir-previsao" onClick={onPrevisao}
        className="-mb-3 mt-3 flex min-h-12 w-full items-center justify-between gap-3 border-t border-current/15 text-left text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-current">
        Previsão dos próximos meses<ChevronRight aria-hidden="true" className="size-5 shrink-0" />
      </button>
    </section>
  )
}

const mesCurto = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" })
const abreviarMes = (dia: string) => mesCurto.format(new Date(`${dia.slice(0, 7)}-01T00:00:00Z`)).replace(".", "")

function ProximasContas({ contas, valor, aReceberCentavos, onAbrir, onAReceber }: {
  contas: ProximoVencimentoItem[]
  valor: (centavos: string) => string
  aReceberCentavos: string
  onAbrir: (conta: ProximoVencimentoItem) => void
  onAReceber: () => void
}) {
  const [todas, setTodas] = React.useState(false)
  const temAReceber = parseBigIntCentavos(aReceberCentavos) > BigInt(0)
  return (
    <Secao titulo="Próximas contas" acao={contas.length > 3 ? (todas ? "Ver menos" : `Ver todas (${contas.length})`) : undefined} onAcao={() => setTodas(!todas)}>
      <ul className={cn(CARTAO, "divide-y divide-border")}>
        {contas.length === 0 && <li className="py-4 text-[15px] text-muted-foreground">Nenhuma conta para pagar.</li>}
        {(todas ? contas : contas.slice(0, 3)).map(conta => {
          const temData = /^\d{4}-\d{2}-\d{2}/.test(conta.vencimento)
          return (
            <li key={`${conta.origem}-${conta.id}`}>
              <button type="button" onClick={() => onAbrir(conta)} className="flex min-h-16 w-full min-w-0 items-center gap-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-ring">
                <span aria-hidden="true" className={cn("grid size-11 shrink-0 place-content-center rounded-2xl text-center text-[11px] leading-none", conta.vencido ? "bg-(--gm-atraso) text-(--gm-atraso-texto)" : "bg-muted")}>
                  <span className="text-lg font-bold leading-none tabular-nums">{temData ? conta.vencimento.slice(8, 10) : "?"}</span>
                  {temData && abreviarMes(conta.vencimento)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex justify-between gap-3 text-[15px] font-semibold leading-snug">
                    <span className="line-clamp-3 min-w-0 [overflow-wrap:anywhere]">{conta.titulo}</span>
                    <span className="shrink-0 whitespace-nowrap tabular-nums">{conta.valorEstimado && <span className="text-sm font-normal text-muted-foreground">cerca de </span>}{valor(conta.valorCentavos)}</span>
                  </span>
                  <span className={cn("block text-sm", conta.vencido ? "font-semibold text-(--gm-atraso-texto)" : "text-muted-foreground")}>
                    {rotuloPrazo(conta)}{conta.origem === "FATURA" && " · cartão"}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
        {temAReceber && (
          <li>
            <button type="button" onClick={onAReceber} className="flex min-h-13 w-full items-center gap-2 py-2 text-left text-[15px] focus-visible:outline-2 focus-visible:outline-ring">
              <span className="min-w-0 flex-1 text-muted-foreground">A receber</span>
              <span className="font-semibold tabular-nums">{valor(aReceberCentavos)}</span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        )}
      </ul>
    </Secao>
  )
}

/** Só aparece para quem definiu algum limite. */
function Limites({ snapshot, oculto, onCategorias }: { snapshot: ConsultaFinanceiraSnapshot; oculto: boolean; onCategorias: () => void }) {
  const limites = limitesDoMes(snapshot.categorias)
  if (limites.length === 0) return null
  return (
    <Secao titulo="Limites do mês" acao="Ajustar" onAcao={onCategorias}>
      <ul className={cn(CARTAO, "space-y-4 py-3.5")} data-testid="limites-do-mes">
        {limites.slice(0, 4).map(({ categoria, situacao }) => <li key={categoria.id}><BarraLimite nome={categoria.nome} situacao={situacao} oculto={oculto} /></li>)}
      </ul>
    </Secao>
  )
}

/** Dias que o Início olha para trás: na virada do mês a lista não fica vazia. */
const DIAS_RECENTES = 30

function UltimosMovimentos({ snapshot, gateway, oculto, onVerTudo, onLancar, onChanged }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  oculto: boolean
  onVerTudo: () => void
  onLancar: () => void
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const periodo = React.useMemo(() => {
    const agora = new Date(snapshot.asOf)
    return { dataInicio: hojeSaoPaulo(new Date(agora.getTime() - DIAS_RECENTES * 86_400_000)), dataFim: hojeSaoPaulo(agora) }
  }, [snapshot.asOf])
  const { linhas, erro, tentarNovamente } = useMovimentacoes(snapshot, gateway, periodo)
  const [aberta, setAberta] = React.useState<MovimentacaoHistorico | null>(null)
  const icones = React.useMemo(() => new Map(snapshot.categorias.map(c => [c.id, c.icone])), [snapshot.categorias])
  const recentes = linhas?.filter(linha => linha.ocorridoEm).slice(0, 4) ?? []
  return (
    <Secao primeira titulo="Últimos movimentos" acao="Ver tudo" onAcao={onVerTudo}>
      <div className={cn(CARTAO, "divide-y divide-border")}>
        {!linhas ? (
          <p role="status" className="flex min-h-16 items-center gap-2 text-[15px] text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />Carregando…</p>
        ) : erro ? (
          <p className="flex min-h-16 flex-wrap items-center justify-between gap-x-3 py-2 text-[15px] text-muted-foreground">Não foi possível carregar.
            <button type="button" className="min-h-12 font-semibold text-primary" onClick={tentarNovamente}>Tentar de novo</button></p>
        ) : recentes.length === 0 ? (
          <p className="flex min-h-16 flex-wrap items-center justify-between gap-x-3 py-2 text-[15px] text-muted-foreground">Nada nos últimos {DIAS_RECENTES} dias.
            <button type="button" className="min-h-12 font-semibold text-primary" onClick={onLancar}>Lançar gasto</button></p>
        ) : recentes.map(linha => <TransactionRow key={linha.id} linha={linha} icones={icones} oculto={oculto} onAbrir={() => setAberta(linha)} />)}
      </div>
      <TransactionSheet linha={aberta} onFechar={() => setAberta(null)} snapshot={snapshot} gateway={gateway} onChanged={onChanged} />
    </Secao>
  )
}

function PorCategoria({ snapshot, valor }: { snapshot: ConsultaFinanceiraSnapshot; valor: (centavos: string) => string }) {
  const gastos = maioresGastos(snapshot)
  if (gastos.length === 0) return null
  return (
    <Secao titulo={`Para onde foi em ${nomeDoMes(snapshot.periodo.dataFim)}`}>
      <ul className={cn(CARTAO, "space-y-3 py-3.5")}>
        {gastos.map(gasto => (
          <li key={gasto.nome}>
            <div className="flex justify-between gap-3 text-[15px]">
              <span className="min-w-0 truncate">{gasto.nome}</span>
              <span className="shrink-0 font-semibold tabular-nums">{valor(gasto.centavos)}</span>
            </div>
            <div aria-hidden="true" className="mt-1.5 h-2 overflow-hidden rounded bg-muted">
              <div className="h-full rounded-r bg-primary" style={{ width: `${Math.max(2, gasto.percentual)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Secao>
  )
}

const semCentavos = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 })

function PorMes({ snapshot, valor, oculto, onRelatorios }: {
  snapshot: ConsultaFinanceiraSnapshot
  valor: (centavos: string) => string
  oculto: boolean
  onRelatorios: () => void
}) {
  const meses = snapshot.evolucaoMensal
  const [escolhido, setEscolhido] = React.useState<string | null>(null)
  const maior = Math.max(...meses.map(mes => centavosParaReais(mes.despesaCentavos)), 0)
  if (maior <= 0) return null
  const atual = meses[meses.length - 1]
  const anterior = meses[meses.length - 2]
  const diferenca = anterior ? parseBigIntCentavos(atual.despesaCentavos) - parseBigIntCentavos(anterior.despesaCentavos) : BigInt(0)
  const destaque = escolhido ?? atual.mes
  return (
    <Secao titulo="Gastos por mês" acao="Relatórios" onAcao={onRelatorios}>
      <div className={cn(CARTAO, "py-3.5")}>
        {anterior && anterior.despesaCentavos !== "0" && !oculto && (
          <p className="text-[15px]">
            {diferenca === BigInt(0) ? "Até agora, o mesmo que " : <>Até agora, <strong className="font-semibold">{valor((diferenca < BigInt(0) ? -diferenca : diferenca).toString())} a {diferenca < BigInt(0) ? "menos" : "mais"}</strong> que </>}
            {`em ${nomeDoMes(anterior.mes)} inteiro.`}
          </p>
        )}
        <div role="group" aria-label="Escolha um mês para ver o valor" className="mt-1 flex h-32 items-stretch">
          {meses.map(mes => {
            const reais = centavosParaReais(mes.despesaCentavos)
            const ativo = mes.mes === destaque
            return (
              <button key={mes.mes} type="button" aria-pressed={ativo} aria-label={`${nomeDoMes(mes.mes)}: ${oculto ? "valor oculto" : formatarCentavosBRL(mes.despesaCentavos)}`}
                onClick={() => setEscolhido(mes.mes)} className="flex min-w-0 flex-1 flex-col items-center justify-end text-[13px] text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                {ativo && !oculto && <span className="whitespace-nowrap font-semibold tabular-nums text-foreground">{semCentavos.format(reais)}</span>}
                <span className={cn("mb-1.5 mt-1 w-6 rounded-t", ativo ? "bg-primary" : "bg-(--gm-barra)")} style={{ height: `${Math.max(2, reais / maior * 68)}px` }} />
                <span className={cn(ativo && "font-bold text-foreground")}>{abreviarMes(mes.mes)}</span>
              </button>
            )
          })}
        </div>
      </div>
    </Secao>
  )
}
