"use client"

import * as React from "react"
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, Download, List, Loader2, Paperclip, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { ConsultaFinanceiraSnapshot, FinanceiroPerfilSeletor, OperacaoFeedback } from "@/lib/gestor-money/contracts"
import { MEIOS_PAGAMENTO_GASTO } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, formatarDataBR, formatarTamanhoArquivo, hojeSaoPaulo, parseBRLParaCentavos } from "@/lib/gestor-money/money"
import {
  exportarHistoricoCsv,
  filtrarHistoricoMovimentacoes,
  historicoMovimentacoesDemonstracao,
  horaMovimentacao,
  periodoMovimentacoesAtual,
  rotuloFormaMovimentacao,
  rotulosMovimentacao,
  rotulosSituacaoMovimentacao,
  type AjusteMovimentacao,
  type FiltrosMovimentacoes,
  type MovimentacaoHistorico,
  type PeriodoMovimentacoes,
  type ReferenciaMovimentacao,
} from "@/lib/gestor-money/transactions"
import { cn } from "@/lib/utils"
import { EmptyStateCard } from "./shared"

const FILTROS_VAZIOS: FiltrosMovimentacoes = { busca: "", contaId: "", categoriaId: "", tipo: "", situacao: "" }
const LIMITE_PAGINA = 30
const SELECT_CLASS = "h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
const ROTULOS_REFERENCIA: Record<ReferenciaMovimentacao["tipo"], string> = {
  venda: "Venda vinculada",
  ordem_servico: "Ordem de serviço vinculada",
  movimento_original: "Lançamento original",
  correcao: "Lançamento corrigido",
}

function contaVisivel(linha: MovimentacaoHistorico) {
  return linha.sentidos.map(conta => conta.nome).join(" → ")
}

