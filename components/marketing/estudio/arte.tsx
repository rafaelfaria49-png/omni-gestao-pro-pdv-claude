"use client"

import { useEffect, useRef, useState, type RefObject } from "react"
import { desenharArte, type DadosArte } from "@/lib/marketing/estudio/desenho"
import { carregarFoto, type FotoPronta } from "@/lib/marketing/estudio/navegador"
import { MEDIDAS, type Formato, type FotoDisponivel } from "@/lib/marketing/estudio/tipos"
import { cn } from "@/lib/utils"

/** A fonte do sistema, já baixada; o canvas não espera a fonte sozinho. */
let fontePronta: Promise<string> | null = null
function carregarFonte(): Promise<string> {
  fontePronta ??= (async () => {
    const familia = getComputedStyle(document.body).getPropertyValue("--font-sans").trim() || "Inter, sans-serif"
    await Promise.all([500, 600, 700, 800].map((peso) => document.fonts.load(`${peso} 40px ${familia}`, "Aáç R$ 0"))).catch(() => undefined)
    return familia
  })()
  return fontePronta
}

/** A arte inteira cabe na tela do notebook, sem rolar. */
export function larguraDaArte(formato: Formato): string {
  const { largura, altura } = MEDIDAS[formato]
  return `clamp(260px, calc((100dvh - 330px) * ${largura / altura}), 480px)`
}

/** A arte em tamanho real, mostrada menor. O arquivo baixado sai deste mesmo canvas. */
export function Arte({ dados, descricao, className, referencia }: {
  dados: DadosArte; descricao?: string; className?: string; referencia?: RefObject<HTMLCanvasElement | null>
}) {
  const proprio = useRef<HTMLCanvasElement>(null)
  const alvo = referencia ?? proprio
  const { largura, altura } = MEDIDAS[dados.formato]
  useEffect(() => {
    let vivo = true
    void carregarFonte().then((familia) => {
      const ctx = vivo ? alvo.current?.getContext("2d") : null
      if (ctx) desenharArte(ctx, dados, familia)
    })
    return () => { vivo = false }
  }, [alvo, dados])
  return (
    <canvas ref={alvo} width={largura} height={altura} role={descricao ? "img" : undefined} aria-label={descricao} aria-hidden={descricao ? undefined : true}
      className={cn("block h-auto w-full bg-muted ring-1 ring-border", className)} style={{ aspectRatio: `${largura} / ${altura}` }} />
  )
}

const guardadas = new Map<string, Promise<FotoPronta>>()
function buscarFoto(storeId: string, foto: FotoDisponivel): Promise<FotoPronta> {
  const chave = `${storeId}|${foto.origem}|${foto.id}`
  let p = guardadas.get(chave)
  if (!p) {
    p = carregarFoto(storeId, foto)
    guardadas.set(chave, p)
    p.catch(() => guardadas.delete(chave))
    // Fotos abertas ocupam memória do celular: ficam só as últimas.
    if (guardadas.size > 12) guardadas.delete(guardadas.keys().next().value as string)
  }
  return p
}

export function useFoto(storeId: string, foto: FotoDisponivel | null): { pronta: FotoPronta | null; erro: string | null; carregando: boolean } {
  const chave = foto ? `${foto.origem}|${foto.id}` : ""
  const [estado, setEstado] = useState<{ chave: string; pronta: FotoPronta | null; erro: string | null }>({ chave: "", pronta: null, erro: null })
  useEffect(() => {
    if (!chave) return
    let vivo = true
    const [origem, id] = chave.split("|") as [FotoDisponivel["origem"], string]
    buscarFoto(storeId, { origem, id }).then(
      (pronta) => { if (vivo) setEstado({ chave, pronta, erro: null }) },
      (e: unknown) => { if (vivo) setEstado({ chave, pronta: null, erro: e instanceof Error ? e.message : "Não foi possível abrir esta foto." }) },
    )
    return () => { vivo = false }
  }, [storeId, chave])
  if (!chave) return { pronta: null, erro: null, carregando: false }
  return estado.chave === chave ? { pronta: estado.pronta, erro: estado.erro, carregando: false } : { pronta: null, erro: null, carregando: true }
}
