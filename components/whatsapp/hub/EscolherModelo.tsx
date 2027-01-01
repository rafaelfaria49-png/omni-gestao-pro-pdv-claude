"use client"

/** WhatsApp HUB · chamar o cliente de novo com um modelo aprovado pela Meta. */
import { useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { nomeDoCampo, nomeDoModelo, previaDoModelo, type Modelo } from "@/lib/whatsapp/modelos"
import { cn } from "@/lib/utils"
import { botao, campo, corDoTom, semNegrito, TextoWhatsApp } from "./comum"
import { useModelos } from "./modelos"

export function EscolherModelo({ cliente, aparelho, apiHeaders, onEnviar, onFechar, onVerModelos }: {
  /** Nome do contato e aparelho da última OS: já entram preenchidos. */
  cliente: string
  aparelho: string
  apiHeaders: Record<string, string>
  /** Devolve o motivo quando não saiu. */
  onEnviar: (modelo: Modelo, valores: string[]) => Promise<string | null>
  onFechar: () => void
  onVerModelos: () => void
}) {
  const { modelos, erro, carregar } = useModelos(apiHeaders)
  const [escolhido, setEscolhido] = useState<Modelo | null>(null)
  const [valores, setValores] = useState<string[]>([])
  const [enviando, setEnviando] = useState(false)
  const [falha, setFalha] = useState<string | null>(null)
  const prontos = modelos?.filter((m) => m.enviavel) ?? []

  const escolher = (m: Modelo) => {
    const primeiroNome = /^[@+\d]|^WhatsApp |^Cliente do WhatsApp$/.test(cliente) ? "" : cliente.trim().split(/\s+/)[0] ?? ""
    setFalha(null)
    setEscolhido(m)
    setValores(m.campos.map((_, i) => ({ "Nome do cliente": primeiroNome, Aparelho: aparelho })[nomeDoCampo(m, i)] ?? ""))
  }
  const enviar = async () => {
    if (!escolhido || enviando) return
    if (valores.some((v) => !v.trim())) return setFalha("Preencha todos os campos.")
    setEnviando(true)
    setFalha(null)
    const motivo = await onEnviar(escolhido, valores)
    setEnviando(false)
    if (motivo) setFalha(motivo)
    else onFechar()
  }

  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto && !enviando) onFechar() }}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto bg-card sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{escolhido ? nomeDoModelo(escolhido.nome) : "Chamar o cliente de novo"}</DialogTitle>
          <DialogDescription>{escolhido ? "Confira o texto antes de enviar." : "Escolha um modelo aprovado. Quando o cliente responder, a conversa volta ao normal por 24 horas."}</DialogDescription>
        </DialogHeader>
        {escolhido ? (
          <form className="min-w-0 space-y-4" onSubmit={(e) => { e.preventDefault(); void enviar() }}>
            {escolhido.campos.map((c, i) => (
              <label key={c} className="block min-w-0 text-sm font-medium text-foreground">{nomeDoCampo(escolhido, i)}
                <input value={valores[i] ?? ""} maxLength={300} onChange={(e) => setValores((v) => v.map((x, j) => (j === i ? e.target.value : x)))} className={cn(campo, "mt-1.5 h-11 w-full px-3.5 font-normal")} />
              </label>
            ))}
            <div className="min-w-0 rounded-[18px] rounded-br-[4px] border border-primary/25 bg-primary/10 px-4 py-2.5 text-[15px] leading-normal text-foreground" aria-label="Como o cliente vai ler">
              <TextoWhatsApp texto={previaDoModelo(escolhido, valores)} />
            </div>
            <p className="text-[13px] text-muted-foreground">A Meta cobra por modelo enviado, no cartão cadastrado na conta da loja.</p>
            {falha && <p role="alert" className={cn("text-sm font-medium", corDoTom.problema)}>{falha}</p>}
            <div className="flex min-w-0 gap-2">
              <button type="button" disabled={enviando} onClick={() => setEscolhido(null)} className={cn(botao.contorno, "flex-1")}>Trocar modelo</button>
              <button type="submit" disabled={enviando} className={cn(botao.principal, "flex-1")}>{enviando ? "Enviando…" : "Enviar modelo"}</button>
            </div>
          </form>
        ) : erro ? (
          <div className="min-w-0 text-sm text-muted-foreground">
            <p role="alert">{erro}</p>
            <button type="button" onClick={() => void carregar()} className={cn(botao.contorno, "mt-3")}>Tentar de novo</button>
          </div>
        ) : !modelos ? <p role="status" className="py-4 text-sm text-muted-foreground">Buscando os modelos na Meta…</p>
          : prontos.length ? (
            <ul className="min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border">
              {prontos.map((m) => (
                <li key={`${m.nome}-${m.idioma}`} className="min-w-0">
                  <button type="button" onClick={() => escolher(m)} className="block w-full min-w-0 px-4 py-3 text-left hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                    <span className="block truncate text-[15px] font-semibold text-foreground">{nomeDoModelo(m.nome)}</span>
                    <span className="mt-0.5 line-clamp-2 break-words text-sm text-muted-foreground">{semNegrito(previaDoModelo(m))}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="min-w-0 text-sm text-muted-foreground">
              <p>{modelos.some((m) => m.situacao === "analise") ? "A Meta ainda está analisando os modelos da loja." : "A loja ainda não tem modelo aprovado."}</p>
              <button type="button" onClick={onVerModelos} className={cn(botao.principal, "mt-3")}>Ver modelos</button>
            </div>
          )}
      </DialogContent>
    </Dialog>
  )
}
