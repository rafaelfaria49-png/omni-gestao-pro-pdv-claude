"use client"

import * as React from "react"
import Image from "next/image"
import { Bot, Camera, FileText, LoaderCircle, Mic, Paperclip, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { MAX_ANEXO_CONVERSA, MAX_TEXTO_CONVERSA, type ConversaWebSnapshot, type EntradaConversaWeb } from "@/lib/gestor-money/conversation"
import { acessarConversa, FalhaConversa } from "@/lib/gestor-money/conversation-client"
import type { PerfilResumo } from "@/lib/gestor-money/contracts"
import { formatarCentavosBRL, formatarTamanhoArquivo, parseBRLParaCentavos } from "@/lib/gestor-money/money"
import { useMediaCapture } from "./useMediaCapture"

const FORMATOS_AUDIO = "audio/*,.ogg,.mp3,.m4a,.wav,.webm,.amr"
const FORMATOS_DOCUMENTO = "image/jpeg,image/png,image/webp,application/pdf,.pdf"

/** Fotos da câmera passam de 4 MB: reduz mantendo o texto legível (a orientação da foto é respeitada). */
async function reduzirImagem(arquivo: File): Promise<File> {
  if (!arquivo.type.startsWith("image/") || arquivo.size <= 2 * 1024 * 1024) return arquivo
  try {
    const imagem = await createImageBitmap(arquivo)
    const escala = Math.min(1, 2400 / Math.max(imagem.width, imagem.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(imagem.width * escala)
    canvas.height = Math.round(imagem.height * escala)
    canvas.getContext("2d")?.drawImage(imagem, 0, 0, canvas.width, canvas.height)
    imagem.close()
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.88))
    return blob ? new File([blob], "comprovante.jpg", { type: "image/jpeg" }) : arquivo
  } catch {
    return arquivo
  }
}

type Anexo = { tipo: "audio" | "documento"; arquivo: File; url: string }
type Envio = { id: string; entrada: EntradaConversaWeb }

export function AssistantConversationView({
  perfil,
  demonstracao,
  leituraSimulada,
  onFinanceUpdated,
}: {
  perfil: PerfilResumo
  demonstracao: boolean
  leituraSimulada: boolean
  onFinanceUpdated: () => void
}) {
  const loja = perfil.tipo === "EMPRESA" ? perfil.storeId : undefined
  const seletor = React.useMemo(() => loja
    ? { tipo: "EMPRESA" as const, perfilId: perfil.perfilId, storeId: loja }
    : { tipo: "PESSOAL" as const, perfilId: perfil.perfilId }, [loja, perfil.perfilId])
  const previewId = React.useRef<string | null>(null)
  const pedido = React.useRef<AbortController | null>(null)
  const audio = React.useRef<HTMLInputElement>(null)
  const documento = React.useRef<HTMLInputElement>(null)
  const foto = React.useRef<HTMLInputElement>(null)
  const video = React.useRef<HTMLVideoElement>(null)
  const composer = React.useRef<HTMLTextAreaElement>(null)
  const log = React.useRef<HTMLOListElement>(null)
  const formulario = React.useRef<HTMLFormElement>(null)
  const [conversa, setConversa] = React.useState<ConversaWebSnapshot | null>(null)
  const [texto, setTexto] = React.useState("")
  const [anexo, setAnexo] = React.useState<Anexo | null>(null)
  const [ocupado, setOcupado] = React.useState<"carregando" | "enviando" | "lendo" | "confirmando" | null>("carregando")
  const [erro, setErro] = React.useState("")
  const [falhou, setFalhou] = React.useState<Envio | null>(null)
  const [corrigir, setCorrigir] = React.useState(false)
  const [novoValor, setNovoValor] = React.useState("")

  const preview = React.useCallback(() => {
    if (!demonstracao) return undefined
    if (previewId.current === null) {
      try {
        previewId.current = sessionStorage.getItem("gestor-money-demo-conversa") ?? crypto.randomUUID()
        sessionStorage.setItem("gestor-money-demo-conversa", previewId.current)
      } catch {
        previewId.current = crypto.randomUUID()
      }
    }
    return { id: previewId.current, multimodal: leituraSimulada }
  }, [demonstracao, leituraSimulada])

  const mostrarErro = React.useCallback((error: unknown) => {
    const acessoRevogado = error instanceof FalhaConversa && (error.status === 401 || error.status === 403)
    if (acessoRevogado) {
      setConversa(null)
      setAnexo(null)
      setTexto("")
      setFalhou(null)
    }
    setErro(error instanceof FalhaConversa ? error.message : "A comunicação foi interrompida. Tente novamente.")
    return acessoRevogado
  }, [])

  const carregar = React.useCallback(async (sinal: AbortSignal) => {
    try {
      setOcupado("carregando")
      setErro("")
      const resultado = await acessarConversa(seletor, sinal, preview())
      if (!sinal.aborted) setConversa(resultado)
    } catch (error) {
      if (!sinal.aborted) mostrarErro(error)
    } finally {
      if (!sinal.aborted) setOcupado(null)
    }
  }, [mostrarErro, preview, seletor])

  React.useEffect(() => {
    const controller = new AbortController()
    void carregar(controller.signal)
    return () => {
      controller.abort()
      pedido.current?.abort()
    }
  }, [carregar])

  React.useEffect(() => {
    if (anexo) return () => URL.revokeObjectURL(anexo.url)
  }, [anexo])

  React.useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [conversa])

  function prepararAnexo(tipo: Anexo["tipo"], arquivo: File) {
    setErro("")
    setFalhou(null)
    if (!arquivo.size || arquivo.size > MAX_ANEXO_CONVERSA) {
      setErro("Escolha um arquivo de até 4 MB.")
      return
    }
    setAnexo({ tipo, arquivo, url: URL.createObjectURL(arquivo) })
  }

  const captura = useMediaCapture(prepararAnexo, setErro)

  async function enviar(entrada: EntradaConversaWeb, id = crypto.randomUUID()) {
    if (pedido.current) return
    const controller = new AbortController()
    pedido.current = controller
    setErro("")
    setFalhou(null)
    setOcupado("arquivo" in entrada ? "lendo" : entrada.tipo === "confirmar" ? "confirmando" : "enviando")
    try {
      const resultado = await acessarConversa(seletor, controller.signal, preview(), { id, entrada })
      if (controller.signal.aborted) return
      setConversa(resultado)
      setCorrigir(false)
      if ("arquivo" in entrada) setAnexo(null)
      if (entrada.tipo === "texto" && texto.trim() === entrada.texto) setTexto("")
      if (resultado.atualizouFinanceiro) onFinanceUpdated()
    } catch (error) {
      if (!controller.signal.aborted && !mostrarErro(error)) {
        if (!(error instanceof FalhaConversa) || error.status >= 500 || error.status === 409) setFalhou({ id, entrada })
      }
    } finally {
      if (pedido.current === controller) {
        pedido.current = null
        setOcupado(null)
      }
    }
  }

  function cancelarLeitura() {
    pedido.current?.abort()
    pedido.current = null
    setAnexo(null)
    setOcupado(null)
    setErro("")
  }

  function arquivoSelecionado(tipo: Anexo["tipo"], event: React.ChangeEvent<HTMLInputElement>) {
    const arquivo = event.currentTarget.files?.[0]
    event.currentTarget.value = ""
    if (arquivo) void reduzirImagem(arquivo).then(pronto => prepararAnexo(tipo, pronto))
  }

  function abrirCamera() {
    setErro("")
    // No app Android, usa a câmera do aparelho; no navegador, a captura dentro da página.
    if (navigator.userAgent.includes("GestorMoneyAndroid/")) foto.current?.click()
    else void captura.iniciar("documento")
  }

  function corrigirValor(event: React.FormEvent) {
    event.preventDefault()
    const centavos = parseBRLParaCentavos(novoValor)
    if (!centavos || BigInt(centavos) <= BigInt(0)) {
      setErro("Informe um valor maior que zero.")
      return
    }
    // A edição segue a mesma correção de rascunho e emite um novo resumo.
    void enviar({ tipo: "texto", texto: `O valor é ${formatarCentavosBRL(centavos)}` })
  }

  const rascunho = conversa?.rascunho
  const etapa = `${captura.estado}:${Boolean(anexo)}:${rascunho?.estado}`

  // No celular o menu inferior cobre a página: mantém Falar, Foto e Enviar à vista a cada etapa.
  React.useEffect(() => {
    formulario.current?.scrollIntoView?.({ block: "nearest" })
  }, [etapa])

  const confirmacao = rascunho?.confirmacao
  const verificando = rascunho?.estado === "EM_EXECUCAO" || rascunho?.estado === "INCERTO"
  const podeEnviar = Boolean(conversa && !ocupado && !captura.estado)
  const status = ocupado === "carregando" ? "Carregando conversa…"
    : ocupado === "lendo" ? "Lendo o arquivo…"
    : ocupado === "confirmando" ? "Confirmando o lançamento…"
    : ocupado ? "Enviando mensagem…" : null

  return (
    <section aria-labelledby="conversa-titulo" className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm" data-testid="assistant-conversation">
      <header className="hidden items-center gap-3 border-b border-border px-4 py-3 sm:flex sm:px-6 sm:py-4">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-500/12 text-foreground">
          <Bot aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h3 id="conversa-titulo" className="font-display text-base font-bold">Conversa no app</h3>
          <p className="truncate text-sm text-muted-foreground">{perfil.nomeExibicao}</p>
        </div>
      </header>

      {demonstracao && <p className="border-b border-border px-4 py-2 text-sm text-muted-foreground sm:px-6">Conversa de demonstração com dados fictícios.</p>}
      {/* relative: os rótulos sr-only são absolutos e, sem isto, esticam a página a cada mensagem antiga. */}
      <ol ref={log} role="log" aria-label="Histórico da conversa" className="relative max-h-[max(6rem,calc(100dvh-28.5rem-env(safe-area-inset-bottom)))] min-h-24 space-y-4 overflow-y-auto overscroll-contain bg-muted/15 px-4 py-4 text-sm sm:max-h-[52dvh] sm:min-h-44 sm:px-6">
        {conversa && conversa.historico.length === 0 && (
          <li className="max-w-md text-muted-foreground">
            Pergunte pelo seu saldo, descreva um gasto ou envie um comprovante. Diga se é pessoal ou da empresa; se não disser, eu pergunto. Você poderá revisar a proposta antes de confirmar.
          </li>
        )}
        {conversa?.historico.map(turno => (
          <li key={turno.id} className="flex min-w-0 flex-col gap-2">
            <p className="max-w-[90%] self-end whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-emerald-500/12 px-4 py-2.5">
              <span className="sr-only">Você: </span>{turno.entrada}
            </p>
            <div className="max-w-[95%] space-y-1.5 self-start rounded-2xl rounded-bl-sm border border-border bg-card px-4 py-3">
              <span className="sr-only">Assistente: </span>
              {turno.resposta.map((linha, i) => <p key={i} className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">{linha}</p>)}
            </div>
          </li>
        ))}
      </ol>

      {rascunho && !verificando && (
        <div className="flex flex-wrap items-center gap-2 border-t border-emerald-500/25 bg-emerald-500/5 px-4 py-3 sm:px-6" aria-label="Revisão do lançamento">
          {confirmacao && <Button type="button" className="min-h-10 bg-emerald-700 text-white hover:bg-emerald-800" disabled={!podeEnviar || Boolean(anexo)} onClick={() => void enviar({ tipo: "confirmar", ...confirmacao })}>Confirmar lançamento</Button>}
          {confirmacao && rascunho.valorCentavos && (
            <Button type="button" variant="outline" disabled={!podeEnviar} onClick={() => {
              setNovoValor(formatarCentavosBRL(rascunho.valorCentavos).replace(/^R\$\s*/, ""))
              setCorrigir(!corrigir)
            }}>Editar valor</Button>
          )}
          <Button type="button" variant="ghost" disabled={!podeEnviar} onClick={() => void enviar({ tipo: "texto", texto: "cancelar" })}>Cancelar proposta</Button>
          {confirmacao && <button type="button" className="text-sm font-medium underline underline-offset-4" onClick={() => composer.current?.focus()}>Corrigir por mensagem</button>}
          {corrigir && (
            <form className="flex w-full flex-wrap items-end gap-2 pt-2" onSubmit={corrigirValor}>
              <label className="space-y-1 text-sm" htmlFor="conversa-valor">Valor em reais<Input id="conversa-valor" inputMode="decimal" value={novoValor} onChange={e => setNovoValor(e.target.value)} autoFocus /></label>
              <Button type="submit" variant="outline" disabled={!podeEnviar}>Aplicar correção</Button>
            </form>
          )}
        </div>
      )}
      {verificando && <div className="border-t border-border px-4 py-3 sm:px-6"><Button type="button" variant="outline" disabled={!podeEnviar} onClick={() => void enviar({ tipo: "texto", texto: "sim" })}>Verificar lançamento pendente</Button></div>}

      <div className="space-y-3 border-t border-border px-3 py-3 sm:px-6 sm:py-4">
        {erro && <p role="alert" className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-sm font-medium text-foreground">{erro}</p>}
        {status && <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{status}{ocupado === "lendo" && <Button type="button" size="sm" variant="outline" onClick={cancelarLeitura}>Cancelar leitura</Button>}</div>}
        {falhou && <Button type="button" size="sm" variant="outline" disabled={Boolean(ocupado)} onClick={() => void enviar(falhou.entrada, falhou.id)}>Tentar novamente</Button>}
        {!conversa && !ocupado && <Button type="button" variant="outline" onClick={() => void carregar(new AbortController().signal)}>Carregar conversa</Button>}

        {captura.estado && (
          <div className="space-y-3 rounded-xl border border-border p-3">
            {captura.estado === "camera" && (
              <video ref={node => {
                video.current = node
                captura.conectarCamera(node)
              }} aria-label="Prévia da câmera" autoPlay muted playsInline className="max-h-60 w-full rounded-lg bg-black object-contain" />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="text-sm">{captura.estado === "permissao" ? "Abrindo… Se o aparelho pedir, permita o uso." : captura.estado === "gravando" ? "Gravando áudio…" : captura.estado === "camera" ? "Posicione o comprovante na câmera." : "Preparando o arquivo…"}</p>
              {captura.estado === "gravando" && <Button type="button" size="sm" onClick={captura.concluirAudio}>Concluir gravação</Button>}
              {captura.estado === "camera" && <Button type="button" size="sm" onClick={() => captura.fotografar(video.current)}>Tirar foto</Button>}
              <Button type="button" size="sm" variant="outline" onClick={captura.cancelar}>Cancelar captura</Button>
            </div>
          </div>
        )}
        {anexo && (
          <div className="min-w-0 space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-center gap-2">
              <FileText aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 break-words text-sm">{anexo.arquivo.name} · {formatarTamanhoArquivo(anexo.arquivo.size)}</span>
              <Button type="button" size="icon" variant="ghost" disabled={Boolean(ocupado)} aria-label="Remover anexo" onClick={() => { setAnexo(null); setFalhou(null) }}><X className="h-4 w-4" /></Button>
            </div>
            {anexo.tipo === "audio" && <audio src={anexo.url} aria-label="Prévia do áudio" controls className="w-full max-w-sm" />}
            {anexo.arquivo.type.startsWith("image/") && (
              <div className="relative h-40 max-w-sm overflow-hidden rounded-lg">
                <Image src={anexo.url} fill sizes="(max-width: 400px) 85vw, 384px" alt="Prévia do comprovante" unoptimized className="object-contain object-left" />
              </div>
            )}
            {anexo.arquivo.type === "application/pdf" && <a className="text-sm font-medium underline underline-offset-4" href={anexo.url} target="_blank" rel="noreferrer">Abrir prévia do PDF</a>}
          </div>
        )}

        <form ref={formulario} className="scroll-mb-[calc(6rem+env(safe-area-inset-bottom))] space-y-2 lg:scroll-mb-4" onSubmit={event => {
          event.preventDefault()
          if (!podeEnviar) return
          if (anexo) void enviar({ tipo: anexo.tipo, arquivo: anexo.arquivo })
          else if (texto.trim()) void enviar({ tipo: "texto", texto: texto.trim() })
        }}>
          <label className="sr-only" htmlFor="assistant-message">Mensagem ao assistente</label>
          <div className="flex items-end gap-2">
            <Textarea ref={composer} id="assistant-message" rows={1} value={texto} maxLength={MAX_TEXTO_CONVERSA} onChange={event => setTexto(event.target.value)} disabled={!conversa || Boolean(ocupado) || Boolean(anexo)} placeholder={anexo ? "Envie o anexo para leitura" : "Escreva sua mensagem"} className="min-h-11 min-w-0 flex-1 resize-none text-base sm:resize-y sm:min-h-16 sm:text-sm" />
            <Button type="submit" className="h-11 shrink-0 bg-emerald-700 text-white hover:bg-emerald-800" disabled={!podeEnviar || (!anexo && !texto.trim())}><Send className="h-4 w-4" /> Enviar</Button>
          </div>
          <input type="file" hidden ref={audio} accept={FORMATOS_AUDIO} onChange={event => arquivoSelecionado("audio", event)} />
          <input type="file" hidden ref={documento} accept={FORMATOS_DOCUMENTO} onChange={event => arquivoSelecionado("documento", event)} />
          <input type="file" hidden ref={foto} accept="image/*" capture="environment" onChange={event => arquivoSelecionado("documento", event)} />
          <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
            <Button type="button" variant="outline" className="h-12 min-w-0 px-2 sm:h-10 sm:px-4" disabled={!podeEnviar} onClick={() => { setErro(""); void captura.iniciar("audio") }} aria-label="Gravar áudio"><Mic className="h-5 w-5" /> Falar</Button>
            <Button type="button" variant="outline" className="h-12 min-w-0 px-2 sm:h-10 sm:px-4" disabled={!podeEnviar} onClick={abrirCamera} aria-label="Abrir câmera"><Camera className="h-5 w-5" /> Foto</Button>
            <Button type="button" variant="outline" className="h-12 min-w-0 px-2 sm:h-10 sm:px-4" disabled={!podeEnviar} onClick={() => documento.current?.click()} aria-label="Imagem ou PDF"><FileText className="h-5 w-5" /> Arquivo</Button>
          </div>
          <button type="button" className="min-h-8 text-sm text-muted-foreground underline underline-offset-4 disabled:opacity-50" disabled={!podeEnviar} onClick={() => audio.current?.click()}><Paperclip aria-hidden="true" className="mr-1 inline h-3.5 w-3.5" />Enviar um áudio já gravado</button>
        </form>
        <p className="text-sm text-muted-foreground">Os anexos enviados aqui são usados para leitura. Para guardar um arquivo, acesse Comprovantes.</p>
      </div>
    </section>
  )
}
