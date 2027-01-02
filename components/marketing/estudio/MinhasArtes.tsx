"use client"

import { Check, Copy, Download, Loader2, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { apagarMinhaArte, listarMinhasArtes } from "@/app/actions/marketing-estudio"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import type { ArteSalva } from "@/lib/marketing/estudio/tipos"
import { cn } from "@/lib/utils"

const dia = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", timeZone: "America/Sao_Paulo" })

export function MinhasArtes({ storeId, aoCriar }: { storeId: string; aoCriar: () => void }) {
  const { toast } = useToast()
  const [artes, setArtes] = useState<ArteSalva[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [copiada, setCopiada] = useState<string | null>(null)
  const [apagar, setApagar] = useState<ArteSalva | null>(null)

  const carregar = useCallback(async () => {
    const r = await listarMinhasArtes(storeId).catch(() => ({ ok: false as const, message: "Sem conexão agora." }))
    if (r.ok) setArtes(r.value)
    setErro(r.ok ? null : r.message)
  }, [storeId])
  useEffect(() => { void carregar() }, [carregar])

  const copiar = async (a: ArteSalva) => {
    try { await navigator.clipboard.writeText(a.legenda); setCopiada(a.id); setTimeout(() => setCopiada(null), 2000) } catch {
      toast({ title: "Não foi possível copiar a legenda" })
    }
  }
  const confirmarApagar = async () => {
    const alvo = apagar
    setApagar(null)
    if (!alvo) return
    const r = await apagarMinhaArte(storeId, alvo.id).catch(() => ({ ok: false as const, message: "Sem conexão agora." }))
    if (r.ok) setArtes((l) => l?.filter((a) => a.id !== alvo.id) ?? null)
    else toast({ variant: "destructive", title: "A arte não foi apagada", description: r.message })
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="space-y-1.5">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Minhas artes</h1>
        <p className="text-[15px] text-muted-foreground">Tudo que você baixou ou mandou para postar.</p>
      </header>
      {erro ? (
        <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-[15px] text-destructive">{erro}</p><Button variant="outline" onClick={() => void carregar()}>Tentar de novo</Button></div>
      ) : !artes ? (
        <p role="status" className="flex items-center gap-2 text-[15px] text-muted-foreground"><Loader2 className="size-4 animate-spin" />Abrindo suas artes</p>
      ) : !artes.length ? (
        <div className="flex flex-col items-start gap-4 rounded-2xl border border-border bg-card p-6">
          <p className="text-[15px]">Nenhuma arte ainda. A primeira leva menos de um minuto.</p>
          <Button onClick={aoCriar}>Criar a primeira</Button>
        </div>
      ) : (
        <ul className="grid min-w-0 grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-3 xl:grid-cols-4">
          {artes.map((a) => (
            <li key={a.id} className="flex min-w-0 flex-col gap-2.5">
              <div className="flex aspect-[4/5] items-center justify-center overflow-hidden rounded-xl bg-muted ring-1 ring-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.imagemUrl} alt={`Arte de ${a.titulo}`} loading="lazy" className={cn("h-full object-contain", a.formato === "feed" && "w-full")} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[15px] font-medium">{a.titulo}</p>
                <p className="text-sm text-muted-foreground">{a.formato === "story" ? "Story" : "Feed"}, {dia(a.criadaEm)}</p>
              </div>
              <div className="flex gap-1.5">
                <Button variant="outline" size="icon" className="size-11" aria-label={`Copiar a legenda de ${a.titulo}`} onClick={() => void copiar(a)}>{copiada === a.id ? <Check className="size-4" /> : <Copy className="size-4" />}</Button>
                <Button variant="outline" size="icon" className="size-11" asChild><a href={a.imagemUrl} target="_blank" rel="noreferrer" aria-label={`Abrir a arte de ${a.titulo} para baixar`}><Download className="size-4" /></a></Button>
                <Button variant="ghost" size="icon" className="ml-auto size-11 text-muted-foreground" aria-label={`Apagar a arte de ${a.titulo}`} onClick={() => setApagar(a)}><Trash2 className="size-4" /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <AlertDialog open={apagar !== null} onOpenChange={(v) => { if (!v) setApagar(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar esta arte?</AlertDialogTitle>
            <AlertDialogDescription>Ela sai do sistema e não volta. O que você já postou continua nas redes.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancelar</AlertDialogCancel><AlertDialogAction onClick={() => void confirmarApagar()}>Apagar</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
