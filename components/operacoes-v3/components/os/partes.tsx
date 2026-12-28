"use client";

// Peças visuais da O.S. em abas: cartão, dado, campo e botão no mesmo tamanho.

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const botaoCls = "h-11 rounded-[10px] px-3.5 font-semibold sm:h-10";
export const linkCls =
  "rounded-sm text-[13px] font-semibold text-[var(--ops-v3-ink)] underline underline-offset-[3px] hover:text-[var(--ops-v3-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";
export const campoCls =
  "min-h-11 w-full min-w-0 rounded-[10px] border border-[var(--ops-v3-input)] bg-[var(--ops-v3-soft)] px-3.5 py-2.5 text-sm text-[var(--ops-v3-ink)] placeholder:text-[var(--ops-v3-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60";

/** Duas colunas quando a área da O.S. comporta; uma embaixo da outra quando não. */
export function Colunas({ principal, lado }: { principal: ReactNode; lado: ReactNode }) {
  return (
    <div className="@container min-w-0">
      {/* Numa coluna só, os cartões dos dois lados entram na mesma fila: `order-*` decide a ordem no celular. */}
      <div className="flex min-w-0 flex-col gap-4 @3xl:grid @3xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] @3xl:items-start">
        <div className="contents min-w-0 @3xl:flex @3xl:flex-col @3xl:gap-4">{principal}</div>
        <div className="contents min-w-0 @3xl:flex @3xl:flex-col @3xl:gap-4">{lado}</div>
      </div>
    </div>
  );
}

export function Cartao({ titulo, lado, id, className, children }: { titulo: string; lado?: ReactNode; id?: string; className?: string; children: ReactNode }) {
  return (
    <section
      id={id}
      aria-label={titulo}
      className={cn("flex min-w-0 scroll-mt-16 flex-col gap-3.5 rounded-[14px] border border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] px-4 pb-5 pt-4 sm:px-5", className)}
    >
      <div className="flex min-h-6 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h3 className="font-display min-w-0 text-base font-semibold text-[var(--ops-v3-ink)]">{titulo}</h3>
        {lado}
      </div>
      {children}
    </section>
  );
}

export function Dado({ rotulo, children, className }: { rotulo: string; children?: ReactNode; className?: string }) {
  const vazio = children === undefined || children === null || children === "" || children === false;
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-[13px] leading-[18px] text-[var(--ops-v3-muted)]">{rotulo}</dt>
      <dd className={cn("mt-0.5 break-words text-sm font-medium", vazio ? "text-[var(--ops-v3-muted)]" : "text-[var(--ops-v3-ink)]")}>{vazio ? "Não informado" : children}</dd>
    </div>
  );
}

export function Campo({ rotulo, children, className }: { rotulo: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block min-w-0", className)}>
      <span className="mb-1.5 block text-[13px] leading-[18px] text-[var(--ops-v3-body)]">{rotulo}</span>
      {children}
    </label>
  );
}

export function Vazio({ children }: { children: ReactNode }) {
  return <p className="text-sm text-[var(--ops-v3-muted)]">{children}</p>;
}

export function Erro({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-[13px] text-[var(--ops-v3-danger-fg)]">
      {children}
    </p>
  ) : null;
}

/** Link do WhatsApp com o número no formato internacional. null sem número que sirva. */
export function linkWhatsapp(telefone: string | null | undefined): string | null {
  const d = (telefone ?? "").replace(/\D/g, "");
  if (d.length < 10) return null;
  return `https://wa.me/${d.startsWith("55") && d.length > 11 ? d : `55${d}`}`;
}

/** Id do cadastro do cliente desta O.S., quando existe vínculo. */
export function clienteIdDaOS(os: { clienteId?: unknown; cliente?: { id?: unknown } | null }): string | null {
  for (const v of [os.clienteId, os.cliente?.id]) if (typeof v === "string" && v.trim()) return v.trim();
  return null;
}

export const linkFichaCliente = (clienteId: string): string => `/dashboard/cadastros-v2?aba=clientes&cliente=${encodeURIComponent(clienteId)}`;
