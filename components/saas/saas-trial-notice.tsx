"use client"

import { useCallback, useEffect, useState } from "react"
import { Clock, Lock, Users } from "lucide-react"
import type { StatusAssinaturaLoja } from "@/lib/saas/status-assinatura"

/**
 * Faixa comercial do topo (SAAS-002) — slot `topNotice` do AppShell, no fluxo (nunca overlay, nunca
 * modal, nunca interrompe venda). Mostra: dias restantes e data de fim do teste, aviso a partir de
 * 48 h, modo limitado/bloqueado com motivo e próximo passo, e usuários usados/limite.
 *
 * Só aparece para loja comercial com enforcement ligado (o servidor responde `comercial: false` no
 * resto). Atualiza ao focar a janela e a cada 5 min — sem pop-up repetido. A faixa do teste (> 48 h)
 * pode ser ocultada nesta sessão do navegador; aviso de 48 h e modo limitado não.
 */

const INTERVALO_MS = 5 * 60 * 1000
const CHAVE_OCULTA = "omni:saas-faixa-teste-oculta"

type Pronto = Extract<StatusAssinaturaLoja, { comercial: true }>

function dataHora(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  return Number.isFinite(d.getTime())
    ? d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : ""
}

export function SaasTrialNotice() {
  const [status, setStatus] = useState<Pronto | null>(null)
  const [oculta, setOculta] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const res = await fetch("/api/saas/assinatura/status", { cache: "no-store", credentials: "same-origin" })
      if (!res.ok) return
      const body = (await res.json()) as { ok?: boolean; status?: StatusAssinaturaLoja }
      setStatus(body?.status && body.status.comercial ? body.status : null)
    } catch {
      /* sem rede: mantém a última situação conhecida; os gates do servidor seguem valendo */
    }
  }, [])

  useEffect(() => {
    try {
      setOculta(window.sessionStorage.getItem(CHAVE_OCULTA) === "1")
    } catch {
      /* armazenamento indisponível: faixa visível */
    }
    void carregar()
    const t = window.setInterval(() => void carregar(), INTERVALO_MS)
    const aoFocar = () => void carregar()
    window.addEventListener("focus", aoFocar)
    return () => {
      window.clearInterval(t)
      window.removeEventListener("focus", aoFocar)
    }
  }, [carregar])

  if (!status || !status.aviso) return null
  if (status.aviso === "teste" && oculta) return null

  const restrito = status.aviso === "limitado" || status.aviso === "bloqueado"
  const urgente = status.aviso === "teste_48h"
  const fim = dataHora(status.trialEndsAt)
  const { usados, limite } = status.usuarios

  return (
    <div
      role={restrito ? "alert" : "status"}
      aria-live={restrito ? "assertive" : "polite"}
      aria-label="Situação da assinatura"
      data-testid="saas-faixa-assinatura"
      data-aviso={status.aviso}
      className={[
        "shrink-0 border-b",
        restrito ? "border-destructive/40 bg-destructive/10" : urgente ? "border-warning/40 bg-warning/10" : "border-border bg-card",
      ].join(" ")}
    >
      <div className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center sm:gap-3 sm:px-6">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
          {restrito ? (
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-destructive sm:mt-0" aria-hidden="true" />
          ) : (
            <Clock className={`mt-0.5 h-4 w-4 shrink-0 sm:mt-0 ${urgente ? "text-warning" : "text-primary"}`} aria-hidden="true" />
          )}
          <p className="line-clamp-3 min-w-0 text-xs leading-snug sm:line-clamp-2">
            <span className="font-semibold text-foreground" data-testid="saas-faixa-titulo">{status.titulo}</span>
            {fim && !restrito ? <span className="text-muted-foreground"> · termina em {fim}</span> : null}{" "}
            <span className="text-muted-foreground">{status.mensagem}</span>
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {limite !== null ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground" data-testid="saas-faixa-usuarios">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Usuários {usados}/{limite}
            </span>
          ) : null}
          <a
            href={status.contato.href}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {status.contato.rotulo}
          </a>
          {status.aviso === "teste" ? (
            <button
              type="button"
              onClick={() => {
                setOculta(true)
                try {
                  window.sessionStorage.setItem(CHAVE_OCULTA, "1")
                } catch {
                  /* ignora */
                }
              }}
              aria-label="Ocultar aviso do teste nesta sessão"
              className="rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              Ocultar
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
