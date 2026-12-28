"use client";

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ABAS_OS_V3, type AbaOSV3, type PendenciaOSV3 } from "@/lib/operacoes-v3/os-abas-model";

const idAba = (aba: AbaOSV3) => `os-aba-${aba}`;
const idPainel = (aba: AbaOSV3) => `os-painel-${aba}`;

export function AbasOS({ aba, onAba, pendencias }: { aba: AbaOSV3; onAba: (aba: AbaOSV3) => void; pendencias: PendenciaOSV3[] }) {
  const listaRef = useRef<HTMLDivElement>(null);

  // No celular a fileira rola para o lado: a aba escolhida precisa ficar à vista.
  useEffect(() => {
    const lista = listaRef.current;
    const botao = lista?.querySelector<HTMLElement>(`#${idAba(aba)}`);
    if (lista && botao) lista.scrollTo?.({ left: botao.offsetLeft - 32, behavior: "smooth" });
  }, [aba]);

  const teclas = (e: KeyboardEvent) => {
    const i = ABAS_OS_V3.findIndex((a) => a.id === aba);
    const alvo = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? ABAS_OS_V3.length - 1 : -1;
    const proxima = ABAS_OS_V3[alvo];
    if (!proxima) return;
    e.preventDefault();
    onAba(proxima.id);
    listaRef.current?.querySelector<HTMLElement>(`#${idAba(proxima.id)}`)?.focus();
  };

  return (
    <div
      ref={listaRef}
      role="tablist"
      aria-label="Partes da O.S."
      onKeyDown={teclas}
      className="sticky top-0 z-20 -mx-3 flex gap-[18px] overflow-x-auto border-b border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] px-4 [scrollbar-width:none] sm:mx-0 sm:mt-3.5 sm:gap-[26px] sm:bg-background sm:px-0"
    >
      {ABAS_OS_V3.map((a) => {
        const ativa = a.id === aba;
        const n = pendencias.filter((p) => p.aba === a.id).length;
        return (
          <button
            key={a.id}
            id={idAba(a.id)}
            type="button"
            role="tab"
            aria-selected={ativa}
            aria-controls={idPainel(a.id)}
            tabIndex={ativa ? 0 : -1}
            onClick={() => onAba(a.id)}
            className={cn(
              "inline-flex h-[46px] shrink-0 items-center gap-2 whitespace-nowrap border-b-[3px] text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40",
              ativa ? "border-[var(--primary)] font-semibold text-[var(--ops-v3-ink)]" : "border-transparent font-medium text-[var(--ops-v3-muted)] hover:text-[var(--ops-v3-ink)]",
            )}
          >
            {a.label}
            {n > 0 ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--ops-v3-warning-bg)] px-1.5 text-xs font-semibold text-[var(--ops-v3-warning-fg)] ring-1 ring-inset ring-[var(--ops-v3-warning-bd)]">
                <span aria-hidden>{n}</span>
                <span className="sr-only">{n === 1 ? "1 coisa para fazer" : `${n} coisas para fazer`}</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Fica montado mesmo escondido: o que foi digitado e ainda não salvo não se perde ao trocar de aba. */
export function PainelOS({ id, aba, children }: { id: AbaOSV3; aba: AbaOSV3; children: ReactNode }) {
  return (
    <div id={idPainel(id)} role="tabpanel" aria-labelledby={idAba(id)} hidden={id !== aba} className="mt-4 min-w-0">
      {children}
    </div>
  );
}
