"use client"

/** WhatsApp HUB · Modelos: textos aprovados pela Meta, os únicos que chegam depois de 24 horas sem o cliente escrever. */
import { useState } from "react"
import { nomeDoModelo, previaDoModelo, SUGESTOES } from "@/lib/whatsapp/modelos"
import { cn } from "@/lib/utils"
import { botao, corDoTom, semNegrito } from "./hub/comum"
import { SITUACAO_MODELO, useModelos } from "./hub/modelos"

const previaSugestao = (s: (typeof SUGESTOES)[number]) => s.corpo.replace(/\{\{(\d)\}\}/g, (_, n: string) => `(${s.campos[Number(n) - 1]!.toLowerCase()})`)

export function WhatsAppTemplatesPanel({ apiHeaders }: { apiHeaders: Record<string, string> }) {
  const { modelos, erro, carregar } = useModelos(apiHeaders)
  const [pedindo, setPedindo] = useState<string | null>(null)
  const [falha, setFalha] = useState<{ nome: string; texto: string } | null>(null)
  const sugestoes = modelos ? SUGESTOES.filter((s) => !modelos.some((m) => m.nome === s.nome)) : []

  const pedir = async (nome: string) => {
    setPedindo(nome)
    setFalha(null)
    const r = await fetch("/api/whatsapp/templates", { method: "POST", headers: apiHeaders, body: JSON.stringify({ nome }) }).catch(() => null)
    const d = (await r?.json().catch(() => ({}))) as { error?: string } | undefined
    if (r?.ok) await carregar()
    else setFalha({ nome, texto: r?.status === 403 ? "Só um administrador da loja pede modelos." : d?.error ?? "Sem conexão. Tente de novo." })
    setPedindo(null)
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold text-foreground">Modelos</h2>
        <p className="mt-1 text-sm text-muted-foreground">Depois de 24 horas sem o cliente escrever, a Meta só entrega um texto que ela aprovou antes. Ela cobra por modelo enviado, no cartão da conta da loja.</p>
      </div>
      {erro ? (
        <div className="py-8 text-center text-sm text-muted-foreground">
          <p role="alert">{erro}</p>
          <button type="button" onClick={() => void carregar()} className={cn(botao.contorno, "mt-3")}>Tentar de novo</button>
        </div>
      ) : !modelos ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">Buscando na Meta…</p> : (
        <>
          {modelos.length > 0 && (
            <ul aria-label="Modelos da loja" className="min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {modelos.map((m) => (
                <li key={`${m.nome}-${m.idioma}`} className="min-w-0 px-4 py-3.5">
                  <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                    <p className="min-w-0 truncate text-[15px] font-semibold text-foreground">{nomeDoModelo(m.nome)}</p>
                    <p className={cn("shrink-0 text-[13px] font-medium", corDoTom[SITUACAO_MODELO[m.situacao].tom])}>{SITUACAO_MODELO[m.situacao].texto}</p>
                  </div>
                  <p className="mt-0.5 whitespace-pre-line break-words text-sm text-muted-foreground">{semNegrito(previaDoModelo(m))}</p>
                  {m.situacao === "aprovado" && !m.enviavel && <p className="mt-1 text-[13px] text-muted-foreground">Usado em outra parte do sistema. Não sai pela conversa.</p>}
                </li>
              ))}
            </ul>
          )}
          {sugestoes.length > 0 && (
            <section className="min-w-0">
              <h3 className="text-[15px] font-semibold text-foreground">Prontos para pedir</h3>
              <p className="mt-1 text-sm text-muted-foreground">A Meta analisa cada pedido e avisa aqui quando aprovar.</p>
              <ul className="mt-3 min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                {sugestoes.map((s) => (
                  <li key={s.nome} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5">
                    <div className="min-w-0 flex-1 basis-64">
                      <p className="text-[15px] font-semibold text-foreground">{s.titulo}</p>
                      <p className="mt-0.5 break-words text-sm text-muted-foreground">{previaSugestao(s)}</p>
                      {falha?.nome === s.nome && <p role="alert" className={cn("mt-1.5 text-sm font-medium", corDoTom.problema)}>{falha.texto}</p>}
                    </div>
                    <button type="button" disabled={pedindo !== null} onClick={() => void pedir(s.nome)} className={cn(botao.contorno, "shrink-0")}>{pedindo === s.nome ? "Pedindo…" : "Pedir aprovação"}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}
