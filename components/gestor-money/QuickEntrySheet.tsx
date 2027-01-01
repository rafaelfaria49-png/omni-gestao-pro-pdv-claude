"use client"

import * as React from "react"
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  ReceiptText,
  Scale,
} from "lucide-react"
import {
  MEIOS_PAGAMENTO_GASTO,
  type ComprovanteUploadDraft,
  type ConsultaFinanceiraSnapshot,
  type MeioPagamentoGasto,
  type OperacaoFeedback,
} from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { parcelasMensais } from "@/lib/gastos/parcelas"
import { vencimentoSeguinte } from "@/lib/gastos/recorrencias-regra"
import { CATEGORIA_TAXA } from "@/lib/gastos/recebimentos-contas"
import { situacaoDoLimite } from "@/lib/gestor-money/limites"
import {
  contaParaMeio,
  formatarCentavosBRL,
  formatarDataBR,
  hojeSaoPaulo,
  meioParaConta,
  parseBRLParaCentavos,
  rotuloMeioPagamento,
} from "@/lib/gestor-money/money"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import { CaixaSelecao, ReceiptAttachmentInput } from "./shared"

export type QuickEntryTab = "despesa" | "receita" | "divida" | "pagamento" | "transferencia"

/** Campos pré-preenchidos (ex.: movimentação capturada no celular). O usuário ainda revisa e confirma. */
export type QuickEntryPreset = {
  descricao?: string
  valorCentavos?: string
  data?: string
  formaPagamento?: MeioPagamentoGasto
}

/** Mesmos nomes dos atalhos do Início. No celular são duas linhas: três abas e depois duas. */
const ABAS: Array<{ valor: QuickEntryTab; rotulo: string; Icone: typeof Scale; colunas: string }> = [
  { valor: "despesa", rotulo: "Gasto", Icone: ArrowUpRight, colunas: "col-span-2" },
  { valor: "receita", rotulo: "Entrada", Icone: ArrowDownLeft, colunas: "col-span-2" },
  { valor: "transferencia", rotulo: "Transferir", Icone: ArrowLeftRight, colunas: "col-span-2" },
  { valor: "divida", rotulo: "A pagar", Icone: Scale, colunas: "col-span-3" },
  { valor: "pagamento", rotulo: "Pagar conta", Icone: ReceiptText, colunas: "col-span-3" },
]

export function centavosParaTexto(c: string): string {
  const n = BigInt(c)
  const reais = n / BigInt(100)
  const resto = (n % BigInt(100)).toString().padStart(2, "0")
  return `${reais.toString()},${resto}`
}

/** A categoria das taxas é preenchida pelo sistema: um gasto comum nunca começa nela. */
const categoriaInicial = (categorias: Array<{ id: string; nome: string }>) => categorias.find((c) => c.nome !== CATEGORIA_TAXA)?.id ?? ""

