import { FlaskConical } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Faixa obrigatória em toda tela alimentada por fixture (`origin === "DEMO"`). Nada aqui é dado real
 * e nenhuma ação desta tela grava no banco.
 */
export function DemoBanner({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <div
      role="note"
      aria-label="Dados de demonstração"
      className={cn(
        "flex min-w-0 items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-foreground",
        className,
      )}
    >
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <p className="min-w-0">
        <strong className="font-semibold">Dados de demonstração.</strong>
        {compact ? null : (
          <span className="text-muted-foreground">
            {" "}Nomes e valores fictícios. Nenhuma ação desta tela grava dados; a leitura real chega com a API do Clube.
          </span>
        )}
      </p>
    </div>
  )
}

/** Retorno honesto de uma ação simulada: nunca diz que gravou. */
export function DemoActionNotice({ message, className }: { message: string | null; className?: string }) {
  return (
    <p role="status" aria-live="polite" className={cn("min-h-0 text-xs text-muted-foreground", !message && "sr-only", className)}>
      {message ?? ""}
    </p>
  )
}

export const DEMO_NOTHING_SAVED = "Demonstração: nada foi gravado. Esta ação passa a funcionar quando a API do Clube estiver ligada."
