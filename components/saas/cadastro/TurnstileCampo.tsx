"use client"

import { useEffect, useRef } from "react"

/**
 * Widget do Cloudflare Turnstile (D-10). Com `siteKey` carrega o script oficial e devolve o token
 * por `onToken`. Sem `siteKey` em LABORATÓRIO usa o token fictício documentado pela Cloudflare e
 * avisa na tela (nunca finge verificação real).
 */
export const TURNSTILE_TOKEN_TESTE = "XXXX.DUMMY.TOKEN.XXXX"

type TurnstileApi = {
  render(el: HTMLElement, opts: { sitekey: string; callback: (t: string) => void; "expired-callback": () => void; "error-callback": () => void; language?: string }): string
  remove(id: string): void
}

declare global {
  interface Window { turnstile?: TurnstileApi }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"

export function TurnstileCampo({ siteKey, modoTeste, onToken }: { siteKey: string | null; modoTeste: boolean; onToken: (t: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const cb = useRef(onToken)
  useEffect(() => { cb.current = onToken }, [onToken])

  useEffect(() => {
    if (!siteKey) {
      cb.current(modoTeste ? TURNSTILE_TOKEN_TESTE : null)
      return
    }
    let id: string | null = null
    let vivo = true
    const montar = () => {
      if (!vivo || !ref.current || !window.turnstile) return
      id = window.turnstile.render(ref.current, {
        sitekey: siteKey, language: "pt-br",
        callback: (t) => cb.current(t),
        "expired-callback": () => cb.current(null),
        "error-callback": () => cb.current(null),
      })
    }
    if (window.turnstile) montar()
    else {
      let s = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT}"]`)
      if (!s) {
        s = document.createElement("script")
        s.src = SCRIPT
        s.async = true
        document.head.appendChild(s)
      }
      s.addEventListener("load", montar)
    }
    return () => {
      vivo = false
      if (id && window.turnstile) window.turnstile.remove(id)
    }
  }, [siteKey, modoTeste])

  if (!siteKey) {
    return modoTeste ? (
      <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground" data-testid="turnstile-modo-teste">
        Verificação anti-robô em modo de teste (ambiente de laboratório).
      </p>
    ) : null
  }
  return <div ref={ref} className="min-h-[65px]" />
}
