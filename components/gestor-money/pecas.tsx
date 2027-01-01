"use client"

import * as React from "react"
import { ArrowLeft, ChevronDown, ChevronRight, Paperclip, X } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  DOCUMENTO_MAX_BYTES,
  DOCUMENTO_UPLOAD_WEB_MAX_BYTES,
  type ComprovanteUploadDraft,
  type ConsultaFinanceiraSnapshot,
} from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import type { SituacaoLimite } from "@/lib/gestor-money/limites"
import { formatarCentavosBRL, formatarTamanhoArquivo } from "@/lib/gestor-money/money"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { FOLHA, lerComprovante, rotuloFormatoComprovante, VALOR_OCULTO } from "./shared"

type Icone = React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"

/** Cartão que agrupa linhas de uma lista. */
export const CARTAO = "rounded-[1.25rem] border border-border bg-card px-3.5"

/** Título da tela, com a ação principal dela ao lado. */
export function TituloTela({ titulo, acao, icone: Icone, onAcao, testid, disabled }: {
  titulo: string
  acao?: string
  icone?: Icone
  onAcao?: () => void
  testid?: string
  disabled?: boolean
}) {
  return (
    <header className="mb-3 flex min-h-12 items-center justify-between gap-3">
      <h2 className="font-display text-[1.625rem] font-semibold leading-tight tracking-tight">{titulo}</h2>
      {acao && (
        <button type="button" data-testid={testid} disabled={disabled} onClick={onAcao}
          className={cn("flex min-h-12 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-[15px] font-semibold disabled:opacity-50", FOCO)}>
          {Icone && <Icone aria-hidden="true" className="size-[1.125rem] text-primary" />}{acao}
        </button>
      )}
    </header>
  )
}

export function Secao({ titulo, acao, onAcao, lado, primeira, children }: {
  titulo: string
  /** Informação curta à direita do título. */
  lado?: string
  acao?: string
  onAcao?: () => void
  /** Primeira da segunda coluna: no computador alinha com o topo. */
  primeira?: boolean
  children: React.ReactNode
}) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className={cn("mt-3 lg:mt-5", primeira && "lg:mt-0")}>
      <div className="flex min-h-12 items-center justify-between gap-3 px-0.5">
        <h2 id={id} className="font-display text-lg font-semibold tracking-tight">{titulo}</h2>
        {acao && <button type="button" onClick={onAcao} className="min-h-12 shrink-0 text-[15px] font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring">{acao}</button>}
        {lado && <span className="shrink-0 text-sm text-muted-foreground">{lado}</span>}
      </div>
      {children}
    </section>
  )
}

