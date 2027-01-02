"use client"

import { Check, Copy, Download, ImagePlus, Loader2, Scissors, Share2, Sparkles, WandSparkles } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { abrirParaAnunciar, escreverComIa } from "@/app/actions/marketing-estudio"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { modelosPara, type DadosArte, type Imagem } from "@/lib/marketing/estudio/desenho"
import { precoDaArte, type Marca } from "@/lib/marketing/estudio/marca"
import { arteEmJpg, baixar, compartilhar, guardarArte, nomeDoArquivo, pedirFotoIa, podeCompartilhar, prepararFoto, type FotoPronta } from "@/lib/marketing/estudio/navegador"
import { montarLegenda, textosPadrao, TITULO_MAX, type Textos } from "@/lib/marketing/estudio/textos"
import { NOME_MODELO, type EstudioInicial, type Formato, type FotoDisponivel, type ItemAnuncio, type Modelo, type ModoFotoIa, type Motivo } from "@/lib/marketing/estudio/tipos"
import { cn } from "@/lib/utils"
import { Arte, larguraDaArte, useFoto } from "./arte"

/** `modelo` = o que a pessoa viu na sugestão; sem ele, o primeiro que combina com a foto. */
export type Rascunho = { item: ItemAnuncio; motivo: Motivo | null; foto?: File; modelo?: Modelo }

const mesma = (a: FotoDisponivel | null, b: FotoDisponivel) => a?.origem === b.origem && a.id === b.id
const ROTULO_FOTO: Record<FotoDisponivel["origem"], string> = { cadastro: "Foto do cadastro", recorte: "Recorte com IA", cenario: "Cenário com IA" }
const mensagem = (e: unknown, reserva: string) => (e instanceof Error && e.message ? e.message : reserva)

function lerValor(t: string): number {
  const n = Number(t.replace(/[^\d,.]/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", "."))
  return Number.isFinite(n) ? n : 0
}

function MiniaturaFoto({ storeId, foto, ativa, aoEscolher }: { storeId: string; foto: FotoDisponivel; ativa: boolean; aoEscolher: () => void }) {
  const { pronta } = useFoto(storeId, foto)
  return <BotaoFoto original={pronta?.original ?? null} rotulo={ROTULO_FOTO[foto.origem]} ativa={ativa} aoEscolher={aoEscolher} />
}

function BotaoFoto({ original, rotulo, ativa, aoEscolher }: { original: HTMLCanvasElement | null; rotulo: string; ativa: boolean; aoEscolher: () => void }) {
  const alvo = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = alvo.current?.getContext("2d")
    if (!ctx || !original) return
    const k = Math.min(144 / original.width, 144 / original.height)
    ctx.clearRect(0, 0, 144, 144)
    ctx.drawImage(original, (144 - original.width * k) / 2, (144 - original.height * k) / 2, original.width * k, original.height * k)
  }, [original])
  return (
    <button type="button" onClick={aoEscolher} aria-pressed={ativa} aria-label={rotulo} title={rotulo}
      className={cn("size-[72px] shrink-0 overflow-hidden rounded-xl border-2 bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", ativa ? "border-primary" : "border-border")}>
      <canvas ref={alvo} width={144} height={144} className="size-full" aria-hidden />
    </button>
  )
}

