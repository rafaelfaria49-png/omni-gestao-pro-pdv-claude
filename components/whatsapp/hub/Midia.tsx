"use client"

/** WhatsApp HUB · foto e áudio dentro da conversa. O arquivo vem da Meta pelo servidor, na hora em que é visto. */
import { useCallback, useEffect, useRef, useState } from "react"
import { Play } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import type { MidiaMensagem } from "@/lib/whatsapp/midia-mensagem"
import { cn } from "@/lib/utils"
import { botao, link } from "./comum"

type Resultado = { url: string } | { erro: string; final: boolean }

/** Arquivos já abertos nesta visita: voltar para a conversa não busca de novo na Meta. */
const abertos = new Map<string, Promise<Resultado>>()
const MAX_ABERTOS = 40

function guardar(id: string, resultado: Promise<Resultado>) {
  abertos.set(id, resultado)
  if (abertos.size <= MAX_ABERTOS) return
  // O endereço do mais antigo não é revogado: pode ainda estar na tela. O navegador libera ao sair da página.
  abertos.delete(abertos.keys().next().value!)
}

/** A foto que acabou de sair deste aparelho já está aqui; não precisa voltar da Meta. */
export const lembrarFotoEnviada = (messageId: string, url: string) => guardar(messageId, Promise.resolve({ url }))

async function buscar(id: string, storeId: string): Promise<Resultado> {
  try {
    const res = await fetch(`/api/whatsapp/messages/${encodeURIComponent(id)}/media`, { headers: { [ASSISTEC_LOJA_HEADER]: storeId } })
    if (res.ok) return { url: URL.createObjectURL(await res.blob()) }
    const corpo = (await res.json().catch(() => ({}))) as { error?: string; final?: boolean }
    return { erro: corpo.error ?? "Não consegui abrir este arquivo.", final: corpo.final === true }
  } catch {
    return { erro: "Sem conexão para abrir o arquivo.", final: false }
  }
}

function useMidia(id: string, storeId: string, ativo: boolean) {
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [vez, setVez] = useState(0)
  useEffect(() => {
    if (!ativo) return
    let vale = true
    if (!abertos.has(id)) {
      const pedido = buscar(id, storeId)
      guardar(id, pedido)
      void pedido.then((r) => { if ("erro" in r && !r.final) abertos.delete(id) })
    }
    void abertos.get(id)!.then((r) => { if (vale) setResultado(r) })
    return () => { vale = false }
  }, [id, storeId, ativo, vez])
  const deNovo = useCallback(() => { setResultado(null); setVez((v) => v + 1) }, [])
  return { resultado, deNovo }
}

function Falha({ nome, erro, final, deNovo }: { nome: string; erro: string; final: boolean; deNovo: () => void }) {
  return (
    <p role="status">
      {nome}
      <span className="block text-[13px] text-muted-foreground">{erro}</span>
      {!final && <button type="button" onClick={deNovo} className={cn(link, "min-h-11 text-sm")}>Tentar de novo</button>}
    </p>
  )
}

/** `de` diz quem mandou: "da loja" ou "de Fulano". */
export function Foto({ messageId, midia, de, storeId }: { messageId: string; midia: MidiaMensagem; de: string; storeId: string }) {
  const caixa = useRef<HTMLDivElement>(null)
  const [visivel, setVisivel] = useState(false)
  const [grande, setGrande] = useState(false)
  const [quebrou, setQuebrou] = useState(false)
  // Conversa longa pode ter muitas fotos: cada uma só é buscada quando chega perto da tela.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return setVisivel(true)
    const olho = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setVisivel(true); olho.disconnect() } }, { rootMargin: "300px" })
    if (caixa.current) olho.observe(caixa.current)
    return () => olho.disconnect()
  }, [])
  const { resultado, deNovo } = useMidia(messageId, storeId, visivel && !midia.link)
  const url = midia.link ?? (resultado && "url" in resultado ? resultado.url : null)

  if (quebrou) return <Falha nome="Foto" erro="Não consegui mostrar esta foto. Veja no WhatsApp do celular." final deNovo={deNovo} />
  if (resultado && "erro" in resultado) return <Falha nome="Foto" erro={resultado.erro} final={resultado.final} deNovo={deNovo} />
  return (
    <div ref={caixa} className="min-w-0">
      {url ? (
        <button type="button" aria-label={`Ampliar foto ${de}`} onClick={() => setGrande(true)} className="block max-w-full overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={`Foto ${de}`} onError={() => setQuebrou(true)} className="block max-h-72 max-w-full object-contain" />
        </button>
      ) : <div role="status" aria-label="Carregando foto" className="h-48 w-60 max-w-full animate-pulse rounded-xl bg-foreground/10" />}
      {url && (
        <Dialog open={grande} onOpenChange={setGrande}>
          <DialogContent className="w-auto max-w-[calc(100vw-1.5rem)] border-border bg-card p-3 sm:max-w-[min(92vw,1100px)]">
            <DialogTitle className="pr-10 text-base">Foto {de}</DialogTitle>
            <DialogDescription className="sr-only">Foto em tamanho maior</DialogDescription>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={`Foto ${de}`} className="mx-auto block max-h-[78dvh] max-w-full rounded-lg object-contain" />
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

export function Audio({ messageId, de, storeId }: { messageId: string; de: string; storeId: string }) {
  // O áudio só é buscado quando alguém pede para ouvir.
  const [pedido, setPedido] = useState(false)
  const [quebrou, setQuebrou] = useState(false)
  const { resultado, deNovo } = useMidia(messageId, storeId, pedido)
  if (quebrou) return <Falha nome="Áudio" erro="Este navegador não toca este áudio. Ouça no WhatsApp do celular." final deNovo={deNovo} />
  if (resultado && "erro" in resultado) return <Falha nome="Áudio" erro={resultado.erro} final={resultado.final} deNovo={deNovo} />
  if (resultado) return <audio controls autoPlay src={resultado.url} aria-label={`Áudio ${de}`} onError={() => setQuebrou(true)} className="block h-11 w-64 max-w-full" />
  return (
    <button type="button" disabled={pedido} onClick={() => setPedido(true)} className={cn(botao.contorno, "w-64 max-w-full")}>
      <Play aria-hidden className="size-4" />{pedido ? "Carregando áudio…" : "Ouvir áudio"}
    </button>
  )
}
