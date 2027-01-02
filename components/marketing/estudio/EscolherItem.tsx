"use client"

import { Camera, ChevronRight, ImageIcon, Loader2, Package, PenLine, Wrench } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { buscarParaAnunciar } from "@/app/actions/marketing-estudio"
import { Button } from "@/components/ui/button"
import { nomeParaArte } from "@/lib/marketing/estudio/textos"
import type { ItemAnuncio } from "@/lib/marketing/estudio/tipos"

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
export const itemLivre = (nome: string): ItemAnuncio => ({ tipo: "assunto", id: "", nome, preco: 0, estoque: null, fotos: [] })

/** Um campo só: procura no cadastro enquanto a pessoa digita e aceita texto livre ou foto. */
export function EscolherItem({ storeId, aoEscolher }: { storeId: string; aoEscolher: (item: ItemAnuncio, foto?: File) => void }) {
  const [termo, setTermo] = useState("")
  const [achados, setAchados] = useState<{ termo: string; itens: ItemAnuncio[]; erro: string | null } | null>(null)
  const arquivo = useRef<HTMLInputElement>(null)
  const id = useId()
  const limpo = termo.trim()

  useEffect(() => {
    if (limpo.length < 2) return
    let vivo = true
    const t = setTimeout(async () => {
      const r = await buscarParaAnunciar(storeId, limpo).catch(() => ({ ok: false as const, message: "Sem conexão para procurar no cadastro." }))
      if (vivo) setAchados({ termo: limpo, itens: r.ok ? r.value : [], erro: r.ok ? null : r.message })
    }, 300)
    return () => { vivo = false; clearTimeout(t) }
  }, [storeId, limpo])

  const aberto = limpo.length >= 2
  const procurando = aberto && achados?.termo !== limpo
  return (
    <div className="min-w-0">
      <form className="flex min-w-0 items-center gap-2 rounded-2xl border border-border bg-card p-2 focus-within:ring-2 focus-within:ring-ring"
        onSubmit={(e) => { e.preventDefault(); if (limpo) aoEscolher(achados?.termo === limpo && achados.itens.length === 1 ? achados.itens[0] : itemLivre(limpo)) }}>
        <label htmlFor={id} className="sr-only">O que você quer anunciar?</label>
        <input id={id} value={termo} onChange={(e) => setTermo(e.target.value)} maxLength={200} autoComplete="off" enterKeyHint="go"
          placeholder="Produto, serviço ou ideia"
          className="h-12 min-w-0 flex-1 bg-transparent px-3 text-base text-foreground outline-none placeholder:text-muted-foreground" />
        <input ref={arquivo} type="file" accept="image/*" className="hidden" aria-hidden tabIndex={-1}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) aoEscolher(itemLivre(limpo || "Novidade na loja"), f) }} />
        <Button type="button" variant="secondary" size="icon" className="size-12 shrink-0" aria-label="Começar por uma foto" onClick={() => arquivo.current?.click()}>
          <Camera className="size-5" />
        </Button>
        <Button type="submit" disabled={!limpo} className="shrink-0 max-sm:hidden">Criar arte</Button>
      </form>
      {aberto && (
        <div className="mt-2 overflow-hidden rounded-2xl border border-border bg-card" aria-live="polite">
          {procurando && <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Procurando no cadastro</p>}
          {!procurando && achados?.erro && <p className="px-4 py-3 text-sm text-destructive">{achados.erro}</p>}
          <ul className="max-h-[22rem] divide-y divide-border overflow-y-auto">
            {!procurando && achados?.itens.map((i) => (
              <li key={`${i.tipo}-${i.id}`}>
                <button type="button" onClick={() => aoEscolher(i)} className="flex min-h-14 w-full min-w-0 items-center gap-3 px-4 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">
                  {i.tipo === "servico" ? <Wrench className="size-5 shrink-0 text-muted-foreground" /> : <Package className="size-5 shrink-0 text-muted-foreground" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium">{nomeParaArte(i.nome)}</span>
                    <span className="flex items-center gap-2 text-sm text-muted-foreground">
                      {i.preco > 0 ? reais(i.preco) : "Sem preço"}{i.estoque !== null && ` · ${i.estoque} no estoque`}
                      {i.fotos.length > 0 && <><ImageIcon className="size-3.5" aria-hidden /><span className="sr-only">tem foto</span></>}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => aoEscolher(itemLivre(limpo))} className="flex min-h-14 w-full min-w-0 items-center gap-3 border-t border-border px-4 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">
            <PenLine className="size-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-[15px]">Criar com este texto: <strong className="font-semibold">{limpo}</strong></span>
          </button>
        </div>
      )}
    </div>
  )
}