export function Criar({ storeId, rascunho, inicial, marca, logo, aoTrocar, aoGuardar, aoUsarFotoIa }: {
  storeId: string; rascunho: Rascunho; inicial: EstudioInicial; marca: Marca; logo: Imagem | null
  aoTrocar: () => void; aoGuardar: () => void; aoUsarFotoIa: () => void
}) {
  const { toast } = useToast()
  const { motivo } = rascunho
  const livre = rascunho.item.tipo === "assunto"
  const [item, setItem] = useState(rascunho.item)
  const [fotos, setFotos] = useState(rascunho.item.fotos)
  const [escolhida, setEscolhida] = useState<FotoDisponivel | null>(rascunho.item.fotos[0] ?? null)
  const [local, setLocal] = useState<FotoPronta | null>(null)
  const [usaLocal, setUsaLocal] = useState(false)
  const [inteira, setInteira] = useState(false)

  const [formato, setFormato] = useState<Formato>("feed")
  const [modeloPedido, setModelo] = useState(rascunho.modelo)
  const [textos, setTextos] = useState<Textos>(() => textosPadrao(rascunho.item, motivo))
  const [legendaEditada, setLegendaEditada] = useState<string | null>(null)
  const [comPreco, setComPreco] = useState(true)
  const [valorLivre, setValorLivre] = useState("")
  const [pedido, setPedido] = useState("")
  const [escrevendo, setEscrevendo] = useState(false)
  const [fazendoFoto, setFazendoFoto] = useState(false)
  const [confirmar, setConfirmar] = useState<ModoFotoIa | null>(null)
  const [cenario, setCenario] = useState("")
  const [avisoFoto, setAvisoFoto] = useState<string | null>(null)
  const [entregando, setEntregando] = useState(false)
  const [copiada, setCopiada] = useState(false)
  const [daParaCompartilhar] = useState(podeCompartilhar)

  const tela = useRef<HTMLCanvasElement>(null)
  const arquivo = useRef<HTMLInputElement>(null)
  const saiu = useRef(false)
  const jaGuardada = useRef("")
  /** Digitou enquanto a IA escrevia: vale o texto da pessoa. */
  const digitou = useRef(false)

  const remota = useFoto(storeId, usaLocal ? null : escolhida)
  const pronta = usaLocal ? local : remota.pronta
  const foto = pronta ? (inteira ? pronta.inteira : pronta.recorte ?? pronta.inteira) : null
  const modelos = modelosPara(foto)
  const modelo = modelos.find((m) => m === modeloPedido) ?? modelos[0]
  const valor = livre ? lerValor(valorLivre) : item.preco
  const preco = useMemo(() => (comPreco ? precoDaArte(valor, marca) : null), [comPreco, valor, marca])
  const legenda = legendaEditada ?? montarLegenda(textos, preco, marca.contato)
  const base = useMemo(() => ({ formato, nome: textos.nome, preco, marca, logo, foto }), [formato, textos.nome, preco, marca, logo, foto])
  const dados = useMemo((): DadosArte => ({ ...base, modelo, titulo: textos.titulos[modelo] }), [base, modelo, textos.titulos])

  const receberArquivo = useCallback(async (f: File) => {
    try {
      const p = await prepararFoto(f)
      if (saiu.current) return
      setLocal(p); setUsaLocal(true); setInteira(false); setAvisoFoto(null)
    } catch (e) { toast({ variant: "destructive", title: "Foto não aberta", description: mensagem(e, "Escolha outra foto.") }) }
  }, [toast])

  const escrever = useCallback(async (pedidoDeMudanca: string, tituloAtual: string) => {
    setEscrevendo(true)
    digitou.current = false
    const r = await escreverComIa(storeId, {
      tipo: rascunho.item.tipo, id: rascunho.item.id, assunto: livre ? rascunho.item.nome : undefined, motivo, pedido: pedidoDeMudanca, tituloAtual,
    }).catch(() => ({ ok: false as const, message: "Sem conexão com a IA agora." }))
    if (saiu.current) return
    setEscrevendo(false)
    if (!r.ok) { toast({ title: "Texto da IA não veio", description: r.message }); return }
    if (digitou.current) { toast({ title: "Mantive o que você digitou", description: "Para trocar pelo texto da IA, toque em Escrever de novo." }); return }
    setTextos(r.value); setLegendaEditada(null); setPedido("")
  }, [storeId, rascunho, livre, motivo, toast])

  // Ao abrir: relê preço e estoque, busca fotos de IA já pagas e pede os textos uma vez.
  const abriu = useRef(false)
  useEffect(() => {
    saiu.current = false
    if (!abriu.current) {
      abriu.current = true
      if (rascunho.foto) void receberArquivo(rascunho.foto)
      if (!livre) {
        void abrirParaAnunciar(storeId, rascunho.item.tipo, rascunho.item.id).then((r) => {
          if (saiu.current || !r.ok) return
          setItem(r.value); setFotos(r.value.fotos)
          setEscolhida((atual) => (r.value.fotos[0] && r.value.fotos[0].origem !== "cadastro" ? r.value.fotos[0] : atual ?? r.value.fotos[0] ?? null))
        }).catch(() => undefined)
      }
      if (inicial.textoIaLigado) void escrever("", "")
    }
    return () => { saiu.current = true }
  }, [storeId, rascunho, livre, inicial.textoIaLigado, escrever, receberArquivo])

  const fazerFoto = async (modo: ModoFotoIa) => {
    if (!pronta) return
    setConfirmar(null); setFazendoFoto(true)
    try {
      aoUsarFotoIa()
      const nova = await pedirFotoIa(storeId, pronta.original, { modo, tipo: item.tipo, id: item.id, nome: item.nome, cenario }, () => saiu.current)
      if (!nova || saiu.current) return
      setFotos((f) => [nova, ...f]); setEscolhida(nova); setUsaLocal(false); setInteira(false)
      setModelo(modo === "cenario" ? "foto" : "cor")
      setAvisoFoto("Confira se o produto ficou igual ao da loja antes de postar.")
    } catch (e) {
      if (!saiu.current) toast({ variant: "destructive", title: "Foto com IA não ficou pronta", description: mensagem(e, "Tente de novo em alguns minutos.") })
    } finally { if (!saiu.current) setFazendoFoto(false) }
  }

  const entregar = async (como: "baixar" | "compartilhar") => {
    if (!tela.current) return
    setEntregando(true)
    try {
      const jpg = await arteEmJpg(tela.current)
      const nome = nomeDoArquivo(textos.nome || dados.titulo, formato)
      if (como === "baixar") baixar(jpg, nome)
      else if (!(await compartilhar(jpg, nome))) return
      const ficha = { titulo: textos.nome || dados.titulo, legenda, formato, modelo, itemTipo: item.tipo, itemId: item.id }
      // Baixar duas vezes a mesma arte não cria duas cópias em Minhas artes.
      const marcaDaArte = JSON.stringify([ficha, dados.titulo, preco, usaLocal ? "aparelho" : escolhida, inteira])
      if (!inicial.fotosLigadas || jaGuardada.current === marcaDaArte) return
      try {
        await guardarArte(storeId, jpg, ficha)
        jaGuardada.current = marcaDaArte
        aoGuardar()
      } catch (e) { toast({ title: "Arte entregue, mas não guardada", description: mensagem(e, "Ela não vai aparecer em Minhas artes.") }) }
    } catch (e) {
      toast({ variant: "destructive", title: "Arte não entregue", description: mensagem(e, "Tente de novo.") })
    } finally { if (!saiu.current) setEntregando(false) }
  }

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(legenda)
      setCopiada(true)
      setTimeout(() => { if (!saiu.current) setCopiada(false) }, 2000)
    } catch { toast({ title: "Não foi possível copiar", description: "Selecione o texto da legenda e copie." }) }
  }

  const iaFoto = inicial.fotoIa
  const acabou = iaFoto.usadas >= iaFoto.limite
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <h1 className="break-words font-display text-3xl font-semibold tracking-tight">{textos.nome || "Sua arte"}</h1>
          <p className="text-[15px] text-muted-foreground">{livre ? "O texto e o preço são os que você escrever." : "O preço vem do cadastro. A IA nunca escreve valor."}</p>
        </div>
        <Button variant="outline" onClick={aoTrocar}>Anunciar outra coisa</Button>
      </header>

      <div className="grid min-w-0 gap-8 md:grid-cols-2 xl:grid-cols-[300px_minmax(0,1fr)_320px]">
        <section aria-label="Arte" className="flex min-w-0 flex-col items-center gap-4 md:row-span-2 xl:order-2 xl:row-span-1">
          <div role="group" aria-label="Formato" className="flex gap-1 rounded-xl bg-muted p-1 ring-1 ring-border">
            {([["feed", "Feed"], ["story", "Story"]] as const).map(([f, nome]) => (
              <button key={f} type="button" aria-pressed={formato === f} onClick={() => setFormato(f)}
                className={cn("h-11 rounded-lg px-6 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", formato === f ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}>{nome}</button>
            ))}
            <button type="button" disabled className="h-11 px-4 text-sm text-muted-foreground">Vídeo desligado</button>
          </div>
          <div className="relative w-full" style={{ maxWidth: larguraDaArte(formato) }}>
            <Arte dados={dados} referencia={tela} descricao={`Arte: ${dados.titulo}`} className="shadow-xl" />
            {(remota.carregando || escrevendo) && (
              <p role="status" className="absolute inset-x-3 bottom-3 flex items-center justify-center gap-2 rounded-xl bg-popover/95 px-3 py-2.5 text-sm font-medium text-popover-foreground shadow-lg">
                <Loader2 className="size-4 animate-spin" />{escrevendo ? "Escrevendo título e legenda" : "Abrindo a foto"}
              </p>
            )}
          </div>
        </section>

        <section aria-label="Versões e entrega" className="flex min-w-0 flex-col gap-6 xl:order-3">
          <div className="min-w-0 space-y-2.5">
            <h2 className="text-sm font-semibold">Versões</h2>
            <div className="grid grid-cols-4 gap-2">
              {modelos.map((m) => (
                <button key={m} type="button" aria-pressed={m === modelo} onClick={() => setModelo(m)}
                  className={cn("min-w-0 rounded-lg border-2 bg-card p-1 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", m === modelo ? "border-primary" : "border-border")}>
                  <Arte dados={{ ...base, formato: "feed", modelo: m, titulo: textos.titulos[m] }} className="rounded" />
                  <span className="block py-1 text-xs font-medium leading-tight">{NOME_MODELO[m]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="min-w-0 space-y-2">
            <Label htmlFor="mkt-titulo">Título</Label>
            <Input id="mkt-titulo" value={textos.titulos[modelo]} maxLength={TITULO_MAX}
              onChange={(e) => { digitou.current = true; setTextos((t) => ({ ...t, titulos: { ...t.titulos, [modelo]: e.target.value } })) }} />
          </div>

          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="mkt-legenda">Legenda</Label>
              <Button type="button" variant="ghost" size="sm" onClick={() => void copiar()}>
                {copiada ? <Check className="size-4" /> : <Copy className="size-4" />}{copiada ? "Copiada" : "Copiar"}
              </Button>
            </div>
            <Textarea id="mkt-legenda" className="[--density-textarea-min-h:13rem]" value={legenda} maxLength={4000} onChange={(e) => { digitou.current = true; setLegendaEditada(e.target.value) }} />
          </div>

          <div className="flex flex-col gap-2">
            {daParaCompartilhar && (
              <Button disabled={entregando} onClick={() => void entregar("compartilhar")}>
                <Share2 className="size-5" />Mandar para o Instagram ou WhatsApp
              </Button>
            )}
            <Button variant={daParaCompartilhar ? "outline" : "default"} disabled={entregando} onClick={() => void entregar("baixar")}>
              {entregando ? <Loader2 className="size-5 animate-spin" /> : <Download className="size-5" />}Baixar a arte
            </Button>
            <p className="text-sm leading-relaxed text-muted-foreground">{inicial.fotosLigadas ? "Fica guardada em Minhas artes. Nada é postado sozinho." : "Nada é postado sozinho."}</p>
          </div>
        </section>

        <section aria-label="Foto e ajustes" className="flex min-w-0 flex-col gap-6 xl:order-1">
          <div className="min-w-0 space-y-3">
            <h2 className="text-sm font-semibold">Foto</h2>
            <div className="flex min-w-0 flex-wrap gap-2">
              {local && <BotaoFoto original={local.original} rotulo="Foto deste aparelho" ativa={usaLocal} aoEscolher={() => { setUsaLocal(true); setAvisoFoto(null) }} />}
              {fotos.slice(0, 8).map((f) => (
                <MiniaturaFoto key={`${f.origem}-${f.id}`} storeId={storeId} foto={f} ativa={!usaLocal && mesma(escolhida, f)}
                  aoEscolher={() => { setEscolhida(f); setUsaLocal(false); setInteira(false); setAvisoFoto(null) }} />
              ))}
              <button type="button" onClick={() => arquivo.current?.click()} aria-label="Tirar ou escolher uma foto"
                className="flex size-[72px] shrink-0 items-center justify-center rounded-xl border-2 border-dashed border-border text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ImagePlus className="size-6" />
              </button>
              <input ref={arquivo} type="file" accept="image/*" className="hidden" aria-hidden tabIndex={-1}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void receberArquivo(f) }} />
            </div>
            {remota.erro && !usaLocal && <p role="alert" className="text-sm leading-relaxed text-destructive">{remota.erro}</p>}
            {!pronta && !remota.carregando && !remota.erro && <p className="text-sm leading-relaxed text-muted-foreground">Sem foto, a arte sai só com texto. Toque no quadro para tirar uma.</p>}
            {avisoFoto && <p role="status" className="rounded-xl bg-muted px-3 py-2.5 text-sm font-medium leading-relaxed">{avisoFoto}</p>}
            {pronta?.recorte && pronta.recorte !== pronta.inteira && (
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[15px]">Usar a foto inteira<Switch checked={inteira} onCheckedChange={setInteira} /></label>
            )}
            {iaFoto.ligada && iaFoto.podeUsar && pronta && (fazendoFoto ? (
              <p role="status" className="flex items-start gap-2.5 rounded-xl bg-muted px-3 py-3 text-sm leading-relaxed">
                <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />A IA está fazendo a foto. Leva até 2 minutos; pode continuar mexendo na arte.
              </p>
            ) : confirmar ? (
              <form className="space-y-3 rounded-xl border border-border bg-card p-3" onSubmit={(e) => { e.preventDefault(); void fazerFoto(confirmar) }}>
                <p className="text-sm leading-relaxed">
                  {confirmar === "recorte" ? "A IA tira o fundo da foto e acerta a luz." : "A IA coloca o produto em um cenário."} Cada foto custa centavos de dólar na conta de IA da loja. Este mês: {iaFoto.usadas} de {iaFoto.limite}.
                </p>
                {confirmar === "cenario" && (
                  <div className="space-y-2">
                    <Label htmlFor="mkt-cenario">Onde o produto aparece? (opcional)</Label>
                    <Input id="mkt-cenario" value={cenario} maxLength={160} placeholder="Ex.: sala clara, fim de tarde" onChange={(e) => setCenario(e.target.value)} />
                  </div>
                )}
                <div className="flex gap-2">
                  <Button type="submit" className="flex-1">Fazer a foto</Button>
                  <Button type="button" variant="ghost" onClick={() => setConfirmar(null)}>Cancelar</Button>
                </div>
              </form>
            ) : acabou ? (
              <p className="text-sm leading-relaxed text-muted-foreground">As {iaFoto.limite} fotos com IA deste mês já foram usadas.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {/* O recorte gratuito pode serrilhar produto claro em fundo claro; o da IA não se paga duas vezes. */}
                {(usaLocal || escolhida?.origem !== "recorte") && (
                  <Button variant="outline" className="flex-1" onClick={() => setConfirmar("recorte")}><Scissors className="size-4" />{pronta.recorte ? "Recortar com IA" : "Tirar fundo"}</Button>
                )}
                <Button variant="outline" className="flex-1" onClick={() => setConfirmar("cenario")}><Sparkles className="size-4" />Cenário</Button>
              </div>
            ))}
          </div>

          <div className="min-w-0 space-y-2">
            <Label htmlFor="mkt-nome">Nome na arte</Label>
            <Input id="mkt-nome" value={textos.nome} maxLength={60} onChange={(e) => { digitou.current = true; setTextos((t) => ({ ...t, nome: e.target.value })) }} />
          </div>

          {livre ? (
            <div className="min-w-0 space-y-2">
              <Label htmlFor="mkt-preco">Preço (opcional)</Label>
              <Input id="mkt-preco" value={valorLivre} inputMode="decimal" placeholder="Ex.: 60,00" onChange={(e) => setValorLivre(e.target.value)} />
            </div>
          ) : item.preco > 0 ? (
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[15px]">
              {marca.parcelas > 1 ? "Mostrar preço e parcelas" : "Mostrar preço"}<Switch checked={comPreco} onCheckedChange={setComPreco} />
            </label>
          ) : <p className="text-sm text-muted-foreground">Este item está sem preço no cadastro.</p>}

          {inicial.textoIaLigado && (
            <form className="min-w-0 space-y-2" onSubmit={(e) => { e.preventDefault(); void escrever(pedido.trim(), textos.titulos[modelo]) }}>
              <Label htmlFor="mkt-pedido">Pedir outro texto</Label>
              <Textarea id="mkt-pedido" rows={2} value={pedido} maxLength={300} placeholder="Ex.: fala do calor e deixa mais curto" onChange={(e) => setPedido(e.target.value)} />
              <Button type="submit" variant="outline" className="w-full" disabled={escrevendo}>
                {escrevendo ? <Loader2 className="size-4 animate-spin" /> : <WandSparkles className="size-4" />}Escrever de novo
              </Button>
            </form>
          )}
        </section>
      </div>
    </div>
  )
}
