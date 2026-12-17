"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import { Bell, CheckCircle2, Clock, Lock, Users, X } from "lucide-react"
import type { StatusAssinaturaLoja } from "@/lib/saas/status-assinatura"
import type { AvisoInternoComercial } from "@/lib/saas/comunicacao/avisos-internos"

/**
 * Faixa comercial do topo (SAAS-002 + SAAS-005) — slot `topNotice` do AppShell, no fluxo
 * (nunca overlay, nunca modal, nunca interrompe venda no PDV).
 *
 * - SAAS-002: mostra dias restantes do teste, aviso 48h, modo limitado/bloqueado e usuários/limite.
 * - SAAS-005 (§8): integra avisos internos comerciais (boas-vindas, pagamento confirmado, pagamento
 *   pendente, situação da assinatura e regularização) com persistência de estado `lida`/`dispensada`
 *   por usuário — totalmente separado da autoridade de assinatura/cobrança.
 */

const INTERVALO_MS = 5 * 60 * 1000
const COOLDOWN_FOCO_MS = 30 * 1000
const CHAVE_OCULTA = "omni:saas-faixa-teste-oculta"
const ROTAS_PDV_FIXAS = ["/dashboard/vendas", "/dashboard/pdv-next"]

type Pronto = Extract<StatusAssinaturaLoja, { comercial: true }>

function dataHora(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  return Number.isFinite(d.getTime())
    ? d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : ""
}

export function SaasTrialNotice() {
  const pathname = usePathname()
  const emTelaPdv = ROTAS_PDV_FIXAS.some((r) => pathname?.startsWith(r))
  const [status, setStatus] = useState<Pronto | null>(null)
  const [avisos, setAvisos] = useState<AvisoInternoComercial[]>([])
  const [oculta, setOculta] = useState(false)
  const ultimaCargaRef = useRef(0)

  const carregar = useCallback(async (forcar = false) => {
    const agoraMs = Date.now()
    if (!forcar && agoraMs - ultimaCargaRef.current < COOLDOWN_FOCO_MS) return
    ultimaCargaRef.current = agoraMs
    try {
      const [resStatus, resAvisos] = await Promise.all([
        fetch("/api/saas/assinatura/status", { cache: "no-store", credentials: "same-origin" }),
        fetch("/api/saas/notificacoes", { cache: "no-store", credentials: "same-origin" }).catch(() => null),
      ])
      if (resStatus.ok) {
        const body = (await resStatus.json()) as { ok?: boolean; status?: StatusAssinaturaLoja }
        setStatus(body?.status && body.status.comercial ? body.status : null)
      }
      if (resAvisos && resAvisos.ok) {
        const bodyAvisos = (await resAvisos.json()) as { ok?: boolean; comercial?: boolean; avisos?: AvisoInternoComercial[] }
        setAvisos(bodyAvisos?.comercial && Array.isArray(bodyAvisos.avisos) ? bodyAvisos.avisos : [])
      }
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
    void carregar(true)
    const t = window.setInterval(() => void carregar(true), INTERVALO_MS)
    const aoFocar = () => void carregar(false)
    window.addEventListener("focus", aoFocar)
    return () => {
      window.clearInterval(t)
      window.removeEventListener("focus", aoFocar)
    }
  }, [carregar])

  async function atualizarEstadoAviso(chave: string, estado: "lida" | "dispensada") {
    setAvisos((prev) =>
      prev.map((a) => (a.chave === chave ? { ...a, estado } : a)),
    )
    try {
      await fetch("/api/saas/notificacoes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({ chave, estado }),
      })
    } catch {
      /* ignora falha de rede; não afeta direito de uso */
    }
  }

  const mostrarFaixaStatus = Boolean(status && status.aviso && !(status.aviso === "teste" && oculta))
  // Em telas fixas de PDV, nunca empilha 2 faixas simultâneas (ergonomia · P2-13).
  const avisoComplementar =
    emTelaPdv && mostrarFaixaStatus
      ? null
      : (avisos.find((a) => {
          if (a.estado === "dispensada" || a.estado === "obsoleta") return false
          if (mostrarFaixaStatus && (a.tipo === "teste_dias" || a.tipo === "teste_48h" || a.tipo === "regularizacao")) {
            return false
          }
          return true
        }) ?? null)

  if (!mostrarFaixaStatus && !avisoComplementar) return null

  const restrito = status?.aviso === "limitado" || status?.aviso === "bloqueado"
  const urgente = status?.aviso === "teste_48h"
  const fim = status ? dataHora(status.trialEndsAt) : ""

  return (
    <div className="shrink-0">
      {mostrarFaixaStatus && status ? (
        <div
          role={restrito ? "alert" : "status"}
          aria-live={restrito ? "assertive" : "polite"}
          aria-label="Situação da assinatura"
          data-testid="saas-faixa-assinatura"
          data-aviso={status.aviso}
          className={[
            "border-b",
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
              {status.usuarios.limite !== null ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground" data-testid="saas-faixa-usuarios">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  Usuários {status.usuarios.usados}/{status.usuarios.limite}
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
      ) : null}

      {avisoComplementar ? (
        <div
          role={avisoComplementar.prioridade === "urgente" ? "alert" : "status"}
          aria-live={avisoComplementar.prioridade === "urgente" ? "assertive" : "polite"}
          aria-label="Aviso comercial"
          data-testid="saas-aviso-interno"
          data-aviso-tipo={avisoComplementar.tipo}
          data-aviso-estado={avisoComplementar.estado}
          className={[
            "border-b",
            avisoComplementar.prioridade === "urgente"
              ? "border-destructive/35 bg-destructive/10"
              : avisoComplementar.prioridade === "aviso"
                ? "border-warning/35 bg-warning/10"
                : avisoComplementar.prioridade === "sucesso"
                  ? "border-emerald-500/35 bg-emerald-500/10"
                  : "border-border bg-card/90",
          ].join(" ")}
        >
          <div className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center sm:gap-3 sm:px-6">
            <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
              {avisoComplementar.prioridade === "sucesso" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 sm:mt-0" aria-hidden="true" />
              ) : (
                <Bell className="mt-0.5 h-4 w-4 shrink-0 text-primary sm:mt-0" aria-hidden="true" />
              )}
              <p className="line-clamp-2 min-w-0 text-xs leading-snug">
                <span className="font-semibold text-foreground">{avisoComplementar.titulo}</span>{" "}
                <span className="text-muted-foreground">{avisoComplementar.mensagem}</span>
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {avisoComplementar.cta ? (
                <a
                  href={avisoComplementar.cta.href}
                  className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                >
                  {avisoComplementar.cta.rotulo}
                </a>
              ) : null}
              {avisoComplementar.estado === "nao_lida" ? (
                <button
                  type="button"
                  onClick={() => void atualizarEstadoAviso(avisoComplementar.chave, "lida")}
                  data-testid="saas-aviso-marcar-lida"
                  className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  Marcar como lida
                </button>
              ) : null}
              {avisoComplementar.dispensavel ? (
                <button
                  type="button"
                  onClick={() => void atualizarEstadoAviso(avisoComplementar.chave, "dispensada")}
                  aria-label="Dispensar aviso"
                  data-testid="saas-aviso-dispensar"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Dispensar
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