/** Linha de lista: ícone, título com detalhe e valor. Com `onClick`, abre algo. */
export function Linha({ icone, titulo, detalhe, valor, onClick, semSeta, disabled, tom, testid }: {
  icone: React.ReactNode
  titulo: React.ReactNode
  detalhe?: React.ReactNode
  valor?: React.ReactNode
  onClick?: () => void
  /** O toque faz algo sem trocar de tela. */
  semSeta?: boolean
  disabled?: boolean
  tom?: "aviso" | "destaque"
  testid?: string
}) {
  const conteudo = (
    <>
      <span aria-hidden="true" className={cn("grid size-11 shrink-0 place-items-center rounded-2xl bg-muted text-foreground [&>svg]:size-5",
        tom === "aviso" && "bg-(--gm-aviso) text-(--gm-aviso-texto)", tom === "destaque" && "bg-accent text-accent-foreground")}>
        {icone}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{titulo}</span>
        {detalhe && <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">{detalhe}</span>}
      </span>
      {valor !== undefined && (
        <span className="shrink-0 whitespace-nowrap text-right text-[15px] font-semibold tabular-nums">{valor}</span>
      )}
      {onClick && !semSeta && <ChevronRight aria-hidden="true" className="-mr-1 size-5 shrink-0 text-muted-foreground" />}
    </>
  )
  const classe = "flex min-h-16 w-full items-center gap-3 py-2.5 text-left"
  return onClick
    ? <button type="button" data-testid={testid} disabled={disabled} onClick={onClick} className={cn(classe, "focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60")}>{conteudo}</button>
    : <div data-testid={testid} className={classe}>{conteudo}</div>
}

/** Duas ou três opções lado a lado; uma sempre escolhida. */
export function Segmentos<T extends string>({ rotulo, opcoes, valor, onMudar }: {
  rotulo: string
  opcoes: ReadonlyArray<{ valor: T; rotulo: string }>
  valor: T
  onMudar: (valor: T) => void
}) {
  return (
    <div role="group" aria-label={rotulo} className="grid auto-cols-fr grid-flow-col gap-1 rounded-2xl bg-muted p-1">
      {opcoes.map(opcao => (
        <button key={opcao.valor} type="button" aria-pressed={opcao.valor === valor} onClick={() => onMudar(opcao.valor)}
          className={cn("min-h-11 min-w-0 rounded-[0.8rem] px-2 text-sm font-semibold motion-safe:transition-colors", FOCO,
            opcao.valor === valor ? "bg-card text-foreground shadow-xs dark:bg-accent dark:text-accent-foreground" : "text-muted-foreground")}>{opcao.rotulo}</button>
      ))}
    </div>
  )
}

/** Fichas de escolha única. Com `rolar`, ficam numa linha só que desliza. */
export function Fichas<T extends string>({ rotulo, visivel = true, opcoes, valor, onMudar, rolar }: {
  rotulo: string
  /** Mostra o rótulo como pergunta acima das fichas. */
  visivel?: boolean
  opcoes: ReadonlyArray<{ valor: T; rotulo: string }>
  valor: T | null
  onMudar: (valor: T) => void
  rolar?: boolean
}) {
  const id = React.useId()
  return (
    <div className="min-w-0">
      <p id={id} className={visivel ? "mb-2 text-sm font-semibold" : "sr-only"}>{rotulo}</p>
      <div role="group" aria-labelledby={id} className={cn("flex gap-2", rolar ? "-mx-3.5 overflow-x-auto px-3.5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:px-0" : "flex-wrap")}>
        {opcoes.map(opcao => (
          <button key={opcao.valor} type="button" aria-pressed={opcao.valor === valor} onClick={() => onMudar(opcao.valor)}
            className={cn("min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold motion-safe:transition-colors", FOCO,
              opcao.valor === valor ? "border-(--gm-destaque) bg-(--gm-destaque) text-(--gm-destaque-texto) dark:border-primary" : "border-border bg-card text-foreground")}>{opcao.rotulo}</button>
        ))}
      </div>
    </div>
  )
}

/** Tela de dentro (fatura, carnê, conferência): no celular ela ocupa tudo e traz o próprio Voltar. */
export function CabecalhoDetalhe({ titulo, detalhe, onVoltar, children }: {
  titulo: string
  detalhe?: string
  onVoltar: () => void
  children?: React.ReactNode
}) {
  return (
    <header className="sticky top-0 z-30 -mx-3.5 -mt-2 mb-2 flex min-h-16 items-center gap-1 bg-background/95 px-1.5 backdrop-blur-md sm:-mx-6 sm:px-3 lg:static lg:mx-0 lg:mt-0 lg:px-0">
      <button type="button" aria-label="Voltar" data-testid="detalhe-voltar" onClick={onVoltar} className={cn("grid size-12 shrink-0 place-items-center rounded-full", FOCO)}>
        <ArrowLeft className="size-6" />
      </button>
      <div className="min-w-0 flex-1">
        <h2 className="truncate font-display text-xl font-semibold leading-tight tracking-tight">{titulo}</h2>
        {detalhe && <p className="truncate text-sm text-muted-foreground">{detalhe}</p>}
      </div>
      {children}
    </header>
  )
}

/** Ação fixa no rodapé do celular; no computador acompanha o conteúdo. */
export function RodapeAcao({ children }: { children: React.ReactNode }) {
  return (
    <div className="gm-toque fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background px-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-6 lg:static lg:mt-4 lg:border-0 lg:p-0">
      {children}
    </div>
  )
}

/** Itens guardados fora da lista principal ("2 categorias desligadas"). */
export function Recolhido({ rotulo, aberto: inicial = false, children }: { rotulo: string; aberto?: boolean; children: React.ReactNode }) {
  const [aberto, setAberto] = React.useState(inicial)
  return (
    <div className="mt-2">
      <button type="button" aria-expanded={aberto} onClick={() => setAberto(!aberto)}
        className="flex min-h-12 w-full items-center justify-between gap-3 px-0.5 text-left text-[15px] font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
        {rotulo}
        <ChevronDown aria-hidden="true" className={cn("size-5 shrink-0 motion-safe:transition-transform", aberto && "rotate-180")} />
      </button>
      {aberto && children}
    </div>
  )
}

/** Cada tracinho é uma parcela: paga, a próxima ou ainda por vir. */
export function TracosParcelas({ total, pagas, className }: { total: number; pagas: number; className?: string }) {
  const rotulo = `${pagas} de ${total} parcelas pagas`
  // Muitas parcelas não cabem como tracinhos: viram uma barra só.
  if (total > 48) {
    return (
      <div role="img" aria-label={rotulo} className={cn("flex h-2.5 gap-[3px]", className)}>
        <span className="rounded-full bg-primary" style={{ width: `${(pagas / total) * 100}%` }} />
        <span className="min-w-0 flex-1 rounded-full bg-muted" />
      </div>
    )
  }
  return (
    <div role="img" aria-label={rotulo} className={cn("flex h-2.5", total > 12 ? "gap-0.5" : "gap-[3px]", className)}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={cn("min-w-0 flex-1 rounded-[3px]", i < pagas ? "bg-primary" : i === pagas ? "bg-(--gm-ambar)" : "bg-muted")} />
      ))}
    </div>
  )
}

