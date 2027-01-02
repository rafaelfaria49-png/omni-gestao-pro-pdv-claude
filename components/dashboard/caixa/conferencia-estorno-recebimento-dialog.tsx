"use client"

import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { MOTIVO_MIN_CARACTERES, motivoEstornoValido } from "@/lib/caixa/conferencia-acoes"
import { contasDaOperacao, estornarRecebimento, type OperacaoRecebimento } from "@/lib/caixa/conferencia-recebimento"
import { SupervisorGateDialog } from "./supervisor-gate-dialog"

const fmt = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v)

/** Estorno de um recebimento de conta: motivo e senha do supervisor na mesma janela. */
export function ConferenciaEstornoRecebimentoDialog({
  alvo,
  descricao,
  storeId,
  onOpenChange,
  onEstornado,
  onDadosAlterados,
}: {
  alvo: OperacaoRecebimento | null
  descricao: string
  storeId: string
  onOpenChange: (open: boolean) => void
  onEstornado: () => void
  /** Lote parcialmente estornado: a tela precisa recarregar mesmo com o erro à mostra. */
  onDadosAlterados?: () => void
}) {
  const [motivo, setMotivo] = useState("")
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const emVooRef = useRef(false)

  useEffect(() => {
    setMotivo("")
    setErro(null)
  }, [alvo?.id])

  if (!alvo) return null
  const contas = contasDaOperacao(alvo).length

  const executar = async (autorizadoPor: string) => {
    if (emVooRef.current) return
    emVooRef.current = true
    setEnviando(true)
    setErro(null)
    try {
      const r = await estornarRecebimento({ fetchImpl: fetch, storeId, op: alvo, motivo, autorizadoPor })
      if (r.ok) onEstornado()
      else {
        setErro(r.mensagem)
        if (r.estornadas > 0) onDadosAlterados?.()
      }
    } finally {
      emVooRef.current = false
      setEnviando(false)
    }
  }

  return (
    <SupervisorGateDialog
      open
      onOpenChange={(open) => {
        if (!open && !enviando) onOpenChange(false)
      }}
      onAuthorized={(admin) => void executar(admin?.name?.trim() || "Supervisor")}
      title="Autorização para estornar recebimento"
      description={contas > 1 ? `As ${contas} contas deste recebimento voltam a ficar em aberto.` : "A conta volta a ficar em aberto."}
      scope={{ action: "estorno_recebimento", resource: alvo.id }}
      storeId={storeId}
      canSubmit={motivoEstornoValido(motivo) && !enviando}
      confirmLabel="Autorizar e estornar"
      closeOnAuthorized={false}
    >
      <div className="min-w-0 space-y-1 rounded-md bg-secondary px-3 py-2">
        <div className="flex min-w-0 items-baseline justify-between gap-3">
          <span className="truncate text-xs text-foreground">{descricao}</span>
          <span className="shrink-0 font-display text-sm font-bold tabular-nums text-foreground">{fmt(alvo.valor)}</span>
        </div>
        <p className="text-[11px] text-muted-foreground">
          O caixa e o financeiro são ajustados. Pix ou cartão precisa ser devolvido também na maquininha ou no banco.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="estorno-recebimento-motivo" className="text-sm">Motivo do estorno</Label>
        <Textarea
          id="estorno-recebimento-motivo"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="Descreva por que o recebimento está sendo estornado"
          rows={2}
          className="resize-none"
        />
        <p className="text-[11px] text-muted-foreground">Obrigatório, mínimo de {MOTIVO_MIN_CARACTERES} caracteres.</p>
        {erro ? <p role="alert" className="text-xs text-destructive">{erro}</p> : null}
        {enviando ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 aria-hidden className="h-3 w-3 animate-spin" />
            Estornando…
          </p>
        ) : null}
      </div>
    </SupervisorGateDialog>
  )
}
