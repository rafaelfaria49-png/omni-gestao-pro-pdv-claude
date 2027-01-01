"use client"

/**
 * WhatsApp HUB · Conversas. Guarda os dados (lista, mensagens, envio, vínculo) e monta três áreas:
 * lista, conversa e ficha do cliente. Largo mostra as três; médio, duas; no celular, uma de cada vez.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { enviarFotoProdutoAction } from "@/app/actions/whatsapp"
import { useWhatsAppClienteContext } from "@/components/whatsapp/use-whatsapp-cliente-context"
import { toast } from "@/hooks/use-toast"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import type { FotoNova } from "@/lib/cadastros/produto-ficha/camera"
import type { Modelo } from "@/lib/whatsapp/modelos"
import { useLojaAtiva } from "@/lib/loja-ativa"
import { cn } from "@/lib/utils"
import type { WaConversation, WaEtiqueta, WaMessage, WaQuickReply } from "./hub/comum"
import { ConversaAberta, ID_PROVISORIO } from "./hub/ConversaAberta"
import { EtiquetasModal } from "./hub/EtiquetasModal"
import { FichaCliente } from "./hub/FichaCliente"
import { useGarantias } from "./hub/garantias"
import { lembrarFotoEnviada } from "./hub/Midia"
import { ListaConversas, type FiltroLista } from "./hub/ListaConversas"

const POLL_MS = 5000
/** Abaixo disto só cabe uma área por vez (mesma medida do `@min-[720px]/hub`). */
const LARGURA_DUAS_AREAS = 720

type Area = "lista" | "conversa" | "cliente"
export type EstadoConversas = { conversas: WaConversation[]; naoLidas: number; numeroConectado: boolean | null; semConexao: boolean; telaCheia: boolean }

/** O erro técnico do servidor vira uma frase que diz o que aconteceu com a mensagem. */
function motivoDoErro(status: number, erro: string | undefined): string {
  if (status === 401) return "Sua sessão terminou. Entre de novo para enviar."
  if (status === 403) return "Você não tem acesso ao WhatsApp desta loja."
  if (erro && /n[ãa]o configurado/i.test(erro)) return "A mensagem não saiu: o WhatsApp desta loja ainda não está conectado."
  if (erro && (status === 409 || status === 413 || status === 415)) return erro
  return "A mensagem não saiu. Tente de novo."
}

type AreaDaConversaProps = {
  conversa: WaConversation
  area: Area
  apiHeaders: Record<string, string>
  ficha: Omit<Parameters<typeof FichaCliente>[0], "conversa" | "contexto" | "garantias" | "apiHeaders" | "className">
  aberta: Omit<Parameters<typeof ConversaAberta>[0], "conversa" | "cliente" | "garantias" | "apiHeaders" | "className">
}
/** Uma por conversa (key no pai): os dados de um cliente nunca aparecem na conversa de outro. */
function AreaDaConversa({ conversa, area, apiHeaders, ficha, aberta }: AreaDaConversaProps) {
  const contexto = useWhatsAppClienteContext(conversa.clienteId, conversa.contact.phoneDigits, apiHeaders)
  const garantias = useGarantias(conversa.id, conversa.clienteId, apiHeaders)
  return (
    <>
      <ConversaAberta {...aberta} conversa={conversa} cliente={contexto.snapshot} garantias={garantias} apiHeaders={apiHeaders} className={cn("@min-[720px]/hub:flex", area === "conversa" ? "flex" : "hidden")} />
      <FichaCliente
        {...ficha}
        conversa={conversa}
        contexto={contexto}
        garantias={garantias}
        apiHeaders={apiHeaders}
        className={cn(
          "w-full @min-[720px]/hub:absolute @min-[720px]/hub:inset-y-0 @min-[720px]/hub:right-0 @min-[720px]/hub:z-20 @min-[720px]/hub:w-[320px] @min-[720px]/hub:shadow-2xl",
          "@min-[1180px]/hub:static @min-[1180px]/hub:z-auto @min-[1180px]/hub:flex @min-[1180px]/hub:w-[276px] @min-[1180px]/hub:shrink-0 @min-[1180px]/hub:shadow-none",
          area === "cliente" ? "flex" : "hidden",
        )}
      />
    </>
  )
}

