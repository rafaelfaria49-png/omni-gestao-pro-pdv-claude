"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useLojaAtiva } from "@/lib/loja-ativa"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { interpretarEventoSignup } from "@/lib/gestor-money-assistente/whatsapp/coexistencia/evento-signup"
import type { SituacaoConexao } from "@/lib/whatsapp/saude-conexao"
import { cn } from "@/lib/utils"
import { botao, corDoTom, diaMes, link, telefone } from "./hub/comum"

type Numero = { phoneNumberId: string; displayPhone: string; wabaId: string; venceEm: string | null; situacao: SituacaoConexao | null }

type Estado = {
  storeId: string
  configurado: boolean
  appId: string | null
  configId: string | null
  numeros: Numero[]
}

type Passo = { step: string; ok: boolean; detail?: string }
const NOME_DO_PASSO: Record<string, string> = {
  trocar_code: "Autorização da Meta",
  conferir_numero: "Número no WhatsApp Business do celular",
  vincular_loja: "Número ligado a esta loja",
  inscrever_webhooks: "Recebimento de mensagens",
  smb_app_state_sync: "Contatos do celular",
  history: "Conversas antigas",
}

const ESTADO: Record<SituacaoConexao["estado"] | "sem_resposta", { texto: string; tom: keyof typeof corDoTom; bolinha: string }> = {
  pronta: { texto: "Conectado", tom: "bom", bolinha: "bg-success" },
  atencao: { texto: "Conectado, com pendência", tom: "atencao", bolinha: "bg-warning" },
  bloqueada: { texto: "A Meta bloqueou o envio", tom: "problema", bolinha: "bg-destructive" },
  vencida: { texto: "Precisa conectar de novo", tom: "problema", bolinha: "bg-destructive" },
  sem_resposta: { texto: "Não consegui conferir agora", tom: "neutro", bolinha: "bg-muted-foreground" },
}

const PASSOS = [
  ["Prepare o celular", "Atualize o WhatsApp Business e deixe o aplicativo aberto, com o celular por perto."],
  ["Entre na Meta", "Toque em Conectar e entre com o Facebook de quem cuida da empresa."],
  ["Confirme no celular", "Escolha o número da loja e siga o aviso que aparece no WhatsApp Business."],
  ["Cadastre o cartão", "A Meta cobra as mensagens direto da loja. O cartão fica na conta da Meta, nunca aqui."],
] as const

