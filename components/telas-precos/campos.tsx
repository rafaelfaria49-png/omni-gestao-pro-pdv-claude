"use client";

/** Tabela de telas — peças compartilhadas entre a lista, a regra e a gaveta do modelo. */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { parseCentavos } from "@/lib/comercial/custos/money";
import { garantiaPorExtenso } from "@/lib/cadastros/telas/regra";

/** Texto do campo → centavos. Vazio, zero ou inválido = `null`. */
export const lerDinheiro = (texto: string): number | null => parseCentavos(texto) || null;

/** Centavos → texto do campo: "310" ou "1701,70". */
export const textoDinheiro = (centavos: number | null | undefined): string =>
  centavos == null ? "" : centavos % 100 === 0 ? String(centavos / 100) : (centavos / 100).toFixed(2).replace(".", ",");

const FOCO = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
export const CAMPO = `rounded-lg border border-border bg-background text-foreground ${FOCO}`;

const GARANTIAS = [90, 120, 180, 270, 365, 730];

/** `vazio` é a opção de quem segue a regra; `acimaDe` esconde garantias que não seriam maiores. */
export function GarantiaSelect({ rotulo, dias, onChange, vazio, acimaDe = 0, className }: {
  rotulo: string; dias: number | null; onChange: (dias: number | null) => void; vazio?: string; acimaDe?: number; className?: string;
}) {
  const opcoes = [...new Set([...GARANTIAS, ...(dias ? [dias] : [])])].filter((d) => d > acimaDe).sort((a, b) => a - b);
  return (
    <select
      aria-label={rotulo}
      value={dias && dias > acimaDe ? dias : ""}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      className={cn(CAMPO, "h-10 min-w-0 px-2 text-sm font-medium", className)}
    >
      {vazio && <option value="">{vazio}</option>}
      {opcoes.map((d) => <option key={d} value={d}>{garantiaPorExtenso(d)}</option>)}
    </select>
  );
}

export function DinheiroInput({ rotulo, valor, onChange, prefixo = "R$", className, ...props }: {
  rotulo: string; valor: string; onChange: (texto: string) => void; prefixo?: string; className?: string;
  id?: string; disabled?: boolean; invalido?: boolean;
}) {
  const { invalido, ...resto } = props;
  return (
    <div className={cn("flex h-11 min-w-0 items-center gap-2 rounded-lg border bg-background px-3 focus-within:ring-2 focus-within:ring-ring",
      invalido ? "border-destructive" : "border-border", className)}>
      <span aria-hidden="true" className="shrink-0 text-sm text-muted-foreground">{prefixo}</span>
      <input
        {...resto}
        aria-label={rotulo}
        aria-invalid={invalido || undefined}
        inputMode="decimal"
        autoComplete="off"
        value={valor}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
        className="h-full w-full min-w-0 bg-transparent font-display text-base font-medium tabular-nums text-foreground outline-none"
      />
    </div>
  );
}

export function Botao({ tom = "contorno", className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  tom?: "principal" | "contorno" | "suave"; children: ReactNode;
}) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        FOCO,
        tom === "principal" && "bg-primary text-primary-foreground hover:bg-primary/90",
        tom === "contorno" && "border border-border bg-card text-foreground hover:bg-muted/60",
        tom === "suave" && "bg-primary/10 text-primary hover:bg-primary/15",
        className,
      )}
    >
      {children}
    </button>
  );
}