const TOM_LIMITE = {
  normal: { barra: "bg-primary", texto: "text-muted-foreground" },
  aviso: { barra: "bg-(--gm-ambar)", texto: "font-semibold text-(--gm-aviso-texto)" },
  atraso: { barra: "bg-destructive", texto: "font-semibold text-(--gm-atraso-texto)" },
}

/** Quanto do limite do mês já foi. */
export function BarraLimite({ nome, situacao, oculto }: { nome: string; situacao: SituacaoLimite; oculto: boolean }) {
  const { barra, texto } = TOM_LIMITE[situacao.tom]
  const valor = (centavos: string) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)
  return (
    <div className="min-w-0">
      <p className="flex justify-between gap-3 text-[15px]">
        <span className="min-w-0 truncate font-semibold">{nome}</span>
        <span className="shrink-0 tabular-nums"><strong className="font-semibold">{valor(situacao.gastoCentavos)}</strong><span className="text-muted-foreground"> de {valor(situacao.limiteCentavos)}</span></span>
      </p>
      <div aria-hidden="true" className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", oculto ? "bg-primary" : barra)} style={{ width: oculto ? "50%" : `${Math.min(100, Math.max(situacao.gastoCentavos === "0" ? 0 : 3, situacao.percentual))}%` }} />
      </div>
      {!oculto && <p className={cn("mt-1 text-sm", texto)}>{situacao.tom === "atraso" ? `Passou ${valor(situacao.restaCentavos.replace("-", ""))} do limite` : situacao.restaCentavos === "0" ? "Chegou no limite" : `Ainda cabem ${valor(situacao.restaCentavos)}`}</p>}
    </div>
  )
}