export function TransactionsView({ snapshot, gateway, onChanged }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const { tipo, perfilId, storeId } = snapshot.perfil
  const seletor = React.useMemo<FinanceiroPerfilSeletor>(() => tipo === "PESSOAL"
    ? { tipo, perfilId } : { tipo, perfilId, storeId }, [tipo, perfilId, storeId])
  const [periodo, setPeriodo] = React.useState(() => periodoMovimentacoesAtual(snapshot.asOf))
  const [rascunhoPeriodo, setRascunhoPeriodo] = React.useState(periodo)
  const [filtros, setFiltros] = React.useState(FILTROS_VAZIOS)
  const [limite, setLimite] = React.useState(LIMITE_PAGINA)
  const [aberto, setAberto] = React.useState<string | null>(null)
  const [atualizacao, setAtualizacao] = React.useState(0)
  const [erroPeriodo, setErroPeriodo] = React.useState("")
  const chaveConsulta = `${perfilId}:${periodo.dataInicio}:${periodo.dataFim}:${snapshot.asOf}:${atualizacao}`
  const [resultado, setResultado] = React.useState<{ chave: string; linhas: MovimentacaoHistorico[]; erro?: string }>()
  const atual = resultado?.chave === chaveConsulta ? resultado : undefined
  const linhas = React.useMemo(() => atual ? filtrarHistoricoMovimentacoes(atual.linhas, filtros) : [], [atual, filtros])

  React.useEffect(() => {
    const control = new AbortController()
    const buscar = async () => {
      try {
        if (!gateway.obterMovimentacoes && gateway.mode === "real") throw new Error("O histórico está indisponível.")
        const rows = gateway.obterMovimentacoes
          ? await gateway.obterMovimentacoes(seletor, periodo, control.signal)
          : historicoMovimentacoesDemonstracao(snapshot, periodo)
        if (!control.signal.aborted) setResultado({ chave: chaveConsulta, linhas: rows })
      } catch {
        if (!control.signal.aborted) {
          setResultado({ chave: chaveConsulta, linhas: [], erro: "Não foi possível carregar o histórico deste perfil." })
        }
      }
    }
    void buscar()
    return () => control.abort()
  }, [chaveConsulta, gateway, periodo, seletor, snapshot])

  const mudarFiltro = <K extends keyof FiltrosMovimentacoes>(campo: K, valor: FiltrosMovimentacoes[K]) => {
    setFiltros(atuais => ({ ...atuais, [campo]: valor }))
    setLimite(LIMITE_PAGINA)
    setAberto(null)
  }

  const aplicarPeriodo = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!rascunhoPeriodo.dataInicio || !rascunhoPeriodo.dataFim || rascunhoPeriodo.dataInicio > rascunhoPeriodo.dataFim) {
      setErroPeriodo("A data inicial deve ser anterior ou igual à data final.")
      return
    }
    setErroPeriodo("")
    setLimite(LIMITE_PAGINA)
    setAberto(null)
    setPeriodo(rascunhoPeriodo)
  }

  const exportar = () => {
    const url = URL.createObjectURL(new Blob([exportarHistoricoCsv(linhas)], { type: "text/csv;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `movimentacoes-${tipo.toLowerCase()}-${periodo.dataInicio}-${periodo.dataFim}.csv`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <section className="min-w-0 space-y-5" aria-labelledby="gm-transactions-title" data-testid="gestor-money-movimentacoes">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="gm-transactions-title" className="font-display text-xl font-bold text-foreground">Movimentações</h2>
          <p className="mt-1 text-sm text-muted-foreground">Acompanhe o que entrou, o que saiu e o que ainda está em aberto.</p>
        </div>
        <Button type="button" variant="outline" className="h-11 self-start sm:self-auto" onClick={exportar} disabled={!linhas.length}>
          <Download aria-hidden="true" className="size-4" />
          Exportar CSV
        </Button>
      </header>

      <div className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
        <form onSubmit={aplicarPeriodo} className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          {([{ key: "dataInicio", label: "De" }, { key: "dataFim", label: "Até" }] as const).map(({ key, label }) => (
            <div key={key} className="min-w-0 space-y-1.5">
              <Label htmlFor={`gm-transactions-${key}`}>{label}</Label>
              <Input id={`gm-transactions-${key}`} type="date" required className="h-11 min-w-0 px-2"
                value={rascunhoPeriodo[key]} onChange={e => setRascunhoPeriodo(atual => ({ ...atual, [key]: e.target.value }))} />
            </div>
          ))}
          <Button type="submit" variant="secondary" className="col-span-2 h-11 sm:col-span-1">Aplicar período</Button>
          {erroPeriodo && <p role="alert" className="col-span-full text-sm text-destructive">{erroPeriodo}</p>}
        </form>
        <div className="space-y-1.5">
          <Label htmlFor="gm-transactions-search">Buscar no histórico</Label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="gm-transactions-search" type="search" placeholder="Descrição, conta ou referência"
              className="h-11 pl-9" value={filtros.busca} onChange={e => mudarFiltro("busca", e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="gm-transactions-conta">Conta</Label>
            <select id="gm-transactions-conta" className={SELECT_CLASS} value={filtros.contaId} onChange={e => mudarFiltro("contaId", e.target.value)}>
              <option value="">Todas as contas</option>
              {snapshot.contas.map(conta => <option key={conta.id} value={conta.id}>{conta.nome}</option>)}
            </select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="gm-transactions-categoria">Categoria</Label>
            <select id="gm-transactions-categoria" className={SELECT_CLASS} value={filtros.categoriaId} onChange={e => mudarFiltro("categoriaId", e.target.value)}>
              <option value="">Todas as categorias</option>
              {snapshot.categorias.map(categoria => <option key={categoria.id} value={categoria.id}>{categoria.nome}</option>)}
            </select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="gm-transactions-tipo">Tipo</Label>
            <select id="gm-transactions-tipo" className={SELECT_CLASS} value={filtros.tipo}
              onChange={e => mudarFiltro("tipo", e.target.value as FiltrosMovimentacoes["tipo"])}>
              <option value="">Todos os tipos</option>
              <option value="entrada">Entradas de dinheiro</option>
              <option value="saida">Saídas de dinheiro</option>
              {Object.entries(rotulosMovimentacao).map(([valor, label]) => <option key={valor} value={valor}>{label}</option>)}
            </select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="gm-transactions-situacao">Situação</Label>
            <select id="gm-transactions-situacao" className={SELECT_CLASS} value={filtros.situacao}
              onChange={e => mudarFiltro("situacao", e.target.value as FiltrosMovimentacoes["situacao"])}>
              <option value="">Todas as situações</option>
              {Object.entries(rotulosSituacaoMovimentacao).map(([valor, label]) => <option key={valor} value={valor}>{label}</option>)}
            </select>
          </div>
        </div>
      </div>

      {!atual && (
        <p role="status" className="flex items-center gap-2 px-1 py-4 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Carregando movimentações…
        </p>
      )}
      {atual?.erro && (
        <EmptyStateCard icon={<List className="size-5" />} title="Histórico indisponível" description={atual.erro}
          actionLabel="Tentar novamente" onAction={() => setAtualizacao(n => n + 1)} />
      )}
      {atual && !atual.erro && !linhas.length && (
        <EmptyStateCard icon={<List className="size-5" />} title="Nenhum lançamento encontrado"
          description="Altere o período, a busca ou os filtros para consultar outros lançamentos." />
      )}
      {linhas.length > 0 && (
        <div className="space-y-3">
          <p aria-live="polite" className="px-1 text-sm tabular-nums text-muted-foreground">
            {linhas.length} {linhas.length === 1 ? "lançamento" : "lançamentos"} de {formatarDataBR(periodo.dataInicio)} a {formatarDataBR(periodo.dataFim)}
          </p>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {linhas.slice(0, limite).map((linha, i) => {
              const expandido = aberto === linha.id
              return <TransactionRow key={linha.id} linha={linha} expandido={expandido} showDay={i === 0 || linhas[i - 1].dia !== linha.dia}
                alternar={() => setAberto(expandido ? null : linha.id)} snapshot={snapshot} gateway={gateway} seletor={seletor} onChanged={onChanged} />
            })}
          </ul>
          {linhas.length > limite && (
            <Button variant="outline" type="button" className="h-11" onClick={() => setLimite(n => n + LIMITE_PAGINA)}>
              Mostrar mais lançamentos
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

function TransactionRow({ linha, expandido, showDay, alternar, snapshot, gateway, seletor, onChanged }: {
  linha: MovimentacaoHistorico
  expandido: boolean
  showDay: boolean
  alternar: () => void
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  seletor: FinanceiroPerfilSeletor
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const detalheId = React.useId()
  const sentido = linha.sentidos[0].sentido
  const transferencia = linha.classe === "transferencia"
  const Icon = transferencia ? ArrowLeftRight : sentido === "entrada" ? ArrowDownLeft : sentido === "saida" ? ArrowUpRight : List
  const prefixo = transferencia ? "" : sentido === "entrada" ? "+" : sentido === "saida" ? "−" : ""
  return (
    <li>
      {showDay && <p className="bg-muted/40 px-4 py-2.5 text-sm font-semibold text-foreground first:rounded-t-2xl">{formatarDataBR(linha.dia)}</p>}
      <button type="button" aria-expanded={expandido} aria-controls={detalheId} onClick={alternar}
        className="flex w-full items-center gap-2 px-3 py-3 text-left transition-colors hover:bg-muted/30 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring sm:gap-3 sm:px-4">
        <span className={cn("hidden size-9 shrink-0 place-items-center rounded-xl sm:grid",
          !transferencia && sentido === "entrada" ? "bg-primary/12 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
          <Icon aria-hidden className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-semibold text-foreground">{linha.descricao || rotulosMovimentacao[linha.classe]}</span>
          <span className="mt-0.5 block break-words text-xs text-muted-foreground">
            {rotulosMovimentacao[linha.classe]} · {contaVisivel(linha)}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className={cn("block text-sm font-bold tabular-nums", !transferencia && sentido === "entrada"
            ? "text-emerald-700 dark:text-emerald-300" : "text-foreground")}>{prefixo}{formatarCentavosBRL(linha.valorCentavos)}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{rotulosSituacaoMovimentacao[linha.situacao]}</span>
        </span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground motion-safe:transition-transform", expandido && "rotate-180")} />
      </button>
      <div id={detalheId} hidden={!expandido}>
        {expandido && <TransactionDetail linha={linha} snapshot={snapshot} gateway={gateway} seletor={seletor} onChanged={onChanged} />}
      </div>
    </li>
  )
}

function TransactionDetail({ linha, snapshot, gateway, seletor, onChanged }: {
  linha: MovimentacaoHistorico
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  seletor: FinanceiroPerfilSeletor
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [downloadId, setDownloadId] = React.useState<string | null>(null)
  const [erro, setErro] = React.useState("")
  const podeBaixar = gateway.mode === "synthetic" || Boolean(snapshot.storageDiagnostico?.runtimeLiberado)
  const baixar = async (arquivo: MovimentacaoHistorico["documentos"][number]) => {
    setErro("")
    setDownloadId(arquivo.id)
    try {
      const { signedUrl } = await gateway.obterDownloadComprovante(seletor, arquivo.id)
      const link = document.createElement("a")
      link.href = signedUrl
      link.target = "_blank"
      link.rel = "noopener noreferrer"
      link.download = arquivo.nomeArquivo
      link.click()
    } catch {
      setErro("Não foi possível baixar este comprovante.")
    } finally {
      setDownloadId(null)
    }
  }
  return <div className="space-y-4 border-t border-border/70 bg-muted/20 px-4 py-4 sm:pl-16">
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{linha.ocorridoEm ? "Data da movimentação" : "Vencimento"}</dt>
        <dd className="mt-0.5 break-words font-medium">{formatarDataBR(linha.dia)}{linha.ocorridoEm ? ` · ${horaMovimentacao(linha.ocorridoEm)}` : ""}</dd>
      </div>
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">Categoria</dt>
        <dd className="mt-0.5 break-words font-medium">{linha.categorias.map(categoria => categoria.nome).join(", ")}</dd>
      </div>
      {linha.formaPagamento && <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">Meio de pagamento</dt>
        <dd className="mt-0.5 break-words font-medium">{rotuloFormaMovimentacao(linha.formaPagamento)}</dd>
      </div>}
      {linha.contraparte && <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">Contraparte</dt>
        <dd className="mt-0.5 break-words font-medium">{linha.contraparte}</dd>
      </div>}
      {linha.pagoCentavos && linha.pagoCentavos !== "0" && <div>
        <dt className="text-xs text-muted-foreground">{linha.classe === "a_receber" ? "Já recebido" : "Já pago"}</dt>
        <dd className="mt-0.5 font-medium tabular-nums">{formatarCentavosBRL(linha.pagoCentavos)}</dd>
      </div>}
      {linha.compensadoCentavos !== "0" && <div>
        <dt className="text-xs text-muted-foreground">Valor estornado</dt>
        <dd className="mt-0.5 font-medium tabular-nums">{formatarCentavosBRL(linha.compensadoCentavos)}</dd>
      </div>}
    </dl>
    {linha.referencias.length > 0 && <ul className="space-y-1 text-xs font-medium text-muted-foreground">
      {linha.referencias.map(ref => <li key={`${ref.tipo}:${ref.id}`}>{ROTULOS_REFERENCIA[ref.tipo]}</li>)}
    </ul>}
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <Paperclip aria-hidden className="size-4" /> Comprovantes
      </p>
      {linha.documentos.length === 0 ? <p className="text-xs text-muted-foreground">Nenhum comprovante vinculado.</p> : (
        <ul className="space-y-2">
          {linha.documentos.map(arquivo => <li key={arquivo.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
            <div className="min-w-0">
              <p className="break-words text-sm font-medium">{arquivo.nomeArquivo}</p>
              <p className="text-xs text-muted-foreground">{formatarTamanhoArquivo(arquivo.bytes)}</p>
            </div>
            {podeBaixar && arquivo.estado !== "QUARENTENA" ? (
              <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" aria-label={`Baixar ${arquivo.nomeArquivo}`}
                disabled={downloadId !== null} onClick={() => void baixar(arquivo)}>
                {downloadId === arquivo.id ? <Loader2 className="size-4 motion-safe:animate-spin" /> : <Download className="size-4" />}
              </Button>
            ) : <p className="max-w-28 shrink-0 text-right text-xs text-muted-foreground">Download indisponível</p>}
          </li>)}
        </ul>
      )}
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
    </div>
    {gateway.ajustarMovimentacao && (linha.estornavelCentavos || linha.podeCorrigirDespesa) && (
      <TransactionAdjustment linha={linha} snapshot={snapshot}
        aplicar={ajuste => gateway.ajustarMovimentacao!(seletor, ajuste)} onChanged={onChanged} />
    )}
  </div>
}

function TransactionAdjustment({ linha, snapshot, aplicar, onChanged }: {
  linha: MovimentacaoHistorico
  snapshot: ConsultaFinanceiraSnapshot
  aplicar: (ajuste: AjusteMovimentacao) => Promise<OperacaoFeedback>
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const corrigir = linha.podeCorrigirDespesa
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf))
  const contas = snapshot.contas.filter(c => c.ativo && c.tipoG002 !== "credito")
  const categorias = snapshot.categorias.filter(c => c.ativo && c.natureza === "DESPESA")
  const [formOpen, setFormOpen] = React.useState(false)
  const [ocupado, setOcupado] = React.useState(false)
  const [erro, setErro] = React.useState("")
  const [data, setData] = React.useState(hoje)
  const [motivo, setMotivo] = React.useState("")
  const [descricao, setDescricao] = React.useState(linha.descricao)
  const [valor, setValor] = React.useState(formatarCentavosBRL(linha.valorCentavos))
  const [carteiraId, setCarteiraId] = React.useState(contas.find(c => c.id === linha.sentidos[0].id)?.id ?? "")
  const [categoriaId, setCategoriaId] = React.useState(categorias.find(c => c.id === linha.categorias[0]?.id)?.id ?? "")
  const [formaPagamento, setFormaPagamento] = React.useState(linha.formaPagamento ?? "")
  const ultimaTentativa = React.useRef<{ corpo: string; chave: string } | null>(null)
  const formId = React.useId()
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (ocupado) return
    setErro("")
    const valorCentavos = corrigir ? parseBRLParaCentavos(valor) : linha.estornavelCentavos
    if (!valorCentavos || BigInt(valorCentavos) <= BigInt(0)) {
      setErro("Informe um valor maior que zero.")
      return
    }
    const base = { movimentoId: linha.id, data, valorCentavos }
    const campos = corrigir ? { ...base, tipo: "corrigir" as const, descricao, carteiraId, formaPagamento, categoriaId: categoriaId || undefined }
      : { ...base, tipo: "estornar" as const, motivo }
    const corpo = JSON.stringify(campos)
    if (ultimaTentativa.current?.corpo !== corpo) ultimaTentativa.current = { corpo, chave: crypto.randomUUID() }
    setOcupado(true)
    try {
      const feedback = await aplicar({ ...campos, chave: ultimaTentativa.current.chave })
      setFormOpen(false)
      await onChanged(feedback)
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir o ajuste.")
    } finally {
      setOcupado(false)
    }
  }
  if (!formOpen) return <Button type="button" variant="outline" className="h-11" onClick={() => setFormOpen(true)}>
    {corrigir ? "Lançar despesa corrigida" : "Estornar pagamento"}
  </Button>
  return <form onSubmit={submit} className="space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
    <p className="text-sm font-semibold">{corrigir ? "Dados da despesa corrigida" : `Estornar ${formatarCentavosBRL(linha.estornavelCentavos)}`}</p>
    <p className="text-sm text-muted-foreground">{corrigir
      ? "A despesa corrigida será registrada como um novo lançamento, vinculado ao original."
      : "O estorno gera uma movimentação de compensação. Se houver uma conta vinculada, seu saldo em aberto será atualizado."}</p>
    <fieldset disabled={ocupado} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-dia`}>Data</Label>
        <Input type="date" id={`${formId}-dia`} required max={hoje} min={corrigir ? undefined : linha.dia}
          className="h-11" value={data} onChange={e => setData(e.target.value)} />
      </div>
      {corrigir ? <>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-valor`}>Valor</Label>
          <Input id={`${formId}-valor`} inputMode="decimal" required className="h-11" value={valor} onChange={e => setValor(e.target.value)} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={`${formId}-descricao`}>Descrição</Label>
          <Input id={`${formId}-descricao`} required minLength={2} maxLength={500} className="h-11"
            value={descricao} onChange={e => setDescricao(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-conta`}>Conta</Label>
          <select id={`${formId}-conta`} required className={SELECT_CLASS} value={carteiraId} onChange={e => setCarteiraId(e.target.value)}>
            <option value="">Selecione a conta</option>
            {contas.map(conta => <option key={conta.id} value={conta.id}>{conta.nome}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-categoria`}>Categoria</Label>
          <select id={`${formId}-categoria`} className={SELECT_CLASS} value={categoriaId} onChange={e => setCategoriaId(e.target.value)}>
            <option value="">Sem categoria</option>
            {categorias.map(categoria => <option key={categoria.id} value={categoria.id}>{categoria.nome}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-meio`}>Meio de pagamento</Label>
          <select id={`${formId}-meio`} required className={SELECT_CLASS} value={formaPagamento} onChange={e => setFormaPagamento(e.target.value)}>
            <option value="">Selecione</option>
            {MEIOS_PAGAMENTO_GASTO.map(meio => <option key={meio} value={meio}>{rotuloFormaMovimentacao(meio)}</option>)}
          </select>
        </div>
      </> : <div className="space-y-1.5">
        <Label htmlFor={`${formId}-motivo`}>Motivo do estorno</Label>
        <Input id={`${formId}-motivo`} required minLength={3} maxLength={500} className="h-11" value={motivo} onChange={e => setMotivo(e.target.value)} />
      </div>}
    </fieldset>
    {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" className="h-11" disabled={ocupado} onClick={() => setFormOpen(false)}>Cancelar</Button>
      <Button type="submit" className="h-11" disabled={ocupado}>
        {ocupado ? "Registrando…" : corrigir ? "Confirmar correção" : "Confirmar estorno"}
      </Button>
    </div>
  </form>
}
