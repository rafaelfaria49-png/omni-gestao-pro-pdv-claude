"use client"

import * as React from "react"
import Image from "next/image"
import { AlertCircle, AudioLines, Camera, Check, FileText, LoaderCircle, Mic, Paperclip, PenLine, Plus, SendHorizontal, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { MAX_ANEXO_CONVERSA, MAX_TEXTO_CONVERSA, type ConversaWebSnapshot, type EntradaConversaWeb, type MensagemConversaWeb } from "@/lib/gestor-money/conversation"
import { acessarConversa, FalhaConversa } from "@/lib/gestor-money/conversation-client"
import type { PerfilResumo } from "@/lib/gestor-money/contracts"
import { formatarCentavosBRL, formatarTamanhoArquivo } from "@/lib/gestor-money/money"
import { reduzirImagem } from "./arquivos"
import { ConfirmationCard } from "./ConfirmationCard"
import { useMediaCapture } from "./useMediaCapture"

const FORMATOS_AUDIO = "audio/*,.ogg,.mp3,.m4a,.wav,.webm,.amr"
const FORMATOS_DOCUMENTO = "image/jpeg,image/png,image/webp,application/pdf,.pdf"

type Anexo = { tipo: "audio" | "documento"; arquivo: File; url: string }
type Envio = { id: string; entrada: EntradaConversaWeb }

const PERGUNTAS_PRONTAS = {
  PESSOAL: ["Quanto gastei no mês?", "Quanto vai sobrar este mês?", "Quais contas vão vencer?", "Como estão meus limites?", "Qual é o meu saldo?"],
  EMPRESA: ["Quanto vendi hoje?", "Quem está me devendo?", "Quais OS estão abertas?", "Qual o produto mais vendido?", "Quais contas vão vencer?", "Quanto vai sobrar este mês?"],
}
const BOTAO_REDONDO = "gm-toque-pilula w-12 shrink-0"

/** Alternativas numeradas da última pergunta ("1) Pessoal") viram botões; a resposta enviada é o número. */
function opcoesDaPergunta(turno: MensagemConversaWeb | undefined) {
  return (turno?.resposta.at(-1) ?? "").split("\n").flatMap(linha => {
    const m = linha.match(/^(\d{1,2})\) (.+)$/)
    return m ? [{ numero: m[1], rotulo: m[2] }] : []
  })
}

function BalaoEnviado({ origem, texto, miniatura }: { origem: MensagemConversaWeb["origem"]; texto: string; miniatura?: string }) {
  if (origem === "acao") {
    return <p className="flex items-center justify-end gap-1.5 text-sm text-muted-foreground"><Check aria-hidden="true" className="h-4 w-4" />Você tocou em confirmar</p>
  }
  return (
    <div className="ml-auto w-fit max-w-[85%] rounded-[1.25rem] rounded-br-md bg-accent px-4 py-2.5 text-[15px] text-accent-foreground">
      {miniatura && (
        <span className="relative -mx-2 mb-2 block h-28 w-40 overflow-hidden rounded-xl bg-card">
          <Image src={miniatura} fill sizes="160px" alt="Comprovante enviado" unoptimized className="object-cover object-top" />
        </span>
      )}
      <p className="flex items-center gap-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
        {origem === "audio" && <AudioLines aria-hidden="true" className="h-4 w-4 shrink-0" />}
        {origem === "documento" && !miniatura && <FileText aria-hidden="true" className="h-4 w-4 shrink-0" />}
        <span><span className="sr-only">Você: </span>{texto}</span>
      </p>
    </div>
  )
}

function TempoGravacao() {
  const [segundos, setSegundos] = React.useState(0)
  React.useEffect(() => {
    const relogio = window.setInterval(() => setSegundos(s => s + 1), 1000)
    return () => window.clearInterval(relogio)
  }, [])
  return <span aria-hidden="true" className="tabular-nums text-muted-foreground">{Math.floor(segundos / 60)}:{String(segundos % 60).padStart(2, "0")}</span>
}