/** Folha que sobe do rodapé, com título e botão de fechar. */
export function Folha({ aberta, onFechar, titulo, descricao, testid, children }: {
  aberta: boolean
  onFechar: () => void
  titulo: string
  /** Lida pelo leitor de tela; não aparece. */
  descricao: string
  testid?: string
  children: React.ReactNode
}) {
  return (
    <Sheet open={aberta} onOpenChange={abrir => { if (!abrir) onFechar() }}>
      <SheetContent side="bottom" className={cn(FOLHA, "[&>button:last-child]:right-1.5 [&>button:last-child]:top-1.5")} data-testid={testid}>
        <SheetTitle className="pr-10 font-display text-xl font-semibold tracking-tight">{titulo}</SheetTitle>
        <SheetDescription className="sr-only">{descricao}</SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  )
}

export function Campo({ rotulo, dica, className, children }: {
  rotulo: string
  dica?: string
  className?: string
  children: (id: string) => React.ReactNode
}) {
  const id = React.useId()
  return (
    <div className={cn("min-w-0", className)}>
      <Label htmlFor={id} className="mb-2 text-sm font-semibold">{rotulo}</Label>
      {children(id)}
      {dica && <p className="mt-1.5 text-sm text-muted-foreground">{dica}</p>}
    </div>
  )
}

export function Erro({ children, testid }: { children: React.ReactNode; testid?: string }) {
  return <div role="alert" data-testid={testid} className="rounded-2xl bg-(--gm-atraso) px-3.5 py-3 text-sm text-(--gm-atraso-texto)">{children}</div>
}

/** Botão discreto para juntar o comprovante a um pagamento. */
export function JuntarComprovante({ valor, onMudar, snapshot, gateway, disabled }: {
  valor: ComprovanteUploadDraft | undefined
  onMudar: (rascunho: ComprovanteUploadDraft | undefined) => void
  snapshot: Pick<ConsultaFinanceiraSnapshot, "storageDiagnostico">
  gateway: Pick<GestorMoneyGateway, "mode">
  disabled?: boolean
}) {
  const entrada = React.useRef<HTMLInputElement>(null)
  const [erro, setErro] = React.useState<string | null>(null)
  const real = gateway.mode === "real"
  if (real && !snapshot.storageDiagnostico?.runtimeLiberado) return null

  const escolher = async (arquivo: File | undefined) => {
    if (!arquivo) return
    const lido = await lerComprovante(arquivo, real ? DOCUMENTO_UPLOAD_WEB_MAX_BYTES : DOCUMENTO_MAX_BYTES)
    setErro(lido.ok ? null : lido.erro)
    if (lido.ok) onMudar(lido.rascunho)
  }

  return (
    <div>
      <input ref={entrada} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt" className="hidden" disabled={disabled}
        onChange={e => { void escolher(e.target.files?.[0]); e.target.value = "" }} />
      {valor ? (
        <div className="flex min-h-13 items-center gap-3 rounded-2xl border border-primary/40 bg-accent py-1 pl-3.5 pr-1 text-accent-foreground">
          <Paperclip aria-hidden="true" className="size-5 shrink-0" />
          <p className="min-w-0 flex-1 text-sm"><span className="block truncate font-semibold">{valor.nomeArquivo}</span>{rotuloFormatoComprovante(valor.mime)} · {formatarTamanhoArquivo(valor.bytes)}</p>
          <Button type="button" variant="ghost" size="icon" className="w-12 shrink-0" aria-label="Tirar o comprovante" onClick={() => onMudar(undefined)}><X className="size-5" /></Button>
        </div>
      ) : (
        <button type="button" disabled={disabled} onClick={() => entrada.current?.click()}
          className={cn("flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-(--gm-barra) text-[15px] font-semibold disabled:opacity-50", FOCO)}>
          <Paperclip aria-hidden="true" className="size-5" />Juntar comprovante
        </button>
      )}
      {erro && <p role="alert" className="mt-2 text-sm text-(--gm-atraso-texto)">{erro}</p>}
    </div>
  )
}
