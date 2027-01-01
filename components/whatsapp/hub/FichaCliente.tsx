"use client"

/** WhatsApp HUB · quem é o cliente da conversa, o que ele quer e o que a loja já fez por ele. */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { ChevronLeft, X } from "lucide-react"
import type { useWhatsAppClienteContext } from "@/components/whatsapp/use-whatsapp-cliente-context"
import { useWhatsAppAiAnalysis } from "@/components/whatsapp/use-whatsapp-ai-analysis"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { useClienteSearch } from "@/lib/hooks/use-cliente-search"
import { clientesDashboardHref } from "@/lib/whatsapp/clientes-dashboard-link"
import { dinheiroCurto } from "@/lib/cadastros/telas/regra"
import { cn } from "@/lib/utils"
import { botao, campo, corDoTom, diaMes, Etiqueta, link, telefone, telefoneOuAviso, type WaConversation, type WaEtiqueta } from "./comum"
import type { GarantiaDaOs } from "@/lib/whatsapp/garantias-cliente"
import { fraseGarantia, tomGarantia } from "./garantias"
import { hrefOperacoes, resumoOs } from "./os"

const dinheiro = (v: number) => dinheiroCurto(Math.round(v * 100))

function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-[16px] border border-border bg-card p-4 @min-[720px]/hub:rounded-none @min-[720px]/hub:border-0 @min-[720px]/hub:border-t @min-[720px]/hub:px-0">
      <h3 className="text-[15px] font-semibold text-foreground">{titulo}</h3>
      <div className="mt-1.5 min-w-0 text-sm text-muted-foreground">{children}</div>
    </section>
  )
}

type Contexto = ReturnType<typeof useWhatsAppClienteContext>

/** Cliente que esconde o telefone: só dá para achar pelo nome. */
function ProcurarPeloNome({ storeId, ocupado, onVincular }: { storeId: string; ocupado: boolean; onVincular: (clienteId: string) => void }) {
  const [nome, setNome] = useState("")
  const { clientes, isLoading } = useClienteSearch(nome.trim(), storeId)
  return (
    <>
      <p>O cliente esconde o telefone. Se ele já tem cadastro, procure pelo nome.</p>
      <input type="search" value={nome} onChange={(e) => setNome(e.target.value)} aria-label="Nome do cliente" placeholder="Nome do cliente" className={cn(campo, "mt-3 h-11 w-full px-3.5")} />
      {nome.trim().length >= 2 && (isLoading ? <p role="status" className="mt-2">Procurando…</p> : clientes.length ? (
        <div className="mt-2 space-y-2">
          {clientes.slice(0, 5).map((p) => (
            <button key={p.id} type="button" disabled={ocupado} onClick={() => onVincular(p.id)} className={cn(botao.contorno, "h-auto w-full flex-col items-start gap-0 whitespace-normal py-2 text-left")}>
              {p.name}{p.phone && <span className="text-[13px] font-normal text-muted-foreground">{telefone(p.phone)}</span>}
            </button>
          ))}
        </div>
      ) : <p className="mt-2">Nenhum cliente com esse nome.</p>)}
    </>
  )
}

function LigarCliente({ contexto: c, conversa, storeId, ocupado, onVincular }: {
  contexto: Contexto
  conversa: WaConversation
  storeId: string
  ocupado: boolean
  onVincular: (clienteId: string) => void
}) {
  if (!conversa.contact.phoneDigits) return <ProcurarPeloNome storeId={storeId} ocupado={ocupado} onVincular={onVincular} />
  const cadastro = clientesDashboardHref(conversa.contact.phoneDigits)
  if (c.phoneLinkStatus === "searching" || c.phoneLinkStatus === "idle") return <p>Procurando pelo telefone…</p>
  if (c.phoneLinkStatus === "unique" && c.uniqueMatch) {
    return (
      <>
        <p>O telefone é igual ao de <strong className="font-semibold text-foreground">{c.uniqueMatch.name}</strong>, {c.uniqueMatch.phoneDisplay}.</p>
        <button type="button" disabled={ocupado} onClick={() => onVincular(c.uniqueMatch!.id)} className={cn(botao.principal, "mt-3 w-full")}>{ocupado ? "Ligando…" : "É este cliente"}</button>
      </>
    )
  }
  if (c.phoneLinkStatus === "multiple" && c.phoneCandidates.length) {
    return (
      <>
        <p>Mais de um cliente tem este telefone. Qual é?</p>
        <div className="mt-2 space-y-2">
          {c.phoneCandidates.map((p) => (
            <button key={p.id} type="button" disabled={ocupado} onClick={() => onVincular(p.id)} className={cn(botao.contorno, "h-auto w-full flex-col items-start gap-0 whitespace-normal py-2 text-left")}>
              {p.name}<span className="text-[13px] font-normal text-muted-foreground">{p.phoneDisplay}</span>
            </button>
          ))}
        </div>
      </>
    )
  }
  return (
    <>
      <p>{c.phoneLinkStatus === "too_short" ? "O telefone está incompleto para procurar sozinho." : "Nenhum cliente da loja tem este telefone."}</p>
      <Link href={cadastro} className={cn(botao.contorno, "mt-3 w-full")}>Abrir Clientes</Link>
    </>
  )
}

