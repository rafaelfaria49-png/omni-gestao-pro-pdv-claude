"use client"

/**
 * WhatsApp HUB · moldura. Só entra aqui o que já funciona de verdade. Handoff, regras de IA,
 * catálogo, campanhas, logs, métricas e configurações continuam na pasta, fora da tela, até ficarem prontos.
 */
import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { Check, ChevronDown } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import WhatsAppInbox, { type EstadoConversas } from "@/components/whatsapp/WhatsAppInbox"
import { WhatsAppAutomationsPanel } from "@/components/whatsapp/WhatsAppAutomationsPanel"
import { WhatsAppInsightsPanel } from "@/components/whatsapp/WhatsAppInsightsPanel"
import { WhatsAppRespostasRapidasPanel } from "@/components/whatsapp/WhatsAppRespostasRapidasPanel"
import { WhatsAppTemplatesPanel } from "@/components/whatsapp/WhatsAppTemplatesPanel"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { useLojaAtiva } from "@/lib/loja-ativa"
import { cn } from "@/lib/utils"
import { botao, corDoTom, link } from "./hub/comum"

const AREAS = [
  { id: "conversas", nome: "Conversas" },
  { id: "respostas", nome: "Respostas prontas" },
  { id: "modelos", nome: "Modelos" },
  { id: "automacoes", nome: "Automações" },
  { id: "resumo", nome: "Resumo do dia" },
] as const
type AreaId = (typeof AREAS)[number]["id"]

function Situacao({ estado, className }: { estado: EstadoConversas | null; className?: string }) {
  if (!estado) return null
  // "Conectado" só com número e credencial da loja; sem essa resposta do servidor, não afirma nada.
  if (estado.semConexao) return <p role="status" className={cn("truncate text-[13px]", corDoTom.atencao, className)}>Sem conexão</p>
  if (estado.numeroConectado === null) return null
  return estado.numeroConectado ? (
    <p className={cn("flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground", className)}>
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-success" /><span className="truncate">WhatsApp conectado</span>
    </p>
  ) : (
    <p className={cn("flex min-w-0 items-center gap-2 text-[13px]", corDoTom.atencao, className)}>
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" /><span className="hidden truncate @min-[720px]/hub:inline">WhatsApp não conectado</span>
      <Link href="/dashboard/whatsapp/conectar" className={cn(link, "inline-flex min-h-11 shrink-0 items-center")}>Conectar<span className="@min-[720px]/hub:hidden">&nbsp;o WhatsApp</span></Link>
    </p>
  )
}

export default function WhatsAppOperationalHub() {
  const { lojaAtivaId } = useLojaAtiva()
  const apiHeaders = useMemo((): Record<string, string> | null => {
    const id = lojaAtivaId?.trim()
    return id ? { [ASSISTEC_LOJA_HEADER]: id, "Content-Type": "application/json" } : null
  }, [lojaAtivaId])
  const [area, setArea] = useState<AreaId>("conversas")
  const [estado, setEstado] = useState<EstadoConversas | null>(null)
  const [pedido, setPedido] = useState<{ id: string } | null>(null)
  const irParaConversas = useCallback(() => setArea("conversas"), [])
  const naoLidas = estado?.naoLidas ?? 0
  const nomeDaArea = AREAS.find((a) => a.id === area)!.nome

  const selo = naoLidas > 0 && (
    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">
      {naoLidas > 99 ? "99+" : naoLidas}<span className="sr-only"> não lidas</span>
    </span>
  )

  return (
    <div className="@container/hub flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-card">
      {/* Computador e tablet: abas */}
      <div className="hidden min-w-0 shrink-0 items-center justify-between gap-4 border-b border-border px-[18px] @min-[720px]/hub:flex">
        <nav aria-label="Áreas do WhatsApp" className="-mb-px -ml-3 flex min-w-0 gap-1 overflow-x-auto">
          {AREAS.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-current={area === a.id ? "page" : undefined}
              onClick={() => setArea(a.id)}
              className={cn(
                "flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                area === a.id ? "border-primary font-semibold text-foreground" : "border-transparent font-medium text-muted-foreground hover:text-foreground",
              )}
            >
              {a.nome}{a.id === "conversas" && selo}
            </button>
          ))}
        </nav>
        <Situacao estado={estado} className="shrink-0" />
      </div>

      {/* Celular: nome da área e menu. Some com a conversa aberta, para sobrar tela. */}
      <div className={cn("min-w-0 shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-2.5 @min-[720px]/hub:hidden", area === "conversas" && estado?.telaCheia ? "hidden" : "flex")}>
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold leading-tight text-foreground">{nomeDaArea}</h1>
          <Situacao estado={estado} />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger className={cn(botao.contorno, "shrink-0 px-3.5")}>Mais áreas<ChevronDown aria-hidden className="size-4" /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60 bg-popover">
            {AREAS.map((a) => (
              <DropdownMenuItem key={a.id} className="min-h-11 text-[15px]" onSelect={() => setArea(a.id)}>
                {a.nome}{a.id === "conversas" && selo}{area === a.id && <Check className="ml-auto size-4" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* As conversas ficam montadas: contam as não lidas e guardam o que estava sendo escrito. */}
      <div className={cn("min-h-0 min-w-0 flex-1", area === "conversas" ? "flex" : "hidden")}>
        <WhatsAppInbox
          visivel={area === "conversas"}
          pedido={pedido}
          onEstado={setEstado}
          onVoltarParaConversas={irParaConversas}
          onGerenciarRespostas={() => setArea("respostas")}
          onVerModelos={() => setArea("modelos")}
        />
      </div>
      {area !== "conversas" && (
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background">
          <div className="mx-auto min-w-0 max-w-4xl px-4 py-5 @min-[720px]/hub:px-6">
            {!apiHeaders ? <p className="py-10 text-center text-sm text-muted-foreground">Escolha uma loja para continuar.</p>
              : area === "respostas" ? <WhatsAppRespostasRapidasPanel key={lojaAtivaId} apiHeaders={apiHeaders} />
              : area === "modelos" ? <WhatsAppTemplatesPanel key={lojaAtivaId} apiHeaders={apiHeaders} />
              : area === "automacoes" ? <WhatsAppAutomationsPanel key={lojaAtivaId} apiHeaders={apiHeaders} onAbrir={(id) => { setPedido({ id }); irParaConversas() }} />
              : <WhatsAppInsightsPanel conversas={estado?.conversas ?? null} onAbrir={(id) => { setPedido({ id }); irParaConversas() }} />}
          </div>
        </div>
      )}
    </div>
  )
}
