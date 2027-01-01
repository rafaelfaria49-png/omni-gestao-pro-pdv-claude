"use client"

import * as React from "react"
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Download, Loader2, Paperclip, PenLine, ReceiptText, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import type { ConsultaFinanceiraSnapshot, OperacaoFeedback } from "@/lib/gestor-money/contracts"
import { MEIOS_PAGAMENTO_GASTO } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, formatarTamanhoArquivo, hojeSaoPaulo, parseBRLParaCentavos } from "@/lib/gestor-money/money"
import {
  historicoMovimentacoesDemonstracao,
  horaMovimentacao,
  rotuloDia,
  rotuloFormaMovimentacao,
  rotulosMovimentacao,
  rotulosSituacaoMovimentacao,
  type AjusteMovimentacao,
  type MovimentacaoHistorico,
  type PeriodoMovimentacoes,
  type ReferenciaMovimentacao,
} from "@/lib/gestor-money/transactions"
import { cn } from "@/lib/utils"
import { TirarDaLista, usePagarConta, useReceberConta } from "./ContaEmAberto"
import { CaixaSelecao, CategoryIcon, comSinal, FOLHA, Picote, seletorDoPerfil, VALOR_OCULTO, ValorGrande } from "./shared"

export { seletorDoPerfil }

const ROTULOS_REFERENCIA: Record<ReferenciaMovimentacao["tipo"], string> = {
  venda: "Venda vinculada",
  ordem_servico: "Ordem de serviço vinculada",
  movimento_original: "Lançamento original",
  correcao: "Lançamento corrigido",
}
const TITULOS = { ...rotulosMovimentacao, despesa: "Gasto", receita: "Entrada" }

const ehObrigacao = (linha: MovimentacaoHistorico) => linha.classe === "a_pagar" || linha.classe === "a_receber"
const contaVisivel = (linha: MovimentacaoHistorico) =>
  linha.sentidos.filter(conta => conta.id).map(conta => conta.nome).join(linha.classe === "transferencia" ? " → " : " e ")

/** Histórico do perfil no período; refaz a consulta quando os dados do painel são atualizados. */
export function useMovimentacoes(snapshot: ConsultaFinanceiraSnapshot, gateway: GestorMoneyGateway, periodo: PeriodoMovimentacoes) {
  const { dataInicio, dataFim } = periodo
  const [tentativa, setTentativa] = React.useState(0)
  const chave = `${snapshot.perfil.perfilId}:${dataInicio}:${dataFim}:${snapshot.asOf}:${tentativa}`
  const [resultado, setResultado] = React.useState<{ chave: string; linhas: MovimentacaoHistorico[]; erro?: boolean }>()

  React.useEffect(() => {
    const control = new AbortController()
    const intervalo = { dataInicio, dataFim }
    const buscar = async () => {
      try {
        if (!gateway.obterMovimentacoes && gateway.mode === "real") throw new Error("O histórico está indisponível.")
        const linhas = gateway.obterMovimentacoes
          ? await gateway.obterMovimentacoes(seletorDoPerfil(snapshot), intervalo, control.signal)
          : historicoMovimentacoesDemonstracao(snapshot, intervalo)
        if (!control.signal.aborted) setResultado({ chave, linhas })
      } catch {
        if (!control.signal.aborted) setResultado({ chave, linhas: [], erro: true })
      }
    }
    void buscar()
    return () => control.abort()
  }, [chave, gateway, dataInicio, dataFim, snapshot])

  const atual = resultado?.chave === chave ? resultado : undefined
  return { linhas: atual?.linhas, erro: Boolean(atual?.erro), tentarNovamente: () => setTentativa(n => n + 1) }
}

