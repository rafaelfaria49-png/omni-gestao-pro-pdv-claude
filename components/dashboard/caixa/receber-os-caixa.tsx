"use client"

// Receber O.S. no caixa (login do caixa, que não entra em Operações). Só chama as ações oficiais
// do perfil Caixa: localizar a O.S. da loja, receber no caixa aberto, entregar e reimprimir.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import Link from "next/link"
import { Loader2, Lock, PackageCheck, Printer, Search, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ParcelasCreditoSelect } from "@/components/dashboard/vendas/parcelas-credito-select"
import { CaixaDeOutroV3, useCaixaParaReceberV3 } from "@/components/operacoes-v3/components/CaixaDeOutroV3"
import { ReciboPreviewV3 } from "@/components/operacoes-v3/components/print/ReciboPreviewV3"
import { StatusBadgeV3 } from "@/components/operacoes-v3/components/StatusBadgeV3"
import { formatBRL } from "@/components/operacoes-v3/lib/format"
import { useToast } from "@/hooks/use-toast"
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro"
import { useLojaAtiva } from "@/lib/loja-ativa"
import { entregarOSNoCaixaV3ComResultado, receberOSNoCaixaV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions"
import { buscarOSNoCaixaV3, comprovanteOSNoCaixaV3, resumoOSNoCaixaV3, sessoesCaixaParaReceberOSV3, type OSCaixaResumoV3 } from "@/lib/operacoes-v3/caixa-os-actions"
import { FORMAS_RECEBIMENTO_V3, parcelasDaLinhaV3, validarRecebimentoV3, type ComprovanteReciboV3, type FormaRecebimentoV3 } from "@/lib/operacoes-v3/payment-model"
import type { CaixaSessaoV3 } from "@/lib/operacoes-v3/pdv-servico-actions"
import { formatarVencimentoV3, gerarOperacaoIdV3, parseValorDigitadoV3 } from "@/lib/operacoes-v3/recebimento-misto-model"
import { cn } from "@/lib/utils"

const FORMAS = FORMAS_RECEBIMENTO_V3.filter((f) => f.suportada)
const cartao = "min-w-0 rounded-xl border border-border bg-card p-4"
const paraCampo = (v: number) => v.toFixed(2).replace(".", ",")

export function ReceberOSCaixa() {
  const { lojaAtivaId } = useLojaAtiva()
  return <ReceberOSCaixaDaLoja key={lojaAtivaId ?? ""} storeId={lojaAtivaId ?? null} />
}

function ReceberOSCaixaDaLoja({ storeId }: { storeId: string | null }) {
  const [propria, setPropria] = useState<CaixaSessaoV3 | null>(null)
  const caixa = useCaixaParaReceberV3(storeId, propria)
  const [termo, setTermo] = useState("")
  const [buscando, setBuscando] = useState(false)
  const [lista, setLista] = useState<OSCaixaResumoV3[] | null>(null)
  const [os, setOs] = useState<OSCaixaResumoV3 | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [recibo, setRecibo] = useState<ComprovanteReciboV3 | null>(null)

  useEffect(() => {
    if (!storeId) return
    let vivo = true
    sessoesCaixaParaReceberOSV3(storeId)
      .then((l) => {
        const minha = l.find((s) => s.propria)
        if (vivo) setPropria(minha ? { aberta: true, sessaoId: minha.sessaoId, operador: minha.operador, abertaEm: minha.abertaEm } : { aberta: false })
      })
      .catch(() => vivo && setPropria({ aberta: false }))
    return () => {
      vivo = false
    }
  }, [storeId])

  const buscar = async (e: FormEvent) => {
    e.preventDefault()
    if (!storeId || buscando) return
    if (termo.trim().length < 2) {
      setErro("Escreva pelo menos 2 letras do nome ou o número da O.S.")
      return
    }
    setBuscando(true)
    setErro(null)
    setOs(null)
    try {
      setLista(await buscarOSNoCaixaV3(storeId, termo))
    } catch (falha) {
      setLista(null)
      setErro(mensagemErroCadastro(falha, "Não foi possível buscar. Confira se o seu usuário pode receber O.S. no caixa."))
    } finally {
      setBuscando(false)
    }
  }

  const reler = useCallback(
    async (osId: string) => {
      if (!storeId) return
      try {
        const atual = await resumoOSNoCaixaV3(storeId, osId)
        setOs(atual)
        setLista((l) => l?.map((o) => (o.osId === osId ? atual : o)) ?? null)
      } catch {
        setErro("Não foi possível atualizar a O.S. Busque de novo antes de receber.")
        setOs(null)
      }
    },
    [storeId],
  )

  const sessao = caixa.sessao
  return (
    <div className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-foreground">Receber O.S.</h1>
        <p className="text-sm text-muted-foreground">Receba e entregue ordens de serviço no caixa.</p>
      </div>

      <div role="status" className={cn("flex min-w-0 items-start gap-2 rounded-xl border px-4 py-3 text-sm text-foreground", sessao?.aberta ? "border-success/30 bg-success/5" : "border-warning/40 bg-warning/10")}>
        {sessao?.aberta ? <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /> : <Lock className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />}
        <div className="min-w-0">
          {propria === null ? (
            "Verificando o caixa…"
          ) : caixa.deOutro || (!sessao?.aberta && caixa.outros.length > 0) ? (
            <CaixaDeOutroV3 storeId={storeId} caixa={caixa} />
          ) : sessao?.aberta ? (
            "O seu caixa está aberto."
          ) : (
            <>
              O caixa está fechado.{" "}
              <Link href="/dashboard/vendas" className="font-semibold text-primary underline-offset-2 hover:underline">
                Abrir o caixa no PDV
              </Link>
            </>
          )}
        </div>
      </div>

      <form onSubmit={buscar} className={cn(cartao, "flex flex-wrap items-end gap-3")}>
        <div className="min-w-0 flex-1 basis-60 space-y-1.5">
          <Label htmlFor="receber-os-busca">Cliente ou número da O.S.</Label>
          <Input id="receber-os-busca" autoFocus value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Maria ou 00012" />
        </div>
        <Button type="submit" disabled={buscando || !storeId}>
          {buscando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />} Buscar
        </Button>
        {erro ? <p role="alert" className="basis-full text-sm text-destructive">{erro}</p> : null}
      </form>

      {os && storeId ? (
        <OSSelecionada key={os.osId} storeId={storeId} os={os} sessaoId={sessao?.aberta ? sessao.sessaoId ?? null : null} onVoltar={() => setOs(null)} onMudou={() => reler(os.osId)} onRecibo={setRecibo} />
      ) : lista ? (
        <div className={cn(cartao, "p-0")}>
          {lista.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">Nenhuma O.S. encontrada com esse nome ou número.</p>
          ) : (
            <ul className="divide-y divide-border">
              {lista.map((o) => (
                <li key={o.osId}>
                  <button type="button" onClick={() => setOs(o)} className="flex w-full min-w-0 items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40">
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                        {o.numero} <StatusBadgeV3 status={o.status} />
                      </span>
                      <span className="block truncate text-sm text-muted-foreground">{[o.cliente, o.equipamento].filter(Boolean).join(", ")}</span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{o.saldo ? `Falta ${formatBRL(o.saldo)}` : o.total ? "Pago" : "Sem valor"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <ReciboPreviewV3 recibo={recibo} onClose={() => setRecibo(null)} />
    </div>
  )
}

function OSSelecionada({ storeId, os, sessaoId, onVoltar, onMudou, onRecibo }: {
  storeId: string
  os: OSCaixaResumoV3
  sessaoId: string | null
  onVoltar: () => void
  onMudou: () => Promise<void>
  onRecibo: (r: ComprovanteReciboV3) => void
}) {
  const { toast } = useToast()
  const saldo = os.saldo ?? 0
  const [forma, setForma] = useState<FormaRecebimentoV3 | "">("")
  const [valorStr, setValorStr] = useState(saldo > 0 ? paraCampo(saldo) : "")
  const [parcelas, setParcelas] = useState<number | undefined>(undefined)
  const [quem, setQuem] = useState("")
  const [ocupado, setOcupado] = useState<"receber" | "entregar" | "recibo" | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  // A mesma confirmação reenviada (resposta perdida) nunca cobra duas vezes: o número só muda com o conteúdo.
  const operacao = useRef<{ chave: string; id: string } | null>(null)

  useEffect(() => {
    setValorStr(saldo > 0 ? paraCampo(saldo) : "")
  }, [saldo])

  const encerrada = os.status === "cancelada"
  const valor = (parseValorDigitadoV3(valorStr.replace(/R\$|\s/g, "")) ?? 0) / 100
  const veredito = validarRecebimentoV3(valor, saldo)
  const podeReceber = !!forma && veredito.ok && !!sessaoId && !ocupado

  const receber = async () => {
    if (!podeReceber || !forma || !sessaoId) return
    const chave = JSON.stringify([forma, valor, parcelas ?? 1, sessaoId, saldo])
    if (operacao.current?.chave !== chave) operacao.current = { chave, id: gerarOperacaoIdV3() }
    setOcupado("receber")
    setErro(null)
    try {
      const r = await receberOSNoCaixaV3ComResultado(storeId, os.osId, {
        valor,
        forma,
        ...parcelasDaLinhaV3({ forma, parcelasCartao: parcelas }),
        sessaoId,
        operacaoId: operacao.current.id,
        saldoEsperado: saldo,
      })
      if (!r.ok) {
        setErro(r.mensagem)
        return
      }
      operacao.current = null
      setForma("")
      setParcelas(undefined)
      onRecibo(r.valor.recibo)
      toast({ title: r.valor.jaRegistrado ? "Este recebimento já estava registrado." : `Recebido ${formatBRL(r.valor.valorRecebido)}.` })
      await onMudou()
    } catch (falha) {
      setErro(mensagemErroCadastro(falha, "Não houve resposta. Toque em Receber de novo: o mesmo recebimento não é cobrado duas vezes."))
    } finally {
      setOcupado(null)
    }
  }

  const entregar = async () => {
    if (ocupado) return
    setOcupado("entregar")
    setErro(null)
    try {
      const r = await entregarOSNoCaixaV3ComResultado(storeId, os.osId, { recebidoPor: quem.trim() || undefined })
      if (!r.ok) {
        setErro(r.mensagem)
        return
      }
      toast({ title: "Entrega registrada.", description: r.aviso })
      await onMudou()
    } catch (falha) {
      setErro(mensagemErroCadastro(falha, "Não foi possível registrar a entrega. Atualize e confira a O.S."))
    } finally {
      setOcupado(null)
    }
  }

  const reimprimir = async () => {
    if (ocupado) return
    setOcupado("recibo")
    setErro(null)
    try {
      const r = await comprovanteOSNoCaixaV3(storeId, os.osId)
      if (r.disponivel) onRecibo(r.recibo)
      else setErro(r.mensagem)
    } catch (falha) {
      setErro(mensagemErroCadastro(falha, "Não foi possível abrir o comprovante."))
    } finally {
      setOcupado(null)
    }
  }

  const entregue = os.status === "entregue"
  return (
    <section aria-label={`O.S. ${os.numero}`} className={cn(cartao, "flex flex-col gap-5")}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-foreground">
            {os.numero} <StatusBadgeV3 status={os.status} />
          </h2>
          <p className="break-words text-sm text-muted-foreground">{[os.cliente, os.equipamento].filter(Boolean).join(", ")}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onVoltar}>
          Voltar à lista
        </Button>
      </div>

      <dl className="grid grid-cols-3 gap-3 text-sm">
        {([["Total", os.total], ["Recebido", os.recebido], ["Falta", os.saldo]] as const).map(([rotulo, v]) => (
          <div key={rotulo} className="min-w-0">
            <dt className="text-muted-foreground">{rotulo}</dt>
            <dd className="truncate text-lg font-semibold tabular-nums text-foreground">{v == null ? "Sem valor" : formatBRL(v)}</dd>
          </div>
        ))}
      </dl>
      {os.saldoAPrazo ? (
        <p className="text-sm text-muted-foreground">
          Combinado para pagar depois: {formatBRL(os.saldoAPrazo.valor)}
          {os.saldoAPrazo.vencimento ? `, até ${formatarVencimentoV3(os.saldoAPrazo.vencimento)}` : ""}.
        </p>
      ) : null}

      {encerrada ? (
        <p className="text-sm text-muted-foreground">Esta O.S. foi cancelada.</p>
      ) : os.total == null ? (
        <p className="text-sm text-muted-foreground">Esta O.S. ainda não tem valor aprovado para receber. Peça para quem cuida das ordens de serviço.</p>
      ) : saldo > 0 ? (
        <div className="flex min-w-0 flex-col gap-3">
          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-sm font-medium text-foreground">Forma de pagamento</legend>
            <div className="flex flex-wrap gap-2">
              {FORMAS.map((f) => (
                <Button key={f.value} type="button" variant={forma === f.value ? "default" : "outline"} aria-pressed={forma === f.value} onClick={() => setForma(f.value)}>
                  {f.label}
                </Button>
              ))}
            </div>
          </fieldset>
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="min-w-0 basis-44 space-y-1.5">
              <Label htmlFor="receber-os-valor">Valor</Label>
              <Input id="receber-os-valor" inputMode="decimal" value={valorStr} onChange={(e) => setValorStr(e.target.value)} className="tabular-nums" />
            </div>
            {forma === "credito" ? (
              <div className="space-y-1.5">
                <Label htmlFor="receber-os-parcelas">Parcelas</Label>
                <ParcelasCreditoSelect id="receber-os-parcelas" value={parcelas} onChange={setParcelas} className="h-9" />
              </div>
            ) : null}
            <Button type="button" disabled={!podeReceber} onClick={() => void receber()}>
              {ocupado === "receber" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Wallet className="h-4 w-4" aria-hidden />}
              Receber {veredito.ok ? formatBRL(valor) : ""}
            </Button>
          </div>
          {!sessaoId ? (
            <p className="text-sm text-muted-foreground">Para receber, é preciso um caixa aberto.</p>
          ) : !veredito.ok && valorStr.trim() ? (
            <p className="text-sm text-muted-foreground">{veredito.motivo}</p>
          ) : (
            <p className="text-sm text-muted-foreground">Para juntar duas formas, receba uma parte de cada vez.</p>
          )}
        </div>
      ) : null}

      {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}

      {encerrada ? null : entregue ? (
        <p className="text-sm text-foreground">O aparelho já foi entregue.</p>
      ) : os.entregavel ? (
        <div className="flex min-w-0 flex-wrap items-end gap-3 border-t border-border pt-4">
          <div className="min-w-0 flex-1 basis-56 space-y-1.5">
            <Label htmlFor="receber-os-quem">Quem veio buscar</Label>
            <Input id="receber-os-quem" value={quem} onChange={(e) => setQuem(e.target.value)} placeholder={os.cliente} />
          </div>
          <Button type="button" disabled={!!ocupado} onClick={() => void entregar()}>
            {ocupado === "entregar" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PackageCheck className="h-4 w-4" aria-hidden />} Registrar entrega
          </Button>
        </div>
      ) : (
        <p className="border-t border-border pt-4 text-sm text-muted-foreground">
          {os.status !== "pronta" && os.status !== "recebida" ? "O aparelho ainda não está pronto para entregar." : saldo > 0 ? "Para entregar, receba o que falta." : os.motivoBloqueioEntrega}
        </p>
      )}

      {(os.recebido ?? 0) > 0 ? (
        <Button type="button" variant="outline" className="self-start" disabled={!!ocupado} onClick={() => void reimprimir()}>
          <Printer className="h-4 w-4" aria-hidden /> Comprovante do último recebimento
        </Button>
      ) : null}
    </section>
  )
}
