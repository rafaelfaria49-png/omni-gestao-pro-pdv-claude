"use client"

import { Loader2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { carregarEstudio } from "@/app/actions/marketing-estudio"
import { Button } from "@/components/ui/button"
import { useLojaAtiva } from "@/lib/loja-ativa"
import type { Marca } from "@/lib/marketing/estudio/marca"
import { carregarLogo, type LogoPronto } from "@/lib/marketing/estudio/navegador"
import type { EstudioInicial } from "@/lib/marketing/estudio/tipos"
import { cn } from "@/lib/utils"
import { Criar, type Rascunho } from "./Criar"
import { EscolherItem } from "./EscolherItem"
import { Hoje } from "./Hoje"
import { MinhaMarca } from "./MinhaMarca"
import { MinhasArtes } from "./MinhasArtes"

const ABAS = [["hoje", "Hoje"], ["criar", "Criar"], ["artes", "Minhas artes"], ["marca", "Minha marca"]] as const
type Aba = (typeof ABAS)[number][0]

export function EstudioMarketing() {
  const { lojaAtivaId } = useLojaAtiva()
  // Trocar de loja recomeça do zero: marca, ideias e rascunho são de uma loja só.
  return lojaAtivaId ? <Estudio key={lojaAtivaId} storeId={lojaAtivaId} /> : <Abrindo />
}

/** Tamanhos deste módulo, pelos tokens do modo compacto: 44px no toque e 16px no campo (o iPhone dá zoom abaixo disso). */
const DENSIDADE = "[--density-control-h:2.75rem] [--density-control-text:1rem] [--radius-md:0.75rem] md:[--density-control-text:0.9375rem]"

const Abrindo = () => <p role="status" className="flex items-center gap-2 py-10 text-[15px] text-muted-foreground"><Loader2 className="size-4 animate-spin" />Abrindo o Marketing</p>

function Estudio({ storeId }: { storeId: string }) {
  const [inicial, setInicial] = useState<EstudioInicial | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aba, setAba] = useState<Aba>("hoje")
  const [logo, setLogo] = useState<LogoPronto | null>(null)
  const [rascunho, setRascunho] = useState<(Rascunho & { n: number }) | null>(null)
  const [versaoArtes, setVersaoArtes] = useState(0)

  const carregar = useCallback(async () => {
    setErro(null)
    const r = await carregarEstudio(storeId).catch(() => ({ ok: false as const, message: "Sem conexão agora." }))
    if (!r.ok) { setErro(r.message); return }
    setInicial(r.value)
    if (r.value.marca.logoUrl) void carregarLogo(storeId, r.value.marca.logoUrl).then(setLogo, () => undefined)
  }, [storeId])
  useEffect(() => { void carregar() }, [carregar])

  const criar = (novo: Rascunho) => {
    setRascunho((r) => ({ ...novo, n: (r?.n ?? 0) + 1 }))
    setAba("criar")
  }
  const marcaSalva = (marca: Marca, novoLogo: LogoPronto | null) => { setInicial((i) => i && { ...i, marca, marcaSalva: true }); setLogo(novoLogo) }
  const contarFotoIa = useCallback(() => setInicial((i) => i && { ...i, fotoIa: { ...i.fotoIa, usadas: i.fotoIa.usadas + 1 } }), [])
  const contarArte = useCallback(() => setVersaoArtes((v) => v + 1), [])

  if (erro) return <div className="flex flex-col items-start gap-3 py-8"><p role="alert" className="text-[15px] text-destructive">{erro}</p><Button variant="outline" onClick={() => void carregar()}>Tentar de novo</Button></div>
  if (!inicial) return <Abrindo />
  const imagemLogo = logo?.imagem ?? null
  return (
    <div className={cn("mx-auto flex w-full min-w-0 max-w-[1400px] flex-col gap-7 pb-8", DENSIDADE)}>
      <nav aria-label="Áreas do Marketing" className="-mx-4 flex min-w-0 overflow-x-auto border-b border-border px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        {ABAS.map(([id, nome]) => (
          <button key={id} type="button" aria-current={aba === id ? "page" : undefined} onClick={() => setAba(id)}
            className={cn("h-12 shrink-0 border-b-2 px-3 text-[15px] first:pl-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4", aba === id ? "border-primary font-semibold text-foreground" : "border-transparent font-medium text-muted-foreground hover:text-foreground")}>
            {nome}
          </button>
        ))}
      </nav>
      {aba === "hoje" && <Hoje storeId={storeId} ideias={inicial.ideias} marca={inicial.marca} logo={imagemLogo} marcaSalva={inicial.marcaSalva} aoCriar={criar} aoAbrirMarca={() => setAba("marca")} />}
      {/* A arte em andamento continua viva ao visitar outra aba: uma foto de IA em curso não se perde. */}
      {rascunho && (
        <div hidden={aba !== "criar"}>
          <Criar key={rascunho.n} storeId={storeId} rascunho={rascunho} inicial={inicial} marca={inicial.marca} logo={imagemLogo}
            aoTrocar={() => setRascunho(null)} aoGuardar={contarArte} aoUsarFotoIa={contarFotoIa} />
        </div>
      )}
      {aba === "criar" && !rascunho && (
        <div className="flex min-w-0 flex-col gap-6">
          <header className="space-y-1.5">
            <h1 className="font-display text-3xl font-semibold tracking-tight">O que você quer anunciar?</h1>
            <p className="text-[15px] text-muted-foreground">Um item do cadastro, um serviço, uma foto ou o que você escrever.</p>
          </header>
          <EscolherItem storeId={storeId} aoEscolher={(item, foto) => criar({ item, motivo: null, foto })} />
        </div>
      )}
      {aba === "artes" && <MinhasArtes key={versaoArtes} storeId={storeId} aoCriar={() => setAba("criar")} />}
      {aba === "marca" && <MinhaMarca storeId={storeId} marca={inicial.marca} logo={logo} fotosLigadas={inicial.fotosLigadas} aoSalvar={marcaSalva} />}
    </div>
  )
}