function ResumoIa({ conversaId, apiHeaders, onUsarResposta }: { conversaId: string; apiHeaders: Record<string, string>; onUsarResposta: (t: string) => void }) {
  // A análise usa crédito de IA: só roda quando alguém pede.
  const [pedido, setPedido] = useState(false)
  const ia = useWhatsAppAiAnalysis(pedido ? conversaId : null, apiHeaders)
  if (!pedido) return <button type="button" onClick={() => setPedido(true)} className={cn(link, "min-h-11")}>Resumir com IA</button>
  if (ia.loading) return <p role="status">Lendo a conversa…</p>
  if (!ia.available || !ia.analysis) {
    return <p>{ia.error || ia.reason ? "A IA não está disponível agora." : "Lendo a conversa…"}{(ia.error || ia.reason) && <> <button type="button" onClick={() => void ia.refresh()} className={cn(link, "min-h-11")}>Tentar de novo</button></>}</p>
  }
  const resposta = ia.analysis.sugestaoResposta?.trim()
  return (
    <>
      <p className="text-foreground">{ia.analysis.resumoOperacional}</p>
      <p className="mt-1.5">Próximo passo: {ia.analysis.proximaMelhorAcao}</p>
      {resposta && <button type="button" onClick={() => onUsarResposta(resposta)} className={cn(botao.contorno, "mt-3 w-full")}>Usar a resposta sugerida</button>}
    </>
  )
}

