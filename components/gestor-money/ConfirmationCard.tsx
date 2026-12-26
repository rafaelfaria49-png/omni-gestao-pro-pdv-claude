"use client"

import * as React from "react"
import { AlertTriangle, ArrowLeftRight, Check, HandCoins, Info, LoaderCircle, ReceiptText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { CartaoConfirmacaoWeb } from "@/lib/gestor-money/conversation"
import { formatarCentavosBRL, parseBRLParaCentavos } from "@/lib/gestor-money/money"
import { Picote } from "./shared"

const ICONES = { saida: ReceiptText, entrada: HandCoins, transferencia: ArrowLeftRight }

/** Proposta do assistente em formato de cupom: os dados em cima, a decisão depois do picote. */
export function ConfirmationCard({
  cartao,
  bloqueado,
  confirmando,
  onConfirmar,
  onCorrigirValor,
  onTrocar,
  onCancelar,
  onErro,
}: {
  cartao: CartaoConfirmacaoWeb
  bloqueado: boolean
  confirmando: boolean
  onConfirmar?: () => void
  onCorrigirValor: (centavos: string) => void
  onTrocar: (frase: string) => void
  onCancelar: () => void
  onErro: (mensagem: string) => void
}) {
  const id = React.useId()
  const [corrigindo, setCorrigindo] = React.useState(false)
  const [valor, setValor] = React.useState("")
  const Icone = ICONES[cartao.tipo]
  const numero = formatarCentavosBRL(cartao.valorCentavos).replace(/^R\$\s*/, "")

  function aplicar(event: React.FormEvent) {
    event.preventDefault()
    const centavos = parseBRLParaCentavos(valor)
    if (!centavos || BigInt(centavos) <= BigInt(0)) return onErro("Informe um valor maior que zero.")
    onCorrigirValor(centavos)
  }

  return (
    <section
      aria-labelledby={id}
      data-testid="confirmation-card"
      className="w-full max-w-md rounded-3xl rounded-tl-lg border border-border bg-card text-card-foreground shadow-sm motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-3 motion-safe:duration-300"
    >
      <div className="px-4 pb-2 pt-4 sm:px-5">
        <h4 id={id} className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Icone aria-hidden="true" className="h-4 w-4 shrink-0" />
          {cartao.titulo}
        </h4>
        <p className="mt-1 break-words font-display text-4xl font-semibold tracking-tight tabular-nums">
          <span className="text-xl font-medium text-muted-foreground">R$</span> {numero}
        </p>
        {cartao.contraparte && <p className="break-words text-[15px] text-muted-foreground">{cartao.contraparte}</p>}

        <dl className="mt-2">
          {cartao.linhas.map(linha => (
            <div key={linha.rotulo} className="flex justify-between gap-4 py-1.5 text-[15px]">
              <dt className="shrink-0 text-muted-foreground">{linha.rotulo}</dt>
              <dd className="min-w-0 text-right font-semibold [overflow-wrap:anywhere]">{linha.valor}</dd>
            </div>
          ))}
        </dl>
        {cartao.alerta && (
          <p role="alert" className="my-1.5 flex gap-2 rounded-xl border border-warning/45 bg-warning/15 px-3 py-2.5 text-sm">
            <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />{cartao.alerta}
          </p>
        )}
        {cartao.presumido && (
          <div className="my-1.5 rounded-xl bg-muted px-3 py-2.5 text-sm">
            <p className="flex gap-2"><Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />{cartao.presumido.texto}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {cartao.presumido.trocas.map(frase => (
                <Button key={frase} type="button" variant="outline" className="gm-toque-menor gm-toque-pilula bg-card px-3 font-semibold" disabled={bloqueado} onClick={() => onTrocar(frase)}>{frase}</Button>
              ))}
            </div>
          </div>
        )}
        {cartao.avisos.map(aviso => (
          <p key={aviso} className="my-1.5 flex gap-2 rounded-xl bg-muted px-3 py-2.5 text-sm">
            <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />{aviso}
          </p>
        ))}
      </div>

      <Picote />

      <div className="px-4 pb-2 pt-2 sm:px-5">
        {corrigindo && (
          <form className="space-y-2 pb-3 pt-1" onSubmit={aplicar}>
            <label className="block text-sm font-medium" htmlFor={`${id}-valor`}>Valor correto</label>
            <div className="flex gap-2">
              <Input id={`${id}-valor`} inputMode="decimal" value={valor} onChange={e => setValor(e.target.value)} autoFocus className="min-w-0 flex-1 font-semibold" />
              <Button type="submit" variant="outline" className="shrink-0" disabled={bloqueado}>Aplicar</Button>
            </div>
            <p className="text-sm text-muted-foreground">Para mudar outro dado, escreva embaixo. Por exemplo: “foi ontem” ou “foi no débito”.</p>
          </form>
        )}
        {onConfirmar && (
          <Button type="button" className="gm-toque-principal w-full font-semibold" disabled={bloqueado} onClick={onConfirmar}>
            {confirmando
              ? <LoaderCircle aria-hidden="true" className="size-5 motion-safe:animate-spin" />
              : <Check aria-hidden="true" className="size-5" strokeWidth={2.5} />}
            {confirmando ? "Confirmando…" : cartao.acao}
          </Button>
        )}
        <div className="mt-1 grid grid-cols-2 gap-1">
          <Button type="button" variant="ghost" className="gm-toque-menor font-semibold" aria-expanded={corrigindo} disabled={bloqueado} onClick={() => {
            setValor(numero)
            setCorrigindo(!corrigindo)
          }}>Corrigir</Button>
          <Button type="button" variant="ghost" className="gm-toque-menor font-semibold" disabled={bloqueado} onClick={onCancelar}>Cancelar</Button>
        </div>
      </div>
    </section>
  )
}
