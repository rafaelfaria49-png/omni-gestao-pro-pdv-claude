"use client"

import { ImagePlus, Loader2 } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import { salvarMarcaDaLoja } from "@/app/actions/marketing-estudio"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import type { DadosArte } from "@/lib/marketing/estudio/desenho"
import { precoDaArte, type Marca } from "@/lib/marketing/estudio/marca"
import { enviarLogo, prepararLogo, type LogoPronto } from "@/lib/marketing/estudio/navegador"
import { Arte } from "./arte"

const CORES = [["corPrincipal", "Principal"], ["corEscura", "Escura"], ["corDestaque", "Destaque"]] as const

export function MinhaMarca({ storeId, marca, logo, fotosLigadas, aoSalvar }: {
  storeId: string; marca: Marca; logo: LogoPronto | null; fotosLigadas: boolean; aoSalvar: (marca: Marca, logo: LogoPronto | null) => void
}) {
  const { toast } = useToast()
  const [form, setForm] = useState(marca)
  const [logoNovo, setLogoNovo] = useState<LogoPronto | null>(null)
  const [salvando, setSalvando] = useState(false)
  const arquivo = useRef<HTMLInputElement>(null)
  const muda = <K extends keyof Marca>(campo: K, valor: Marca[K]) => setForm((f) => ({ ...f, [campo]: valor }))
  const logoAtual = logoNovo ?? logo
  const cores = logoAtual?.cores

  const usarCores = (c: LogoPronto["cores"]) => setForm((f) => ({
    ...f, corPrincipal: c.principal ?? f.corPrincipal, corEscura: c.escura ?? f.corEscura, corDestaque: c.destaque ?? f.corDestaque,
  }))

  const escolherLogo = async (f: File) => {
    try {
      const pronto = await prepararLogo(f)
      setLogoNovo(pronto)
      usarCores(pronto.cores)
    } catch (e) { toast({ variant: "destructive", title: "Logo não aberto", description: e instanceof Error ? e.message : "Escolha outro arquivo." }) }
  }

  const salvar = async () => {
    setSalvando(true)
    try {
      const logoUrl = logoNovo ? await enviarLogo(storeId, logoNovo.canvas) : form.logoUrl
      const r = await salvarMarcaDaLoja(storeId, { ...form, logoUrl })
      if (!r.ok) throw new Error(r.message)
      setForm(r.value)
      aoSalvar(r.value, logoAtual)
      toast({ title: "Marca salva", description: "As próximas artes já saem assim." })
    } catch (e) {
      toast({ variant: "destructive", title: "A marca não foi salva", description: e instanceof Error ? e.message : "Tente de novo." })
    } finally { setSalvando(false) }
  }

  const previas = useMemo((): DadosArte[] => {
    const comum = { formato: "feed" as const, marca: { ...form, nome: form.nome || "Nome da loja" }, logo: logoAtual?.imagem ?? null, foto: null }
    return [
      { ...comum, modelo: "cor", titulo: "Chegou na loja.", nome: "Nome do produto", preco: precoDaArte(199.9, form) },
      { ...comum, modelo: "aviso", titulo: "Deixa com a gente.", nome: "Nome do serviço", preco: null },
      { ...comum, modelo: "vitrine", titulo: "Novidade na loja.", nome: "Nome do produto", preco: precoDaArte(199.9, form) },
    ]
  }, [form, logoAtual])

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="space-y-1.5">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Minha marca</h1>
        <p className="text-[15px] text-muted-foreground">Você conta uma vez. Toda arte já sai com a cara da loja.</p>
      </header>
      <div className="grid min-w-0 gap-10 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <form className="flex min-w-0 flex-col gap-6" onSubmit={(e) => { e.preventDefault(); void salvar() }}>
          <div className="flex min-w-0 items-center gap-4">
            <button type="button" disabled={!fotosLigadas} onClick={() => arquivo.current?.click()} aria-label={logoAtual ? "Trocar o logo" : "Escolher o logo"}
              className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border bg-card text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
              {logoAtual ? <LogoNaTela logo={logoAtual} /> : <ImagePlus className="size-7" />}
            </button>
            <div className="min-w-0 space-y-1">
              <p className="text-[15px] font-semibold">Logo da loja</p>
              <p className="text-sm leading-relaxed text-muted-foreground">{fotosLigadas ? "PNG com fundo transparente fica melhor." : "O envio de imagens ainda não está ligado neste servidor."}</p>
            </div>
            <input ref={arquivo} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-hidden tabIndex={-1}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void escolherLogo(f) }} />
          </div>

          <div className="space-y-2"><Label htmlFor="marca-nome">Nome na arte</Label><Input id="marca-nome" value={form.nome} maxLength={40} required onChange={(e) => muda("nome", e.target.value)} /></div>

          <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm font-medium">Cores</legend>
            <div className="grid grid-cols-3 gap-2">
              {CORES.map(([campo, nome]) => (
                <label key={campo} className="min-w-0 cursor-pointer space-y-1.5 text-sm text-muted-foreground">
                  <input type="color" value={form[campo].toLowerCase()} onChange={(e) => muda(campo, e.target.value.toUpperCase())}
                    className="block h-14 w-full cursor-pointer rounded-xl border border-border bg-card p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                  {nome}
                </label>
              ))}
            </div>
            {cores?.principal && <Button type="button" variant="outline" onClick={() => usarCores(cores)}>Usar as cores do logo</Button>}
          </fieldset>

          <div className="space-y-2"><Label htmlFor="marca-ramo">O que a loja faz</Label><Input id="marca-ramo" value={form.ramo} maxLength={80} placeholder="Ex.: assistência técnica e acessórios de celular" onChange={(e) => muda("ramo", e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="marca-jeito">Jeito de falar</Label><Input id="marca-jeito" value={form.jeito} maxLength={120} onChange={(e) => muda("jeito", e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="marca-nao">Palavras que a loja não usa</Label><Input id="marca-nao" value={form.naoUsar} maxLength={200} onChange={(e) => muda("naoUsar", e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="marca-contato">Contato no fim da legenda</Label><Input id="marca-contato" value={form.contato} maxLength={120} placeholder="Ex.: WhatsApp, @ ou endereço" onChange={(e) => muda("contato", e.target.value)} /></div>

          <fieldset className="grid min-w-0 grid-cols-2 gap-3">
            <legend className="sr-only">Parcelas sem juros</legend>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="marca-parcelas">Parcelas sem juros</Label>
              <select id="marca-parcelas" value={form.parcelas} onChange={(e) => muda("parcelas", Number(e.target.value))} className="h-12 w-full rounded-xl border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <option value={0}>Não mostrar</option>
                {Array.from({ length: 17 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>Até {n}x</option>)}
              </select>
            </div>
            {form.parcelas > 1 && (
              <div className="min-w-0 space-y-2"><Label htmlFor="marca-minima">Parcela mínima (R$)</Label><Input id="marca-minima" type="number" min={1} step="1" inputMode="numeric" value={form.parcelaMinima} onChange={(e) => muda("parcelaMinima", Number(e.target.value))} /></div>
            )}
          </fieldset>

          <Button type="submit" disabled={salvando}>{salvando && <Loader2 className="size-5 animate-spin" />}Salvar marca</Button>
        </form>

        <section aria-label="Como as artes ficam" className="grid min-w-0 grid-cols-3 content-start gap-3 max-lg:order-first lg:grid-cols-[2fr_1fr] lg:gap-4">
          <Arte dados={previas[0]} descricao="Exemplo de arte com a cor da marca" className="lg:row-span-2" />
          <Arte dados={previas[1]} />
          <Arte dados={previas[2]} />
        </section>
      </div>
    </div>
  )
}

function LogoNaTela({ logo }: { logo: LogoPronto }) {
  const src = useMemo(() => logo.canvas.toDataURL("image/png"), [logo])
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className="size-full object-contain p-1.5" />
}
