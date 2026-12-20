"use client";

// ============================================================================
// Operações V3 — Senha padrão (desenho 3×3), persistida como sequência "1-2-3".
// ----------------------------------------------------------------------------
// GOAL 005 §3 / C1:
// - Seleção sequencial por clique E desenho contínuo por mouse e toque;
// - Linhas SVG conectando os pontos na ordem exata;
// - `e.preventDefault()` em pointerdown + `touch-none` impedem deslocamento
//   de scroll em modais já rolados (delta scroll === 0);
// - Modo oculto (`masked`) para privacidade de tela no balcão;
// - Suporte a teclado (Enter / Espaço) e layout compacto.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, EyeOff, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { ButtonV3 } from "./UiV3";

const NODES = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/** Coordenadas normalizadas (0..100) do centro de cada ponto na grade 3×3. */
const NODE_CENTER: Record<string, { x: number; y: number }> = {
  "1": { x: 17, y: 17 },
  "2": { x: 50, y: 17 },
  "3": { x: 83, y: 17 },
  "4": { x: 17, y: 50 },
  "5": { x: 50, y: 50 },
  "6": { x: 83, y: 50 },
  "7": { x: 17, y: 83 },
  "8": { x: 50, y: 83 },
  "9": { x: 83, y: 83 },
};

export function PatternPadV3({
  value,
  onChange,
  masked: maskedProp,
  onToggleMask,
  compact = false,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  masked?: boolean;
  onToggleMask?: () => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  const [localMasked, setLocalMasked] = useState(false);
  const isMasked = maskedProp !== undefined ? maskedProp : localMasked;
  const draggingRef = useRef(false);
  const seqRef = useRef<string[]>([]);

  const seq = value ? value.split("-").filter((n) => Boolean(NODE_CENTER[n])) : [];
  seqRef.current = seq;

  const appendNode = useCallback(
    (node: string) => {
      if (disabled || !NODE_CENTER[node]) return;
      const cur = seqRef.current;
      if (cur.includes(node)) return;
      const next = [...cur, node];
      seqRef.current = next;
      onChange(next.join("-"));
    },
    [disabled, onChange],
  );

  useEffect(() => {
    const stop = () => {
      draggingRef.current = false;
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current || disabled) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const btn = el instanceof Element ? el.closest<HTMLElement>("[data-pattern-node]") : null;
      const node = btn?.dataset.patternNode;
      if (node) appendNode(node);
    },
    [appendNode, disabled],
  );

  const pointsAttr = !isMasked && seq.length >= 2
    ? seq.map((n) => `${NODE_CENTER[n].x},${NODE_CENTER[n].y}`).join(" ")
    : "";

  const stageSize = compact ? "h-[124px] w-[124px]" : "h-[152px] w-[152px]";
  const nodeSize = compact ? "h-7 w-7 text-[11px]" : "h-8 w-8 text-xs";

  return (
    <div className="flex flex-wrap items-center gap-3.5">
      <div
        role="group"
        aria-label="Grade de padrão 3 por 3"
        onPointerMove={handleStagePointerMove}
        className={cn(
          "relative grid shrink-0 select-none touch-none grid-cols-3 place-items-center rounded-xl border border-border bg-background p-2",
          stageSize,
          disabled && "opacity-60",
        )}
      >
        <svg
          viewBox="0 0 100 100"
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full p-2"
        >
          {pointsAttr ? (
            <polyline
              points={pointsAttr}
              fill="none"
              stroke="currentColor"
              strokeWidth="3.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-primary/70"
            />
          ) : null}
        </svg>

        {NODES.map((n) => {
          const idx = seq.indexOf(n);
          const on = idx >= 0;
          const showActive = on && !isMasked;
          return (
            <button
              key={n}
              type="button"
              disabled={disabled}
              data-pattern-node={n}
              aria-label={`Ponto ${n}`}
              aria-pressed={on}
              onPointerDown={(e) => {
                // Previne foco/scroll automático do navegador em modais rolados (§3).
                e.preventDefault();
                if (disabled) return;
                draggingRef.current = true;
                appendNode(n);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  appendNode(n);
                }
              }}
              className={cn(
                "relative z-10 flex items-center justify-center rounded-full border font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                nodeSize,
                showActive
                  ? "border-primary bg-primary text-primary-foreground shadow-sm"
                  : on && isMasked
                    ? "border-primary/50 bg-primary/15 text-primary"
                    : "border-border bg-card text-muted-foreground hover:border-primary/50",
              )}
            >
              {showActive ? idx + 1 : on && isMasked ? "•" : ""}
            </button>
          );
        })}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-xs text-muted-foreground">
          Clique ponto a ponto ou arraste continuamente.
        </p>
        <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
          {seq.length === 0
            ? "Nenhum ponto selecionado"
            : isMasked
              ? `${"• ".repeat(seq.length).trim()} (${seq.length} pontos)`
              : `${seq.join(" → ")} (${seq.length} ${seq.length === 1 ? "ponto" : "pontos"})`}
        </p>
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <ButtonV3
            variant="ghost"
            disabled={disabled || seq.length === 0}
            className="h-7 px-2 text-xs"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onChange("")}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Limpar padrão
          </ButtonV3>
          <ButtonV3
            variant="ghost"
            disabled={disabled}
            className="h-7 px-2 text-xs"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => (onToggleMask ? onToggleMask() : setLocalMasked((v) => !v))}
          >
            {isMasked ? <Eye className="h-3.5 w-3.5" aria-hidden /> : <EyeOff className="h-3.5 w-3.5" aria-hidden />}
            {isMasked ? "Mostrar" : "Ocultar"}
          </ButtonV3>
        </div>
      </div>
    </div>
  );
}
