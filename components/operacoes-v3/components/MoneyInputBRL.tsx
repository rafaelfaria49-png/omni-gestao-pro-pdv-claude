"use client";

// ============================================================================
// Operações V3 — Campo monetário pt-BR padronizado (GOAL 005 §7 / C1).
// ----------------------------------------------------------------------------
// - Campo vazio com placeholder "0,00" quando ausente (ou zero com emptyWhenZero);
// - Seleciona o valor inteiro no foco para substituição imediata sem zerar
//   acidentalmente o conteúdo (elimina o bug "0100,00");
// - Aceita digitação natural pt-BR, teclado numérico e colagem ("1.234,56");
// - Formata ao sair do campo e distingue custo ausente (`null`) de `0,00`.
// ============================================================================

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { formatBRLInput, parseBRLInput } from "@/lib/operacoes-v3/money-brl";

export interface MoneyInputBRLProps {
  id?: string;
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  /** Quando `false`, campo vazio converte para `0` ao sair (ex.: preço ou desconto). */
  allowNull?: boolean;
  /** Exibe vazio + placeholder "0,00" quando valor é 0 e fora de foco. */
  emptyWhenZero?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  name?: string;
}

export function MoneyInputBRL({
  id,
  value,
  onChange,
  allowNull = false,
  emptyWhenZero = false,
  placeholder = "0,00",
  disabled = false,
  className,
  "aria-label": ariaLabel,
  name,
}: MoneyInputBRLProps) {
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState(() => formatBRLInput(value, { emptyWhenZero }));
  const [invalid, setInvalid] = useState(false);
  const lastPropRef = useRef<number | null | undefined>(value);

  useEffect(() => {
    if (!focused || lastPropRef.current !== value) {
      lastPropRef.current = value;
      if (!focused) {
        setText(formatBRLInput(value, { emptyWhenZero }));
        setInvalid(false);
      }
    }
  }, [value, focused, emptyWhenZero]);

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(true);
    setInvalid(false);
    const input = e.currentTarget;
    if (input.value) {
      // Seleciona todo o texto no próximo frame para permitir substituição direta sem perder o valor se o usuário só sair.
      window.requestAnimationFrame(() => {
        try {
          input.select();
        } catch {
          // ignore
        }
      });
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setText(raw);
    const parsed = parseBRLInput(raw);
    if (parsed === null) {
      setInvalid(false);
      lastPropRef.current = allowNull ? null : 0;
      onChange(allowNull ? null : 0);
      return;
    }
    if (Number.isNaN(parsed) || parsed < 0) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    lastPropRef.current = parsed;
    onChange(parsed);
  };

  const handleBlur = () => {
    setFocused(false);
    const parsed = parseBRLInput(text);
    if (parsed === null) {
      const next = allowNull ? null : 0;
      setInvalid(false);
      lastPropRef.current = next;
      onChange(next);
      setText(formatBRLInput(next, { emptyWhenZero }));
      return;
    }
    if (Number.isNaN(parsed) || parsed < 0) {
      setInvalid(false);
      setText(formatBRLInput(value, { emptyWhenZero }));
      return;
    }
    setInvalid(false);
    lastPropRef.current = parsed;
    onChange(parsed);
    setText(formatBRLInput(parsed, { emptyWhenZero }));
  };

  return (
    <input
      id={id}
      name={name}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      value={text}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
      className={cn(
        "h-9 w-full rounded-lg border border-border bg-background px-2.5 text-right font-mono text-sm tabular-nums text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-none disabled:opacity-50",
        invalid && "border-destructive ring-1 ring-destructive/30",
        className,
      )}
    />
  );
}
