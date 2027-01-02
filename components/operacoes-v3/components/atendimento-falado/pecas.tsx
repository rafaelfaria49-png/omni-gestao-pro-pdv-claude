"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { cn } from "@/lib/utils";
import type { AtendimentoRascunho, DestinoAtendimento } from "@/lib/operacoes-v3/atendimento-falado/rascunho";
import type { OrdemServico } from "@/types/os";

export const FOTOS_MAX = 3;

export interface AtendimentoGravado {
  destino: DestinoAtendimento;
  os: OrdemServico;
  rascunho: AtendimentoRascunho;
  fotosPerdidas: number;
}

/** Queda de internet chega como TypeError, em inglês: aí vale a frase da tela. */
export const explicar = (e: unknown, padrao: string) => (e instanceof TypeError ? padrao : mensagemErroCadastro(e, padrao));

export const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Texto de 16px: abaixo disso o iPhone aproxima a tela ao tocar no campo. */
export const CAMPO =
  "h-11 w-full min-w-0 rounded-lg border border-[var(--ops-v3-input)] bg-[var(--ops-v3-surface)] px-3 text-base text-[var(--ops-v3-ink)] placeholder:text-[var(--ops-v3-subtle)]";

export function Erro({ texto }: { texto: string }) {
  return (
    <p role="alert" className="rounded-xl border border-[var(--ops-v3-danger-bd)] bg-[var(--ops-v3-danger-bg)] px-3.5 py-2.5 text-sm font-medium text-[var(--ops-v3-danger-fg)]">
      {texto}
    </p>
  );
}

export function Aviso({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-[var(--ops-v3-warning-bd)] bg-[var(--ops-v3-warning-bg)] px-3.5 py-2.5 text-[13px] leading-snug text-[var(--ops-v3-warning-fg)]">{children}</p>;
}

export function Chip({ ligado, children, ...rest }: { ligado?: boolean; children: ReactNode; onClick: () => void; "aria-label"?: string }) {
  return (
    <button
      type="button"
      aria-pressed={ligado}
      className={cn(
        "min-h-11 min-w-0 max-w-full rounded-full border px-4 text-left text-sm font-medium transition-colors sm:min-h-9",
        ligado
          ? "border-[var(--ops-v3-primary)] bg-[var(--ops-v3-primary-bg)] text-[var(--ops-v3-primary)]"
          : "border-[var(--ops-v3-input)] bg-[var(--ops-v3-surface)] text-[var(--ops-v3-body)] hover:bg-[var(--ops-v3-muted-bg)]",
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Rotulado({ rotulo, children, className }: { rotulo: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span className="text-[13px] font-medium text-[var(--ops-v3-muted)]">{rotulo}</span>
      {children}
    </label>
  );
}

/** Uma linha da conferência: mostra o valor; tocar abre o campo embaixo dela. */
export function Linha({ id, rotulo, valor, lado, nota, falta, aberta, aoTocar, children }: {
  id: string;
  rotulo: string;
  valor: ReactNode;
  /** Valor em destaque à direita (preço). */
  lado?: ReactNode;
  nota?: ReactNode;
  /** O que impede salvar, quando o campo está vazio. */
  falta?: string;
  aberta: boolean;
  aoTocar: () => void;
  children: ReactNode;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (aberta) caixa.current?.scrollIntoView({ block: "nearest" });
  }, [aberta]);
  return (
    <div ref={caixa} className="min-w-0 border-b border-[var(--ops-v3-line)] last:border-b-0">
      <button
        type="button"
        onClick={aoTocar}
        aria-expanded={aberta}
        aria-controls={`${id}-campos`}
        className="flex min-h-[60px] w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--ops-v3-soft)]"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] text-[var(--ops-v3-muted)]">{rotulo}</span>
          {valor ? (
            <span className="block break-words text-base font-semibold leading-snug text-[var(--ops-v3-ink)]">{valor}</span>
          ) : (
            <span className={cn("block text-base leading-snug", falta ? "font-semibold text-[var(--ops-v3-warning-fg)]" : "text-[var(--ops-v3-subtle)]")}>{falta ?? "Não informado"}</span>
          )}
          {nota ? <span className="mt-0.5 block text-[13px] leading-snug text-[var(--ops-v3-muted)]">{nota}</span> : null}
        </span>
        {lado ? <span className="flex-none text-lg font-bold tabular-nums text-[var(--ops-v3-ink)]">{lado}</span> : null}
        <ChevronDown className={cn("h-4 w-4 flex-none text-[var(--ops-v3-subtle)] transition-transform", aberta && "rotate-180")} aria-hidden />
      </button>
      {aberta ? (
        <div id={`${id}-campos`} className="flex min-w-0 flex-col gap-3 bg-[var(--ops-v3-soft)] px-3.5 pb-4 pt-3">
          {children}
        </div>
      ) : null}
    </div>
  );
}
