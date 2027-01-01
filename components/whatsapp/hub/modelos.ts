"use client"

import { useCallback, useEffect, useState } from "react"
import type { Modelo, SituacaoModelo } from "@/lib/whatsapp/modelos"
import type { AssuntoTom } from "@/lib/whatsapp/conversa-assunto"

export const SITUACAO_MODELO: Record<SituacaoModelo, { texto: string; tom: AssuntoTom }> = {
  aprovado: { texto: "Aprovado", tom: "bom" },
  analise: { texto: "Em análise na Meta", tom: "neutro" },
  recusado: { texto: "Recusado pela Meta", tom: "problema" },
  parado: { texto: "Parado pela Meta", tom: "atencao" },
}

/** Lidos na Meta a cada vez que a tela abre: a situação muda lá. */
export function useModelos(apiHeaders: Record<string, string>) {
  const [modelos, setModelos] = useState<Modelo[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const carregar = useCallback(async () => {
    setErro(null)
    try {
      const r = await fetch("/api/whatsapp/templates", { headers: apiHeaders, cache: "no-store" })
      const d = (await r.json().catch(() => ({}))) as { modelos?: Modelo[]; error?: string }
      if (r.ok && d.modelos) setModelos(d.modelos)
      else setErro(d.error ?? "Não consegui buscar os modelos na Meta.")
    } catch {
      setErro("Sem conexão. Tente de novo.")
    }
  }, [apiHeaders])
  useEffect(() => { void carregar() }, [carregar])
  return { modelos, erro, carregar }
}
