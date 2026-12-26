"use client"

/** WhatsApp HUB · Resumo do dia: contas simples sobre as conversas da loja e quem está esperando há mais tempo. */
import { cn } from "@/lib/utils"
import { Avatar, corDoTom, ehHoje, esperaResposta, quando, type WaConversation } from "./hub/comum"

export function WhatsAppInsightsPanel({ conversas, onAbrir }: { conversas: WaConversation[] | null; onAbrir: (id: string) => void }) {
  if (!conversas) return <p role="status" className="py-10 text-center text-sm text-muted-foreground">Carregando as conversas…</p>
  const esperando = conversas.filter(esperaResposta).sort((a, b) => (a.lastMessageAt ?? "").localeCompare(b.lastMessageAt ?? ""))
  const numeros = [
    ["Esperando resposta", esperando.length],
    ["Mensagens não lidas", conversas.reduce((s, c) => s + c.unreadCount, 0)],
    ["Com atendente", conversas.filter((c) => c.humanMode).length],
    ["Conversas hoje", conversas.filter((c) => ehHoje(c.lastMessageAt)).length],
  ] as const
  return (
    <div className="min-w-0 space-y-6">
      <h2 className="text-lg font-semibold text-foreground">Resumo do dia</h2>
      <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-5 rounded-2xl border border-border bg-card p-4 @min-[720px]/hub:grid-cols-4">
        {numeros.map(([nome, valor]) => (
          <div key={nome} className="flex min-w-0 flex-col-reverse justify-end">
            <dt className="text-[13px] text-muted-foreground">{nome}</dt>
            <dd className="font-display text-[28px] font-semibold leading-tight tabular-nums text-foreground">{valor}</dd>
          </div>
        ))}
      </dl>
      <section className="min-w-0">
        <h3 className="text-[15px] font-semibold text-foreground">Quem está esperando</h3>
        {esperando.length ? (
          <ul className="mt-2 min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {esperando.map((c) => (
              <li key={c.id} className="min-w-0">
                <button type="button" onClick={() => onAbrir(c.id)} className="flex min-h-16 w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <Avatar contact={c.contact} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-foreground">{c.contact.displayName}</span>
                    {c.assunto && <span className={cn("block truncate text-[13px] font-medium", corDoTom[c.assunto.tom])}>{c.assunto.rotulo}</span>}
                  </span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">{quando(c.lastMessageAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-1.5 text-sm text-muted-foreground">Ninguém. Todas as conversas foram respondidas.</p>}
      </section>
    </div>
  )
}
