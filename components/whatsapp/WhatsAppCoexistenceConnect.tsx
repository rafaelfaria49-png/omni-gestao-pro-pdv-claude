"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { useLojaAtiva } from "@/lib/loja-ativa"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { interpretarEventoSignup } from "@/lib/gestor-money-assistente/whatsapp/coexistencia/evento-signup"

type Estado = {
  storeId: string
  configurado: boolean
  appId: string | null
  configId: string | null
  numeros: Array<{ phoneNumberId: string; displayPhone: string; active: boolean; tokenEnvKey: string; tokenPresente: boolean }>
}

type Passo = { step: string; ok: boolean; detail?: string }

// `window.FB` já é tipado globalmente pelo painel do Gestor Money (mesmo SDK).
type FbSdk = NonNullable<Window["FB"]>

const SDK_SRC = "https://connect.facebook.net/pt_BR/sdk.js"

function carregarSdk(appId: string, apiVersion: string): Promise<FbSdk> {
  return new Promise((resolve, reject) => {
    if (window.FB) return resolve(window.FB)
    window.fbAsyncInit = () => {
      window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version: apiVersion })
      resolve(window.FB!)
    }
    const s = document.createElement("script")
    s.src = SDK_SRC
    s.async = true
    s.crossOrigin = "anonymous"
    s.onerror = () => reject(new Error("Não foi possível carregar o SDK da Meta."))
    document.body.appendChild(s)
  })
}

/**
 * Conecta o número que a loja JÁ usa no WhatsApp Business do celular à Cloud API (Coexistence).
 * O app do celular continua funcionando e as conversas ficam lá; o OmniGestão passa a receber
 * e enviar pelo mesmo número.
 */
export default function WhatsAppCoexistenceConnect() {
  const { lojaAtivaId } = useLojaAtiva()
  const headers = useMemo((): Record<string, string> | null => {
    const id = lojaAtivaId?.trim()
    return id ? { [ASSISTEC_LOJA_HEADER]: id, "Content-Type": "application/json" } : null
  }, [lojaAtivaId])
  const [estado, setEstado] = useState<Estado | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [andamento, setAndamento] = useState<string | null>(null)
  const [passos, setPassos] = useState<Passo[]>([])
  const sessao = useRef<{ wabaId?: string; phoneNumberId?: string; code?: string; finalizado?: boolean }>({})

  const carregar = useCallback(async () => {
    if (!headers) return
    const r = await fetch("/api/whatsapp/coexistence", { headers })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return setErro(j.error ?? "Sem permissão.")
    setEstado(j as Estado)
  }, [headers])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const concluir = useCallback(async () => {
    const s = sessao.current
    if (!headers || !s.code || !s.wabaId || !s.phoneNumberId || s.finalizado) return
    s.finalizado = true
    setAndamento("Vinculando o número à loja e pedindo a sincronização…")
    const r = await fetch("/api/whatsapp/coexistence", {
      method: "POST",
      headers,
      body: JSON.stringify({ code: s.code, wabaId: s.wabaId, phoneNumberId: s.phoneNumberId }),
    })
    const j = await r.json().catch(() => ({}))
    setPassos(Array.isArray(j.steps) ? j.steps : [])
    setAndamento(null)
    if (!r.ok) setErro(j.error ?? "Falha ao concluir.")
    await carregar()
  }, [headers, carregar])

  // Evento v5 da janela do Embedded Signup: só origem Meta e só número que está no app Business.
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      const e = interpretarEventoSignup(ev.origin, ev.data)
      if (e.tipo === "IGNORADO") return
      if (e.tipo !== "CONCLUIDO") {
        sessao.current.finalizado = true
        setAndamento(null)
        setErro(
          e.tipo === "NUMERO_FORA_DO_APP"
            ? "O número escolhido não está no WhatsApp Business do celular. Nada foi vinculado."
            : e.tipo === "MULTIPLAS_CONTAS"
              ? "Selecione uma única conta do WhatsApp."
              : e.tipo === "CANCELADO"
                ? "Conexão cancelada na janela da Meta."
                : `A Meta retornou erro${e.referencia ? ` (${e.referencia})` : ""}.`,
        )
        return
      }
      sessao.current.wabaId = e.wabaId
      sessao.current.phoneNumberId = e.phoneNumberId
      void concluir()
    }
    window.addEventListener("message", onMsg)
    return () => window.removeEventListener("message", onMsg)
  }, [concluir])

  const conectar = useCallback(async () => {
    if (!estado?.appId || !estado.configId) return
    setErro(null)
    setPassos([])
    sessao.current = {}
    setAndamento("Abrindo a janela da Meta…")
    try {
      const FB = await carregarSdk(estado.appId, "v21.0")
      FB.login(
        (resp) => {
          const code = resp.authResponse?.code
          if (!code) {
            setAndamento(null)
            setErro("A janela da Meta foi fechada sem concluir.")
            return
          }
          sessao.current.code = code
          void concluir()
        },
        {
          config_id: estado.configId,
          response_type: "code",
          override_default_response_type: true,
          // v5: Coexistence (número do app Business) vem ligado por padrão.
          extras: { version: "v5" },
        },
      )
    } catch (e) {
      setAndamento(null)
      setErro(e instanceof Error ? e.message : "Falha ao abrir a Meta.")
    }
  }, [estado, concluir])

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Conectar o WhatsApp Business do celular</CardTitle>
        <CardDescription>
          O número continua no app WhatsApp Business do celular, com todas as conversas. O OmniGestão passa a receber e
          enviar pelo mesmo número.
        </CardDescription>
      </CardHeader>
      <CardContent className="min-w-0 space-y-4 text-sm">
        {estado?.numeros.length ? (
          <ul className="space-y-1">
            {estado.numeros.map((n) => (
              <li key={n.phoneNumberId} className="text-foreground">
                {n.displayPhone || n.phoneNumberId} — {n.active ? "ativo" : "inativo"} ·{" "}
                {n.tokenPresente ? "token configurado" : `falta a env ${n.tokenEnvKey} no servidor`}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Nenhum número vinculado a esta loja.</p>
        )}

        <Alert>
          <AlertTitle>Antes de conectar</AlertTitle>
          <AlertDescription>
            Atualize o WhatsApp Business do celular (2.24.17 ou mais recente) e deixe-o aberto durante a conexão. Depois
            dela: WhatsApp para Windows deixa de funcionar como aparelho conectado (WhatsApp Web continua); listas de
            transmissão viram somente leitura; mensagens temporárias, visualização única e localização em tempo real
            ficam desativadas nas conversas individuais.
          </AlertDescription>
        </Alert>

        {!estado?.configurado && estado ? (
          <p className="text-destructive">Embedded Signup não configurado no servidor (META_APP_ID / WHATSAPP_ES_CONFIG_ID).</p>
        ) : null}

        <Button onClick={() => void conectar()} disabled={!estado?.configurado || !!andamento}>
          {andamento ?? "Conectar número existente"}
        </Button>

        {erro ? <p className="text-destructive">{erro}</p> : null}
        {passos.length ? (
          <ul className="space-y-1">
            {passos.map((p) => (
              <li key={p.step} className={p.ok ? "text-foreground" : "text-destructive"}>
                {p.ok ? "✓" : "✗"} {p.step}
                {p.detail ? ` — ${p.detail}` : ""}
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  )
}
