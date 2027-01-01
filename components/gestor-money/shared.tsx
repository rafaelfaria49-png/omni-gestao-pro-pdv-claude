"use client"

import * as React from "react"
import {
  Briefcase,
  Car,
  ChevronDown,
  Droplets,
  FileText,
  Fuel,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  Package,
  Paperclip,
  Shirt,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Store,
  Tag,
  TrendingUp,
  Upload,
  Users,
  Utensils,
  Wallet,
  Wifi,
  Wrench,
  X,
  Zap,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  DOCUMENTO_MAX_BYTES,
  DOCUMENTO_UPLOAD_WEB_MAX_BYTES,
  DOCUMENTO_MIME_PERMITIDOS,
  type ComprovanteUploadDraft,
  type ConsultaFinanceiraSnapshot,
  type FinanceiroPerfilSeletor,
  type StorageComprovantesDiagnostico,
} from "@/lib/gestor-money/contracts"
import { formatarCentavosBRL, formatarTamanhoArquivo } from "@/lib/gestor-money/money"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  ShoppingCart,
  Utensils,
  Home,
  Zap,
  Droplets,
  Wifi,
  Car,
  HeartPulse,
  Sparkles,
  Package,
  GraduationCap,
  Fuel,
  Landmark,
  Shirt,
  Smartphone,
  Wallet,
  TrendingUp,
  Briefcase,
  Users,
  FileText,
  Store,
  Wrench,
  Tag,
}

export function CategoryIcon({
  name,
  className = "h-4 w-4",
}: {
  name?: string | null
  className?: string
}) {
  const Icon = (name && ICON_MAP[name]) || Tag
  return <Icon className={className} />
}

export function seletorDoPerfil({ perfil }: Pick<ConsultaFinanceiraSnapshot, "perfil">): FinanceiroPerfilSeletor {
  const { tipo, perfilId, storeId } = perfil
  return tipo === "PESSOAL" ? { tipo, perfilId } : { tipo, perfilId, storeId }
}

/** Folha que sobe do rodapé; no computador fica centralizada. */
export const FOLHA = "gm-toque max-h-[92dvh] gap-0 overflow-y-auto rounded-t-3xl px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 dark:bg-background sm:mx-auto sm:max-w-lg [&>button:last-child]:p-3.5"
export const VALOR_OCULTO = "R$ ••••"

/** Caixa de escolha nativa (no celular abre o seletor do aparelho), com a seta afastada da borda. */
export function CaixaSelecao({ children, ...props }: Omit<React.ComponentProps<"select">, "className">) {
  return (
    <span className="relative block min-w-0">
      <select {...props} className="h-12 w-full min-w-0 appearance-none truncate rounded-2xl border border-input bg-card pl-3 pr-10 text-[15px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50">
        {children}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
    </span>
  )
}

/** Valor com sinal explícito; zero fica sem sinal. */
export function comSinal(centavos: bigint) {
  const zero = BigInt(0)
  return `${centavos > zero ? "+\u00a0" : centavos < zero ? "−\u00a0" : ""}${formatarCentavosBRL(centavos < zero ? -centavos : centavos)}`
}

/** Valor em destaque, com a cifra menor que o número. */
export function ValorGrande({ centavos, oculto, className, classeCifra, como: Elemento = "p" }: {
  centavos: string
  oculto?: boolean
  className?: string
  classeCifra?: string
  /** Dentro de botões só cabe texto corrido. */
  como?: "p" | "span"
}) {
  const numero = formatarCentavosBRL(centavos).replace(/^-?R\$\s*/, "")
  return (
    <Elemento className={cn("font-display font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere]", className)}>
      {!oculto && centavos.startsWith("-") && "−"}
      <span className={cn("font-medium", classeCifra)}>R$</span>{" "}
      {oculto ? <><span aria-hidden="true">••••••</span><span className="sr-only">valor oculto</span></> : numero}
    </Elemento>
  )
}

/** Picote de cupom entre os dados e as ações. */
export function Picote() {
  return (
    <div aria-hidden="true" className="flex items-center">
      <span className="-ml-px h-4 w-2 rounded-r-full border border-l-0 border-border bg-background" />
      <span className="flex-1 border-t-2 border-dashed border-border" />
      <span className="-mr-px h-4 w-2 rounded-l-full border border-r-0 border-border bg-background" />
    </div>
  )
}

export function StatusPill({
  status,
  className,
}: {
  status: string
  className?: string
}) {
  const styles: Record<string, string> = {
    aberto: "bg-sky-500/12 text-sky-600 dark:text-sky-300 border-sky-500/25",
    aberta: "bg-sky-500/12 text-sky-600 dark:text-sky-300 border-sky-500/25",
    parcial: "bg-amber-500/12 text-amber-600 dark:text-amber-300 border-amber-500/25",
    fechada: "bg-violet-500/12 text-violet-600 dark:text-violet-300 border-violet-500/25",
    futura: "bg-muted text-muted-foreground border-border",
    pago: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border-emerald-500/25",
    paga: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border-emerald-500/25",
    quitada: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border-emerald-500/25",
    vencido: "bg-rose-500/12 text-rose-600 dark:text-rose-300 border-rose-500/25",
    vencida: "bg-rose-500/12 text-rose-600 dark:text-rose-300 border-rose-500/25",
    cancelado: "bg-muted text-muted-foreground border-border",
    DISPONIVEL: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border-emerald-500/25",
    RETIDO: "bg-sky-500/12 text-sky-600 dark:text-sky-300 border-sky-500/25",
    QUARENTENA: "bg-rose-500/12 text-rose-600 dark:text-rose-300 border-rose-500/25",
  }
  const labels: Record<string, string> = {
    aberto: "Em aberto",
    aberta: "Aberta",
    parcial: "Parcial",
    fechada: "Fechada",
    futura: "Futura",
    pago: "Pago",
    paga: "Paga",
    quitada: "Quitada",
    vencido: "Vencido",
    vencida: "Vencida",
    cancelado: "Cancelado",
    DISPONIVEL: "Disponível",
    RETIDO: "Retido",
    QUARENTENA: "Em análise de segurança",
  }
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-tight",
        styles[status] ?? "bg-muted text-muted-foreground border-border",
        className
      )}
    >
      {labels[status] ?? status}
    </span>
  )
}

