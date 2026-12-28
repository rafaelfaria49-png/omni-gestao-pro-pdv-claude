"use client"

import { useEffect, useRef } from "react"
import { useToast } from "@/hooks/use-toast"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"

export type ClienteDoLink = { id: string; name: string; document: string | null; phone: string | null }

/**
 * "Vender" na ficha do cliente abre o PDV com `?cliente=<id>`: o cliente já entra escolhido.
 * Venda em andamento de outra pessoa nunca troca de dono sozinha. O link vale uma vez só.
 */
export function useClienteDoLink({ storeId, pronto, clienteAtual, itens, onCliente }: {
  storeId: string
  /** O PDV já recuperou a venda em andamento desta loja. */
  pronto: boolean
  /** Nome ou código do cliente da venda aberta. */
  clienteAtual: string
  itens: number
  onCliente: (cliente: ClienteDoLink) => void
}) {
  const { toast } = useToast()
  const agora = useRef({ clienteAtual, itens, onCliente })
  agora.current = { clienteAtual, itens, onCliente }
  const lido = useRef(false)

  useEffect(() => {
    if (!pronto || !storeId || lido.current) return
    lido.current = true
    const url = new URL(window.location.href)
    const id = url.searchParams.get("cliente")?.trim()
    if (!id) return
    url.searchParams.delete("cliente")
    window.history.replaceState(window.history.state, "", url.toString())
    const falhou = () => toast({ title: "Escolha o cliente", description: "Não deu para trazer o cliente da ficha. Procure pelo nome aqui no PDV." })
    fetch(`/api/clientes/${encodeURIComponent(id)}`, { cache: "no-store", credentials: "include", headers: { [ASSISTEC_LOJA_HEADER]: storeId } })
      .then(async (r) => (r.ok ? ((await r.json()) as { cliente?: Partial<ClienteDoLink> }).cliente : null))
      .then((c) => {
        if (!c?.id || !c.name) return falhou()
        if (agora.current.itens > 0 && agora.current.clienteAtual.trim()) {
          toast({ title: "Há uma venda em andamento", description: `Termine ou limpe a venda aberta antes de vender para ${c.name}.` })
          return
        }
        agora.current.onCliente({ id: c.id, name: c.name, document: c.document ?? null, phone: c.phone ?? null })
      })
      .catch(falhou)
  }, [pronto, storeId, toast])
}
