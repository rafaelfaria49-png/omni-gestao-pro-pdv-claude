"use client"

/** WhatsApp HUB · tipos, medidas e peças pequenas que a lista, a conversa e a ficha usam. */
import type { ReactNode } from "react"
import type { AssuntoTom } from "@/lib/whatsapp/conversa-assunto"
import type { SinaisConversa } from "@/lib/whatsapp/lista-conversas"
import { cn } from "@/lib/utils"

export type WaContact = { id: string; phoneDigits: string; displayName: string; profilePicUrl: string }
export type WaEtiqueta = { id: string; nome: string; cor: string; ativo: boolean }
export type WaConvEtiqueta = { id: string; etiquetaId: string; etiqueta: WaEtiqueta }
export type WaConversation = {
  id: string
  contact: WaContact
  clienteId: string | null
  status: string
  lastMessagePreview: string
  lastMessageAt: string | null
  unreadCount: number
  humanMode: boolean
  etiquetas?: WaConvEtiqueta[]
} & Partial<SinaisConversa>
export type WaMessage = {
  id: string
  conversationId: string
  direction: string
  body: string
  messageType: string
  externalMessageId: string
  createdAt: string
  payload?: unknown
}
export type WaQuickReply = { id: string; shortcut: string; title: string; body: string; category: string; ativo: boolean }

/** Sem o sinal do servidor, mensagem não lida é a melhor pista de quem está esperando. */
export const esperaResposta = (c: WaConversation) => c.esperando ?? c.unreadCount > 0

// ── Aparência ─────────────────────────────────────────────────────────────────
// Botões próprios (sem data-slot): a densidade global encolhe os do kit para 28 px, e aqui o toque pede 44.
const BOTAO =
  "inline-flex min-h-11 min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
export const botao = {
  principal: cn(BOTAO, "bg-primary text-primary-foreground hover:bg-primary/90"),
  contorno: cn(BOTAO, "border border-border bg-card text-foreground hover:bg-foreground/5"),
  suave: cn(BOTAO, "bg-foreground/[0.06] text-foreground hover:bg-foreground/10"),
  forte: cn(BOTAO, "bg-foreground text-background hover:bg-foreground/90"),
  texto: cn(BOTAO, "px-3 font-medium text-muted-foreground hover:text-foreground"),
}
export const campo =
  "min-w-0 rounded-xl border border-border bg-foreground/[0.03] text-base text-foreground placeholder:text-muted-foreground focus-visible:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/15 @min-[720px]/hub:text-[15px]"
/** Cor do tema puxada para o texto: legível no claro e no escuro. */
export const corPrincipal = "text-[color-mix(in_oklab,var(--primary)_72%,var(--foreground))]"
export const link = cn(corPrincipal, "rounded font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")
export const corDoTom: Record<AssuntoTom, string> = {
  bom: "text-[color-mix(in_oklab,var(--success)_60%,var(--foreground))]",
  atencao: "text-[color-mix(in_oklab,var(--warning)_52%,var(--foreground))]",
  problema: "text-[color-mix(in_oklab,var(--destructive)_72%,var(--foreground))]",
  neutro: "text-muted-foreground",
}
const FUNDOS = ["bg-primary/15", "bg-info/15", "bg-purple/15", "bg-success/15", "bg-warning/20", "bg-pink/15"]

export function Avatar({ contact, className }: { contact: WaContact; className?: string }) {
  const caixa = cn("flex size-[50px] shrink-0 items-center justify-center rounded-full @min-[720px]/hub:size-[42px]", className)
  // eslint-disable-next-line @next/next/no-img-element
  if (contact.profilePicUrl) return <img src={contact.profilePicUrl} alt="" className={cn(caixa, "object-cover")} />
  const soma = [...contact.id].reduce((s, c) => s + c.charCodeAt(0), 0)
  return <span aria-hidden className={cn(caixa, "text-sm font-semibold text-foreground", FUNDOS[soma % FUNDOS.length])}>{iniciais(contact.displayName)}</span>
}

export function Etiqueta({ etiqueta, className }: { etiqueta: WaEtiqueta; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2 text-[13px] text-foreground", className)}>
      {/* Cor escolhida pela loja: é dado, não tema. */}
      <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: etiqueta.cor }} />
      <span className="truncate">{etiqueta.nome}</span>
    </span>
  )
}

// ── Texto ─────────────────────────────────────────────────────────────────────

function iniciais(nome: string): string {
  const p = nome.trim().split(/\s+/).filter(Boolean)
  if (!p.length) return "?"
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[p.length - 1][0]).toUpperCase()
}

/** "" = a Meta não mostrou o número deste cliente. */
export const telefoneOuAviso = (digitos: string) => telefone(digitos) || "Telefone escondido pelo cliente"
export function telefone(digitos: string): string {
  const d = digitos.replace(/\D/g, "")
  const local = d.length > 11 && d.startsWith("55") ? d.slice(2) : d
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`
  return digitos
}

const ANEXOS: [RegExp, string][] = [
  [/^\[(imagem|image)\]$/i, "Foto"], [/^\[([áa]udio)\]$/i, "Áudio"], [/^\[(v[íi]deo)\]$/i, "Vídeo"],
  [/^\[(figurinha|sticker)\]$/i, "Figurinha"], [/^\[(documento|document)\b.*\]$/i, "Documento"], [/^\[arquivo\]$/i, "Foto ou arquivo"],
]
/** Nome do anexo quando a mensagem não trouxe texto ("[Imagem]" → "Foto"). */
export const nomeDoAnexo = (corpo: string) => ANEXOS.find(([re]) => re.test(corpo.trim()))?.[1] ?? null

const diaDe = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
const diasAtras = (d: Date) => Math.round((diaDe(new Date()) - diaDe(d)) / 86_400_000)
export const ehHoje = (iso: string | null | undefined) => !!iso && diasAtras(new Date(iso)) === 0
export const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
export const diaMes = (iso: string | null | undefined) =>
  iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) : ""
export function quando(iso: string | null | undefined): string {
  if (!iso) return ""
  const n = diasAtras(new Date(iso))
  return n <= 0 ? hora(iso) : n === 1 ? "Ontem" : n < 7 ? new Date(iso).toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "") : diaMes(iso)
}
export function nomeDoDia(iso: string): string {
  const n = diasAtras(new Date(iso))
  return n <= 0 ? "Hoje" : n === 1 ? "Ontem" : new Date(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "long" })
}

const NEGRITO = /\*([^*\n]+)\*/g
export const semNegrito = (t: string) => t.replace(NEGRITO, "$1")

/** Mostra o texto como o cliente verá no WhatsApp: *assim* fica em negrito, e a linha toda em negrito vira destaque. */
export function TextoWhatsApp({ texto }: { texto: string }): ReactNode {
  return texto.trim().split(/\n{2,}/).map((bloco, i) => (
    <p key={i} className={cn("min-w-0 break-words", i > 0 && "mt-2.5")}>
      {bloco.split("\n").map((linha, j) => {
        const inteira = /^\*[^*\n]+\*$/.test(linha.trim())
        if (inteira) return <strong key={j} className="block font-display text-[17px] font-semibold leading-snug">{linha.trim().slice(1, -1)}</strong>
        return (
          <span key={j} className="block">
            {linha.split(/(\*[^*\n]+\*)/).map((p, k) => (/^\*[^*\n]+\*$/.test(p) ? <strong key={k} className="font-semibold">{p.slice(1, -1)}</strong> : p))}
          </span>
        )
      })}
    </p>
  ))
}