export function FichaCliente({
  conversa, contexto, garantias, apiHeaders, etiquetas, ligando, onVincular, onDesvincular, onEtiqueta, onGerenciarEtiquetas, onAssumir, onFechar, onUsarResposta, className,
}: {
  conversa: WaConversation
  contexto: Contexto
  garantias: GarantiaDaOs[] | null
  apiHeaders: Record<string, string>
  etiquetas: WaEtiqueta[]
  ligando: boolean
  onVincular: (clienteId: string) => void
  onDesvincular: () => void
  onEtiqueta: (etiqueta: WaEtiqueta, marcar: boolean) => void
  onGerenciarEtiquetas: () => void
  onAssumir: (assumir: boolean) => void
  onFechar: () => void
  onUsarResposta: (texto: string) => void
  className?: string
}) {
  const [adicionando, setAdicionando] = useState(false)
  const c = contexto.snapshot
  const os = c?.ordensServico[0]
  const garantia = garantias?.find((g) => g.osId === os?.id)
  const marcadas = new Set(conversa.etiquetas?.map((e) => e.etiquetaId))
  // Quem só fez conserto tem gasto e nenhuma venda: aí a data que vale é a da OS.
  const ultimaVenda = diaMes(c?.lastVenda?.at ?? c?.lastPurchaseAt)
  const [ultimaNome, ultimaData] = ultimaVenda || !os ? ["Última compra", ultimaVenda || "Nenhuma"] : ["Última OS", diaMes(os.createdAt)]
  const subtitulo = c ? `Desde ${c.clientSince}` : telefoneOuAviso(conversa.contact.phoneDigits)

  return (
    <aside aria-label="Cliente" className={cn("min-h-0 min-w-0 flex-col bg-background @min-[720px]/hub:border-l @min-[720px]/hub:border-border @min-[720px]/hub:bg-card", className)}>
      <header className="flex min-h-16 min-w-0 shrink-0 items-center gap-2 border-b border-border bg-card px-2 py-2.5 @min-[720px]/hub:border-b-0 @min-[720px]/hub:px-[18px]">
        <button type="button" onClick={onFechar} aria-label="Voltar para a conversa" className="flex size-11 shrink-0 items-center justify-center rounded-xl text-foreground hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[720px]/hub:hidden"><ChevronLeft className="size-5" /></button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-foreground">
            <span className="@min-[720px]/hub:hidden">{conversa.contact.displayName}</span>
            <span className="hidden @min-[720px]/hub:inline">{conversa.clienteId ? "Cliente da loja" : "Contato novo"}</span>
          </h2>
          <p className="truncate text-[13px] text-muted-foreground">{c && <span className="@min-[720px]/hub:hidden">Cliente. </span>}{subtitulo}</p>
        </div>
        <button type="button" onClick={onFechar} aria-label="Fechar" className="hidden size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[720px]/hub:flex @min-[1180px]/hub:hidden"><X className="size-5" /></button>
      </header>

      <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto px-3.5 pb-4 pt-3 @min-[720px]/hub:space-y-0 @min-[720px]/hub:px-[18px] @min-[720px]/hub:pt-0">
        {conversa.clienteId && (contexto.loading ? <p role="status" className="py-3 text-sm text-muted-foreground">Carregando o cliente…</p> : c ? (
          <dl className="grid min-w-0 grid-cols-2 gap-3 px-1 pb-1 @min-[720px]/hub:px-0 @min-[720px]/hub:pb-4">
            <div className="min-w-0"><dt className="text-[13px] text-muted-foreground">Já gastou</dt><dd className="truncate font-display text-xl font-semibold tabular-nums text-foreground">{dinheiro(c.totalSpent)}</dd></div>
            <div className="min-w-0"><dt className="text-[13px] text-muted-foreground">{ultimaNome}</dt><dd className="truncate font-display text-xl font-semibold tabular-nums text-foreground">{ultimaData}</dd></div>
          </dl>
        ) : (
          <p className="py-3 text-sm text-muted-foreground">Não consegui abrir os dados do cliente. <button type="button" onClick={() => contexto.refresh()} className={cn(link, "min-h-11")}>Tentar de novo</button></p>
        ))}

        {!conversa.clienteId && <Bloco titulo="Quem é"><LigarCliente contexto={contexto} conversa={conversa} storeId={apiHeaders[ASSISTEC_LOJA_HEADER]} ocupado={ligando} onVincular={onVincular} /></Bloco>}

        {conversa.assunto && (
          <Bloco titulo="Nesta conversa">
            <p>{conversa.assunto.frase}</p>
            {conversa.assunto.sobreTela && <Link href="/dashboard/cadastros-v2?aba=servicos&parte=telas" className={cn(link, "inline-flex min-h-11 items-center")}>Abrir na tabela de telas</Link>}
          </Bloco>
        )}

        {c && (
          <Bloco titulo="Última OS">
            <p>{os ? resumoOs(os) : "Este cliente ainda não tem OS."}</p>
            {garantia && <p className={cn("mt-1 font-medium", corDoTom[tomGarantia(garantia)])}>{fraseGarantia(garantia)}</p>}
            {os && <Link href={hrefOperacoes(os.id)} className={cn(botao.contorno, "mt-3 w-full")}>Abrir Operações</Link>}
          </Bloco>
        )}

        <Bloco titulo="Etiquetas">
          <div className="flex min-w-0 flex-wrap gap-2">
            {conversa.etiquetas?.map((e) => (
              <span key={e.id} className="inline-flex min-h-11 min-w-0 max-w-full items-center rounded-full border border-border pl-3 @min-[720px]/hub:min-h-9">
                <Etiqueta etiqueta={e.etiqueta} />
                <button type="button" aria-label={`Tirar a etiqueta ${e.etiqueta.nome}`} onClick={() => onEtiqueta(e.etiqueta, false)} className="flex min-h-11 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[720px]/hub:min-h-9 @min-[720px]/hub:w-8"><X className="size-3.5" /></button>
              </span>
            ))}
            <button type="button" aria-expanded={adicionando} onClick={() => setAdicionando((v) => !v)} className="min-h-11 rounded-full border border-dashed border-muted-foreground/60 px-3.5 text-[13px] text-foreground hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[720px]/hub:min-h-9">{adicionando ? "Pronto" : "Adicionar"}</button>
          </div>
          {adicionando && (
            <div className="mt-2 min-w-0 rounded-xl border border-border bg-card p-1">
              {etiquetas.filter((e) => e.ativo && !marcadas.has(e.id)).map((e) => (
                <button key={e.id} type="button" onClick={() => onEtiqueta(e, true)} className="flex min-h-11 w-full min-w-0 items-center rounded-lg px-3 text-left hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Etiqueta etiqueta={e} /></button>
              ))}
              <button type="button" onClick={onGerenciarEtiquetas} className={cn(link, "min-h-11 px-3 text-sm")}>Criar ou editar etiquetas</button>
            </div>
          )}
        </Bloco>

        <Bloco titulo="Resumo da conversa"><ResumoIa conversaId={conversa.id} apiHeaders={apiHeaders} onUsarResposta={onUsarResposta} /></Bloco>

        {c && (
          <div className="flex min-w-0 flex-wrap gap-x-5 px-1 text-sm @min-[720px]/hub:border-t @min-[720px]/hub:border-border @min-[720px]/hub:px-0 @min-[720px]/hub:pt-2">
            <Link href={clientesDashboardHref(c.phone.trim() || conversa.contact.phoneDigits)} className={cn(link, "inline-flex min-h-11 items-center")}>Ver cadastro</Link>
            <button type="button" onClick={onDesvincular} className="min-h-11 rounded text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Não é este cliente</button>
          </div>
        )}
      </div>

      <footer className="shrink-0 border-t border-border bg-card p-3.5 @min-[720px]/hub:hidden">
        <button type="button" onClick={() => onAssumir(!conversa.humanMode)} className={cn(botao.forte, "min-h-12 w-full")}>{conversa.humanMode ? "Liberar conversa" : "Assumir conversa"}</button>
      </footer>
    </aside>
  )
}
