"use client"

/** WhatsApp HUB · a conversa aberta: mensagens, resposta pronta no lugar em que vai sair e o campo de escrever. */
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react"
import Link from "next/link"
import { ChevronLeft, ImagePlus, Send, X, Zap } from "lucide-react"
import { WhatsAppIntentSuggestion } from "@/components/whatsapp/WhatsAppIntentSuggestion"
import type { Modelo } from "@/lib/whatsapp/modelos"
import type { ClienteContextSnapshot } from "@/components/whatsapp/use-whatsapp-cliente-context"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { prepararArquivo, type FotoNova } from "@/lib/cadastros/produto-ficha/camera"
import { pedeUmaPessoa, semTexto } from "@/lib/whatsapp/conversa-assunto"
import { outboundDisplayStatus, readDeliveryRecord, type WhatsAppOutboundDisplay } from "@/lib/whatsapp/delivery-status"
import type { GarantiaDaOs } from "@/lib/whatsapp/garantias-cliente"
import { prazoDeResposta } from "@/lib/whatsapp/janela"
import { LEGENDA_MAX, lerMidia, type MidiaMensagem } from "@/lib/whatsapp/midia-mensagem"
import { cn } from "@/lib/utils"
import {
  botao, campo, corDoTom, hora, link, nomeDoAnexo, nomeDoDia, telefoneOuAviso, TextoWhatsApp,
  type WaConversation, type WaMessage, type WaQuickReply,
} from "./comum"
import { EscolherModelo } from "./EscolherModelo"
import { fraseGarantia, tomGarantia } from "./garantias"
import { Audio, Foto } from "./Midia"
import { hrefOperacoes, resumoOs } from "./os"

const ESTADO: Record<WhatsAppOutboundDisplay, string> = {
  internal: "", accepted: "enviando", sent: "enviada", delivered: "entregue", read: "lida", failed: "não entregue",
}
/** Mensagem recém-enviada ainda sem o registro do servidor. */
export const ID_PROVISORIO = "opt-"
const estadoDe = (m: WaMessage) => (m.id.startsWith(ID_PROVISORIO) ? "accepted" : outboundDisplayStatus(m))

function Balao({ m, cliente, storeId }: { m: WaMessage; cliente: string; storeId: string }) {
  const saiu = m.direction === "outbound"
  const estado = saiu ? estadoDe(m) : null
  const interna = estado === "internal"
  const erro = estado === "failed" ? readDeliveryRecord(m.payload)?.errors?.[0]?.title : undefined
  const midia = lerMidia(m)
  const previa = m.id.startsWith(ID_PROVISORIO) ? (m.payload as { previa?: string } | undefined)?.previa : undefined
  const abre: MidiaMensagem | null = previa ? { tipo: "imagem", id: null, link: previa, vencida: false } : midia && (midia.id || midia.link) ? midia : null
  const semLegenda = nomeDoAnexo(m.body)
  // Foto com legenda chega com o texto do cliente no corpo: o nome do anexo continua aparecendo.
  const anexo = abre ? null : semLegenda ?? (midia?.tipo === "imagem" ? "Foto" : null)
  const de = saiu ? "da loja" : `de ${cliente}`
  return (
    <div className={cn("flex min-w-0", saiu ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "min-w-0 max-w-[86%] rounded-[18px] border px-4 py-2.5 text-[15px] leading-normal text-foreground @min-[720px]/hub:max-w-[446px]",
          interna ? "border-dashed border-border bg-transparent" : saiu ? "rounded-br-[4px] border-primary/25 bg-primary/10" : "rounded-bl-[4px] border-border bg-card",
        )}
      >
        {anexo && <p>{anexo}<span className="block text-[13px] text-muted-foreground">Para ver, abra o WhatsApp no celular.</span></p>}
        {abre?.tipo === "imagem" && <Foto messageId={m.id} midia={abre} de={de} storeId={storeId} />}
        {abre?.tipo === "audio" && <Audio messageId={m.id} de={de} storeId={storeId} />}
        {!semLegenda && <div className={cn((abre || anexo) && "mt-2")}><TextoWhatsApp texto={m.body} /></div>}
        <p className={cn("mt-1 text-xs text-muted-foreground", saiu && "text-right")}>
          {hora(m.createdAt)}
          {interna ? ". Registro interno, não foi ao cliente" : estado === "failed"
            ? <span className={cn("font-semibold", corDoTom.problema)}>, não entregue{erro ? `: ${erro}` : ""}</span>
            : estado ? `, ${ESTADO[estado]}` : ""}
          {saiu && (m.payload as { automatica?: unknown } | null)?.automatica === true && ". Resposta automática"}
        </p>
      </div>
    </div>
  )
}