/** Cobrança e número ficam na conta da própria loja, na Meta. */
const contaNaMeta = (wabaId: string) => `https://business.facebook.com/wa/manage/home/${wabaId ? `?waba_id=${encodeURIComponent(wabaId)}` : ""}`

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
    s.onerror = () => reject(new Error("Não consegui abrir a janela da Meta. Confira a internet e o bloqueador de anúncios."))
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
  const [carregando, setCarregando] = useState(true)
  const [desligar, setDesligar] = useState<Numero | null>(null)
  const sessao = useRef<{ wabaId?: string; phoneNumberId?: string; code?: string; finalizado?: boolean }>({})

  const carregar = useCallback(async () => {
    if (!headers) return
    setCarregando(true)
    try {
      const r = await fetch("/api/whatsapp/coexistence", { headers })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) return setErro(j.error ?? "Só um administrador da loja conecta o WhatsApp.")
      setEstado(j as Estado)
    } catch {
      setErro("Sem conexão. Tente de novo.")
    } finally {
      setCarregando(false)
    }
  }, [headers])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const concluir = useCallback(async () => {
    const s = sessao.current
    if (!headers || !s.code || !s.wabaId || !s.phoneNumberId || s.finalizado) return
    s.finalizado = true
    setAndamento("Ligando o número à loja…")
    const r = await fetch("/api/whatsapp/coexistence", {
      method: "POST",
      headers,
      body: JSON.stringify({ code: s.code, wabaId: s.wabaId, phoneNumberId: s.phoneNumberId }),
    })
    const j = await r.json().catch(() => ({}))
    setPassos(Array.isArray(j.steps) ? j.steps : [])
    setAndamento(null)
    if (!r.ok) setErro(j.error ?? "A conexão não terminou. Tente de novo.")
    await carregar()
  }, [headers, carregar])

  const confirmarDesligar = useCallback(async () => {
    if (!headers || !desligar) return
    setErro(null)
    const r = await fetch(`/api/whatsapp/coexistence?numero=${encodeURIComponent(desligar.phoneNumberId)}`, { method: "DELETE", headers }).catch(() => null)
    if (!r?.ok) setErro("Não consegui desligar o número. Tente de novo.")
    setDesligar(null)
    setPassos([])
    await carregar()
  }, [headers, desligar, carregar])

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
            ? "O número escolhido não está no WhatsApp Business do celular. Nada foi ligado."
            : e.tipo === "MULTIPLAS_CONTAS"
              ? "Escolha uma conta do WhatsApp só."
              : e.tipo === "CANCELADO"
                ? "A janela da Meta foi fechada antes do fim."
                : `A Meta não concluiu a conexão${e.referencia ? ` (código ${e.referencia})` : ""}. Tente de novo.`,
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
            setErro("A janela da Meta foi fechada antes do fim.")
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
      setErro(e instanceof Error ? e.message : "Não consegui abrir a janela da Meta.")
    }
  }, [estado, concluir])

  const numeros = estado?.numeros ?? []
  const semNumero = !!estado && numeros.length === 0
  const podeConectar = !!estado?.configurado && !andamento
  const reconectar = numeros.some((n) => n.situacao?.estado === "vencida")

  return (
    <div className="@container/hub min-w-0 space-y-5">
      <div className="min-w-0">
        <Link href="/dashboard/whatsapp" className={cn(link, "inline-flex min-h-11 items-center text-sm no-underline hover:underline")}>Voltar para as conversas</Link>
        <h1 className="text-xl font-semibold text-foreground">WhatsApp da loja</h1>
        <p className="mt-1 text-sm text-muted-foreground">O número continua no celular, com todas as conversas. O sistema passa a receber e responder pelo mesmo número.</p>
      </div>

      {erro && <p role="alert" className={cn("rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm font-medium", corDoTom.problema)}>{erro}</p>}
      {!estado && carregando && <p role="status" className="py-8 text-center text-sm text-muted-foreground">Conferindo a conexão com a Meta…</p>}

      {numeros.map((n) => {
        const e = ESTADO[n.situacao?.estado ?? "sem_resposta"]
        return (
          <section key={n.phoneNumberId} aria-label={`Número ${telefone(n.displayPhone)}`} className="min-w-0 rounded-2xl border border-border bg-card p-4">
            <p className="text-lg font-semibold tabular-nums text-foreground">{telefone(n.displayPhone) || "Número da loja"}</p>
            <p className={cn("mt-0.5 flex min-w-0 items-center gap-2 text-sm font-medium", corDoTom[e.tom])}>
              <span aria-hidden className={cn("size-2 shrink-0 rounded-full", e.bolinha)} />{e.texto}
            </p>
            {n.situacao?.pendencias.map((p) => (
              <p key={p.codigo ?? p.texto} className="mt-3 text-sm text-foreground">{p.texto}</p>
            ))}
            {n.venceEm && n.situacao?.estado !== "vencida" && <p className="mt-3 text-sm text-muted-foreground">Esta conexão vale até {diaMes(n.venceEm)}. Conecte de novo antes disso para não parar.</p>}
            <div className="mt-4 flex min-w-0 flex-wrap gap-2">
              <a href={contaNaMeta(n.wabaId)} target="_blank" rel="noreferrer" className={n.situacao?.pendencias.some((p) => p.cartao) ? botao.principal : botao.contorno}>
                {n.situacao?.pendencias.some((p) => p.cartao) ? "Cadastrar cartão na Meta" : "Abrir conta na Meta"}
              </a>
              <button type="button" className={botao.contorno} disabled={carregando} onClick={() => void carregar()}>{carregando ? "Conferindo…" : "Conferir de novo"}</button>
              <button type="button" className={botao.texto} onClick={() => setDesligar(n)}>Desligar desta loja</button>
            </div>
          </section>
        )
      })}

      {semNumero && (
        <ol className="min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {PASSOS.map(([titulo, texto], i) => (
            <li key={titulo} className="flex min-w-0 gap-3 px-4 py-3.5">
              <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-sm font-semibold text-foreground">{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-foreground">{titulo}</span>
                <span className="block text-sm text-muted-foreground">{texto}</span>
              </span>
            </li>
          ))}
        </ol>
      )}

      {estado && !estado.configurado && <p className={cn("text-sm", corDoTom.atencao)}>A conexão com a Meta ainda não foi configurada neste sistema. Fale com o suporte.</p>}

      {(semNumero || reconectar) && (
        <button type="button" className={cn(botao.principal, "w-full @min-[720px]/hub:w-auto")} onClick={() => void conectar()} disabled={!podeConectar}>
          {andamento ?? (reconectar ? "Conectar de novo" : "Conectar o WhatsApp da loja")}
        </button>
      )}

      {passos.length > 0 && (
        <ul aria-label="O que foi feito" className="min-w-0 space-y-1 text-sm">
          {passos.map((p) => (
            <li key={p.step} className={p.ok ? "text-foreground" : corDoTom.problema}>
              {NOME_DO_PASSO[p.step] ?? p.step}: {p.ok ? "pronto" : `não deu certo${p.detail ? ` (${p.detail})` : ""}`}
            </li>
          ))}
        </ul>
      )}

      {semNumero && (
        <details className="min-w-0 rounded-2xl border border-border bg-card px-4 text-sm">
          <summary className="flex min-h-12 cursor-pointer items-center font-medium text-foreground">O que muda no celular depois de conectar</summary>
          <ul className="list-disc space-y-1.5 pb-4 pl-5 text-muted-foreground">
            <li>O WhatsApp para Windows deixa de funcionar com este número. O WhatsApp Web continua.</li>
            <li>As listas de transmissão ficam só para leitura.</li>
            <li>Mensagens temporárias, de visualização única e localização em tempo real param nas conversas com uma pessoa.</li>
          </ul>
        </details>
      )}

      <AlertDialog open={!!desligar} onOpenChange={(v) => { if (!v) setDesligar(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desligar o número desta loja?</AlertDialogTitle>
            <AlertDialogDescription>O sistema para de receber e responder por ele. As conversas guardadas aqui ficam, e o WhatsApp do celular continua funcionando.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Manter ligado</AlertDialogCancel>
            <Button variant="destructive" onClick={() => void confirmarDesligar()}>Desligar número</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
