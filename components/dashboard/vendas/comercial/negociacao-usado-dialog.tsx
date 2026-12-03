"use client"

/**
 * "Usado como parte do pagamento" na Venda Completa (recurso `sales.tradeIn` · VC-06).
 *
 * Avalia o aparelho usado, mostra o plano (venda integral, crédito do usado, a receber) e envia
 * TUDO de uma vez para `POST /api/comercial/negociacao` — aquisição do usado + crédito + venda numa
 * única transação do servidor. Esta tela nunca chama `finalizeSaleTransaction` para o mesmo carrinho
 * (sem venda dupla). Somente online. A chave da operação nasce na 1ª tentativa e é reutilizada nas
 * seguintes até o servidor confirmar (resposta perdida = o reenvio devolve a mesma negociação).
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { Loader2, Repeat } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { normalizeDocDigits } from "@/lib/cpf"
import { generateClientSaleId } from "@/lib/vendas/local-sale-identity"
import type { SaleLineRecord } from "@/lib/operations-sale-types"
import { ApiError, apiComercial } from "@/components/aparelhos/comercial/api"
import {
  CONDICOES_USADO,
  DOC_ORIGEM_USADO,
  FORMAS_RESTANTE_USADO,
  USADO_FORM_VAZIO,
  centavosDoTexto,
  liquidacaoUsadoPrevia,
  pagamentosRestantesUsado,
  planoUsadoNaVenda,
  textosLiquidacaoUsado,
  validarUsadoForm,
  type CondicaoUsado,
  type DocOrigemUsado,
  type FormaRestanteUsado,
  type LiquidacaoUsado,
  type UsadoForm,
} from "../venda-completa-comercial"

const brlC = (c: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(c / 100)

export type NegociacaoResultado = {
  replay: boolean
  aparelhoId: string
  venda: { id: string; pedidoId: string } | null
  dados: {
    protocolo: string
    pedidoId: string
    creditoId: string
    tituloId: string | null
    valorUsadoCentavos: number
    creditoAplicadoCentavos: number
    diferencaClienteCentavos: number
    aReceberCentavos: number
    /** Situação por lado (cliente × loja). Ausente em respostas anteriores a este contrato. */
    liquidacao?: LiquidacaoUsado
  }
}

export type NegociacaoConcluida = {
  resultado: NegociacaoResultado
  usado: { marca: string; modelo: string; armazenamento: string }
  formas: Array<{ forma: FormaRestanteUsado; label: string; valor: number }>
  destinoDiferenca: UsadoForm["diferencaAFavorDoCliente"]
}

type Props = {
  open: boolean
  onOpenChange: (v: boolean) => void
  storeId: string
  cliente: { id: string; name: string; document?: string | null } | null
  /** Total da venda (reais), igual ao do carrinho. */
  total: number
  /** Linhas EXATAMENTE como a finalização monta (mesmo contrato do motor). */
  montarLinhas: () => { ok: true; lines: SaleLineRecord[] } | { ok: false; error: string }
  sessaoId: string | null
  terminalId: string | null
  /** Motivo que impede a negociação neste carrinho (retroativa, brinde…), ou null. */
  bloqueio: string | null
  onConcluida: (r: NegociacaoConcluida) => void
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false))
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener("online", on)
    window.addEventListener("offline", off)
    return () => {
      window.removeEventListener("online", on)
      window.removeEventListener("offline", off)
    }
  }, [])
  return online
}