export function EmptyStateCard({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  disabledAction,
  children,
}: {
  icon: React.ReactNode
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
  disabledAction?: boolean
  children?: React.ReactNode
}) {
  return (
    <div className="gm-toque flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        {icon}
      </div>
      <h3 className="font-display text-base font-semibold text-foreground">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{description}</p>
      {actionLabel && onAction && (
        <Button
          type="button"
          onClick={onAction}
          disabled={disabledAction}
          className="mt-5 font-semibold"
        >
          {actionLabel}
        </Button>
      )}
      {children}
    </div>
  )
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-3 lg:grid lg:grid-cols-2 lg:gap-6 lg:space-y-0" aria-label="Carregando dados financeiros">
      <Skeleton className="h-52 w-full rounded-[1.75rem]" />
      <div className="space-y-4 rounded-2xl border border-border bg-card p-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="size-11 shrink-0 rounded-2xl" />
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="ml-auto h-4 w-1/5" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function bytesParaBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

/** Confere formato e tamanho e devolve o arquivo pronto para envio. */
export async function lerComprovante(file: File, limiteBytes: number): Promise<{ ok: true; rascunho: ComprovanteUploadDraft } | { ok: false; erro: string }> {
  const mime = DOCUMENTO_MIME_PERMITIDOS.find((m) => m === file.type)
  if (!mime) return { ok: false, erro: "Formato incompatível. Envie PDF, PNG, JPG, WEBP ou TXT." }
  if (file.size <= 0) return { ok: false, erro: "O arquivo está vazio." }
  if (file.size > limiteBytes) return { ok: false, erro: `O arquivo excede o limite de ${limiteBytes / (1024 * 1024)} MB.` }
  try {
    const conteudoBase64 = bytesParaBase64(new Uint8Array(await file.arrayBuffer()))
    return { ok: true, rascunho: { nomeArquivo: file.name.replace(/[/\\]/g, "_"), mime, bytes: file.size, conteudoBase64 } }
  } catch {
    return { ok: false, erro: "Não foi possível ler os bytes do arquivo selecionado." }
  }
}

export function rotuloFormatoComprovante(mime: ComprovanteUploadDraft["mime"]) {
  return {
    "application/pdf": "PDF",
    "image/png": "PNG",
    "image/jpeg": "JPG",
    "image/webp": "WEBP",
    "text/plain": "TXT",
  }[mime]
}

export function ReceiptAttachmentInput({
  value,
  onChange,
  disabled,
  storageDiagnostico,
  mode,
}: {
  value: ComprovanteUploadDraft | undefined
  onChange: (draft: ComprovanteUploadDraft | undefined) => void
  disabled?: boolean
  storageDiagnostico?: StorageComprovantesDiagnostico
  mode?: "real" | "synthetic"
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [error, setError] = React.useState<string | null>(null)
  const bloqueadoPorStorage = mode === "real" && !(storageDiagnostico?.runtimeLiberado ?? false)
  const inputDisabled = Boolean(disabled || bloqueadoPorStorage)
  const limiteBytes = mode === "real" ? DOCUMENTO_UPLOAD_WEB_MAX_BYTES : DOCUMENTO_MAX_BYTES
  const limiteMb = limiteBytes / (1024 * 1024)

  const handleFile = async (file: File | null | undefined) => {
    setError(null)
    if (!file) return
    const lido = await lerComprovante(file, limiteBytes)
    if (lido.ok) onChange(lido.rascunho)
    else setError(lido.erro)
  }

  return (
    <div className="space-y-1.5">
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
        className="hidden"
        disabled={inputDisabled}
        onChange={(e) => {
          void handleFile(e.target.files?.[0])
          e.target.value = ""
        }}
      />
      {bloqueadoPorStorage ? (
        <div
          data-testid="receipt-storage-blocked-notice"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-300"
        >
          <p className="font-semibold">
            Anexos indisponíveis
          </p>
          <p className="mt-0.5 opacity-90">
            Por segurança, o envio de arquivos está suspenso neste ambiente.
          </p>
        </div>
      ) : value ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Paperclip className="h-4 w-4 shrink-0 text-emerald-500" />
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-foreground">{value.nomeArquivo}</p>
              <p className="text-[11px] text-muted-foreground">
                {rotuloFormatoComprovante(value.mime)} · {formatarTamanhoArquivo(value.bytes)}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            onClick={() => onChange(undefined)}
            aria-label="Remover comprovante"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : (
        <button
          type="button"
          disabled={inputDisabled}
          onClick={() => inputRef.current?.click()}
          className={cn(
            "flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-3 py-3 text-xs text-foreground transition-colors hover:border-primary/40 hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            inputDisabled && "cursor-not-allowed opacity-50"
          )}
        >
          <Upload className="h-4 w-4" />
          <span>Anexar comprovante (PDF, PNG, JPG, WEBP ou TXT · máx. {limiteMb} MB)</span>
        </button>
      )}
      {error && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{error}</p>}
    </div>
  )
}