export function QuickEntrySheet({
  open,
  onOpenChange,
  initialTab = "despesa",
  preset,
  snapshot,
  gateway,
  onSuccess,
  onCriarConta,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialTab?: QuickEntryTab
  preset?: QuickEntryPreset
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
  onCriarConta: () => void
}) {
  const [tab, setTab] = React.useState<QuickEntryTab>(initialTab)
  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const avisoErro = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (error) avisoErro.current?.scrollIntoView?.({ block: "center" })
  }, [error])

  const contasAtivas = React.useMemo(() => snapshot.contas.filter((c) => c.ativo), [snapshot.contas])
  const categoriasDespesa = React.useMemo(
    () => snapshot.categorias.filter((c) => c.ativo && c.natureza === "DESPESA"),
    [snapshot.categorias]
  )
  const categoriasReceita = React.useMemo(
    () => snapshot.categorias.filter((c) => c.ativo && c.natureza === "RECEITA"),
    [snapshot.categorias]
  )
  const dividasAbertas = React.useMemo(
    () => snapshot.dividas.filter((d) => d.status !== "quitada"),
    [snapshot.dividas]
  )

  const hoje = hojeSaoPaulo()

  // Form states
  const [descricao, setDescricao] = React.useState("")
  const [valorTexto, setValorTexto] = React.useState("")
  const [data, setData] = React.useState(hoje)
  const [vencimento, setVencimento] = React.useState(hoje)
  const [liquidadoAgora, setLiquidadoAgora] = React.useState(true)
  const [categoriaId, setCategoriaId] = React.useState("")
  const [carteiraId, setCarteiraId] = React.useState("")
  const [carteiraDestinoId, setCarteiraDestinoId] = React.useState("")
  const [formaPagamento, setFormaPagamento] = React.useState<MeioPagamentoGasto>("pix")
  const [contraparte, setContraparte] = React.useState("")
  const [parcelasTotal, setParcelasTotal] = React.useState("1")
  const [dividaId, setDividaId] = React.useState("")
  const [quitarDivida, setQuitarDivida] = React.useState(false)
  const [comprovante, setComprovante] = React.useState<ComprovanteUploadDraft | undefined>(undefined)
  const [repete, setRepete] = React.useState(false)
  // Uma chave por abertura: confirmar de novo depois de uma falha não cria outra conta fixa.
  const chaveRepeticao = React.useRef("")
  /** O lançamento entrou, mas a repetição falhou: a nova tentativa cria só a repetição. */
  const jaLancado = React.useRef<OperacaoFeedback | null>(null)

  React.useEffect(() => {
    if (!open) return
    setTab(initialTab)
    setError(null)
    setDescricao(preset?.descricao ?? "")
    setValorTexto(preset?.valorCentavos && /^[1-9][0-9]*$/.test(preset.valorCentavos) ? centavosParaTexto(preset.valorCentavos) : "")
    setData(preset?.data && /^\d{4}-\d{2}-\d{2}$/.test(preset.data) ? preset.data : hoje)
    setVencimento(hoje)
    setLiquidadoAgora(true)
    setContraparte("")
    setParcelasTotal("1")
    setQuitarDivida(false)
    setComprovante(undefined)
    setRepete(false)
    chaveRepeticao.current = crypto.randomUUID()
    jaLancado.current = null
    const primeira = contasAtivas[0]?.id ?? ""
    setCarteiraId(preset?.formaPagamento ? contaParaMeio(contasAtivas, primeira, preset.formaPagamento) : primeira)
    setFormaPagamento(preset?.formaPagamento ?? meioParaConta(contasAtivas, primeira, "pix"))
    setCarteiraDestinoId(contasAtivas[1]?.id ?? contasAtivas[0]?.id ?? "")
    const divida = dividasAbertas[0]
    setDividaId(divida?.id ?? "")
    const parcela = initialTab === "pagamento" && !preset?.valorCentavos ? divida?.parcelasAbertas?.[0] : undefined
    if (parcela) setValorTexto(centavosParaTexto(parcela.restanteCentavos))
    const cats = initialTab === "receita" ? categoriasReceita : categoriasDespesa
    setCategoriaId(categoriaInicial(cats))
  }, [open, initialTab, preset, hoje, contasAtivas, categoriasDespesa, categoriasReceita, dividasAbertas])

  React.useEffect(() => {
    if (!open) return
    const cats = tab === "receita" ? categoriasReceita : categoriasDespesa
    if (categoriaId && !cats.some((c) => c.id === categoriaId)) {
      setCategoriaId(categoriaInicial(cats))
    }
  }, [tab, open, categoriasDespesa, categoriasReceita, categoriaId])

  const seletor =
    snapshot.perfil.tipo === "PESSOAL"
      ? ({ tipo: "PESSOAL", perfilId: snapshot.perfil.perfilId } as const)
      : ({ tipo: "EMPRESA", perfilId: snapshot.perfil.perfilId, storeId: snapshot.perfil.storeId } as const)

  const dividaSelecionada = dividasAbertas.find((d) => d.id === dividaId)
  const proximaParcela = dividaSelecionada?.parcelasAbertas?.[0]
  /** Dívida em parcelas já vem com o valor da próxima; um valor trazido do banco continua valendo. */
  const sugerirParcela = (id: string) => {
    if (preset?.valorCentavos) return
    const parcela = dividasAbertas.find((d) => d.id === id)?.parcelasAbertas?.[0]
    setValorTexto(parcela ? centavosParaTexto(parcela.restanteCentavos) : "")
  }

  const trocarAba = (nova: QuickEntryTab) => {
    setTab(nova)
    if (!proximaParcela || preset?.valorCentavos) return
    const sugerido = centavosParaTexto(proximaParcela.restanteCentavos)
    if (nova === "pagamento" && !valorTexto) setValorTexto(sugerido)
    else if (tab === "pagamento" && valorTexto === sugerido) setValorTexto("")
  }

  const numeroParcelas = Number(parcelasTotal)
  const totalDivida = tab === "divida" ? parseBRLParaCentavos(valorTexto) : null
  const planoParcelas = totalDivida && vencimento && Number.isInteger(numeroParcelas) && numeroParcelas > 1 && numeroParcelas <= 120
    && BigInt(totalDivida) >= BigInt(numeroParcelas) ? parcelasMensais(totalDivida, numeroParcelas, vencimento) : null

  const gastoOuEntrada = tab === "despesa" || tab === "receita"
  // Movimentação trazida do banco já aconteceu: sem pagamento ela não vira só uma conta fixa.
  const podeRepetir = gastoOuEntrada && (liquidadoAgora || !preset)
  const repetindo = podeRepetir && repete
  /** Ainda sem pagamento: a própria conta fixa põe a primeira na lista. */
  const soContaFixa = repetindo && !liquidadoAgora
  const base = liquidadoAgora ? data : vencimento
  const primeiroDaRepeticao = repetindo && base ? liquidadoAgora ? vencimentoSeguinte(base, "MENSAL", Number(base.slice(8, 10))) : base : null

  const categoriaEscolhida = tab === "despesa" && liquidadoAgora && data.slice(0, 7) === hoje.slice(0, 7) ? snapshot.categorias.find((c) => c.id === categoriaId) : undefined
  const limite = situacaoDoLimite(categoriaEscolhida, parseBRLParaCentavos(valorTexto) ?? "0")

  const criarRepeticao = (valorCentavos: string) => gateway.criarContaFixa(seletor, {
    natureza: tab === "receita" ? "RECEBER" : "PAGAR", descricao, valorCentavos, valorVaria: false, frequencia: "MENSAL",
    primeiroVencimento: primeiroDaRepeticao!, dia: Number(base.slice(8, 10)),
    categoriaId: categoriaId || undefined, contraparte: contraparte || undefined,
  }, chaveRepeticao.current)

  /** Fechar depois de uma repetição que falhou ainda atualiza a tela com o que já entrou. */
  const fechar = (aberto: boolean) => {
    if (!aberto && jaLancado.current) void onSuccess(jaLancado.current)
    onOpenChange(aberto)
  }

  const concluirRepeticao = async (lancado: OperacaoFeedback) => {
    try {
      await criarRepeticao(parseBRLParaCentavos(valorTexto)!)
    } catch {
      throw new Error(`${tab === "receita" ? "A entrada foi registrada" : "O gasto foi registrado"}, mas a repetição não. Confirme de novo para tentar só a repetição.`)
    }
    jaLancado.current = null
    await onSuccess({ ...lancado, mensagem: `${lancado.mensagem} Vai se repetir todo mês.` })
    onOpenChange(false)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      if (jaLancado.current) {
        await concluirRepeticao(jaLancado.current)
        return
      }
      if (soContaFixa) {
        const centavos = parseBRLParaCentavos(valorTexto)
        if (!centavos || BigInt(centavos) <= BigInt(0)) throw new Error("Informe um valor válido em reais (ex: 125,50).")
        await onSuccess(await criarRepeticao(centavos))
        onOpenChange(false)
        return
      }
      let feedback: OperacaoFeedback

      let documentoIdReal: string | undefined
      if (gateway.mode === "real" && comprovante?.conteudoBase64) {
        const doc = await gateway.enviarComprovante(seletor, {
          nomeArquivo: comprovante.nomeArquivo,
          conteudoBase64: comprovante.conteudoBase64,
        })
        documentoIdReal = doc.id
      }

      if (tab === "despesa") {
        const centavos = parseBRLParaCentavos(valorTexto)
        if (!centavos || BigInt(centavos) <= BigInt(0)) {
          throw new Error("Informe um valor válido em reais (ex: 125,50).")
        }
        feedback = await gateway.registrarDespesa(seletor, {
          descricao,
          valorCentavos: centavos,
          dataGasto: data,
          pagoAgora: liquidadoAgora,
          vencimento: liquidadoAgora ? undefined : vencimento,
          categoriaId,
          carteiraId,
          formaPagamento,
          contraparte: contraparte || undefined,
          comprovante,
          ...(documentoIdReal ? { documentoId: documentoIdReal } : {}),
        })
      } else if (tab === "receita") {
        const centavos = parseBRLParaCentavos(valorTexto)
        if (!centavos || BigInt(centavos) <= BigInt(0)) {
          throw new Error("Informe um valor válido em reais (ex: 1.500,00).")
        }
        feedback = await gateway.registrarReceita(seletor, {
          descricao,
          valorCentavos: centavos,
          dataRecebimento: data,
          recebidoAgora: liquidadoAgora,
          vencimento: liquidadoAgora ? undefined : vencimento,
          categoriaId,
          carteiraId,
          formaPagamento,
          contraparte: contraparte || undefined,
          comprovante,
        })
      } else if (tab === "divida") {
        const centavos = parseBRLParaCentavos(valorTexto)
        if (!centavos || BigInt(centavos) <= BigInt(0)) {
          throw new Error("Informe o valor original da dívida.")
        }
        feedback = await gateway.registrarDivida(seletor, {
          credor: contraparte,
          descricao,
          valorOriginalCentavos: centavos,
          vencimento,
          parcelasTotal: Math.max(1, Number(parcelasTotal) || 1),
          categoriaId,
          comprovante,
          ...(documentoIdReal ? { documentoId: documentoIdReal } : {}),
        })
      } else if (tab === "pagamento") {
        if (!dividaId) throw new Error("Selecione a dívida para registrar o pagamento.")
        const centavos = quitarDivida ? undefined : parseBRLParaCentavos(valorTexto) ?? undefined
        if (!quitarDivida && (!centavos || BigInt(centavos) <= BigInt(0))) {
          throw new Error("Informe o valor do pagamento ou marque Quitar tudo que falta.")
        }
        // Conta fixa de valor variável: o valor pago é o valor da conta deste mês.
        const previsto = Boolean(centavos && dividaSelecionada?.contaFixa?.valorEstimado)
        if (previsto) await gateway.informarValorConta(seletor, { tituloId: dividaId, natureza: "PAGAR", valorCentavos: centavos! })
        feedback = await gateway.pagarDivida(seletor, {
          dividaId,
          quitar: quitarDivida || previsto,
          valorCentavos: previsto ? undefined : centavos,
          carteiraId,
          formaPagamento,
          dataPagamento: data,
          observacao: descricao || undefined,
          comprovante,
          ...(documentoIdReal ? { documentoId: documentoIdReal } : {}),
        })
      } else {
        const centavos = parseBRLParaCentavos(valorTexto)
        if (!centavos || BigInt(centavos) <= BigInt(0)) {
          throw new Error("Informe o valor da transferência.")
        }
        feedback = await gateway.transferir(seletor, {
          carteiraOrigemId: carteiraId,
          carteiraDestinoId,
          valorCentavos: centavos,
          dataTransferencia: data,
          descricao: descricao || "Transferência entre contas",
          comprovante,
        })
      }

      if (repetindo) {
        jaLancado.current = feedback
        await concluirRepeticao(feedback)
        return
      }
      await onSuccess(feedback)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível registrar o lançamento.")
    } finally {
      setSubmitting(false)
    }
  }

  const categoriasAtuais = tab === "receita" ? categoriasReceita : categoriasDespesa
  /** Sem conta não há de onde o dinheiro sair: melhor avisar antes de a pessoa preencher tudo. */
  const faltaConta = contasAtivas.length < (tab === "transferencia" ? 2 : tab === "divida" ? 0 : 1)

  return (
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent
        className="gm-toque max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto rounded-3xl! p-4! dark:bg-background max-sm:bottom-0 max-sm:top-auto max-sm:max-w-none max-sm:translate-y-0 max-sm:rounded-b-none! max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]! sm:max-w-[540px] sm:p-6! [&_[data-slot=input]]:bg-card [&>button:last-child]:right-1! [&>button:last-child]:top-1! [&>button:last-child]:p-3.5"
        data-testid="quick-entry-dialog"
      >
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="font-display text-xl! font-semibold tracking-tight">Lançamento rápido</DialogTitle>
          <DialogDescription className="text-sm!">
            Este lançamento será registrado no perfil <strong>{snapshot.perfil.nomeExibicao}</strong>.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => trocarAba(v as QuickEntryTab)} className="w-full">
          <TabsList className="grid h-auto w-full grid-cols-6 rounded-2xl p-1! [--density-control-text:0.8125rem] sm:flex">
            {ABAS.map(({ valor, rotulo, Icone, colunas }) => (
              <TabsTrigger key={valor} value={valor} className={cn("h-auto min-h-11! min-w-0 px-1! sm:min-w-fit", colunas)} data-testid={`qe-tab-${valor}`}>
                <Icone aria-hidden="true" />{rotulo}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {faltaConta ? (
          <div data-testid="qe-falta-conta" className="rounded-[1.25rem] border border-border bg-card px-4 py-5 text-center">
            <p className="text-lg font-semibold">{contasAtivas.length === 0 ? "Primeiro, crie uma conta" : "Crie mais uma conta para transferir"}</p>
            <p className="mt-1 text-[15px] text-muted-foreground">É o banco, a carteira ou o caixa onde o seu dinheiro fica.</p>
            <Button type="button" className="gm-toque-principal mt-4 font-semibold" onClick={onCriarConta}>Ir para Contas</Button>
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          {tab === "pagamento" && (
            <div className="space-y-3 rounded-[1.25rem] border border-border bg-card p-3.5">
              <div className="space-y-1.5">
                <Label htmlFor="qe-divida">Qual conta?</Label>
                {dividasAbertas.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Nenhuma conta em aberto neste perfil.</p>
                ) : (
                  <CaixaSelecao
                    id="qe-divida"
                    value={dividaId}
                    onChange={(e) => {
                      setDividaId(e.target.value)
                      sugerirParcela(e.target.value)
                    }}
                  >
                    {!dividaId && <option value="">Selecione a conta</option>}
                    {dividasAbertas.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.credor === d.descricao ? "" : `${d.credor} · `}{d.descricao} ({d.contaFixa?.valorEstimado ? "cerca de" : "falta"} {formatarCentavosBRL(d.saldoRestanteCentavos)})
                      </option>
                    ))}
                  </CaixaSelecao>
                )}
              </div>
              {dividaSelecionada && (
                <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
                  {proximaParcela && (
                    <>
                      <dt className="text-muted-foreground">
                        Parcela {proximaParcela.numero}/{dividaSelecionada.parcelasTotal}, vence {formatarDataBR(proximaParcela.vencimento)}
                      </dt>
                      <dd className="text-right font-semibold tabular-nums">{formatarCentavosBRL(proximaParcela.restanteCentavos)}</dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">Falta pagar no total</dt>
                  <dd className="text-right font-semibold tabular-nums">{formatarCentavosBRL(dividaSelecionada.saldoRestanteCentavos)}</dd>
                </dl>
              )}
              <div className="flex min-h-11 items-center justify-between gap-3">
                <Label htmlFor="qe-quitar" className="min-h-11 min-w-0 flex-1 text-[15px]! font-semibold">
                  Quitar tudo que falta
                </Label>
                <Switch
                  id="qe-quitar"
                  checked={quitarDivida}
                  onCheckedChange={setQuitarDivida}
                />
              </div>
            </div>
          )}

          {tab === "divida" && (
            <div className="space-y-1.5">
              <Label htmlFor="qe-credor">Para quem</Label>
              <Input
                id="qe-credor"
                placeholder="Ex: Banco, fornecedor, loja"
                value={contraparte}
                onChange={(e) => setContraparte(e.target.value)}
                required
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className={tab === "pagamento" && quitarDivida ? "sm:col-span-2" : ""}>
              <Label htmlFor="qe-descricao">
                {tab === "pagamento" ? "Observação (opcional)" : "Descrição"}
              </Label>
              <Input
                id="qe-descricao"
                data-testid="qe-input-descricao"
                placeholder={
                  tab === "transferencia"
                    ? "Ex: Reserva para Pix"
                    : tab === "receita"
                      ? "Ex: Consultoria técnica"
                      : "Ex: Compras da semana"
                }
                value={descricao}
                onChange={(e) => setDescricao(e.target.value)}
                required={tab !== "pagamento"}
                className="mt-1.5"
              />
            </div>

            {!(tab === "pagamento" && quitarDivida) && (
              <div>
                <Label htmlFor="qe-valor">{tab === "divida" ? "Valor total (R$)" : "Valor (R$)"}</Label>
                <Input
                  id="qe-valor"
                  data-testid="qe-input-valor"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={valorTexto}
                  onChange={(e) => setValorTexto(e.target.value)}
                  required
                  className="mt-1.5 font-display font-semibold tabular-nums"
                />
              </div>
            )}
          </div>

          {tab === "transferencia" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="qe-origem">Conta de origem</Label>
                <CaixaSelecao id="qe-origem" value={carteiraId} onChange={(e) => setCarteiraId(e.target.value)}>
                  {!carteiraId && <option value="">Origem</option>}
                  {contasAtivas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome} ({formatarCentavosBRL(c.saldoCentavos)})
                    </option>
                  ))}
                </CaixaSelecao>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="qe-destino">Conta de destino</Label>
                <CaixaSelecao id="qe-destino" value={carteiraDestinoId} onChange={(e) => setCarteiraDestinoId(e.target.value)}>
                  {!carteiraDestinoId && <option value="">Destino</option>}
                  {contasAtivas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome} ({formatarCentavosBRL(c.saldoCentavos)})
                    </option>
                  ))}
                </CaixaSelecao>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {tab !== "pagamento" && (
                <div className="space-y-1.5">
                  <Label htmlFor="qe-categoria">Categoria</Label>
                  <CaixaSelecao id="qe-categoria" value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
                    <option value="">Sem categoria</option>
                    {categoriasAtuais.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </CaixaSelecao>
                  {limite && limite.tom !== "normal" && (
                    <p role="status" data-testid="qe-limite" className={cn("text-sm", limite.tom === "atraso" ? "text-(--gm-atraso-texto)" : "text-(--gm-aviso-texto)")}>
                      {limite.tom === "atraso" ? `Com este gasto, passa ${formatarCentavosBRL(limite.restaCentavos.replace("-", ""))} do limite do mês.`
                        : `Com este gasto, chega a ${Math.round(limite.percentual)}% do limite do mês.`}
                    </p>
                  )}
                </div>
              )}

              {tab !== "divida" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="qe-conta">{tab === "receita" ? "Conta de entrada" : "Conta / carteira"}</Label>
                  <CaixaSelecao id="qe-conta" value={carteiraId} onChange={(e) => { const id = e.target.value; setCarteiraId(id); setFormaPagamento((meio) => meioParaConta(contasAtivas, id, meio)) }}>
                    {!carteiraId && <option value="">Selecione a conta</option>}
                    {contasAtivas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome} ({formatarCentavosBRL(c.saldoCentavos)})
                      </option>
                    ))}
                  </CaixaSelecao>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="qe-parcelas">Número de parcelas</Label>
                  <Input
                    id="qe-parcelas"
                    type="number"
                    min={1}
                    max={120}
                    value={parcelasTotal}
                    onChange={(e) => setParcelasTotal(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {tab !== "divida" && (
              <div className="space-y-1.5">
                <Label htmlFor="qe-data">Data</Label>
                <Input
                  id="qe-data"
                  type="date"
                  value={data}
                  onChange={(e) => setData(e.target.value)}
                  required
                />
              </div>
            )}

            {(tab === "divida" || ((tab === "despesa" || tab === "receita") && !liquidadoAgora)) && (
              <div className="space-y-1.5">
                <Label htmlFor="qe-vencimento">{tab === "divida" && numeroParcelas > 1 ? "Primeiro vencimento" : "Vencimento"}</Label>
                <Input
                  id="qe-vencimento"
                  type="date"
                  value={vencimento}
                  onChange={(e) => setVencimento(e.target.value)}
                  required
                />
              </div>
            )}

            {(tab === "despesa" || tab === "receita" || tab === "pagamento") && (
              <div className="space-y-1.5">
                <Label htmlFor="qe-meio">Meio de pagamento</Label>
                <CaixaSelecao id="qe-meio" value={formaPagamento} onChange={(e) => { const meio = e.target.value as MeioPagamentoGasto; setFormaPagamento(meio); setCarteiraId((id) => contaParaMeio(contasAtivas, id, meio)) }}>
                  {MEIOS_PAGAMENTO_GASTO.map((m) => (
                    <option key={m} value={m}>
                      {rotuloMeioPagamento(m)}
                    </option>
                  ))}
                </CaixaSelecao>
              </div>
            )}
          </div>

          {planoParcelas && (
            <p data-testid="qe-plano-parcelas" className="rounded-[1.25rem] border border-border bg-card px-3.5 py-3 text-sm text-muted-foreground">
              <strong className="block text-[15px] font-semibold text-foreground tabular-nums">
                {planoParcelas[0].valorCentavos === planoParcelas[1].valorCentavos
                  ? `${planoParcelas.length}x de ${formatarCentavosBRL(planoParcelas[0].valorCentavos)}`
                  : `1ª de ${formatarCentavosBRL(planoParcelas[0].valorCentavos)} e ${planoParcelas.length - 1}x de ${formatarCentavosBRL(planoParcelas[1].valorCentavos)}`}
              </strong>
              Uma conta por mês, de {formatarDataBR(planoParcelas[0].vencimento)} a {formatarDataBR(planoParcelas[planoParcelas.length - 1].vencimento)}.
            </p>
          )}

          {(tab === "despesa" || tab === "receita") && (
            <label className="flex items-center justify-between gap-3 rounded-[1.25rem] border border-border bg-card px-3.5 py-3">
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold">
                  {tab === "despesa" ? "Já foi pago?" : "Já foi recebido?"}
                </span>
                <span className="block text-sm text-muted-foreground">
                  {liquidadoAgora
                    ? "O saldo da conta muda agora."
                    : `Fica como conta em aberto até ${tab === "despesa" ? "o pagamento" : "o recebimento"}.`}
                </span>
              </span>
              <Switch checked={liquidadoAgora} onCheckedChange={setLiquidadoAgora} />
            </label>
          )}

          {podeRepetir && (
            <label className="flex items-center justify-between gap-3 rounded-[1.25rem] border border-border bg-card px-3.5 py-3">
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold">Repete todo mês?</span>
                <span className="block text-sm text-muted-foreground">
                  {!primeiroDaRepeticao ? "Entra sozinha na lista a cada mês."
                    : liquidadoAgora ? `A próxima fica para ${formatarDataBR(primeiroDaRepeticao)}.` : `Todo dia ${Number(base.slice(8, 10))}, a partir de ${formatarDataBR(primeiroDaRepeticao)}.`}
                </span>
              </span>
              <Switch checked={repete} onCheckedChange={setRepete} data-testid="qe-repete" />
            </label>
          )}

          {!soContaFixa && <div className="space-y-1.5">
            <Label>Comprovante (opcional)</Label>
            <ReceiptAttachmentInput
              value={comprovante}
              onChange={setComprovante}
              disabled={submitting}
              storageDiagnostico={snapshot.storageDiagnostico}
              mode={gateway.mode}
            />
          </div>}

          {error && (
            <div ref={avisoErro} role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
              {error}
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="bg-card font-semibold"
              onClick={() => fechar(false)}
              disabled={submitting}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              className="gm-toque-principal font-semibold"
              disabled={submitting || (tab === "pagamento" && dividasAbertas.length === 0)}
              data-testid="qe-submit-button"
            >
              {submitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              )}
              Confirmar lançamento
            </Button>
          </div>
        </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