export default function WhatsAppInbox({ visivel, pedido, onEstado, onVoltarParaConversas, onGerenciarRespostas, onVerModelos }: {
  /** Outra área do HUB pode estar por cima; as conversas continuam montadas. */
  visivel: boolean
  /** Conversa pedida por outra área do HUB. */
  pedido: { id: string } | null
  onEstado: (e: EstadoConversas) => void
  onVoltarParaConversas: () => void
  onGerenciarRespostas: () => void
  onVerModelos: () => void
}) {
  const { lojaAtivaId, lojas, storesRefreshNonce } = useLojaAtiva()
  const apiHeaders = useMemo((): Record<string, string> | null => {
    const id = lojaAtivaId?.trim()
    if (!id) return null
    return { [ASSISTEC_LOJA_HEADER]: id, "Content-Type": "application/json" }
  }, [lojaAtivaId])

  const [conversations, setConversations] = useState<WaConversation[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [messages, setMessages] = useState<WaMessage[]>([])
  /** Conversa aberta agora: resposta atrasada de outra conversa é descartada, para não sugerir preço ao cliente errado. */
  const abertaRef = useRef<string | null>(null)
  const [quickReplies, setQuickReplies] = useState<WaQuickReply[]>([])
  const [etiquetas, setEtiquetas] = useState<WaEtiqueta[]>([])
  const [busca, setBusca] = useState("")
  const [filtro, setFiltro] = useState<FiltroLista>("todas")
  const [etiquetaId, setEtiquetaId] = useState<string | null>(null)
  /** Um rascunho por conversa: o texto começado para um cliente nunca vai para outro. */
  const [rascunhos, setRascunhos] = useState<Record<string, string>>({})
  const [loadingConvs, setLoadingConvs] = useState(true)
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  const [sending, setSending] = useState(false)
  const [erroEnvio, setErroEnvio] = useState<{ id: string; texto: string } | null>(null)
  const [online, setOnline] = useState(true)
  const [numeroConectado, setNumeroConectado] = useState<boolean | null>(null)
  const [mostraEtiquetas, setMostraEtiquetas] = useState(false)
  const [ligando, setLigando] = useState(false)
  const [desligando, setDesligando] = useState(false)
  const [confirmaDesligar, setConfirmaDesligar] = useState(false)
  const [area, setArea] = useState<Area>("lista")

  const raizRef = useRef<HTMLDivElement>(null)
  /** Passos guardados no histórico, para o botão voltar do celular voltar uma área em vez de sair do HUB. */
  const passosRef = useRef(0)
  const prevLojaRef = useRef<string | null>(null)
  const atendidoRef = useRef(pedido)

  const selectedConv = conversations.find((c) => c.id === selectedId) ?? null

  // ── Celular: uma área por vez ──
  const guardarPasso = useCallback(() => {
    window.history.pushState(window.history.state, "")
    passosRef.current += 1
  }, [])
  const irPara = useCallback((nova: Area) => {
    setArea(nova)
    if ((raizRef.current?.offsetWidth ?? LARGURA_DUAS_AREAS) >= LARGURA_DUAS_AREAS) return
    guardarPasso()
  }, [guardarPasso])
  const umaAreaAtras = useCallback(() => setArea((a) => (a === "cliente" ? "conversa" : "lista")), [])
  const voltar = useCallback(() => {
    if (passosRef.current > 0) window.history.back()
    else umaAreaAtras()
  }, [umaAreaAtras])
  useEffect(() => {
    const aoVoltar = () => {
      if (!passosRef.current) return
      passosRef.current -= 1
      // Voltar estando em "Respostas prontas" devolve à conversa de onde a pessoa saiu.
      if (visivel) return umaAreaAtras()
      guardarPasso()
      onVoltarParaConversas()
    }
    window.addEventListener("popstate", aoVoltar)
    return () => window.removeEventListener("popstate", aoVoltar)
  }, [umaAreaAtras, guardarPasso, visivel, onVoltarParaConversas])

  // ── Leitura ──
  const fetchConversations = useCallback(async (silent = false) => {
    if (!apiHeaders) {
      if (!silent) setLoadingConvs(false)
      return
    }
    if (!silent) setLoadingConvs(true)
    try {
      const res = await fetch("/api/whatsapp/conversations", { headers: apiHeaders })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as { conversations?: WaConversation[]; numeroConectado?: boolean | null }
      // A pessoa trocou de loja enquanto a resposta vinha: as conversas da outra loja não entram aqui.
      if (prevLojaRef.current !== apiHeaders[ASSISTEC_LOJA_HEADER]) return
      setConversations(data.conversations ?? [])
      setNumeroConectado(data.numeroConectado ?? null)
      setOnline(true)
    } catch {
      setOnline(false)
    } finally {
      if (!silent) setLoadingConvs(false)
    }
  }, [apiHeaders])

  const fetchMessages = useCallback(async (convId: string, silent = false) => {
    if (!apiHeaders) return
    if (!silent) setLoadingMsgs(true)
    try {
      const res = await fetch(`/api/whatsapp/messages?conversationId=${convId}&take=100`, { headers: apiHeaders })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as { messages?: WaMessage[] }
      if (abertaRef.current !== convId) return
      setMessages(data.messages ?? [])
    } catch { /* mantém o que já está na tela */ }
    finally { if (!silent && abertaRef.current === convId) setLoadingMsgs(false) }
  }, [apiHeaders])

  const fetchQuickReplies = useCallback(async () => {
    if (!apiHeaders) return
    try {
      const res = await fetch("/api/whatsapp/quick-replies", { headers: apiHeaders })
      if (res.ok) setQuickReplies(((await res.json()) as { quickReplies?: WaQuickReply[] }).quickReplies ?? [])
    } catch { /* silencioso */ }
  }, [apiHeaders])

  const fetchEtiquetas = useCallback(async () => {
    if (!apiHeaders) return
    try {
      const res = await fetch("/api/whatsapp/etiquetas", { headers: apiHeaders })
      if (res.ok) setEtiquetas(((await res.json()) as { etiquetas?: WaEtiqueta[] }).etiquetas ?? [])
    } catch { /* silencioso */ }
  }, [apiHeaders])

  // ── Abrir conversa ──
  const selectConversation = useCallback(async (conv: WaConversation) => {
    if (!apiHeaders) return
    if (abertaRef.current !== conv.id) {
      abertaRef.current = conv.id
      setSelectedId(conv.id)
      setMessages([])
    }
    irPara("conversa")
    await fetchMessages(conv.id)
    if (conv.unreadCount > 0) {
      const lida = await fetch(`/api/whatsapp/conversations/${conv.id}`, {
        method: "PATCH", headers: apiHeaders, body: JSON.stringify({ unreadCount: 0 }),
      }).then((r) => r.ok, () => false)
      if (lida) setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0 } : c)))
    }
  }, [apiHeaders, fetchMessages, irPara])

  // ── Enviar ──
  const enviar = useCallback(async (url: string, pedido: RequestInit, previa: string, naTela: Pick<WaMessage, "body" | "messageType" | "payload">, saiu?: (messageId: string) => void): Promise<boolean> => {
    if (!selectedId || sending) return false
    setSending(true)
    setErroEnvio(null)
    try {
      const res = await fetch(url, { method: "POST", ...pedido })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string }
        console.error("[WhatsAppInbox] send error:", err)
        setErroEnvio({ id: selectedId, texto: motivoDoErro(res.status, err.error) })
        return false
      }
      const sent = (await res.json().catch(() => ({}))) as { wamid?: string; messageId?: string }
      if (sent.messageId) saiu?.(sent.messageId)
      const agora = new Date().toISOString()
      const optimistic: WaMessage = {
        id: `${ID_PROVISORIO}${Date.now()}`,
        conversationId: selectedId,
        direction: "outbound",
        ...naTela,
        externalMessageId: typeof sent.wamid === "string" ? sent.wamid : "",
        createdAt: agora,
      }
      if (abertaRef.current === selectedId) setMessages((prev) => [...prev, optimistic])
      setConversations((prev) => prev.map((c) => (c.id === selectedId
        ? { ...c, lastMessagePreview: previa, lastMessageAt: agora, ultimaDe: "loja" as const, esperando: false }
        : c)))
      setTimeout(() => fetchMessages(selectedId, true), 1200)
      return true
    } catch {
      setErroEnvio({ id: selectedId, texto: "A mensagem não saiu: sem conexão. Tente de novo." })
      return false
    } finally {
      setSending(false)
    }
  }, [selectedId, sending, fetchMessages])

  const sendText = useCallback(async (raw: string): Promise<boolean> => {
    const text = raw.trim()
    if (!text || !apiHeaders) return false
    return enviar("/api/whatsapp/send", { headers: apiHeaders, body: JSON.stringify({ conversationId: selectedId, text }) }, text, { body: text, messageType: "text" })
  }, [apiHeaders, selectedId, enviar])

  const sendPhoto = useCallback(async (foto: FotoNova, legenda: string): Promise<boolean> => {
    if (!apiHeaders || !selectedId) return false
    const form = new FormData()
    form.append("foto", foto.blob, "foto.jpg")
    if (legenda) form.append("legenda", legenda)
    const corpo = legenda || "[Imagem]"
    return enviar(
      `/api/whatsapp/conversations/${selectedId}/photo`,
      { headers: { [ASSISTEC_LOJA_HEADER]: apiHeaders[ASSISTEC_LOJA_HEADER] }, body: form },
      corpo,
      { body: corpo, messageType: "image", payload: { previa: foto.previa } },
      (messageId) => lembrarFotoEnviada(messageId, foto.previa),
    )
  }, [apiHeaders, selectedId, enviar])

  // Foto de capa do produto: preço e imagem saem do cadastro, no servidor.
  const sendProductPhoto = useCallback(async (productId: string): Promise<boolean> => {
    const storeId = apiHeaders?.[ASSISTEC_LOJA_HEADER]
    if (!selectedId || !storeId) return false
    setErroEnvio(null)
    const r = await enviarFotoProdutoAction({ storeId, conversationId: selectedId, productId }).catch(() => null)
    if (!r?.ok) {
      setErroEnvio({ id: selectedId, texto: r?.error && !/n[ãa]o configurado/i.test(r.error) ? r.error : "A foto não saiu. Confira se o WhatsApp da loja está conectado." })
      return false
    }
    void fetchMessages(selectedId, true)
    return true
  }, [apiHeaders, selectedId, fetchMessages])

  /** Modelo aprovado: o texto final é montado no servidor com o que está na Meta. */
  const sendTemplate = useCallback(async (modelo: Modelo, valores: string[]): Promise<string | null> => {
    if (!apiHeaders || !selectedId) return "Abra uma conversa primeiro."
    try {
      const res = await fetch(`/api/whatsapp/conversations/${selectedId}/template`, {
        method: "POST", headers: apiHeaders, body: JSON.stringify({ nome: modelo.nome, idioma: modelo.idioma, valores }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) return motivoDoErro(res.status, data.error)
      await Promise.all([fetchMessages(selectedId, true), fetchConversations(true)])
      return null
    } catch {
      return "A mensagem não saiu: sem conexão. Tente de novo."
    }
  }, [apiHeaders, selectedId, fetchMessages, fetchConversations])

  // ── Atendente, etiquetas e cliente da conversa ──
  const alterarConversa = useCallback(async (dados: Record<string, unknown>): Promise<string | null> => {
    if (!selectedId || !apiHeaders) return "Abra uma conversa primeiro."
    try {
      const res = await fetch(`/api/whatsapp/conversations/${selectedId}`, { method: "PATCH", headers: apiHeaders, body: JSON.stringify(dados) })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) return data.error ?? "Não consegui salvar. Tente de novo."
      setConversations((prev) => prev.map((c) => (c.id === selectedId ? { ...c, ...dados } : c)))
      void fetchConversations(true)
      return null
    } catch {
      return "Sem conexão. Tente de novo."
    }
  }, [apiHeaders, selectedId, fetchConversations])

  const assumir = useCallback(async (humanMode: boolean) => {
    const erro = await alterarConversa({ humanMode })
    if (erro) toast.error(erro)
  }, [alterarConversa])

  const vincular = useCallback(async (clienteId: string) => {
    setLigando(true)
    const erro = await alterarConversa({ clienteId })
    setLigando(false)
    if (erro) toast.error(erro)
    else toast.info("Pronto: a conversa agora mostra os dados deste cliente.")
  }, [alterarConversa])

  const desvincular = useCallback(async () => {
    setDesligando(true)
    const erro = await alterarConversa({ clienteId: null })
    setDesligando(false)
    if (erro) return void toast.error(erro)
    setConfirmaDesligar(false)
  }, [alterarConversa])

  const mudarEtiqueta = useCallback(async (etiqueta: WaEtiqueta, marcar: boolean) => {
    if (!selectedId || !apiHeaders) return
    const base = `/api/whatsapp/conversations/${selectedId}/etiquetas`
    const ok = await fetch(marcar ? base : `${base}/${etiqueta.id}`, {
      method: marcar ? "POST" : "DELETE", headers: apiHeaders, ...(marcar ? { body: JSON.stringify({ etiquetaId: etiqueta.id }) } : {}),
    }).then((r) => r.ok, () => false)
    if (!ok) toast.error("Não consegui mudar a etiqueta. Tente de novo.")
    await fetchConversations(true)
  }, [apiHeaders, selectedId, fetchConversations])

  // ── Primeira carga e troca de loja ──
  useEffect(() => {
    if (!apiHeaders || !lojaAtivaId?.trim()) return
    const id = lojaAtivaId.trim()
    const prev = prevLojaRef.current
    prevLojaRef.current = id
    if (prev !== null && prev !== id) {
      abertaRef.current = null
      setSelectedId(null)
      setConversations([])
      setMessages([])
      setBusca("")
      setEtiquetaId(null)
      setRascunhos({})
      setErroEnvio(null)
      setArea("lista")
    }
    void fetchConversations()
    void fetchEtiquetas()
  }, [apiHeaders, lojaAtivaId, fetchConversations, fetchEtiquetas])
  // De volta às conversas, as respostas editadas na outra aba já aparecem.
  useEffect(() => { if (visivel) void fetchQuickReplies() }, [visivel, fetchQuickReplies])

  // ── Atualização a cada 5 s ──
  useEffect(() => {
    if (!apiHeaders) return
    const t = setInterval(async () => {
      await fetchConversations(true)
      if (selectedId) await fetchMessages(selectedId, true)
    }, POLL_MS)
    return () => clearInterval(t)
  }, [apiHeaders, fetchConversations, fetchMessages, selectedId])

  // ── Conversa pedida pelo Resumo do dia ──
  useEffect(() => {
    if (!pedido || atendidoRef.current === pedido) return
    const conversa = conversations.find((c) => c.id === pedido.id)
    if (!conversa) return
    atendidoRef.current = pedido
    void selectConversation(conversa)
  }, [pedido, conversations, selectConversation])

  const naoLidas = conversations.reduce((s, c) => s + c.unreadCount, 0)
  const telaCheia = !!selectedConv && area !== "lista"
  useEffect(() => {
    onEstado({ conversas: conversations, naoLidas, numeroConectado, semConexao: !online, telaCheia })
  }, [onEstado, conversations, naoLidas, numeroConectado, online, telaCheia])

  if (!apiHeaders) {
    const esperandoLojas = lojas.length === 0 && storesRefreshNonce === 0
    return <p role="status" className="p-10 text-center text-sm text-muted-foreground">{esperandoLojas ? "Carregando a loja…" : "Escolha uma loja para ver as conversas."}</p>
  }

  return (
    <div ref={raizRef} className="relative flex min-h-0 w-full min-w-0 flex-1 overflow-hidden">
      <ListaConversas
        conversas={conversations}
        carregando={loadingConvs && conversations.length === 0}
        semConexao={!online}
        abertaId={selectedConv?.id ?? null}
        busca={busca}
        onBusca={setBusca}
        filtro={filtro}
        onFiltro={setFiltro}
        etiquetas={etiquetas}
        etiquetaId={etiquetaId}
        onEtiqueta={setEtiquetaId}
        onAbrir={(c) => void selectConversation(c)}
        className={cn("w-full shrink-0 @min-[720px]/hub:flex @min-[720px]/hub:w-[308px] @min-[720px]/hub:border-r @min-[720px]/hub:border-border @min-[1180px]/hub:w-[332px]", telaCheia ? "hidden" : "flex")}
      />
      {selectedConv ? (
        <AreaDaConversa
          key={selectedConv.id}
          conversa={selectedConv}
          area={area}
          apiHeaders={apiHeaders}
          aberta={{
            mensagens: messages,
            carregando: loadingMsgs && messages.length === 0,
            enviando: sending,
            erroEnvio: erroEnvio?.id === selectedConv.id ? erroEnvio.texto : null,
            rascunho: rascunhos[selectedConv.id] ?? "",
            onRascunho: (texto) => setRascunhos((r) => ({ ...r, [selectedConv.id]: texto })),
            onEnviar: sendText,
            onEnviarFoto: sendProductPhoto,
            onEnviarFotoNova: sendPhoto,
            onEnviarModelo: sendTemplate,
            respostas: quickReplies,
            onAssumir: (v) => void assumir(v),
            onVoltar: voltar,
            onVerCliente: () => irPara("cliente"),
            onGerenciarRespostas,
            onVerModelos,
          }}
          ficha={{
            etiquetas,
            ligando,
            onVincular: (id) => void vincular(id),
            onDesvincular: () => setConfirmaDesligar(true),
            onEtiqueta: (e, marcar) => void mudarEtiqueta(e, marcar),
            onGerenciarEtiquetas: () => setMostraEtiquetas(true),
            onAssumir: (v) => void assumir(v),
            onFechar: voltar,
            onUsarResposta: (texto) => { setRascunhos((r) => ({ ...r, [selectedConv.id]: texto })); if (area === "cliente") voltar() },
          }}
        />
      ) : (
        <div className="hidden min-w-0 flex-1 items-center justify-center bg-background p-8 text-center text-sm text-muted-foreground @min-[720px]/hub:flex">
          Escolha uma conversa ao lado para responder.
        </div>
      )}

      {mostraEtiquetas && <EtiquetasModal etiquetas={etiquetas} onFechar={() => setMostraEtiquetas(false)} onMudou={() => { void fetchEtiquetas(); void fetchConversations(true) }} apiHeaders={apiHeaders} />}

      <AlertDialog open={confirmaDesligar} onOpenChange={setConfirmaDesligar}>
        <AlertDialogContent className="border-border bg-card">
          <AlertDialogHeader>
            <AlertDialogTitle>Não é este cliente?</AlertDialogTitle>
            <AlertDialogDescription>
              A conversa deixa de mostrar os dados dele até você escolher o cliente certo. As mensagens continuam aqui.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={desligando}>Cancelar</AlertDialogCancel>
            <Button type="button" variant="destructive" disabled={desligando} onClick={() => void desvincular()}>
              {desligando ? "Separando…" : "Separar da conversa"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
