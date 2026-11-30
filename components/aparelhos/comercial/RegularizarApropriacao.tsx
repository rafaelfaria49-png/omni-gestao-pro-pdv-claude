"use client"

import { useEffect, useId, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { AlertaApropriacao } from "@/lib/comercial/custos/contracts"
import { formatCentavos } from "@/lib/comercial/custos/money"
import { FieldLabel, inputCls, Pill } from "../parts"
import { apiComercial, novoOperationId } from "./api"

export function RegularizarApropriacao({ alerta, storeId, path, permitido, vendido, onChanged }: {
  alerta: AlertaApropriacao
  storeId: string
  path: string
  permitido: boolean
  vendido?: boolean
  onChanged: () => void
}) {
  const motivoId = useId()
  const motivoInput = useRef<HTMLInputElement>(null)
  const [operationId, setOperationId] = useState<string | null>(null)
  const [motivo, setMotivo] = useState("")
  const [pendente, setPendente] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (operationId) motivoInput.current?.focus()
  }, [operationId])

  async function confirmar() {
    if (!operationId || pendente || motivo.trim().length < 5) return
    setPendente(true)
    setErro(null)
    try {
      await apiComercial(storeId, path, {
        method: "POST",
        body: {
          operationId,
          motivo: motivo.trim(),
          regularizacaoExcedente: {
            valorLiquidoCentavos: alerta.valorLiquidoCentavos,
            valorApropriadoCentavos: alerta.valorApropriadoCentavos,
          },
        },
      })
      toast.success("Regularização registrada.")
      setOperationId(null)
      setMotivo("")
      onChanged()
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível regularizar este custo.")
    } finally {
      setPendente(false)
    }
  }

  return (
    <div className="mt-2 min-w-0 space-y-2 rounded-md border border-border bg-muted/40 p-3 text-xs text-foreground">
      <div className="min-w-0 space-y-1" role="status">
        <Pill tone="warning">Apropriação excedente</Pill>
        <p className="break-words">{alerta.descricao} · {alerta.tipo === "gestor_money_gasto" ? "Gestor Money" : "Contas a Pagar"}</p>
        <p>Líquido de {formatCentavos(alerta.valorLiquidoCentavos)} · apropriado {formatCentavos(alerta.valorApropriadoCentavos)} · excedente {formatCentavos(alerta.excedenteCentavos)}</p>
      </div>
      {permitido && !operationId && (
        <Button size="sm" variant="outline" onClick={() => setOperationId(novoOperationId())}>Regularizar excedente</Button>
      )}
      {!permitido && <p>Solicite a regularização a quem pode definir custos e acessar o Financeiro.</p>}
      {permitido && operationId && (
        <div className="min-w-0 space-y-2">
          <p>Este lançamento será reduzido em {formatCentavos(alerta.reducaoCentavos)}.{vendido ? " O custo congelado na venda permanece registrado." : ""}</p>
          <FieldLabel htmlFor={motivoId} required>Motivo da regularização</FieldLabel>
          <input ref={motivoInput} id={motivoId} className={inputCls} value={motivo} maxLength={300} disabled={pendente} onChange={(e) => setMotivo(e.target.value)} />
          {erro && <p role="alert" className="text-destructive">{erro}</p>}
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button size="sm" variant="ghost" disabled={pendente} onClick={() => { setOperationId(null); setMotivo(""); setErro(null) }}>Cancelar</Button>
            {erro && <Button size="sm" variant="outline" onClick={onChanged}>Recarregar custos</Button>}
            <Button size="sm" disabled={pendente || motivo.trim().length < 5} onClick={() => void confirmar()}>
              {pendente ? "Regularizando…" : "Confirmar regularização"}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
