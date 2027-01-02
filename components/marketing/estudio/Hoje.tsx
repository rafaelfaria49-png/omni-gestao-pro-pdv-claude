"use client"

import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { modelosPara, type DadosArte, type Imagem } from "@/lib/marketing/estudio/desenho"
import { precoDaArte, type Marca } from "@/lib/marketing/estudio/marca"
import { montarLegenda, textosPadrao } from "@/lib/marketing/estudio/textos"
import type { Ideia, Modelo } from "@/lib/marketing/estudio/tipos"
import { cn } from "@/lib/utils"
import { Arte, larguraDaArte, useFoto } from "./arte"
import type { Rascunho } from "./Criar"
import { EscolherItem } from "./EscolherItem"

const chave = (i: Ideia) => i.item.id

/** A arte da ideia, pronta sem IA. A posição muda o modelo para as três não saírem iguais. */
function useArteDaIdeia(storeId: string, ideia: Ideia, posicao: number, marca: Marca, logo: Imagem | null) {
  const { pronta, erro } = useFoto(storeId, ideia.item.fotos[0] ?? null)
  const foto = pronta ? (pronta.recorte ?? pronta.inteira) : null
  const textos = useMemo(() => textosPadrao(ideia.item, ideia.motivo), [ideia])
  const preco = useMemo(() => precoDaArte(ideia.item.preco, marca), [ideia, marca])
  const dados = useMemo((): DadosArte => {
    const modelos = modelosPara(foto)
    const modelo = modelos[posicao % modelos.length]
    return { modelo, formato: "feed", titulo: textos.titulos[modelo], nome: textos.nome, preco, marca, logo, foto }
  }, [foto, posicao, textos, preco, marca, logo])
  return { dados, textos, erro, legenda: montarLegenda(textos, preco, marca.contato) }
}

function Miniatura({ storeId, ideia, posicao, marca, logo, ativa, aoVer }: {
  storeId: string; ideia: Ideia; posicao: number; marca: Marca; logo: Imagem | null; ativa: boolean; aoVer: () => void
}) {
  const { dados, textos } = useArteDaIdeia(storeId, ideia, posicao, marca, logo)
  return (
    <button type="button" onClick={aoVer} aria-pressed={ativa} aria-label={`Ver ${textos.nome}`}
      className={cn("w-28 shrink-0 rounded-xl border-2 bg-card p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-32", ativa ? "border-primary" : "border-border")}>
      <Arte dados={dados} className="rounded-md" />
    </button>
  )
}

function Detalhe({ storeId, ideia, posicao, marca, logo, aoUsar, aoDispensar }: {
  storeId: string; ideia: Ideia; posicao: number; marca: Marca; logo: Imagem | null; aoUsar: (modelo: Modelo) => void; aoDispensar: () => void
}) {
  const { dados, textos, erro, legenda } = useArteDaIdeia(storeId, ideia, posicao, marca, logo)
  return (
    <>
      <div className="w-full shrink-0 md:w-[46%]" style={{ maxWidth: larguraDaArte("feed") }}>
        <Arte dados={dados} descricao={`Arte de ${textos.nome}: ${dados.titulo}`} className="shadow-xl" />
      </div>
      <section aria-label="Detalhes da ideia" className="flex min-w-0 flex-1 flex-col gap-5">
        <div className="min-w-0 space-y-2">
          <h2 className="font-display text-2xl font-semibold leading-tight tracking-tight">{textos.nome}</h2>
          <p className="text-[15px] leading-relaxed text-muted-foreground">{ideia.explicacao}</p>
          {!ideia.item.fotos.length && <p className="text-[15px] leading-relaxed text-muted-foreground">Ainda sem foto no cadastro. Com uma foto do celular a arte fica bem melhor.</p>}
          {erro && <p className="text-sm text-destructive">{erro}</p>}
        </div>
        <div className="min-w-0 space-y-2">
          <h3 className="text-sm font-semibold">Legenda</h3>
          <p className="whitespace-pre-line text-[15px] leading-relaxed">{legenda}</p>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button onClick={() => aoUsar(dados.modelo)}>Usar esta ideia</Button>
          <Button variant="ghost" onClick={aoDispensar}>Hoje não</Button>
        </div>
      </section>
    </>
  )
}

export function Hoje({ storeId, ideias, marca, logo, marcaSalva, aoCriar, aoAbrirMarca }: {
  storeId: string; ideias: Ideia[]; marca: Marca; logo: Imagem | null; marcaSalva: boolean
  aoCriar: (r: Rascunho) => void; aoAbrirMarca: () => void
}) {
  const [dispensadas, setDispensadas] = useState<string[]>([])
  const [vista, setVista] = useState<string | null>(null)
  const naTela = ideias.filter((i) => !dispensadas.includes(chave(i))).slice(0, 3)
  const atual = naTela.find((i) => chave(i) === vista) ?? naTela[0]
  const posicao = (i: Ideia) => ideias.indexOf(i)
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="space-y-1.5">
        <h1 className="font-display text-3xl font-semibold tracking-tight">{naTela.length ? "O que anunciar hoje" : "Criar uma arte"}</h1>
        <p className="text-[15px] text-muted-foreground">{naTela.length ? "Ideias tiradas do seu estoque e das suas vendas." : "Escolha um item do cadastro ou escreva o que quer anunciar."}</p>
      </header>
      <EscolherItem storeId={storeId} aoEscolher={(item, foto) => aoCriar({ item, motivo: null, foto })} />
      {!marcaSalva && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border bg-card px-4 py-3">
          <p className="min-w-0 flex-1 basis-64 text-[15px]">Escolha o logo e as cores da loja antes da primeira arte.</p>
          <Button variant="outline" onClick={aoAbrirMarca}>Abrir Minha marca</Button>
        </div>
      )}
      {atual && (
        <div className="flex min-w-0 flex-col gap-8 md:flex-row md:flex-wrap md:items-start">
          <Detalhe key={chave(atual)} storeId={storeId} ideia={atual} posicao={posicao(atual)} marca={marca} logo={logo}
            aoUsar={(modelo) => aoCriar({ item: atual.item, motivo: atual.motivo, modelo })} aoDispensar={() => setDispensadas((d) => [...d, chave(atual)])} />
          {naTela.length > 1 && (
            <div role="group" aria-label="Ideias de hoje" className="flex min-w-0 gap-3 max-md:order-first md:w-full xl:w-auto xl:flex-col">
              {naTela.map((i) => <Miniatura key={chave(i)} storeId={storeId} ideia={i} posicao={posicao(i)} marca={marca} logo={logo} ativa={i === atual} aoVer={() => setVista(chave(i))} />)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