export function AssistantConversationView({
  perfil,
  demonstracao,
  leituraSimulada,
  onFinanceUpdated,
  onLancarManual,
}: {
  perfil: PerfilResumo
  demonstracao: boolean
  leituraSimulada: boolean
  onFinanceUpdated: () => void
  onLancarManual?: () => void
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
  const log = React.useRef<HTMLOListElement>(null)
  const miniaturas = React.useRef(new Map<string, string>())
  const [conversa, setConversa] = React.useState<ConversaWebSnapshot | null>(null)
  const [texto, setTexto] = React.useState("")
  const [anexo, setAnexo] = React.useState<Anexo | null>(null)
  const [ocupado, setOcupado] = React.useState<"carregando" | "enviando" | "lendo" | "confirmando" | null>("carregando")
  const [erro, setErro] = React.useState("")
  const [falhou, setFalhou] = React.useState<Envio | null>(null)
  const [enviando, setEnviando] = React.useState<Envio | null>(null)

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
    const urls = miniaturas.current
    return () => urls.forEach(url => URL.revokeObjectURL(url))
  }, [])

  React.useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [conversa, enviando])

  // Abrir o teclado encolhe a conversa: o fim (cartão ou última resposta) continua à vista.
  React.useEffect(() => {
    const lista = log.current
    if (!lista || typeof ResizeObserver === "undefined") return
    let altura = lista.clientHeight
    const observador = new ResizeObserver(() => {
      if (lista.scrollHeight - lista.scrollTop - altura < 80) lista.scrollTop = lista.scrollHeight
      altura = lista.clientHeight
    })
    observador.observe(lista)
    return () => observador.disconnect()
  }, [])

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
    setEnviando({ id, entrada })
    if ("arquivo" in entrada && entrada.arquivo.type.startsWith("image/") && !miniaturas.current.has(id)) {
      miniaturas.current.set(id, URL.createObjectURL(entrada.arquivo))
    }
    try {
      const resultado = await acessarConversa(seletor, controller.signal, preview(), { id, entrada })
      if (controller.signal.aborted) return
      setConversa(resultado)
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
        setEnviando(null)
      }
    }
  }

  function cancelarLeitura() {
    pedido.current?.abort()
    pedido.current = null
    setAnexo(null)
    setOcupado(null)
    setEnviando(null)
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

  const rascunho = conversa?.rascunho
  const confirmacao = rascunho?.confirmacao
  const cartao = conversa?.historico.find(turno => turno.cartao)?.cartao
  const verificando = rascunho?.estado === "EM_EXECUCAO" || rascunho?.estado === "INCERTO"
  const podeEnviar = Boolean(conversa && !ocupado && !captura.estado)
  const opcoes = rascunho?.estado === "COLETANDO" ? opcoesDaPergunta(conversa?.historico.at(-1)) : []
  const mostrarAtalhos = podeEnviar && !anexo && !texto && !erro
  const enviarTexto = (mensagem: string) => void enviar({ tipo: "texto", texto: mensagem })
  const gravar = () => { setErro(""); void captura.iniciar("audio") }

  return (
    <section
      aria-labelledby="conversa-titulo"
      data-testid="assistant-conversation"
      className="gm-toque flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:h-[min(46rem,calc(100dvh-12rem))] lg:flex-none lg:rounded-3xl lg:border lg:border-border"
    >
      <h3 id="conversa-titulo" className="sr-only">Conversa no app</h3>
      {/* relative: os rótulos sr-only são absolutos e, sem isto, esticam a página a cada mensagem antiga. */}
      <ol ref={log} role="log" aria-label="Histórico da conversa" className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4">
        {ocupado === "carregando" && (
          <li role="status" className="m-auto flex items-center gap-2 text-[15px] text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-5 motion-safe:animate-spin" />Carregando conversa…</li>
        )}
        {conversa && conversa.historico.length === 0 && !enviando && (
          <li className="my-auto w-full max-w-md self-center py-2">
            <p className="text-balance font-display text-[1.75rem] font-semibold leading-tight tracking-tight">O que entrou ou saiu hoje?</p>
            <p className="mt-2 text-base text-muted-foreground">Conte do seu jeito, como “paguei 50 de gasolina no Pix”. Eu monto o lançamento e você confere antes de salvar.{perfil.tipo === "EMPRESA" && " Ou pergunte da loja, como “quanto vendi hoje?”."}</p>
            <div className="mt-5 grid grid-cols-3 gap-2.5">
              {([["Falar", Mic, gravar], ["Foto", Camera, abrirCamera], ["Arquivo", FileText, () => documento.current?.click()]] as const).map(([rotulo, Icone, acao]) => (
                <Button key={rotulo} type="button" variant="outline" disabled={!podeEnviar} onClick={acao} className="gm-toque-bloco min-w-0 flex-col bg-card font-semibold text-accent-foreground">
                  <Icone aria-hidden="true" className="size-6" />{rotulo}
                </Button>
              ))}
            </div>
          </li>
        )}
        {conversa?.historico.map(turno => (
          <li key={turno.id} className="min-w-0 space-y-3">
            <BalaoEnviado origem={turno.origem} texto={turno.entrada} miniatura={miniaturas.current.get(turno.id)} />
            {turno.resposta.length > 0 && (
              <div className="w-fit max-w-[92%] space-y-1.5 rounded-[1.25rem] rounded-bl-md border border-border bg-card px-4 py-3 text-[15px]">
                <span className="sr-only">Assistente: </span>
                {turno.resposta.map((linha, i) => <p key={i} className="whitespace-pre-wrap break-words leading-relaxed [overflow-wrap:anywhere]">{linha.replaceAll("R$ ", "R$\u00a0")}</p>)}
              </div>
            )}
          </li>
        ))}
        {enviando && enviando.entrada.tipo !== "confirmar" && (
          <li className="min-w-0 space-y-3">
            <BalaoEnviado
              origem={enviando.entrada.tipo}
              texto={enviando.entrada.tipo === "texto" ? enviando.entrada.texto : enviando.entrada.tipo === "audio" ? "Áudio" : enviando.entrada.arquivo.type.startsWith("image/") ? "Foto" : "Arquivo"}
              miniatura={miniaturas.current.get(enviando.id)}
            />
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span role="status" className="flex items-center gap-2"><LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />{ocupado === "lendo" ? "Lendo o arquivo…" : "Pensando…"}</span>
              {ocupado === "lendo" && <Button type="button" variant="ghost" className="gm-toque-menor gm-toque-pilula" onClick={cancelarLeitura}>Cancelar leitura</Button>}
            </div>
          </li>
        )}
        {/* Fica sempre no fim: perguntar outra coisa no meio não esconde a proposta em aberto. */}
        {cartao && !(enviando && enviando.entrada.tipo !== "confirmar") && (
          <li className="min-w-0">
            <ConfirmationCard
              key={confirmacao?.token}
              cartao={cartao}
              bloqueado={!podeEnviar || Boolean(anexo)}
              confirmando={ocupado === "confirmando"}
              onConfirmar={confirmacao && (() => void enviar({ tipo: "confirmar", ...confirmacao }))}
              // A edição segue a mesma correção de rascunho e emite um novo resumo.
              onCorrigirValor={centavos => enviarTexto(`O valor é ${formatarCentavosBRL(centavos)}`)}
              onTrocar={enviarTexto}
              onCancelar={() => enviarTexto("cancelar")}
              onErro={setErro}
            />
          </li>
        )}
      </ol>

      <div className="mx-auto w-full max-w-3xl shrink-0 space-y-2 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1">
        {erro && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5">
            <p role="alert" className="flex min-w-0 flex-1 gap-2 text-sm font-medium text-foreground"><AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />{erro}</p>
            {falhou && <Button type="button" variant="outline" className="gm-toque-menor gm-toque-pilula bg-card" disabled={Boolean(ocupado)} onClick={() => void enviar(falhou.entrada, falhou.id)}>Tentar novamente</Button>}
            {!conversa && !ocupado && <Button type="button" variant="outline" className="gm-toque-menor gm-toque-pilula bg-card" onClick={() => void carregar(new AbortController().signal)}>Carregar conversa</Button>}
          </div>
        )}

        {mostrarAtalhos && (!rascunho || !cartao) && (
          <div role="group" aria-label={rascunho ? "Respostas rápidas" : "Perguntas prontas"} className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]">
            {verificando ? (
              <Button type="button" variant="outline" className="gm-toque-menor gm-toque-pilula shrink-0 bg-card" onClick={() => enviarTexto("sim")}>Verificar lançamento pendente</Button>
            ) : (
              <>
                {opcoes.map(o => <Button key={o.numero} type="button" className="gm-toque-menor gm-toque-pilula max-w-[80vw] shrink-0" onClick={() => enviarTexto(o.numero)}><span className="truncate">{o.rotulo}</span></Button>)}
                {rascunho && <Button type="button" variant="outline" className="gm-toque-menor gm-toque-pilula shrink-0 bg-card" onClick={() => enviarTexto("cancelar")}>Cancelar lançamento</Button>}
                {!rascunho && PERGUNTAS_PRONTAS[perfil.tipo].map(p => <Button key={p} type="button" variant="outline" className="gm-toque-menor gm-toque-pilula shrink-0 bg-card" onClick={() => enviarTexto(p)}>{p}</Button>)}
              </>
            )}
          </div>
        )}

        {captura.estado === "camera" && (
          <video ref={node => {
            video.current = node
            captura.conectarCamera(node)
          }} aria-label="Prévia da câmera" autoPlay muted playsInline className="max-h-72 w-full rounded-2xl bg-black object-contain" />
        )}
        {anexo && !ocupado && (
          <div className="min-w-0 space-y-2 rounded-3xl border border-border bg-card p-3">
            {anexo.tipo === "audio" && <audio src={anexo.url} aria-label="Prévia do áudio" controls className="w-full" />}
            {anexo.arquivo.type.startsWith("image/") && (
              <div className="relative h-44 overflow-hidden rounded-2xl bg-muted">
                <Image src={anexo.url} fill sizes="(max-width: 768px) 90vw, 720px" alt="Prévia do comprovante" unoptimized className="object-contain" />
              </div>
            )}
            {anexo.arquivo.type === "application/pdf" && (
              <a className="flex min-h-11 items-center gap-2 text-sm font-medium underline underline-offset-4" href={anexo.url} target="_blank" rel="noreferrer"><FileText aria-hidden="true" className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{anexo.arquivo.name} · {formatarTamanhoArquivo(anexo.arquivo.size)}</span></a>
            )}
            {anexo.tipo === "documento" && <p className="px-1 text-sm text-muted-foreground">Usado só para leitura. Para guardar o arquivo, use Comprovantes.</p>}
          </div>
        )}

        <form onSubmit={event => {
          event.preventDefault()
          if (!podeEnviar) return
          if (anexo) void enviar({ tipo: anexo.tipo, arquivo: anexo.arquivo })
          else if (texto.trim()) enviarTexto(texto.trim())
        }}>
          <input type="file" hidden ref={audio} accept={FORMATOS_AUDIO} onChange={event => arquivoSelecionado("audio", event)} />
          <input type="file" hidden ref={documento} accept={FORMATOS_DOCUMENTO} onChange={event => arquivoSelecionado("documento", event)} />
          <input type="file" hidden ref={foto} accept="image/*" capture="environment" onChange={event => arquivoSelecionado("documento", event)} />

          {captura.estado ? (
            <div className="flex items-center gap-1 rounded-[1.875rem] border border-border bg-card p-1">
              <Button type="button" size="icon" variant="ghost" className={BOTAO_REDONDO} aria-label={captura.estado === "gravando" ? "Descartar gravação" : "Cancelar captura"} onClick={captura.cancelar}><Trash2 className="size-5" /></Button>
              <p role="status" className="flex min-w-0 flex-1 items-center gap-2.5 text-[15px] font-medium">
                {captura.estado === "gravando" && <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-destructive motion-safe:animate-pulse" />}
                {captura.estado === "permissao" ? "Abrindo… Se o celular pedir, permita o uso."
                  : captura.estado === "gravando" ? "Gravando"
                    : captura.estado === "camera" ? "Enquadre o comprovante" : "Preparando…"}
                {captura.estado === "gravando" && <TempoGravacao />}
              </p>
              {captura.estado === "gravando" && <Button type="button" className="gm-toque-pilula shrink-0 font-semibold" aria-label="Concluir gravação" onClick={captura.concluirAudio}><Check className="size-5" strokeWidth={2.5} />Concluir</Button>}
              {captura.estado === "camera" && <Button type="button" className="gm-toque-pilula shrink-0 font-semibold" onClick={() => captura.fotografar(video.current)}><Camera className="size-5" />Tirar foto</Button>}
            </div>
          ) : anexo ? (
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="gm-toque-principal bg-card font-semibold" disabled={Boolean(ocupado)} aria-label="Remover anexo" onClick={() => { setAnexo(null); setFalhou(null); setErro("") }}><Trash2 className="size-5" />Remover</Button>
              <Button type="submit" className="gm-toque-principal flex-1 font-semibold" disabled={!podeEnviar}><SendHorizontal className="size-5" />Enviar</Button>
            </div>
          ) : (
            <div className="flex items-end rounded-[1.875rem] border border-border bg-card p-1 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="icon" variant="ghost" className="h-12 w-12 shrink-0 rounded-full" disabled={!podeEnviar} aria-label="Mais opções"><Plus className="size-6" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" sideOffset={12} className="min-w-60 rounded-2xl p-1.5 [&_[role=menuitem]]:min-h-12 [&_[role=menuitem]]:gap-3 [&_[role=menuitem]]:rounded-xl [&_[role=menuitem]]:px-3 [&_[role=menuitem]]:text-[15px]">
                  <DropdownMenuItem onSelect={() => documento.current?.click()}><FileText />Imagem ou PDF</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => audio.current?.click()}><Paperclip />Áudio já gravado</DropdownMenuItem>
                  {onLancarManual && <DropdownMenuItem onSelect={onLancarManual}><PenLine />Lançar manualmente</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
              <label className="sr-only" htmlFor="assistant-message">Mensagem ao assistente</label>
              <Textarea
                id="assistant-message"
                rows={1}
                value={enviando?.entrada.tipo === "texto" ? "" : texto}
                maxLength={MAX_TEXTO_CONVERSA}
                onChange={event => setTexto(event.target.value)}
                // No computador, Enter envia e Shift+Enter pula linha. No celular, Enter continua pulando linha.
                onKeyDown={event => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
                  if (!window.matchMedia?.("(pointer: fine)").matches) return
                  event.preventDefault()
                  event.currentTarget.form?.requestSubmit()
                }}
                disabled={!conversa || Boolean(ocupado)}
                placeholder="Escreva aqui"
                className="max-h-32 min-w-0 flex-1 resize-none rounded-none border-0 bg-transparent px-1 shadow-none [--density-control-py:0.8rem] [--density-control-text:1rem] [--density-line-snug:1.4] focus-visible:ring-0 dark:bg-transparent dark:backdrop-blur-none"
              />
              {!texto.trim() && <Button type="button" size="icon" variant="ghost" className={BOTAO_REDONDO} disabled={!podeEnviar} onClick={abrirCamera} aria-label="Abrir câmera"><Camera className="size-6" /></Button>}
              {texto.trim()
                ? <Button type="submit" size="icon" className={BOTAO_REDONDO} disabled={!podeEnviar} aria-label="Enviar"><SendHorizontal className="size-5" /></Button>
                : <Button type="button" size="icon" className={BOTAO_REDONDO} disabled={!podeEnviar} onClick={gravar} aria-label="Gravar áudio"><Mic className="size-6" /></Button>}
            </div>
          )}
        </form>
      </div>
    </section>
  )
}
