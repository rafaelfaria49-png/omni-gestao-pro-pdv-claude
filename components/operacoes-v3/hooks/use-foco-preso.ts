"use client";

import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";

const FOCAVEIS = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Diálogo: Tab circula só dentro dele, Esc pede para fechar e o foco volta a quem abriu. */
export function useFocoPresoV3(dialogo: RefObject<HTMLElement | null>, aoFechar: () => void) {
  const fechar = useRef(aoFechar);
  useEffect(() => {
    fechar.current = aoFechar;
  }, [aoFechar]);

  useEffect(() => {
    const gatilho = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogo.current?.focus();
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      fechar.current();
    };
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("keydown", esc);
      if (gatilho?.isConnected) gatilho.focus();
    };
  }, [dialogo]);

  return (e: KeyboardEvent<HTMLElement>) => {
    const d = dialogo.current;
    if (e.key !== "Tab" || !d) return;
    const itens = Array.from(d.querySelectorAll<HTMLElement>(FOCAVEIS)).filter((i) => i.offsetParent !== null);
    if (!itens.length) return;
    const primeiro = itens[0]!;
    const ultimo = itens[itens.length - 1]!;
    const ativo = document.activeElement;
    if (e.shiftKey && (ativo === primeiro || ativo === d)) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && ativo === ultimo) {
      e.preventDefault();
      primeiro.focus();
    }
  };
}
