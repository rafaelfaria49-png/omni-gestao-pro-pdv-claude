"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { useLojaAtiva } from "@/lib/loja-ativa"

export type PessoaSupervisor = { id: string; nome: string }

/** Resposta de `GET /api/admin/supervisores` (nunca traz PIN nem hash). */
export type SituacaoSupervisor = {
  instalado: boolean
  supervisores: PessoaSupervisor[]
  aguardando: PessoaSupervisor[]
  podeLiberar: boolean
  minhaCredencial: { temPin: boolean; ativa: boolean; expiraEm: string | null; bloqueadoAte: string | null; lojas: string[] } | null
}

/** Situação da senha do supervisor na loja ativa. `null` enquanto carrega; `erro` quando não deu para consultar. */
export function useSenhaSupervisor(ativo: boolean) {
  const { lojaAtivaId } = useLojaAtiva()
  const storeId = (lojaAtivaId ?? "").trim()
  const [lida, setLida] = useState<{ storeId: string; dados: SituacaoSupervisor } | null>(null)
  const [erro, setErro] = useState(false)
  const pedido = useRef(0)

  const recarregar = useCallback(async () => {
    const n = ++pedido.current
    if (!ativo || !storeId) return
    setErro(false)
    try {
      const r = await fetch("/api/admin/supervisores", { credentials: "include", cache: "no-store", headers: { [ASSISTEC_LOJA_HEADER]: storeId } })
      if (!r.ok) throw new Error()
      const dados = (await r.json()) as SituacaoSupervisor
      if (n === pedido.current) setLida({ storeId, dados })
    } catch {
      if (n === pedido.current) setErro(true)
    }
  }, [ativo, storeId])

  useEffect(() => { void recarregar() }, [recarregar])

  /** Devolve a mensagem de erro, ou `null` quando deu certo. */
  const enviar = useCallback(async (corpo: Record<string, unknown>): Promise<string | null> => {
    try {
      const r = await fetch("/api/admin/supervisores", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json", [ASSISTEC_LOJA_HEADER]: storeId },
        body: JSON.stringify(corpo),
      })
      if (r.ok) return null
      if (r.status === 429) return "Muitas tentativas. Aguarde alguns minutos e tente de novo."
      const d = (await r.json().catch(() => null)) as { error?: string } | null
      return MENSAGENS[d?.error ?? ""] ?? "Não foi possível salvar agora. Tente de novo."
    } catch {
      return "Falha de conexão. Tente de novo."
    }
  }, [storeId])

  // Dados da loja anterior nunca aparecem como se fossem da atual.
  return { storeId, situacao: lida?.storeId === storeId ? lida.dados : null, erro, recarregar, enviar }
}

const MENSAGENS: Record<string, string> = {
  senha_incorreta: "A senha da sua conta está incorreta.",
  pin_invalido: "Use de 6 a 12 números, sem sequência (123456) nem repetição (111111).",
  pin_repetido: "A nova senha precisa ser diferente da atual.",
  papel_invalido: "Só administrador ou gerente pode ter senha de supervisor.",
  credencial_revogada: "Esta senha de supervisor foi cancelada. Fale com o responsável pelo sistema.",
  sem_credencial: "Esta pessoa ainda não criou a senha de supervisor.",
  sem_permissao: "Só o administrador da loja pode fazer isso.",
  sem_pertenca: "Esta conta não faz parte desta loja.",
  nao_encontrado: "Esta pessoa não está mais na lista. Atualize a página.",
  store_forbidden: "Selecione a loja e tente de novo.",
}
