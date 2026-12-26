"use client"

/** WhatsApp HUB · garantia das OS do cliente da conversa, na mesma regra da tela de Operações. */
import { useEffect, useState } from "react"
import type { GarantiaDaOs } from "@/lib/whatsapp/garantias-cliente"

/** `null` enquanto carrega ou se não deu para ler: a tela não afirma nada sobre a garantia. */
export function useGarantias(conversaId: string, clienteId: string | null, apiHeaders: Record<string, string>): GarantiaDaOs[] | null {
  const [garantias, setGarantias] = useState<GarantiaDaOs[] | null>(null)
  useEffect(() => {
    setGarantias(null)
    if (!clienteId) return
    let vale = true
    fetch(`/api/whatsapp/conversations/${encodeURIComponent(conversaId)}/warranties`, { headers: apiHeaders })
      .then((r) => (r.ok ? (r.json() as Promise<{ garantias?: GarantiaDaOs[] }>) : null))
      .then((d) => { if (vale) setGarantias(d?.garantias ?? null) })
      .catch(() => { /* sem conexão: segue sem afirmar */ })
    return () => { vale = false }
  }, [conversaId, clienteId, apiHeaders])
  return garantias
}

const dia = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "")

function frase(g: { situacao: GarantiaDaOs["situacao"]; ate: string | null }): string {
  if (g.situacao === "ativa") return g.ate ? `na garantia até ${dia(g.ate)}` : "na garantia"
  if (g.situacao === "vencida") return g.ate ? `garantia vencida em ${dia(g.ate)}` : "garantia vencida"
  if (g.situacao === "prevista") return "a garantia começa quando a OS for entregue"
  if (g.situacao === "sem_garantia") return "saiu sem garantia"
  return "garantia não definida na OS"
}

export function fraseGarantia(g: GarantiaDaOs): string {
  const texto = g.servicos.length ? g.servicos.map((s) => `${s.descricao}: ${frase(s)}`).join(". ") : frase(g)
  return `${texto[0].toUpperCase()}${texto.slice(1)}.`
}
export const tomGarantia = (g: GarantiaDaOs) => (g.situacao === "ativa" ? "bom" : g.situacao === "vencida" ? "atencao" : "neutro") as "bom" | "atencao" | "neutro"