export function TransactionRow({ linha, icones, oculto, onAbrir }: {
  linha: MovimentacaoHistorico
  /** Ícone de cada categoria do perfil. */
  icones: ReadonlyMap<string, string>
  oculto: boolean
  onAbrir: () => void
}) {
  const obrigacao = ehObrigacao(linha)
  const transferencia = linha.classe === "transferencia"
  const sentido = transferencia || obrigacao ? null : linha.sentidos[0].sentido
  const vencida = linha.situacao === "vencido"
  const categoria = linha.categorias[0]
  const icone = categoria?.id ? icones.get(categoria.id) : undefined
  const detalhes = obrigacao
    ? [rotulosMovimentacao[linha.classe], rotulosSituacaoMovimentacao[linha.situacao]]
    : [linha.formaPagamento && !transferencia ? rotuloFormaMovimentacao(linha.formaPagamento) : linha.classe === "acerto" ? "" : TITULOS[linha.classe], contaVisivel(linha),
      linha.situacao === "realizado" ? "" : rotulosSituacaoMovimentacao[linha.situacao]]
  return (
    <button type="button" aria-haspopup="dialog" onClick={onAbrir}
      className="flex min-h-16 w-full min-w-0 items-center gap-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-ring">
      <span aria-hidden="true" className={cn("grid size-11 shrink-0 place-items-center rounded-2xl",
        sentido === "entrada" ? "bg-accent text-accent-foreground" : "bg-muted text-foreground")}>
        {transferencia ? <ArrowLeftRight className="size-5" />
          : sentido === "entrada" ? <ArrowDownLeft className="size-5" />
            : icone ? <CategoryIcon name={icone} className="size-5" />
              : obrigacao ? <ReceiptText className="size-5" /> : <ArrowUpRight className="size-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex justify-between gap-3 text-[15px] font-semibold leading-snug">
          <span className="line-clamp-3 min-w-0 [overflow-wrap:anywhere]">{linha.descricao || TITULOS[linha.classe]}</span>
          <span className={cn("shrink-0 whitespace-nowrap tabular-nums", sentido === "entrada" && !oculto && "text-primary")}>
            {oculto ? VALOR_OCULTO : sentido ? comSinal(sentido === "entrada" ? BigInt(linha.valorCentavos) : -BigInt(linha.valorCentavos)) : formatarCentavosBRL(linha.valorCentavos)}
          </span>
        </span>
        <span className={cn("flex items-center gap-1.5 text-sm text-muted-foreground", vencida && "font-semibold text-(--gm-atraso-texto)")}>
          <span className="truncate">{detalhes.filter(Boolean).join(" · ")}</span>
          {linha.documentos.length > 0 && <Paperclip role="img" aria-label="Com comprovante" className="size-3.5 shrink-0" />}
        </span>
      </span>
    </button>
  )
}

/** Um movimento aberto, em formato de cupom: os dados em cima, comprovante e ajustes depois do picote. */
export function TransactionSheet({ linha, onFechar, snapshot, gateway, onChanged }: {
  linha: MovimentacaoHistorico | null
  onFechar: () => void
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  // Mantém o último cupom durante a animação de saída.
  const [mostrada, setMostrada] = React.useState(linha)
  if (linha && linha !== mostrada) setMostrada(linha)
  return (
    <Sheet open={Boolean(linha)} onOpenChange={aberto => { if (!aberto) onFechar() }}>
      {/* O foco vai para a folha, e não para o X: aberto pelo toque, o cupom não começa com o botão contornado. */}
      <SheetContent side="bottom" className={cn(FOLHA, "outline-none [&>button:last-child]:right-5 [&>button:last-child]:top-5 [&>button:last-child]:rounded-full")} data-testid="transaction-sheet"
        onOpenAutoFocus={evento => { evento.preventDefault(); (evento.currentTarget as HTMLElement).focus() }}>
        {mostrada && <Cupom key={mostrada.id} linha={mostrada} snapshot={snapshot} gateway={gateway}
          onChanged={async feedback => { onFechar(); await onChanged(feedback) }} />}
      </SheetContent>
    </Sheet>
  )
}

function Cupom({ linha, snapshot, gateway, onChanged }: {
  linha: MovimentacaoHistorico
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onChanged: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [downloadId, setDownloadId] = React.useState<string | null>(null)
  const [erro, setErro] = React.useState("")
  const seletor = seletorDoPerfil(snapshot)
  const podeBaixar = gateway.mode === "synthetic" || Boolean(snapshot.storageDiagnostico?.runtimeLiberado)
  const transferencia = linha.classe === "transferencia"
  const Icone = transferencia ? ArrowLeftRight : linha.sentidos[0].sentido === "entrada" ? ArrowDownLeft : ReceiptText
  const titulo = linha.descricao || TITULOS[linha.classe]
  // Lançamentos só com data ficam registrados à meia-noite: a hora não informa nada.
  const hora = linha.ocorridoEm ? horaMovimentacao(linha.ocorridoEm) : ""
  const dia = rotuloDia(linha.dia, hojeSaoPaulo(new Date(snapshot.asOf)))
  const dados = [
    [linha.ocorridoEm ? "Data" : "Vencimento", hora && hora !== "00:00" ? `${dia}, ${hora}` : dia],
    [linha.sentidos.length > 1 ? "Contas" : "Conta", contaVisivel(linha)],
    ["Pagamento", linha.formaPagamento ? rotuloFormaMovimentacao(linha.formaPagamento) : ""],
    ["Categoria", transferencia ? "" : linha.categorias.map(categoria => categoria.nome).join(", ")],
    ["Contraparte", linha.contraparte !== titulo ? linha.contraparte : ""],
    [linha.classe === "a_receber" ? "Já recebido" : "Já pago", linha.pagoCentavos && linha.pagoCentavos !== "0" ? formatarCentavosBRL(linha.pagoCentavos) : ""],
    ["Valor estornado", linha.compensadoCentavos !== "0" ? formatarCentavosBRL(linha.compensadoCentavos) : ""],
    ["Situação", rotulosSituacaoMovimentacao[linha.situacao]],
  ].filter(([, valor]) => valor)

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

  return (
    <article className="rounded-3xl border border-border bg-card text-card-foreground">
      <div className="px-4 pb-2 pt-4 sm:px-5">
        <p className="flex items-center gap-2 pr-10 text-sm font-semibold text-primary">
          <Icone aria-hidden="true" className="size-4 shrink-0" />{TITULOS[linha.classe]}
        </p>
        <ValorGrande centavos={linha.valorCentavos} className="mt-1 text-4xl" classeCifra="text-xl text-muted-foreground" />
        <SheetTitle className="mt-0.5 break-words text-[15px] font-normal text-muted-foreground">{titulo}</SheetTitle>
        <SheetDescription className="sr-only">Detalhes do movimento</SheetDescription>
        <dl className="mt-2">
          {dados.map(([rotulo, valor]) => (
            <div key={rotulo} className="flex justify-between gap-4 py-1.5 text-[15px]">
              <dt className="shrink-0 text-muted-foreground">{rotulo}</dt>
              <dd className="min-w-0 text-right font-semibold [overflow-wrap:anywhere]">{valor}</dd>
            </div>
          ))}
        </dl>
        {linha.referencias.length > 0 && <ul className="pb-1 text-sm text-muted-foreground">
          {linha.referencias.map(ref => <li key={`${ref.tipo}:${ref.id}`}>{ROTULOS_REFERENCIA[ref.tipo]}</li>)}
        </ul>}
      </div>
      <Picote />
      <div className="space-y-3 px-4 pb-4 pt-2 sm:px-5">
        {linha.documentos.length === 0 ? (
          <p className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground"><Paperclip aria-hidden="true" className="size-4 shrink-0" />Sem comprovante</p>
        ) : (
          <ul>
            {linha.documentos.map(arquivo => <li key={arquivo.id} className="flex min-h-14 items-center gap-3">
              <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-2xl bg-muted"><Paperclip className="size-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{arquivo.nomeArquivo}</span>
                <span className="block text-sm text-muted-foreground">{formatarTamanhoArquivo(arquivo.bytes)}</span>
              </span>
              {podeBaixar && arquivo.estado !== "QUARENTENA" ? (
                <Button type="button" variant="ghost" size="icon" className="w-12 shrink-0" aria-label={`Baixar ${arquivo.nomeArquivo}`}
                  disabled={downloadId !== null} onClick={() => void baixar(arquivo)}>
                  {downloadId === arquivo.id ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Download className="size-5" />}
                </Button>
              ) : <span className="max-w-28 shrink-0 text-right text-xs text-muted-foreground">Download indisponível</span>}
            </li>)}
          </ul>
        )}
        {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        {ehObrigacao(linha) && linha.situacao !== "cancelado" && <AcoesDaConta linha={linha} snapshot={snapshot} gateway={gateway} onPronto={onChanged} />}
        {gateway.ajustarMovimentacao && (linha.estornavelCentavos || linha.podeCorrigirDespesa) && (
          <Ajuste linha={linha} snapshot={snapshot}
            aplicar={ajuste => gateway.ajustarMovimentacao!(seletor, ajuste)} onChanged={onChanged} />
        )}
      </div>
    </article>
  )
}

/** Conta em aberto: pagar ou receber, e tirar da lista quando ainda não teve pagamento. */
function AcoesDaConta({ linha, snapshot, gateway, onPronto }: {
  linha: MovimentacaoHistorico
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onPronto: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [tirando, setTirando] = React.useState(false)
  const contexto = { snapshot, gateway, onPronto }
  const { pagar, folha: folhaPagar } = usePagarConta(contexto)
  const { receber, folha: folhaReceber } = useReceberConta(contexto)
  const [natureza, tituloId] = linha.classe === "a_pagar" ? ["PAGAR", linha.id.slice("PAGAR:".length)] as const : ["RECEBER", linha.id.slice("RECEBER:".length)] as const
  const divida = natureza === "PAGAR" ? snapshot.dividas.find(d => d.id === tituloId && d.status !== "quitada") : undefined
  const titulo = (natureza === "PAGAR" ? snapshot.pagar : snapshot.receber).find(t => t.id === tituloId)
  return (
    <>
      {divida && <Button type="button" className="w-full font-semibold" data-testid="conta-pagar" onClick={() => pagar(divida)}>Pagar</Button>}
      {natureza === "RECEBER" && titulo && <Button type="button" className="w-full font-semibold" data-testid="conta-receber" onClick={() => receber(titulo)}>Marcar como recebido</Button>}
      {(titulo ?? divida)?.podeCancelar && <Button type="button" variant="outline" className="w-full bg-card font-semibold" data-testid="conta-tirar" onClick={() => setTirando(true)}>Tirar da lista</Button>}
      {folhaPagar}
      {folhaReceber}
      <TirarDaLista {...contexto} onFechar={() => setTirando(false)}
        conta={tirando ? { tituloId, natureza, descricao: linha.descricao, valorCentavos: linha.valorCentavos, contaFixa: Boolean((titulo ?? divida)?.contaFixa) } : null} />
    </>
  )
}

function Ajuste({ linha, snapshot, aplicar, onChanged }: {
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
  if (!formOpen) return <Button type="button" variant="outline" className="w-full bg-card font-semibold" onClick={() => setFormOpen(true)}>
    {corrigir ? <><PenLine className="size-4" />Lançar despesa corrigida</> : <><Undo2 className="size-4" />Estornar pagamento</>}
  </Button>
  return <form onSubmit={submit} className="space-y-3 border-t border-border pt-3">
    <p className="text-sm font-semibold">{corrigir ? "Dados da despesa corrigida" : `Estornar ${formatarCentavosBRL(linha.estornavelCentavos)}`}</p>
    <p className="text-sm text-muted-foreground">{corrigir
      ? "A despesa corrigida será registrada como um novo lançamento, vinculado ao original."
      : "O estorno gera uma movimentação de compensação. Se houver uma conta vinculada, seu saldo em aberto será atualizado."}</p>
    <fieldset disabled={ocupado} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-dia`}>Data</Label>
        <Input type="date" id={`${formId}-dia`} required max={hoje} min={corrigir ? undefined : linha.dia}
          value={data} onChange={e => setData(e.target.value)} />
      </div>
      {corrigir ? <>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-valor`}>Valor</Label>
          <Input id={`${formId}-valor`} inputMode="decimal" required value={valor} onChange={e => setValor(e.target.value)} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={`${formId}-descricao`}>Descrição</Label>
          <Input id={`${formId}-descricao`} required minLength={2} maxLength={500}
            value={descricao} onChange={e => setDescricao(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-conta`}>Conta</Label>
          <CaixaSelecao id={`${formId}-conta`} required value={carteiraId} onChange={e => setCarteiraId(e.target.value)}>
            <option value="">Selecione a conta</option>
            {contas.map(conta => <option key={conta.id} value={conta.id}>{conta.nome}</option>)}
          </CaixaSelecao>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-categoria`}>Categoria</Label>
          <CaixaSelecao id={`${formId}-categoria`} value={categoriaId} onChange={e => setCategoriaId(e.target.value)}>
            <option value="">Sem categoria</option>
            {categorias.map(categoria => <option key={categoria.id} value={categoria.id}>{categoria.nome}</option>)}
          </CaixaSelecao>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-meio`}>Meio de pagamento</Label>
          <CaixaSelecao id={`${formId}-meio`} required value={formaPagamento} onChange={e => setFormaPagamento(e.target.value)}>
            <option value="">Selecione</option>
            {MEIOS_PAGAMENTO_GASTO.map(meio => <option key={meio} value={meio}>{rotuloFormaMovimentacao(meio)}</option>)}
          </CaixaSelecao>
        </div>
      </> : <div className="space-y-1.5">
        <Label htmlFor={`${formId}-motivo`}>Motivo do estorno</Label>
        <Input id={`${formId}-motivo`} required minLength={3} maxLength={500} value={motivo} onChange={e => setMotivo(e.target.value)} />
      </div>}
    </fieldset>
    {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
    <div className="grid grid-cols-2 gap-2">
      <Button type="button" variant="outline" className="bg-card" disabled={ocupado} onClick={() => setFormOpen(false)}>Cancelar</Button>
      <Button type="submit" className="font-semibold" disabled={ocupado}>
        {ocupado ? "Registrando…" : corrigir ? "Confirmar correção" : "Confirmar estorno"}
      </Button>
    </div>
  </form>
}
