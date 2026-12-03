"use client"

import { useCallback, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { DestinoCadastroRapido } from "@/lib/comercial/cadastro-rapido-contract"
import type { CadastroRapidoNoAtendimento } from "@/lib/aparelhos/device-sale-line"
import { ApiError, decidirDestinoCadastroRapido } from "./comercial/api"

const mensagem: Record<DestinoCadastroRapido, string> = {
  estoque: "Aparelho liberado no estoque.",
  pendente: "Aparelho salvo como pendente em Cadastros HUB → Aparelhos.",
  cancelar: "Cadastro cancelado. O histórico do aparelho foi preservado.",
}

function DestinoCadastroRapidoDialog({ storeId, cadastro, onClose, onResolved }: {
  storeId: string
  cadastro: CadastroRapidoNoAtendimento
  onClose: () => void
  onResolved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enviando = useRef(false)

  async function decidir(destino: DestinoCadastroRapido) {
    if (enviando.current) return
    enviando.current = true
    setBusy(true)
    setError(null)
    try {
      const { aparelhoId, operationId, reservaToken } = cadastro
      await decidirDestinoCadastroRapido(storeId, { aparelhoId, operationId, reservaToken, destino })
      toast.success(mensagem[destino])
      onResolved()
    } catch (e) {
      if (e instanceof ApiError && e.code === "CADASTRO_RAPIDO_ENCERRADO") {
        toast.info(e.message)
        onResolved()
      } else {
        setError(e instanceof Error ? e.message : "Não foi possível salvar a decisão. Tente novamente.")
      }
    } finally {
      enviando.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(value) => { if (!value && !enviando.current) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Destino do aparelho</DialogTitle>
          <DialogDescription>{cadastro.nome} está fora do estoque. Escolha o destino ao retirar o aparelho desta venda.</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-2" aria-busy={busy}>
          <Button disabled={busy} onClick={() => void decidir("pendente")}>Salvar como pendente</Button>
          <Button disabled={busy} variant="outline" onClick={() => void decidir("estoque")}>Salvar aparelho no estoque</Button>
          <Button disabled={busy} variant="destructive" onClick={() => void decidir("cancelar")}>Cancelar cadastro</Button>
        </div>
        {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />Salvando decisão…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button disabled={busy} variant="ghost" onClick={onClose}>Voltar à venda</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type Solicitacao = {
  unidades: CadastroRapidoNoAtendimento[]
  remover: (aparelhoId: string) => void
  concluir?: () => void
}

/** Cada unidade em uma venda abandonada recebe uma decisão explícita, inclusive em carrinhos com vários aparelhos. */
export function useDestinoCadastroRapido(storeId: string | null | undefined) {
  const [solicitacao, setSolicitacao] = useState<Solicitacao | null>(null)
  const pedirDestino = useCallback((linhas: Array<{ cadastroRapido?: CadastroRapidoNoAtendimento }>, remover: Solicitacao["remover"], concluir?: () => void) => {
    const unidades = linhas.flatMap(({ cadastroRapido }) => cadastroRapido ? [cadastroRapido] : [])
    if (!unidades.length || !storeId) return false
    setSolicitacao({ unidades, remover, concluir })
    return true
  }, [storeId])

  const atual = solicitacao?.unidades[0]
  const dialogo = atual && storeId ? (
    <DestinoCadastroRapidoDialog key={atual.operationId} storeId={storeId} cadastro={atual}
      onClose={() => setSolicitacao(null)}
      onResolved={() => {
        if (!solicitacao) return
        solicitacao.remover(atual.aparelhoId)
        const restantes = solicitacao.unidades.slice(1)
        setSolicitacao(restantes.length ? { ...solicitacao, unidades: restantes } : null)
        if (!restantes.length) solicitacao.concluir?.()
      }}
    />
  ) : null
  return { pedirDestino, dialogo }
}
