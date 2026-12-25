"use client"

import { Check, Search, Tag } from "lucide-react"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import {
  Avatar, campo, corDoTom, esperaResposta, Etiqueta, link, nomeDoAnexo, quando, semNegrito,
  type WaConversation, type WaEtiqueta,
} from "./comum"

export type FiltroLista = "todas" | "nao-lidas" | "com-atendente"
const FILTROS: { id: FiltroLista; nome: string }[] = [
  { id: "todas", nome: "Todas" },
  { id: "nao-lidas", nome: "Não lidas" },
  { id: "com-atendente", nome: "Com atendente" },
]

function previa(c: WaConversation): string {
  const corpo = nomeDoAnexo(c.lastMessagePreview) ?? semNegrito(c.lastMessagePreview).trim()
  if (!corpo) return "Sem mensagens"
  return c.ultimaDe === "loja" ? `Você: ${corpo}` : c.ultimaDe === "interna" ? `Registro interno: ${corpo}` : corpo
}

function Item({ conversa: c, aberta, onAbrir }: { conversa: WaConversation; aberta: boolean; onAbrir: () => void }) {
  const naoLida = c.unreadCount > 0
  // Sobre o fundo da conversa aberta, o cinza padrão fica abaixo do contraste mínimo.
  const apagado = aberta ? "text-foreground/70" : "text-muted-foreground"
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onAbrir}
        aria-current={aberta || undefined}
        className={cn(
          "flex w-full min-w-0 items-start gap-3 px-4 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          aberta ? "bg-primary/10" : "hover:bg-foreground/[0.04]",
        )}
      >
        <Avatar contact={c.contact} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline justify-between gap-2">
            <span className="truncate text-[15px] font-semibold text-foreground">{c.contact.displayName}</span>
            <span className={cn("shrink-0 text-xs", apagado)}>{quando(c.lastMessageAt)}</span>
          </span>
          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className={cn("truncate text-[13px]", naoLida ? "font-medium text-foreground" : apagado)}>{previa(c)}</span>
            {naoLida && (
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">
                {c.unreadCount > 99 ? "99+" : c.unreadCount}<span className="sr-only"> não lidas</span>
              </span>
            )}
          </span>
          {(c.assunto || c.humanMode) && (
            <span className="block truncate text-xs font-semibold">
              {c.assunto && <span className={c.assunto.tom === "neutro" ? apagado : corDoTom[c.assunto.tom]}>{c.assunto.rotulo}</span>}
              {c.humanMode && <span className={cn("font-medium", apagado)}>{c.assunto ? ". " : ""}Com atendente</span>}
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

export function ListaConversas({
  conversas, carregando, semConexao, abertaId, busca, onBusca, filtro, onFiltro, etiquetas, etiquetaId, onEtiqueta, onAbrir, className,
}: {
  conversas: WaConversation[]
  carregando: boolean
  semConexao: boolean
  abertaId: string | null
  busca: string
  onBusca: (v: string) => void
  filtro: FiltroLista
  onFiltro: (f: FiltroLista) => void
  etiquetas: WaEtiqueta[]
  etiquetaId: string | null
  onEtiqueta: (id: string | null) => void
  onAbrir: (c: WaConversation) => void
  className?: string
}) {
  const q = busca.trim().toLowerCase()
  const digitos = q.replace(/\D/g, "")
  const visiveis = conversas.filter((c) =>
    (!q || c.contact.displayName.toLowerCase().includes(q) || c.lastMessagePreview.toLowerCase().includes(q) || (!!digitos && c.contact.phoneDigits.includes(digitos))) &&
    (!etiquetaId || !!c.etiquetas?.some((e) => e.etiquetaId === etiquetaId)) &&
    (filtro === "todas" || (filtro === "nao-lidas" ? c.unreadCount > 0 : c.humanMode)))
  const grupos = [
    { nome: "Esperando resposta", itens: visiveis.filter(esperaResposta) },
    { nome: "Respondidas", itens: visiveis.filter((c) => !esperaResposta(c)) },
  ].filter((g) => g.itens.length)
  const ativas = etiquetas.filter((e) => e.ativo)

  return (
    <aside aria-label="Conversas" className={cn("min-h-0 min-w-0 flex-col bg-card", className)}>
      <div className="shrink-0 space-y-2.5 px-4 pb-3 pt-3.5">
        <div className="flex min-w-0 gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input type="search" value={busca} onChange={(e) => onBusca(e.target.value)} aria-label="Buscar cliente ou mensagem" placeholder="Buscar cliente ou mensagem" className={cn(campo, "h-11 w-full pl-10 pr-3")} />
          </div>
          {ativas.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={etiquetaId ? "Filtrando por etiqueta. Trocar" : "Filtrar por etiqueta"}
                className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", etiquetaId ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
              >
                <Tag className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 bg-popover">
                <DropdownMenuItem className="min-h-11 text-sm" onSelect={() => onEtiqueta(null)}>Todas as etiquetas{!etiquetaId && <Check className="ml-auto size-4" />}</DropdownMenuItem>
                {ativas.map((e) => (
                  <DropdownMenuItem key={e.id} className="min-h-11" onSelect={() => onEtiqueta(e.id)}><Etiqueta etiqueta={e} />{etiquetaId === e.id && <Check className="ml-auto size-4" />}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div role="group" aria-label="Mostrar" className="flex min-w-0 flex-wrap gap-1.5">
          {FILTROS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filtro === f.id}
              onClick={() => onFiltro(f.id)}
              className={cn(
                "min-h-11 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[720px]/hub:min-h-9 @min-[720px]/hub:px-2.5 @min-[1180px]/hub:px-3",
                filtro === f.id ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {f.nome}
            </button>
          ))}
        </div>
      </div>

      {semConexao && <p role="status" className={cn("shrink-0 px-4 pb-2 text-[13px]", corDoTom.atencao)}>Sem conexão. Tentando de novo…</p>}

      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {carregando ? (
          <div role="status" aria-label="Carregando conversas" className="space-y-4 px-4 pt-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex animate-pulse items-center gap-3">
                <span className="size-[42px] shrink-0 rounded-full bg-foreground/10" />
                <span className="min-w-0 flex-1 space-y-2"><span className="block h-3.5 w-2/3 rounded bg-foreground/10" /><span className="block h-3 w-full rounded bg-foreground/10" /></span>
              </div>
            ))}
          </div>
        ) : grupos.length ? grupos.map((g) => (
          <section key={g.nome} aria-label={g.nome}>
            <h2 className="px-4 pb-1 pt-3 text-[13px] font-semibold text-muted-foreground">{g.nome}</h2>
            <ul className="min-w-0">{g.itens.map((c) => <Item key={c.id} conversa={c} aberta={c.id === abertaId} onAbrir={() => onAbrir(c)} />)}</ul>
          </section>
        )) : (
          <div className="px-6 py-10 text-center text-sm text-muted-foreground">
            {conversas.length ? (
              <>
                <p>Nenhuma conversa aqui.</p>
                <button type="button" onClick={() => { onBusca(""); onFiltro("todas"); onEtiqueta(null) }} className={cn(link, "mt-1 min-h-11")}>Mostrar todas</button>
              </>
            ) : <p>Quando um cliente mandar mensagem no WhatsApp da loja, a conversa aparece aqui.</p>}
          </div>
        )}
      </div>
    </aside>
  )
}