export function NegociacaoUsadoDialog({ open, onOpenChange, storeId, cliente, total, montarLinhas, sessaoId, terminalId, bloqueio, onConcluida }: Props) {
  const online = useOnline()
  const [form, setForm] = useState<UsadoForm>(USADO_FORM_VAZIO)
  const [valores, setValores] = useState<Partial<Record<FormaRestanteUsado, string>>>({})
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState("")
  /** Chave da operação: viva até o servidor confirmar (reenvio com a MESMA chave). */
  const operationIdRef = useRef<string | null>(null)
  /** A última tentativa ficou sem resposta (pode ter sido gravada): a chave não pode ser trocada. */
  const [resultadoDesconhecido, setResultadoDesconhecido] = useState(false)

  const valorUsadoCentavos = centavosDoTexto(form.valorAvaliado) ?? 0
  const plano = useMemo(() => planoUsadoNaVenda(total, valorUsadoCentavos), [total, valorUsadoCentavos])
  const valoresNum = useMemo(() => {
    const out: Partial<Record<FormaRestanteUsado, number>> = {}
    for (const { forma } of FORMAS_RESTANTE_USADO) {
      const raw = valores[forma]
      if (raw === undefined || raw.trim() === "") continue
      const c = centavosDoTexto(raw)
      out[forma] = c === null ? Number.NaN : c / 100
    }
    return out
  }, [valores])
  // Usado cobre tudo: nada a receber (valores digitados antes ficam fora do envio).
  const pagamentos = pagamentosRestantesUsado(plano.aReceberCentavos, plano.aReceberCentavos > 0 ? valoresNum : {})
  const docCliente = normalizeDocDigits(cliente?.document ?? "")
  const liquidacao = textosLiquidacaoUsado(liquidacaoUsadoPrevia(plano, form.diferencaAFavorDoCliente))

  const motivo = (() => {
    if (bloqueio) return bloqueio
    if (!online) return "Sem conexão: a negociação de usado é registrada somente online."
    if (!cliente?.id) return "Selecione o cliente cadastrado (o vendedor do usado)."
    if (docCliente.length !== 11 && docCliente.length !== 14) return "Cadastre o CPF/CNPJ do cliente: a compra do usado exige documento do vendedor."
    if (!(total > 0)) return "Adicione os itens da venda."
    const u = validarUsadoForm(form)
    if (!u.ok) return u.error
    if (!pagamentos.ok) return pagamentos.error
    if (plano.aReceberCentavos > 0 && !sessaoId) return "Abra o caixa: a diferença paga pelo cliente entra no caixa de hoje."
    return ""
  })()

  const set = <K extends keyof UsadoForm>(k: K, v: UsadoForm[K]) => setForm((f) => ({ ...f, [k]: v }))

  const fechar = (v: boolean) => {
    if (enviando) return
    if (!v) {
      setErro("")
      // Sem tentativa pendente de resposta: a próxima abertura é uma operação nova.
      if (!resultadoDesconhecido) operationIdRef.current = null
    }
    onOpenChange(v)
  }

  const preencherRestante = (forma: FormaRestanteUsado) => {
    const outros = FORMAS_RESTANTE_USADO.filter((f) => f.forma !== forma)
      .reduce((s, f) => s + Math.round((Number.isFinite(valoresNum[f.forma]) ? valoresNum[f.forma] ?? 0 : 0) * 100), 0)
    const resto = Math.max(0, plano.aReceberCentavos - outros)
    setValores((v) => ({ ...v, [forma]: (resto / 100).toFixed(2).replace(".", ",") }))
  }

  async function confirmar() {
    if (motivo || enviando || !cliente || !pagamentos.ok) return
    const u = validarUsadoForm(form)
    if (!u.ok) return
    const linhas = montarLinhas()
    if (!linhas.ok) {
      setErro(linhas.error)
      return
    }
    if (!operationIdRef.current) operationIdRef.current = generateClientSaleId()
    setEnviando(true)
    setErro("")
    try {
      const r = await apiComercial<NegociacaoResultado & { ok: true }>(storeId, "/negociacao", {
        method: "POST",
        body: {
          operationId: operationIdRef.current,
          clienteId: cliente.id,
          valorUsadoCentavos: u.valorUsadoCentavos,
          documentoOrigemTipo: form.documentoOrigemTipo,
          documentoOrigemNumero: form.documentoOrigemNumero.trim(),
          diferencaAFavorDoCliente: form.diferencaAFavorDoCliente,
          aparelho: {
            marca: form.marca.trim(),
            modelo: form.modelo.trim(),
            armazenamento: form.armazenamento.trim(),
            cor: form.cor.trim(),
            condicao: form.condicao,
            imei1: form.imei1.trim(),
            serial: form.serial.trim(),
            // Checklist livre da avaliação vai no estado físico da unidade (até 300 caracteres no servidor).
            estadoFisico: form.checklist.trim().slice(0, 300),
            observacoes: form.observacoes.trim(),
          },
          venda: {
            at: new Date().toISOString(),
            total,
            lines: linhas.lines,
            paymentBreakdown: pagamentos.paymentBreakdown,
            sessaoId,
            terminalId,
          },
        },
      })
      setResultadoDesconhecido(false)
      operationIdRef.current = null
      onConcluida({
        resultado: r,
        usado: { marca: form.marca.trim(), modelo: form.modelo.trim(), armazenamento: form.armazenamento.trim() },
        formas: FORMAS_RESTANTE_USADO.filter((f) => (pagamentos.paymentBreakdown[f.forma] ?? 0) > 0)
          .map((f) => ({ forma: f.forma, label: f.label, valor: pagamentos.paymentBreakdown[f.forma] ?? 0 })),
        destinoDiferenca: form.diferencaAFavorDoCliente,
      })
      setForm(USADO_FORM_VAZIO)
      setValores({})
      onOpenChange(false)
    } catch (e) {
      if (e instanceof ApiError) {
        // Recusa do servidor ANTES do COMMIT (transação atômica): nada foi gravado. 5xx = desconhecido.
        setResultadoDesconhecido(e.status >= 500)
        setErro(e.message)
      } else {
        setResultadoDesconhecido(true)
        setErro("Sem resposta do servidor. A negociação pode ter sido registrada: tente de novo — o reenvio usa a mesma operação e não duplica.")
      }
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent className="max-h-[92vh] w-[calc(100vw-2rem)] max-w-2xl overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Repeat className="h-4 w-4" /> Usado como parte do pagamento</DialogTitle>
          <DialogDescription>
            O usado é comprado do cliente (entra em avaliação, fora do estoque vendável) e o valor abate esta venda.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4 text-xs">
          <section className="min-w-0 space-y-2">
            <p className="font-semibold text-foreground">Aparelho usado</p>
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              <Campo id="usado-marca" label="Marca *" value={form.marca} onChange={(v) => set("marca", v)} />
              <Campo id="usado-modelo" label="Modelo *" value={form.modelo} onChange={(v) => set("modelo", v)} />
              <Campo id="usado-armazenamento" label="Armazenamento" value={form.armazenamento} onChange={(v) => set("armazenamento", v)} placeholder="Ex.: 128 GB" />
              <Campo id="usado-cor" label="Cor" value={form.cor} onChange={(v) => set("cor", v)} />
              <Campo id="usado-imei" label="IMEI" value={form.imei1} onChange={(v) => set("imei1", v)} inputMode="numeric" />
              <Campo id="usado-serial" label="Número de série" value={form.serial} onChange={(v) => set("serial", v)} />
              <div className="min-w-0 space-y-1">
                <Label htmlFor="usado-condicao" className="text-[11px] text-muted-foreground">Condição *</Label>
                <select
                  id="usado-condicao"
                  value={form.condicao}
                  onChange={(e) => set("condicao", e.target.value as CondicaoUsado)}
                  className="h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                >
                  {CONDICOES_USADO.map((c) => <option key={c.condicao} value={c.condicao}>{c.label}</option>)}
                </select>
              </div>
              <Campo id="usado-valor" label="Valor avaliado (R$) *" value={form.valorAvaliado} onChange={(v) => set("valorAvaliado", v)} inputMode="decimal" placeholder="0,00" />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="usado-checklist" className="text-[11px] text-muted-foreground">Checklist da avaliação</Label>
              <Textarea id="usado-checklist" rows={2} maxLength={300} value={form.checklist} onChange={(e) => set("checklist", e.target.value)}
                placeholder="Tela, bateria, câmeras, botões, Face ID/biometria…" className="min-h-0 border-border bg-background text-xs" />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="usado-obs" className="text-[11px] text-muted-foreground">Observações</Label>
              <Textarea id="usado-obs" rows={2} maxLength={600} value={form.observacoes} onChange={(e) => set("observacoes", e.target.value)}
                className="min-h-0 border-border bg-background text-xs" />
            </div>
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="usado-doc-tipo" className="text-[11px] text-muted-foreground">Documento de origem</Label>
                <select
                  id="usado-doc-tipo"
                  value={form.documentoOrigemTipo}
                  onChange={(e) => set("documentoOrigemTipo", e.target.value as DocOrigemUsado)}
                  className="h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                >
                  {DOC_ORIGEM_USADO.map((d) => <option key={d.tipo} value={d.tipo}>{d.label}</option>)}
                </select>
              </div>
              {form.documentoOrigemTipo !== "declaracao_procedencia" && (
                <Campo id="usado-doc-numero" label="Número do documento *" value={form.documentoOrigemNumero} onChange={(v) => set("documentoOrigemNumero", v)} />
              )}
            </div>
          </section>

          <section className="min-w-0 space-y-1.5 rounded-lg border border-border bg-card p-3" aria-label="Plano da negociação">
            <p className="font-semibold text-foreground">Plano</p>
            <Linha label="Venda integral" valor={brlC(plano.totalCentavos)} />
            <Linha label="Crédito do usado" valor={`− ${brlC(plano.creditoAplicadoCentavos)}`} />
            <Linha label="A receber do cliente" valor={brlC(plano.aReceberCentavos)} forte />
            {plano.diferencaClienteCentavos > 0 && (
              <div className="min-w-0 space-y-1.5 border-t border-border pt-2">
                <Linha label="Diferença a favor do cliente" valor={brlC(plano.diferencaClienteCentavos)} forte />
                <div role="radiogroup" aria-label="Destino da diferença" className="grid min-w-0 gap-1.5 sm:grid-cols-2">
                  {([
                    { v: "credito_loja", label: "Crédito na loja", hint: "Vira saldo do cliente para próximas compras." },
                    { v: "conta_pagar", label: "Pagar ao cliente", hint: "Gera conta a pagar no Financeiro (sem saída de dinheiro aqui)." },
                  ] as const).map((o) => (
                    <button key={o.v} type="button" role="radio" aria-checked={form.diferencaAFavorDoCliente === o.v}
                      onClick={() => set("diferencaAFavorDoCliente", o.v)}
                      className={cn("min-w-0 rounded-md border px-2 py-1.5 text-left",
                        form.diferencaAFavorDoCliente === o.v ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-secondary")}>
                      <span className="block font-medium">{o.label}</span>
                      <span className="block text-[10px]">{o.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {valorUsadoCentavos > 0 && (
              <div className="min-w-0 space-y-0.5 border-t border-border pt-2 text-[11px]" aria-label="Situação após registrar">
                <p className="text-foreground">{liquidacao.cliente}</p>
                {liquidacao.loja && <p className="text-muted-foreground">{liquidacao.loja}</p>}
              </div>
            )}
          </section>

          {plano.aReceberCentavos > 0 && (
            <section className="min-w-0 space-y-2" aria-label="Pagamento do restante">
              <p className="font-semibold text-foreground">Pagamento do restante ({brlC(plano.aReceberCentavos)})</p>
              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                {FORMAS_RESTANTE_USADO.map((f) => (
                  <div key={f.forma} className="min-w-0 space-y-1">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <Label htmlFor={`usado-pg-${f.forma}`} className="text-[11px] text-muted-foreground">{f.label}</Label>
                      <button type="button" onClick={() => preencherRestante(f.forma)} className="shrink-0 text-[10px] text-primary hover:underline">
                        Restante
                      </button>
                    </div>
                    <Input id={`usado-pg-${f.forma}`} inputMode="decimal" placeholder="0,00" value={valores[f.forma] ?? ""}
                      onChange={(e) => setValores((v) => ({ ...v, [f.forma]: e.target.value }))}
                      className="h-8 border-border bg-background text-xs tabular-nums" />
                  </div>
                ))}
              </div>
            </section>
          )}

          {motivo && <p className="text-[11px] text-muted-foreground" role="status">{motivo}</p>}
          {erro && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive" role="alert">{erro}</p>}

          <div className="flex min-w-0 flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => fechar(false)} disabled={enviando}>Cancelar</Button>
            <Button type="button" size="sm" onClick={() => void confirmar()} disabled={!!motivo || enviando}>
              {enviando && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
              {resultadoDesconhecido ? "Tentar de novo (mesma operação)" : "Registrar negociação e venda"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Campo({ id, label, value, onChange, placeholder, inputMode }: {
  id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; inputMode?: "numeric" | "decimal"
}) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-[11px] text-muted-foreground">{label}</Label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} inputMode={inputMode}
        className="h-8 border-border bg-background text-xs" />
    </div>
  )
}

function Linha({ label, valor, forte }: { label: string; valor: string; forte?: boolean }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <span className="min-w-0 text-muted-foreground">{label}</span>
      <span className={cn("shrink-0 tabular-nums", forte ? "font-semibold text-foreground" : "text-foreground")}>{valor}</span>
    </div>
  )
}