function AvisoPessoa({ tipo, comAtendente, cliente, garantias, onAssumir }: {
  tipo: "reclamacao" | "pedido"
  comAtendente: boolean
  cliente: ClienteContextSnapshot | null
  garantias: GarantiaDaOs[] | null
  onAssumir: () => void
}) {
  const daOs = new Map(garantias?.map((g) => [g.osId, g]))
  const ordens = cliente?.ordensServico ?? []
  // O que decide a conversa é o que ainda está na garantia; sem nenhuma, vale a última OS.
  const cobertas = ordens.filter((o) => daOs.get(o.id)?.situacao === "ativa").slice(0, 3)
  const mostrar = cobertas.length ? cobertas : ordens.slice(0, 1)
  const os = mostrar[0]
  return (
    <section aria-label="Aviso para a equipe" className="ml-auto w-full min-w-0 max-w-[520px] rounded-[18px] rounded-br-[4px] border border-warning/40 bg-warning/10 p-4">
      <p className={cn("text-[15px] font-semibold", corDoTom.atencao)}>
        {tipo === "reclamacao" ? "Parece reclamação. Melhor uma pessoa responder." : "O cliente pediu para falar com uma pessoa."}
      </p>
      {tipo === "reclamacao" && (os ? (
        <ul className="mt-1.5 min-w-0 space-y-2 text-sm text-foreground">
          {mostrar.map((o) => {
            const g = daOs.get(o.id)
            return (
              <li key={o.id} className="min-w-0 break-words">
                {resumoOs(o)}
                {g && <strong className={cn("block font-semibold", corDoTom[tomGarantia(g)])}>{fraseGarantia(g)}</strong>}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-foreground">{cliente ? "Este cliente ainda não tem OS na loja." : "Ligue a conversa a um cliente da loja para ver as OS dele."}</p>
      ))}
      <div className="mt-3 flex min-w-0 flex-wrap gap-2">
        {comAtendente
          ? <p className="flex min-h-11 flex-1 items-center text-sm font-medium text-foreground">Um atendente já assumiu.</p>
          : <button type="button" className={cn(botao.principal, "flex-1")} onClick={onAssumir}>Assumir conversa</button>}
        {tipo === "reclamacao" && os && <Link href={hrefOperacoes(os.id)} className={botao.contorno}>Abrir Operações</Link>}
      </div>
    </section>
  )
}

function RespostasProntas({ respostas, filtro, onEscolher, onGerenciar }: {
  respostas: WaQuickReply[]
  filtro: string
  onEscolher: (texto: string) => void
  onGerenciar: () => void
}) {
  const achadas = respostas.filter((r) => r.ativo && (!filtro || r.shortcut.replace(/^\//, "").toLowerCase().startsWith(filtro) || r.title.toLowerCase().includes(filtro)))
  return (
    <div className="absolute inset-x-0 bottom-full z-20 mb-2 flex max-h-72 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-popover shadow-xl">
      <div className="min-h-0 overflow-y-auto py-1">
        {achadas.length ? achadas.map((r) => (
          <button key={r.id} type="button" onClick={() => onEscolher(r.body)} className="block w-full min-w-0 px-4 py-2.5 text-left hover:bg-foreground/5 focus-visible:bg-foreground/5 focus-visible:outline-none">
            <span className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="truncate text-sm font-semibold text-foreground">{r.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground">/{r.shortcut.replace(/^\//, "")}</span>
            </span>
            <span className="block truncate text-[13px] text-muted-foreground">{r.body}</span>
          </button>
        )) : <p className="px-4 py-3 text-sm text-muted-foreground">{filtro ? "Nenhuma resposta com esse nome." : "Você ainda não criou respostas prontas."}</p>}
      </div>
      <button type="button" onClick={onGerenciar} className={cn(link, "min-h-11 shrink-0 border-t border-border px-4 text-left text-sm no-underline hover:underline")}>Criar ou editar respostas</button>
    </div>
  )
}

export function ConversaAberta({
  conversa, mensagens, carregando, enviando, erroEnvio, rascunho, onRascunho, onEnviar, onEnviarFoto, onEnviarFotoNova, onEnviarModelo, respostas, apiHeaders, cliente, garantias,
  onAssumir, onVoltar, onVerCliente, onGerenciarRespostas, onVerModelos, className,
}: {
  conversa: WaConversation
  mensagens: WaMessage[]
  carregando: boolean
  enviando: boolean
  erroEnvio: string | null
  rascunho: string
  onRascunho: (texto: string) => void
  onEnviar: (texto: string) => Promise<boolean>
  /** Foto de capa de um produto do cadastro. */
  onEnviarFoto: (produtoId: string) => Promise<boolean>
  /** Foto escolhida ou tirada agora pelo atendente. */
  onEnviarFotoNova: (foto: FotoNova, legenda: string) => Promise<boolean>
  /** Modelo aprovado pela Meta. Devolve o motivo quando não saiu. */
  onEnviarModelo: (modelo: Modelo, valores: string[]) => Promise<string | null>
  respostas: WaQuickReply[]
  apiHeaders: Record<string, string>
  cliente: ClienteContextSnapshot | null
  garantias: GarantiaDaOs[] | null
  onAssumir: (assumir: boolean) => void
  onVoltar: () => void
  onVerCliente: () => void
  onGerenciarRespostas: () => void
  onVerModelos: () => void
  className?: string
}) {
  const campoRef = useRef<HTMLTextAreaElement>(null)
  const rolagemRef = useRef<HTMLDivElement>(null)
  const arquivoRef = useRef<HTMLInputElement>(null)
  const [escolhendo, setEscolhendo] = useState(false)
  // Vive com esta conversa: trocar de cliente descarta a foto que ainda não saiu.
  const [foto, setFoto] = useState<FotoNova | null>(null)
  const [preparando, setPreparando] = useState(false)
  const [erroFoto, setErroFoto] = useState<string | null>(null)
  const [escolhendoModelo, setEscolhendoModelo] = useState(false)
  const porBarra = rascunho.startsWith("/") && !rascunho.includes("\n")
  const mostraRespostas = escolhendo || porBarra

  // No celular, focar o campo abre o teclado por cima da conversa: só no computador.
  const focar = () => { if (window.matchMedia("(pointer: fine)").matches) campoRef.current?.focus() }
  useEffect(focar, [])

  const escolherFoto = async (arquivo: File | undefined) => {
    if (!arquivo || preparando) return
    setPreparando(true)
    setErroFoto(null)
    try { setFoto(await prepararArquivo(arquivo)); focar() }
    catch (e) { setErroFoto(e instanceof Error ? e.message : "Não consegui abrir esta foto.") }
    finally { setPreparando(false) }
  }
  const colar = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    // Texto copiado de planilha ou editor também traz uma imagem dele: aí vale o texto.
    if (e.clipboardData.types.includes("text/plain")) return
    const imagem = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"))
    if (imagem) { e.preventDefault(); void escolherFoto(imagem) }
  }

  const enviarRascunho = async () => {
    const texto = rascunho.trim()
    if ((!texto && !foto) || enviando || preparando) return
    if (foto && texto.length > LEGENDA_MAX) return setErroFoto(`O texto junto da foto pode ter até ${LEGENDA_MAX} letras. Envie a foto e o texto separados.`)
    setErroFoto(null)
    onRascunho("")
    if (await (foto ? onEnviarFotoNova(foto, texto) : onEnviar(texto))) setFoto(null)
    else onRascunho(texto)
    if (rolagemRef.current) rolagemRef.current.scrollTop = 0
    focar()
  }
  const teclas = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void enviarRascunho() }
    if (e.key === "Escape" && mostraRespostas) { setEscolhendo(false); if (porBarra) onRascunho("") }
  }

  const dias = useMemo(() => {
    const grupos: { dia: string; itens: WaMessage[] }[] = []
    for (const m of mensagens) {
      const dia = nomeDoDia(m.createdAt)
      if (grupos[grupos.length - 1]?.dia === dia) grupos[grupos.length - 1].itens.push(m)
      else grupos.push({ dia, itens: [m] })
    }
    return grupos
  }, [mensagens])

  // Só há resposta pronta enquanto o cliente espera. Registro interno não conta como resposta da loja.
  const ultima = [...mensagens].reverse().find((m) => m.direction !== "outbound" || estadoDe(m) !== "internal")
  const pergunta = !carregando && ultima && ultima.direction !== "outbound" && !semTexto(ultima.body) ? ultima.body : null
  const pessoa = pergunta ? pedeUmaPessoa(pergunta) : null

  // Sem o sinal do servidor não se afirma nada: o campo fica, e o envio é conferido lá.
  const prazo = conversa.ultimaDoClienteEm === undefined ? null : prazoDeResposta(conversa.ultimaDoClienteEm)
  const fechado = prazo !== null && !prazo.aberto
  const acabando = prazo?.aberto && prazo.ate && prazo.ate.getTime() - Date.now() < 3 * 3_600_000 ? hora(prazo.ate.toISOString()) : null

  return (
    <section aria-label={`Conversa com ${conversa.contact.displayName}`} className={cn("min-h-0 min-w-0 flex-1 flex-col bg-background", className)}>
      <header className="flex min-h-16 min-w-0 shrink-0 items-center gap-2 border-b border-border bg-card px-2 py-2.5 @min-[720px]/hub:px-[18px]">
        <button type="button" onClick={onVoltar} aria-label="Voltar para as conversas" className="flex size-11 shrink-0 items-center justify-center rounded-xl text-foreground hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[720px]/hub:hidden">
          <ChevronLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-foreground">{conversa.contact.displayName}</h2>
          <p className="truncate text-[13px] text-muted-foreground">
            {telefoneOuAviso(conversa.contact.phoneDigits)}{conversa.humanMode && <span className={cn("font-semibold", corDoTom.bom)}>. Com atendente</span>}
          </p>
        </div>
        <button type="button" onClick={() => onAssumir(!conversa.humanMode)} className={cn(botao.contorno, "hidden @min-[720px]/hub:inline-flex")}>
          {conversa.humanMode ? "Liberar conversa" : "Assumir conversa"}
        </button>
        <button type="button" onClick={onVerCliente} className={cn(botao.contorno, "@min-[1180px]/hub:hidden")}>Ver cliente</button>
      </header>

      {/* Coluna invertida: a rolagem nasce e fica no fim, sem pular quando a lista se atualiza. */}
      <div ref={rolagemRef} className="flex min-h-0 min-w-0 flex-1 flex-col-reverse overflow-y-auto overflow-x-hidden">
        <div className="min-w-0 space-y-3 px-3 py-4 @min-[720px]/hub:px-[18px]">
          {carregando ? (
            <div role="status" aria-label="Carregando mensagens" className="animate-pulse space-y-3">
              <div className="h-14 w-3/5 rounded-[18px] bg-foreground/10" />
              <div className="ml-auto h-20 w-1/2 rounded-[18px] bg-foreground/10" />
            </div>
          ) : dias.length ? dias.map((g) => (
            <div key={`${g.dia}-${g.itens[0].id}`} className="min-w-0 space-y-3">
              <p className="text-center text-[13px] text-muted-foreground">{g.dia}</p>
              {g.itens.map((m) => <Balao key={m.id} m={m} cliente={conversa.contact.displayName} storeId={apiHeaders[ASSISTEC_LOJA_HEADER]} />)}
            </div>
          )) : <p className="py-10 text-center text-sm text-muted-foreground">Nenhuma mensagem nesta conversa.</p>}
          {pergunta && !fechado && (pessoa
            ? <AvisoPessoa tipo={pessoa} comAtendente={conversa.humanMode} cliente={cliente} garantias={garantias} onAssumir={() => onAssumir(true)} />
            : (
              <WhatsAppIntentSuggestion
                lastInboundText={pergunta}
                storeId={apiHeaders[ASSISTEC_LOJA_HEADER]}
                phone={conversa.contact.phoneDigits}
                conversationId={conversa.id}
                apiHeaders={apiHeaders}
                onUseReply={(texto) => { onRascunho(texto); campoRef.current?.focus() }}
                onSendReply={onEnviar}
                onSendPhoto={onEnviarFoto}
              />
            ))}
        </div>
      </div>

      <footer className="shrink-0 border-t border-border bg-card px-3 py-2.5 @min-[720px]/hub:px-[18px]">
        {fechado ? (
          <section aria-label="Prazo de resposta" className="min-w-0 py-1">
            <p className="text-[15px] font-semibold text-foreground">{conversa.ultimaDoClienteEm ? "Faz mais de 24 horas que o cliente não escreve." : "Este cliente ainda não escreveu para a loja."}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">Por aqui, a Meta só entrega um modelo aprovado. Pelo WhatsApp do celular você responde normalmente.</p>
            <button type="button" onClick={() => setEscolhendoModelo(true)} className={cn(botao.principal, "mt-3 w-full @min-[720px]/hub:w-auto")}>Escolher modelo</button>
          </section>
        ) : (<>
        {acabando && <p className="pb-2 text-[13px] text-muted-foreground">Você pode responder até {acabando}. Depois disso, só com um modelo aprovado.</p>}
        {(erroFoto ?? erroEnvio) && <p role="alert" className={cn("pb-2 text-sm font-medium", corDoTom.problema)}>{erroFoto ?? erroEnvio}</p>}
        {foto && (
          <div className="flex min-w-0 items-center gap-3 pb-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={foto.previa} alt="Foto que vai ser enviada" className="size-16 shrink-0 rounded-xl border border-border object-cover" />
            <p className="min-w-0 flex-1 text-sm text-foreground">{enviando ? "Enviando a foto…" : <>Foto pronta. <span className="text-muted-foreground">Se quiser, escreva uma legenda.</span></>}</p>
            <button type="button" aria-label="Remover a foto" disabled={enviando} onClick={() => { URL.revokeObjectURL(foto.previa); setFoto(null); setErroFoto(null) }} className={cn(botao.texto, "size-11 shrink-0 px-0")}><X aria-hidden className="size-5" /></button>
          </div>
        )}
        <div className="relative flex min-w-0 items-end gap-2">
          {mostraRespostas && (
            <RespostasProntas
              respostas={respostas}
              filtro={porBarra ? rascunho.slice(1).trim().toLowerCase() : ""}
              onEscolher={(texto) => { onRascunho(texto); setEscolhendo(false); campoRef.current?.focus() }}
              onGerenciar={onGerenciarRespostas}
            />
          )}
          <button type="button" aria-label="Respostas prontas" aria-expanded={mostraRespostas} onClick={() => setEscolhendo((v) => !v)} className={cn(botao.suave, "w-11 px-0 shrink-0 text-[13px] @min-[720px]/hub:w-auto @min-[720px]/hub:px-3.5")}>
            <Zap aria-hidden className="size-5 @min-[720px]/hub:hidden" />
            <span aria-hidden className="hidden @min-[720px]/hub:inline">Respostas prontas</span>
          </button>
          <input
            ref={arquivoRef}
            type="file"
            accept="image/*"
            aria-label="Escolher foto"
            className="hidden"
            onChange={(e) => { const arquivo = e.target.files?.[0]; e.target.value = ""; void escolherFoto(arquivo) }}
          />
          <button type="button" aria-label="Anexar foto" disabled={preparando || enviando} onClick={() => arquivoRef.current?.click()} className={cn(botao.suave, "w-11 shrink-0 px-0")}>
            <ImagePlus aria-hidden className="size-5" />
          </button>
          <textarea
            ref={campoRef}
            rows={1}
            value={rascunho}
            onChange={(e) => onRascunho(e.target.value)}
            onKeyDown={teclas}
            onPaste={colar}
            aria-label="Mensagem"
            placeholder={foto ? "Legenda (opcional)" : "Escreva uma mensagem"}
            className={cn(campo, "field-sizing-content max-h-36 min-h-11 flex-1 resize-none px-3.5 py-2.5 leading-normal")}
          />
          <button type="button" aria-label="Enviar mensagem" disabled={(!rascunho.trim() && !foto) || enviando || preparando} onClick={() => void enviarRascunho()} className={cn(botao.forte, "w-11 shrink-0 px-0")}>
            <Send aria-hidden className="size-5" />
          </button>
        </div>
        </>)}
      </footer>
      {escolhendoModelo && (
        <EscolherModelo
          cliente={cliente?.name ?? conversa.contact.displayName}
          aparelho={cliente?.ordensServico[0]?.equipamento ?? ""}
          apiHeaders={apiHeaders}
          onEnviar={onEnviarModelo}
          onFechar={() => setEscolhendoModelo(false)}
          onVerModelos={onVerModelos}
        />
      )}
    </section>
  )
}
