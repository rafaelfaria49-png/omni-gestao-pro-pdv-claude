"use client"

/** WhatsApp HUB · Automações: a resposta automática e, abaixo, os registros internos que nunca chegam ao cliente. */
import { useCallback, useEffect, useState } from "react"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { botao } from "./hub/comum"
import { RespostaAutomatica } from "./hub/RespostaAutomatica"

type Automacao = { id: string; nome: string; ligada: boolean; mensagem: string; palavras: string[] }

/** Os textos guardam campos como {{total}}, que a loja não precisa ver assim. */
const CAMPOS: Record<string, string> = { total: "[valor]", customername: "[nome do cliente]" }
const semCodigo = (t: string) => t.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, c: string) => CAMPOS[c.toLowerCase()] ?? "[...]")

function lerAutomacao(a: Record<string, unknown>): Automacao {
  const objeto = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
  const palavras = objeto(a.conditions).keywords
  return {
    id: String(a.id ?? ""),
    nome: String(a.name ?? ""),
    ligada: a.enabled === true,
    mensagem: semCodigo(String(objeto(a.actions).replyText ?? "")).trim(),
    palavras: Array.isArray(palavras) ? palavras.map(String) : [],
  }
}

export function WhatsAppAutomationsPanel({ apiHeaders, onAbrir }: { apiHeaders: Record<string, string>; onAbrir: (conversaId: string) => void }) {
  const [automacoes, setAutomacoes] = useState<Automacao[] | null>(null)
  const [falhou, setFalhou] = useState(false)

  const carregar = useCallback(async () => {
    setFalhou(false)
    const dados = await fetch("/api/whatsapp/automations", { headers: apiHeaders })
      .then((r) => (r.ok ? (r.json() as Promise<{ automations?: Record<string, unknown>[] }>) : null), () => null)
      .catch(() => null)
    if (dados) setAutomacoes((dados.automations ?? []).map(lerAutomacao))
    else setFalhou(true)
  }, [apiHeaders])
  useEffect(() => { void carregar() }, [carregar])

  async function ligar(id: string, ligada: boolean) {
    const marcar = (v: boolean) => setAutomacoes((l) => l?.map((a) => (a.id === id ? { ...a, ligada: v } : a)) ?? null)
    marcar(ligada)
    const ok = await fetch(`/api/whatsapp/automations/${id}`, { method: "PATCH", headers: apiHeaders, body: JSON.stringify({ enabled: ligada }) }).then((r) => r.ok, () => false)
    if (ok) return
    marcar(!ligada)
    toast.error("Não consegui salvar. Tente de novo.")
  }

  return (
    <div className="min-w-0 space-y-4">
      <RespostaAutomatica apiHeaders={apiHeaders} onAbrir={onAbrir} />
      <div className="min-w-0 border-t border-border pt-6">
        <h2 className="text-lg font-semibold text-foreground">Anotações internas</h2>
        <p className="mt-1 text-sm text-muted-foreground">Estas só ficam registradas aqui dentro. Nenhuma é enviada ao cliente.</p>
      </div>
      {falhou ? (
        <div className="py-8 text-center text-sm text-muted-foreground">
          <p>Não consegui abrir as automações.</p>
          <button type="button" onClick={() => void carregar()} className={cn(botao.contorno, "mt-3")}>Tentar de novo</button>
        </div>
      ) : !automacoes ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">Carregando…</p>
        : !automacoes.length ? <p className="py-8 text-center text-sm text-muted-foreground">Esta loja ainda não tem automações.</p> : (
          <ul className="min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {automacoes.map((a) => (
              <li key={a.id} className="min-w-0">
                <label className="flex min-w-0 cursor-pointer items-start justify-between gap-4 px-4 py-3.5">
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold text-foreground">{a.nome}</span>
                    {a.palavras.length > 0 && <span className="block text-[13px] text-muted-foreground">Quando o cliente escrever: {a.palavras.join(", ")}</span>}
                    {a.mensagem && <span className="mt-0.5 block whitespace-pre-line break-words text-sm text-muted-foreground">{a.mensagem}</span>}
                  </span>
                  <span className="flex min-h-11 shrink-0 items-center"><Switch checked={a.ligada} onCheckedChange={(v) => void ligar(a.id, v)} aria-label={a.nome} /></span>
                </label>
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}
