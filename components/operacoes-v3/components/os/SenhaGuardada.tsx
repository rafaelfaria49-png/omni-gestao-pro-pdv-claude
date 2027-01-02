"use client";

import { useEffect, useState } from "react";
import type { CredenciaisEntradaV3 } from "@/lib/operacoes-v3/prova-entrada-model";
import { Dado, linkCls } from "./partes";

const TEMPO_A_MOSTRA_MS = 15_000;

/** Mostrar por 15 segundos e esconder sozinho: a tela fica virada para o balcão. */
export function useMostrarPorPouco(): [boolean, () => void] {
  const [visivel, setVisivel] = useState(false);
  useEffect(() => {
    if (!visivel) return;
    const t = window.setTimeout(() => setVisivel(false), TEMPO_A_MOSTRA_MS);
    return () => window.clearTimeout(t);
  }, [visivel]);
  return [visivel, () => setVisivel((v) => !v)];
}

/** A senha em desenho, na ordem em que os pontos são ligados. */
function DesenhoSenha({ valor }: { valor: string }) {
  const pontos = valor.split("-").map(Number).filter((n) => n >= 1 && n <= 9).map((n) => ({ x: 10 + ((n - 1) % 3) * 20, y: 10 + Math.floor((n - 1) / 3) * 20 }));
  const inicio = pontos[0];
  return (
    <svg viewBox="0 0 60 60" role="img" aria-label={`Desenho ${valor}`} className="my-1 h-24 w-24 rounded-lg border border-[var(--ops-v3-line)] bg-[var(--ops-v3-soft)] text-[var(--ops-v3-ink)]">
      {Array.from({ length: 9 }, (_, i) => (
        <circle key={i} cx={10 + (i % 3) * 20} cy={10 + Math.floor(i / 3) * 20} r={2} className="fill-[var(--ops-v3-faint)]" />
      ))}
      <polyline points={pontos.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      {inicio ? <circle cx={inicio.x} cy={inicio.y} r={4} fill="currentColor" /> : null}
    </svg>
  );
}

export function SenhaGuardada({ credenciais, className }: { credenciais: CredenciaisEntradaV3; className?: string }) {
  const [visivel, alternar] = useMostrarPorPouco();
  const { pin, senha, senhaTipo, contaGoogle, contaApple, faceId, biometria } = credenciais;
  const guardadas: [string, string | undefined][] = [
    ["PIN", pin],
    [senhaTipo === "padrao" ? "Desenho" : "Senha", senha],
    ["Conta Google", contaGoogle],
    ["Conta Apple", contaApple],
  ];
  const preenchidas = guardadas.filter(([, v]) => v);
  const trava = [faceId ? "Face ID" : "", biometria ? "digital" : ""].filter(Boolean).join(" e ");
  if (preenchidas.length === 0 && !trava) return <Dado rotulo="Senha" className={className} />;
  return (
    <Dado rotulo="Senha" className={className}>
      {preenchidas.length > 0 ? (
        <>
          {visivel ? (
            preenchidas.map(([rotulo, valor]) => (
              <span key={rotulo} className="block break-all">
                {preenchidas.length > 1 || rotulo !== "Senha" ? `${rotulo}: ` : ""}
                {rotulo === "Desenho" ? <DesenhoSenha valor={valor!} /> : valor}
              </span>
            ))
          ) : (
            <span className="mr-2">
              <span aria-hidden>••••</span> guardada
            </span>
          )}
          <button type="button" onClick={alternar} aria-pressed={visivel} className={linkCls}>
            {visivel ? "Esconder" : "Mostrar"}
          </button>
        </>
      ) : null}
      {trava ? <span className="block text-[13px] font-normal text-[var(--ops-v3-muted)]">Usa {trava}</span> : null}
    </Dado>
  );
}
