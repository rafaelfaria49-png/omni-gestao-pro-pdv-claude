"use client"

import React, { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { ClipboardList, ContactRound, Download, Loader2, Mic, MicOff, Phone, QrCode, RefreshCw, Square, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { conferirTelefoneCliente, lerExtrasCliente, type ClienteDTO, type OpcoesFichaCliente } from "@/app/actions/cadastros"
import { buscarEnderecoPorCep } from "@/app/actions/cadastro-consultas"
import { interpretarClienteTextoLivre, salvarClienteRevisado } from "@/app/actions/cliente-texto-livre"
import { normalizeClientPhoneDigits, toPhoneSignal } from "@/lib/cadastros/client-identity/phone"
import { ETIQUETA_INADIMPLENTE, ETIQUETA_VIP, EXTRAS_VAZIOS, temEtiqueta, validarExtras, type CampoExtra, type ClienteExtras } from "@/lib/cadastros/client-extras"
import { cepCompleto, mascararCep } from "@/lib/cadastros/consulta-publica"
import { aplicarSugestaoCliente, validateClientEditor, validClientPhone, type ClientEditorValues } from "@/lib/cadastros/natural-text/cliente"
import { CLIENT_TEXT_FIELDS, CLIENT_TEXT_LABELS, CLIENT_TEXT_LIMIT, type ClientTextField, type ClientTextSuggestion } from "@/lib/cadastros/natural-text/cliente-types"
import { alternarTag } from "@/lib/cadastros/produto-ficha/escolhas"
import { formatPhoneBrDisplay } from "@/lib/phone-br"
import { ComplementoEndereco, LinhasExtras, type EstadoExtras } from "./ClienteCamposExtras"
import { AvisoExistente, CampoGrande, CartaoFicha, Conferencia, Escolhas, FaixaCaptura, FichaColunas, RodapeFicha, type ItemConferencia } from "./ficha-comum"
import { Avatar, semTraco } from "./listas"
import { AreaTexto, botao, Campo, Entrada, FichaJanela, Linha, TituloSecao, useCelular, useFocoPreso } from "./produto-ficha/estrutura"
import { SugestoesNomes } from "./sugestoes-nomes"
import { ClienteVcardImport } from "./ClienteVcardImport"
import type { VcardDraft } from "@/lib/cadastros/vcard/cliente"
import {
  CLIENT_VOICE_DIAGNOSTIC_TEXT, CLIENT_VOICE_INITIAL, CLIENT_VOICE_POLICY, CLIENT_VOICE_SUPPORT_MESSAGES, clientVoiceStage, formatarTranscricaoCliente,
  juntarTranscricaoCliente, reduceClientVoiceCapture, type ClientCaptureSource, type ClientVoiceSnapshot,
} from "@/lib/cadastros/voice-capture/cliente"
import { checkLocalVoiceSupport, installLocalVoicePack, localVoicePreflight, startLocalVoiceCapture, type LocalVoiceSupport } from "@/lib/cadastros/voice-capture/local"
import { classifyVoiceDiagnostic, runNativeLocalProbe, type VoiceDiagnostic } from "@/lib/cadastros/voice-capture/diagnostic"
import type { VoiceBrowserSession } from "@/lib/cadastros/voice-capture/browser"
import type { VoiceCaptureEvent } from "@/lib/cadastros/voice-capture/types"

type Props = {
  storeId: string; editing: ClienteDTO | null; onClose: () => void; onSaved: () => void | Promise<void>
  /** Etiquetas já usadas nos clientes da loja, para escolher em vez de digitar. */
  etiquetas?: readonly string[]
  /** Leva ao cadastro que já usa o telefone digitado. */
  onOpenCliente?: (cliente: ClienteDTO) => void
}
type VoiceSupport = LocalVoiceSupport | { status: "checking" } | { status: "disabled" }
type CampoFicha = ClientTextField | "numero" | "bairro" | "cep"
type TelefoneConferido = { digitos: string; estado: "conferindo" | "novo" | "falhou" } | { digitos: string; estado: "repetido"; cliente: ClienteDTO }
/** Origem dos campos que a busca de CEP preencheu; os outros dizem de onde vieram embaixo do campo. */
const PELO_CEP = "Preenchido pelo CEP"
const CAMPOS_CEP = ["endereco", "bairro", "cidade", "uf"] as const
const button = cn(botao.contorno, "h-11 shrink-0 px-4")
// 44 px touch target for the controls that live inside the description field.
const fieldButton = cn(botao.contorno, "h-11 w-11 shrink-0 rounded-full")
const atalho = "h-[60px] shrink-0 rounded-xl px-[18px]"
const seconds = (ms: number) => `0:${String(Math.min(59, Math.floor(ms / 1000))).padStart(2, "0")}`
const supportQuery = { lang: CLIENT_VOICE_POLICY.lang, timeoutMs: CLIENT_VOICE_POLICY.availabilityTimeoutMs }
const ms = (value: number | undefined) => value === undefined ? "—" : `${value} ms`
const END_LABEL = { "engine-end": "encerrado pelo navegador", "grace-timeout": "sem resposta do motor", cancelled: "cancelado", "start-failed": "falha ao iniciar" } as const
/** Etapas, contagens e tempos apenas — nenhum texto ou áudio. */
function diagnosticDetails(d: VoiceDiagnostic) {
  return `qualidade ${d.quality} · microfone ${ms(d.steps.audiostart)} · som ${ms(d.steps.soundstart)} · fala ${ms(d.steps.speechstart)} · `
    + `resultados ${d.counts.results} (provisórios ${d.counts.interim}, finais ${d.counts.final}) · erro ${d.error ?? "nenhum"} · `
    + `${d.endReason ? END_LABEL[d.endReason] : "em andamento"} em ${d.durationMs} ms`
}

export function ClienteEditorDialog({ open, ...props }: Props & { open: boolean }) {
  return open ? <ClienteEditor key={`${props.storeId}:${props.editing?.id ?? "new"}`} {...props} /> : null
}

/** This is the real HUB editor. Captures and suggestions live only in this mount. */
export function ClienteEditor({ storeId, editing, etiquetas, onClose, onSaved, onOpenCliente }: Props) {
  const id = useId()
  const celular = useCelular()
  const [values, setValues] = useState<ClientEditorValues>(() => {
    // Endereço em partes quando o cadastro as tem; senão a linha única antiga fica em Rua.
    const { rua, ...partes } = editing?.enderecoPartes ?? { rua: semTraco(editing?.endereco) }
    return {
      nome: semTraco(editing?.nome), telefone: semTraco(editing?.telefone), documento: semTraco(editing?.documento),
      email: semTraco(editing?.email), cidade: semTraco(editing?.cidade), endereco: rua, uf: semTraco(editing?.uf), ...partes,
      tipo: editing?.tipo ?? "PF", tags: editing?.tags?.join(", ") ?? "", observacoes: semTraco(editing?.observacoes), active: editing?.status !== "Inativo",
    }
  })
  /** No celular o cadastro novo começa só pelo telefone e pelos atalhos. */
  const [passo, setPasso] = useState<"inicio" | "dados">(editing ? "dados" : "inicio")
  const [painel, setPainel] = useState<"texto" | "contato" | "qr" | null>(null)
  const [conferido, setConferido] = useState<TelefoneConferido | null>(null)
  /** `salvos` = o que está gravado. Sem eles a ficha salva sem mexer nesses campos. */
  const [extras, setExtras] = useState<ClienteExtras | null>(editing ? null : EXTRAS_VAZIOS)
  const [salvos, setSalvos] = useState<ClienteExtras>(EXTRAS_VAZIOS)
  const [opcoes, setOpcoes] = useState<OpcoesFichaCliente>({ tecnicos: [], carteiras: [] })
  const [falhaExtras, setFalhaExtras] = useState(false)
  const [pedidoExtras, setPedidoExtras] = useState(0)
  const [errosExtras, setErrosExtras] = useState<Partial<Record<CampoExtra, string>>>({})
  const [buscandoCep, setBuscandoCep] = useState(false)
  const [avisoCep, setAvisoCep] = useState("")
  const cepSerial = useRef(0)
  const janelaRef = useRef<HTMLDivElement | null>(null)
  useFocoPreso(janelaRef)
  const [text, setText] = useState("")
  const [suggestion, setSuggestion] = useState<ClientTextSuggestion | null>(null)
  const [revised, setRevised] = useState<Set<ClientTextField>>(new Set())
  const [origins, setOrigins] = useState<Partial<Record<CampoFicha, string>>>({})
  const [interpreting, setInterpreting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [tipoEdited, setTipoEdited] = useState(false)
  const [message, setMessage] = useState("")
  const [errors, setErrors] = useState<Partial<Record<keyof ClientEditorValues, string>>>({})
  const request = useRef(0)
  const mounted = useRef(false)
  const submitting = useRef(false)
  // Voice: local-only engine, temporary transcript in this mount only.
  const [voice, setVoice] = useState<ClientVoiceSnapshot>(CLIENT_VOICE_INITIAL)
  const [diag, setDiag] = useState<VoiceDiagnostic | null>(null)
  const [probe, setProbe] = useState<{ running: boolean; result: VoiceDiagnostic | null }>({ running: false, result: null })
  const probeHandle = useRef<{ cancel: () => void } | null>(null)
  const probeSerial = useRef(0)
  const [support, setSupport] = useState<VoiceSupport>(() => CLIENT_VOICE_POLICY.enabled ? { status: "checking" } : { status: "disabled" })
  const [installing, setInstalling] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [autoStopped, setAutoStopped] = useState(false)
  const [source, setSource] = useState<ClientCaptureSource>("text")
  const voiceSession = useRef<VoiceBrowserSession | null>(null)
  /** Session that reported an error and waits for the engine's end (grace timeout): still holds the microphone. */
  const voiceDraining = useRef<VoiceBrowserSession | null>(null)
  const voiceSerial = useRef(0)
  const supportSerial = useRef(0)
  const voiceStartedAt = useRef(0)
  const textBeforeVoice = useRef("")
  const voiceActive = voice.status === "listening" || voice.status === "transcribing"
  // While listening the field shows only text the browser confirmed; provisional text
  // is shown apart, labelled as such, and never merged without an explicit click.
  const displayedText = voiceActive
    ? juntarTranscricaoCliente(textBeforeVoice.current, voice.sessionTranscript, CLIENT_TEXT_LIMIT)
    : text
  const diagCode = diag?.endReason ? classifyVoiceDiagnostic(diag) : null
  const voiceMessage = support.status === "available" ? voice.message
    : support.status === "unavailable" ? CLIENT_VOICE_SUPPORT_MESSAGES[support.reason] : CLIENT_VOICE_SUPPORT_MESSAGES[support.status]
  const extractedLabel = source === "voice" ? "Extraído da transcrição por voz" : "Extraído do texto"
  useEffect(() => {
    const lifecycle = mounted, pending = request, session = voiceSession, draining = voiceDraining, sessions = voiceSerial, supports = supportSerial
    const probing = probeHandle, probes = probeSerial, ceps = cepSerial
    lifecycle.current = true
    return () => {
      lifecycle.current = false; pending.current++
      // Close, store switch, cancel and navigation unmount the editor: stop the engine silently.
      sessions.current++; supports.current++; probes.current++; ceps.current++
      session.current?.dispose(); session.current = null
      draining.current?.dispose(); draining.current = null
      probing.current?.cancel(); probing.current = null
    }
  }, [])
  useEffect(() => {
    if (editing || !CLIENT_VOICE_POLICY.enabled) return
    const serial = ++supportSerial.current
    const refused = localVoicePreflight(window)
    if (refused) { setSupport(refused); return }
    void checkLocalVoiceSupport(window, supportQuery).then((next) => {
      if (!mounted.current || serial !== supportSerial.current) return
      setSupport(next)
      setVoice((v) => reduceClientVoiceCapture(v, { type: "capability", available: next.status === "available" }))
    })
  }, [editing])
  useEffect(() => {
    // Hidden tab or leaving the page never keeps the microphone open.
    const session = voiceSession, draining = voiceDraining, probing = probeHandle
    const onHide = (event: Event) => {
      if (event.type === "visibilitychange" && document.visibilityState !== "hidden") return
      const active = session.current
      session.current = null
      active?.cancel()
      draining.current?.dispose(); draining.current = null
      probing.current?.cancel()
    }
    document.addEventListener("visibilitychange", onHide)
    window.addEventListener("pagehide", onHide)
    return () => { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", onHide) }
  }, [])
  useEffect(() => {
    if (voice.status !== "listening") return
    const timer = setInterval(() => setElapsedMs(Date.now() - voiceStartedAt.current), 250)
    return () => clearInterval(timer)
  }, [voice.status])
  useEffect(() => {
    // The transcript becomes editable text once; the temporary copy is dropped.
    if (voice.status !== "completed" || !voice.sessionTranscript) return
    setText(juntarTranscricaoCliente(textBeforeVoice.current, formatarTranscricaoCliente(voice.sessionTranscript), CLIENT_TEXT_LIMIT))
    setSource("voice")
    setVoice((v) => ({ ...v, sessionTranscript: "", interim: "" }))
  }, [voice.status, voice.sessionTranscript])

  useEffect(() => { if (!editing && !celular) document.getElementById(`${id}-telefone`)?.focus() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const clienteId = editing?.id ?? null
  const etiquetasIniciais = useRef(values.tags)
  useEffect(() => {
    let atual = true
    setFalhaExtras(false)
    lerExtrasCliente(storeId, clienteId).then((r) => {
      if (!atual) return
      if (!r.ok) { setFalhaExtras(true); return }
      setOpcoes(r.opcoes)
      if (clienteId === null) return
      setExtras(r.extras)
      setSalvos(r.extras)
      // VIP e inadimplente marcados na tela antiga entram como etiqueta, se ninguém mexeu nelas ainda.
      setValues((v) => v.tags === etiquetasIniciais.current ? { ...v, tags: r.tags.join(", ") } : v)
    }, () => { if (atual) setFalhaExtras(true) })
    return () => { atual = false }
  }, [storeId, clienteId, pedidoExtras])

  // Telefone completo e diferente do gravado: pergunta à loja se alguém já o usa.
  const sinal = toPhoneSignal(values.telefone)
  const telefoneNovo = sinal.present && sinal.digits !== normalizeClientPhoneDigits(editing?.telefone) ? sinal.digits : ""
  useEffect(() => {
    if (!telefoneNovo) { setConferido(null); return }
    let atual = true
    setConferido({ digitos: telefoneNovo, estado: "conferindo" })
    const espera = setTimeout(() => {
      conferirTelefoneCliente(storeId, telefoneNovo, editing?.id).then(
        (r) => {
          if (!atual) return
          setConferido(!r.ok ? { digitos: telefoneNovo, estado: "falhou" }
            : r.cliente ? { digitos: telefoneNovo, estado: "repetido", cliente: r.cliente } : { digitos: telefoneNovo, estado: "novo" })
        },
        () => { if (atual) setConferido({ digitos: telefoneNovo, estado: "falhou" }) },
      )
    }, 350)
    return () => { atual = false; clearTimeout(espera) }
  }, [telefoneNovo, storeId, editing?.id])
  const conferencia = conferido?.digitos === telefoneNovo ? conferido : null
  const repetido = conferencia?.estado === "repetido" ? conferencia.cliente : null

  /** O CEP preenche campo vazio, ou que outra busca tinha preenchido. O que a pessoa escreveu fica. */
  async function buscarCep() {
    if (!cepCompleto(values.cep)) { setErrors((e) => ({ ...e, cep: "O CEP tem 8 números." })); document.getElementById(`${id}-cep`)?.focus(); return }
    const serial = ++cepSerial.current
    setBuscandoCep(true)
    setAvisoCep("")
    try {
      const r = await buscarEnderecoPorCep(storeId, values.cep!)
      if (serial !== cepSerial.current) return
      if (!r.ok) { setAvisoCep(r.message); return }
      const achado = { endereco: r.endereco.rua, bairro: r.endereco.bairro, cidade: r.endereco.cidade, uf: r.endereco.uf }
      const campos = CAMPOS_CEP.filter((f) => achado[f] && (!(values[f] ?? "").trim() || origins[f] === PELO_CEP))
      setValues((v) => ({ ...v, cep: r.endereco.cep, ...Object.fromEntries(campos.map((f) => [f, achado[f]])) }))
      setOrigins((o) => ({ ...o, ...Object.fromEntries(campos.map((f) => [f, PELO_CEP])) }))
      setErrors((e) => ({ ...e, ...Object.fromEntries(campos.map((f) => [f, undefined])) }))
      setConfirmed(false)
      setAvisoCep(campos.length ? "Preenchido pelo CEP. Confira os azuis." : "Achei o CEP. O que você já escreveu foi mantido.")
      document.getElementById(`${id}-${achado.endereco ? "numero" : "endereco"}`)?.focus()
    } catch { if (serial === cepSerial.current) setAvisoCep("A busca de CEP não respondeu. Preencha o endereço à mão ou tente de novo.") }
    finally { if (serial === cepSerial.current) setBuscandoCep(false) }
  }

  function refreshSupport() {
    if (editing || !CLIENT_VOICE_POLICY.enabled) return
    const serial = ++supportSerial.current
    setSupport({ status: "checking" })
    void checkLocalVoiceSupport(window, supportQuery).then((next) => {
      if (!mounted.current || serial !== supportSerial.current) return
      setSupport(next)
      setVoice((v) => reduceClientVoiceCapture(v, { type: "capability", available: next.status === "available" }))
    })
  }
  function cancelVoice() {
    const active = voiceSession.current
    voiceSession.current = null
    active?.cancel()
    releaseDrainingVoice()
  }
  /** Aborts an errored session still waiting for the engine's end, so it never outlives the next action. */
  function releaseDrainingVoice() {
    const draining = voiceDraining.current
    voiceDraining.current = null
    draining?.dispose()
  }
  function startVoice() {
    if (support.status !== "available" || voiceSession.current || voiceActive || probe.running || interpreting || saving) return
    releaseDrainingVoice()
    const serial = ++voiceSerial.current
    request.current++
    setInterpreting(false)
    setSuggestion(null)
    setRevised(new Set())
    setMessage("")
    setAutoStopped(false)
    setElapsedMs(0)
    setDiag(null)
    setPainel("texto")
    textBeforeVoice.current = text
    voiceStartedAt.current = Date.now()
    const current = () => mounted.current && serial === voiceSerial.current
    const emit = (event: VoiceCaptureEvent) => {
      if (!current()) return
      setVoice((v) => reduceClientVoiceCapture(v, event))
      // The session is released by its own terminal event, never by a status effect: a pending
      // effect from the render before the click would otherwise drop the session just started.
      // An error is not the engine's end: the session keeps draining (and is aborted by the next action).
      if (event.type === "error" && voiceSession.current) voiceDraining.current = voiceSession.current
      if (event.type === "end" || event.type === "cancel") voiceDraining.current = null
      if (event.type === "end" || event.type === "cancel" || event.type === "error") voiceSession.current = null
      // A missing local pack surfaces as one of these errors: re-check, never go remote.
      if (event.type === "error" && (event.code === "language-not-supported" || event.code === "service-not-allowed")) refreshSupport()
    }
    emit({ type: "start" })
    const session = startLocalVoiceCapture({
      win: window, emit, lang: CLIENT_VOICE_POLICY.lang, quality: support.quality,
      maxDurationMs: CLIENT_VOICE_POLICY.maxDurationMs, maxChars: CLIENT_VOICE_POLICY.maxChars, endGraceMs: CLIENT_VOICE_POLICY.endGraceMs,
      onAutoStop: () => { if (current()) setAutoStopped(true) },
      onDiagnostic: (snapshot) => { if (current()) setDiag(snapshot) },
    })
    if (!session.ok) {
      if (session.reason === "unavailable") {
        // The engine refused processLocally: never retry without it.
        emit({ type: "capability", available: false })
        setSupport({ status: "unavailable", reason: "no-local-api" })
      } else emit({ type: "error", code: "start-failed" })
      voiceSerial.current++
      return
    }
    voiceSession.current = session
  }
  function installVoice() {
    if (support.status !== "downloadable" || installing) return
    setInstalling(true)
    // Called synchronously inside the click: browsers require user activation.
    void installLocalVoicePack(window, CLIENT_VOICE_POLICY.lang, support.quality).then((ok) => {
      if (!mounted.current) return
      setInstalling(false)
      if (!ok) setMessage("O navegador não instalou o pacote local pt-BR. Continue por texto.")
      refreshSupport()
    })
  }
  /** Explicit, reviewable recovery: provisional text only enters the editable description. */
  function applyProvisional() {
    if (voiceActive || !voice.provisional) return
    request.current++
    setSuggestion(null)
    setText((current) => juntarTranscricaoCliente(current, formatarTranscricaoCliente(voice.provisional), CLIENT_TEXT_LIMIT))
    setSource("voice")
    setVoice((v) => ({ ...v, provisional: "", message: "Trecho provisório levado ao campo. Revise antes de interpretar." }))
  }
  function dropProvisional() {
    setVoice((v) => ({ ...v, provisional: "" }))
  }
  /** Minimal native call in the same browser, independent of the editor adapter. */
  function runBrowserProbe() {
    if (support.status !== "available" || probe.running || voiceActive || voiceSession.current || saving) return
    releaseDrainingVoice()
    const serial = ++probeSerial.current
    const handle = runNativeLocalProbe({
      win: window, lang: CLIENT_VOICE_POLICY.lang, quality: support.quality,
      listenMs: CLIENT_VOICE_POLICY.probeListenMs, endGraceMs: CLIENT_VOICE_POLICY.endGraceMs,
    })
    if (!handle) { setMessage("O teste mínimo não está disponível neste navegador."); return }
    probeHandle.current = handle
    setProbe({ running: true, result: null })
    void handle.done.then((result) => {
      if (!mounted.current || serial !== probeSerial.current) return
      probeHandle.current = null
      setProbe({ running: false, result })
    })
  }

  function discard() {
    request.current++
    cancelVoice()
    setVoice((v) => reduceClientVoiceCapture(v, { type: "reset" }))
    setInterpreting(false)
    setSuggestion(null)
    setText("")
    setSource("text")
    setAutoStopped(false)
    setDiag(null)
    setRevised(new Set())
    setMessage("")
  }
  function change<K extends keyof ClientEditorValues>(field: K, value: ClientEditorValues[K]) {
    if (field === "tipo") setTipoEdited(true)
    setValues((v) => ({ ...v, [field]: value }))
    setConfirmed(false)
    setErrors((e) => ({ ...e, [field]: undefined }))
    // Mexeu no campo: deixa de ser azul, o texto passa a ser da pessoa.
    setOrigins((o) => ({ ...o, [field]: undefined }))
    if (field === "cep") { cepSerial.current++; setBuscandoCep(false); setAvisoCep("") }
  }
  async function interpret() {
    const serial = ++request.current
    setInterpreting(true)
    setSuggestion(null)
    setMessage("")
    setRevised(new Set())
    try {
      const response = await interpretarClienteTextoLivre(storeId, text, source)
      if (!mounted.current || serial !== request.current) return
      if (response.ok) setSuggestion(response.sugestao)
      else setMessage(response.message)
    } catch { if (mounted.current && serial === request.current) setMessage("Não foi possível interpretar. Verifique o acesso à loja e tente novamente.") }
    finally { if (mounted.current && serial === request.current) setInterpreting(false) }
  }
  function apply() {
    if (!suggestion) return
    const next = aplicarSugestaoCliente(suggestion, values, { preservarTipo: tipoEdited })
    const nextOrigins = { ...origins }
    for (const field of CLIENT_TEXT_FIELDS) if (next[field] !== values[field]) nextOrigins[field] = revised.has(field) ? "Revisado pelo operador" : extractedLabel
    setValues(next)
    setOrigins(nextOrigins)
    setConfirmed(false)
    discard()
    setPainel(null)
    setPasso("dados")
    setMessage("Sugestões aplicadas aos campos vazios. Revise e confirme os dados abaixo.")
  }
  /** Contato importado (vCard): só preenche o formulário; a revisão e o salvar seguem os mesmos. */
  function applyContact(patch: Partial<VcardDraft>, mode: "empty" | "replace") {
    const fields = (Object.keys(patch) as (keyof VcardDraft)[]).filter((f) => patch[f] && (mode === "replace" || !values[f].trim()))
    if (!fields.length) return
    setValues((v) => ({ ...v, ...Object.fromEntries(fields.map((f) => [f, patch[f]])) }))
    setOrigins((o) => ({ ...o, ...Object.fromEntries(fields.map((f) => [f, "Importado do contato"])) }))
    setErrors((e) => ({ ...e, ...Object.fromEntries(fields.map((f) => [f, undefined])) }))
    setConfirmed(false)
    setMessage(mode === "empty" ? "Dados do contato aplicados aos campos vazios. Revise e confirme os dados abaixo." : "Campo substituído pelo valor do contato. Revise e confirme os dados abaixo.")
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || interpreting || voiceActive || !confirmed) return
    const nextErrors = validateClientEditor(values, editing ? {
      tipo: editing.tipo, documento: semTraco(editing.documento), telefone: semTraco(editing.telefone), email: semTraco(editing.email),
    } : undefined)
    const nextErrosExtras = extras ? validarExtras(extras, salvos) : {}
    setErrors(nextErrors)
    setErrosExtras(nextErrosExtras)
    const comErro = Object.keys(nextErrors)[0] ?? Object.keys(nextErrosExtras)[0]
    if (comErro) {
      setMessage("Corrija os campos indicados antes de salvar.")
      const campoComErro = document.getElementById(`${id}-${comErro}`)
      campoComErro?.closest("details")?.setAttribute("open", "")
      campoComErro?.focus()
      return
    }
    submitting.current = true
    request.current++
    setSaving(true)
    setMessage("")
    try {
      const result = await salvarClienteRevisado(storeId, editing?.id ?? null, values, confirmed, extras ?? undefined)
      if (!mounted.current) return
      if (!result.ok) {
        setMessage(result.message)
        if ("errors" in result && result.errors) setErrors(result.errors)
        if ("errosExtras" in result && result.errosExtras) setErrosExtras(result.errosExtras)
        setConfirmed(false)
        return
      }
      discard()
      await onSaved()
    // Sem resposta não há prova do resultado: informar a incerteza, preservar o formulário e não repetir sozinho.
    } catch { if (mounted.current) { setConfirmed(false); setMessage("Não foi possível confirmar o salvamento: o cadastro pode ter sido gravado. Confira a lista de clientes antes de salvar de novo.") } }
    finally { submitting.current = false; if (mounted.current) setSaving(false) }
  }

  const ocupado = saving || interpreting || voiceActive
  const fecharPainel = () => { if (voiceActive) cancelVoice(); setPainel(null) }
  const alternarPainel = (qual: "texto" | "contato") => painel === qual ? fecharPainel() : setPainel(qual)

  const campo = (field: CampoFicha, rotulo: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => {
    const dica = errors[field] ?? (origins[field] === PELO_CEP ? undefined : origins[field])
    return <Campo rotulo={rotulo} htmlFor={`${id}-${field}`}>
      <Entrada id={`${id}-${field}`} value={values[field] ?? ""} azul={!!origins[field]} erro={!!errors[field]} disabled={saving} aria-describedby={dica ? `${id}-${field}-help` : undefined}
        onChange={(e) => change(field, e.target.value)} {...extra} />
      {dica && <p id={`${id}-${field}-help`} className={cn("mt-1.5 text-[13px] leading-[18px]", errors[field] ? "text-destructive" : "text-muted-foreground")}>{dica}</p>}
    </Campo>
  }
  const documento = values.tipo === "PJ" ? "CNPJ" : "CPF"
  const etiquetasAtuais = values.tags.split(",")
  const marcas = { vip: temEtiqueta(etiquetasAtuais, ETIQUETA_VIP), inadimplente: temEtiqueta(etiquetasAtuais, ETIQUETA_INADIMPLENTE) }
  const estadoExtras: EstadoExtras | null = extras && {
    extras, erros: errosExtras, desabilitado: saving, id,
    mudar: (f, v) => { setExtras((x) => x && { ...x, [f]: v }); setErrosExtras((e) => ({ ...e, [f]: undefined })); setConfirmed(false) },
  }
  // Enter salvaria a ficha: nestes dois campos ele faz o que a pessoa espera.
  const noEnter = (acao: () => void) => (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); acao() } }
  const formatarTelefone = () => {
    if (values.telefone.trim() !== semTraco(editing?.telefone).trim() && validClientPhone(values.telefone))
      setValues((v) => ({ ...v, telefone: formatPhoneBrDisplay(normalizeClientPhoneDigits(v.telefone)) }))
  }
  const ajudaTelefone = errors.telefone ?? origins.telefone

  const campoTelefone = <CampoGrande id={`${id}-telefone`} celular={celular} rotulo="Telefone ou WhatsApp" icone={<Phone strokeWidth={1.8} />} value={values.telefone} azul={!!origins.telefone}
    type="tel" inputMode="tel" enterKeyHint={celular ? "next" : undefined} placeholder={celular ? "(00) 00000-0000" : "Digite o telefone"} disabled={saving} ocupado={conferencia?.estado === "conferindo"}
    selo={conferencia?.estado === "novo" ? "Telefone novo" : undefined} aria-invalid={!!errors.telefone || undefined} aria-describedby={ajudaTelefone ? `${id}-telefone-help` : undefined}
    onChange={(e) => change("telefone", e.target.value)} onBlur={formatarTelefone} onKeyDown={noEnter(() => { if (celular && !repetido) setPasso("dados") })} />
  const erroTelefone = ajudaTelefone && <p id={`${id}-telefone-help`} className={cn("mt-2 text-[13px]", !celular && "pl-[18px]", errors.telefone ? "text-destructive" : "text-muted-foreground")}>{ajudaTelefone}</p>
  const avisoRepetido = repetido && <AvisoExistente celular={celular} titulo={celular ? "Este telefone já tem cadastro" : `Este telefone já é de ${repetido.nome}`}
    figura={<Avatar nome={repetido.nome} grande={celular} />}
    detalhe={<>{celular && <span className="block text-[17px] font-semibold leading-[23px]">{repetido.nome}</span>}{[semTraco(repetido.cidade), semTraco(repetido.ultimaCompra) ? `última compra em ${repetido.ultimaCompra}` : "nenhuma compra ainda"].filter(Boolean).join(", ")}</>}
    abrir="Abrir cadastro" onAbrir={() => { discard(); onOpenCliente?.(repetido) }}
    outro="Usar outro telefone" onOutro={() => { change("telefone", ""); document.getElementById(`${id}-telefone`)?.focus() }} />

  const avisoVoz = <p id={`${id}-voice-status`} aria-live="polite" className="text-[13px] leading-[18px] text-muted-foreground">{voiceMessage}{autoStopped && voice.status === "completed" ? " Limite do ditado atingido." : ""}</p>
  const botaoVoz = (() => {
    const grande = celular ? "h-[118px] flex-col items-start justify-between rounded-[18px] p-[18px] text-base" : atalho
    const icone = celular ? "h-6 w-6" : "h-5 w-5"
    if (support.status === "downloadable") return <button type="button" className={cn(botao.contorno, grande)} disabled={installing || saving} onClick={() => { setPainel("texto"); installVoice() }} aria-describedby={`${id}-voice-status`}>
      {installing ? <Loader2 aria-hidden="true" className={cn(icone, "animate-spin motion-reduce:animate-none")} /> : <Download aria-hidden="true" className={icone} />}{installing ? "Instalando voz local…" : "Instalar voz local pt-BR"}
    </button>
    if (support.status === "downloading") return <button type="button" className={cn(botao.contorno, grande)} disabled={saving} onClick={refreshSupport} aria-describedby={`${id}-voice-status`}><RefreshCw aria-hidden="true" className={icone} />Verificar voz local</button>
    if (support.status === "unavailable" || support.status === "disabled") return celular
      ? <button type="button" className={cn(botao.contorno, grande)} onClick={() => setPainel("texto")}><ClipboardList aria-hidden="true" className={icone} />Colar texto</button>
      : <button type="button" className={cn(botao.contorno, grande)} disabled aria-describedby={`${id}-voice-status`}><MicOff aria-hidden="true" className={icone} />Voz indisponível</button>
    return <button type="button" className={cn(botao.primario, grande)} disabled={support.status !== "available" || ocupado || probe.running} onClick={startVoice} data-voice-status={voice.status} aria-describedby={`${id}-voice-status`}>
      {support.status === "checking" ? <Loader2 aria-hidden="true" className={cn(icone, "animate-spin motion-reduce:animate-none")} /> : <Mic aria-hidden="true" className={icone} />}Falar o cliente
    </button>
  })()

  const painelTexto = <section aria-label="Cadastro assistido por texto ou voz" className="min-w-0 space-y-3">
    <label htmlFor={`${id}-text`} className="block text-sm font-medium">Descreva o novo cliente</label>
    {/* The dictation controls live inside the description field; they only feed this text. */}
    <div className="relative min-w-0" data-voice-field={voice.status}>
      <AreaTexto id={`${id}-text`} value={displayedText} maxLength={CLIENT_TEXT_LIMIT} rows={4} disabled={saving} readOnly={voiceActive}
        placeholder="Novo cliente…, telefone…, mora em…; Endereço:…; Cidade:…" aria-describedby={`${id}-capture-help ${id}-voice-status`}
        className={voiceActive ? (voice.provisional ? "pb-32" : "pb-24") : ""}
        onChange={(e) => {
          if (voiceActive) return
          request.current++; setInterpreting(false); setSuggestion(null); setText(e.target.value); setMessage("")
          if (!e.target.value.trim()) setSource("text")
        }} />
      {voiceActive && <div role="group" aria-label="Controles do ditado" className="absolute inset-x-2 bottom-2 min-w-0 space-y-1 rounded-[10px] border border-border bg-card/95 p-2">
        {voice.provisional && <div className="min-w-0 px-1" title="Texto provisório, ainda não confirmado pelo navegador">
          <p className="text-xs font-medium text-muted-foreground">Provisório · ainda não confirmado</p>
          <p className="min-w-0 truncate text-[13px] italic text-foreground">{voice.provisional}</p>
        </div>}
        <div className="flex min-w-0 items-center gap-2">
          <span aria-hidden="true" className="ml-1 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-destructive motion-reduce:animate-none" />
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-[13px] font-medium" aria-live="polite">{voice.status === "listening" ? clientVoiceStage(diag) : "Finalizando no dispositivo…"}</span>
            <span className="block text-xs tabular-nums text-muted-foreground" aria-hidden="true">{seconds(elapsedMs)}/{seconds(CLIENT_VOICE_POLICY.maxDurationMs)}</span>
          </span>
          <button type="button" className={fieldButton} aria-label="Parar ditado" title="Parar ditado" disabled={voice.status !== "listening"} onClick={() => voiceSession.current?.stop()}><Square aria-hidden="true" className="h-4 w-4" /></button>
          <button type="button" className={fieldButton} aria-label="Cancelar ditado" title="Cancelar ditado" onClick={cancelVoice}><X aria-hidden="true" className="h-4 w-4" /></button>
        </div>
      </div>}
    </div>
    {!voiceActive && voice.provisional && <div className="min-w-0 space-y-2 rounded-[10px] border border-border p-3 text-sm" role="group" aria-label="Trecho provisório">
      <p className="min-w-0 break-words"><span className="font-medium">Trecho provisório, não confirmado pelo navegador:</span> <span className="italic">{voice.provisional}</span></p>
      <div className="flex min-w-0 flex-wrap gap-2">
        <button type="button" className={button} disabled={saving} onClick={applyProvisional}>Usar trecho provisório</button>
        <button type="button" className={button} disabled={saving} onClick={dropProvisional}>Descartar trecho</button>
      </div>
    </div>}
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <button type="button" className={cn(botao.escuro, "h-11 px-4 max-sm:w-full")} disabled={!text.trim() || ocupado} onClick={() => void interpret()}>{interpreting ? "Interpretando…" : "Interpretar texto"}</button>
      {/* No celular o painel cobre os atalhos: falar de novo fica aqui. */}
      {celular && support.status === "available" && !voiceActive && <button type="button" className={cn(botao.contorno, "h-11 w-full px-4")} disabled={ocupado || probe.running} onClick={startVoice}><Mic aria-hidden="true" className="h-5 w-5" />Falar o cliente</button>}
      {(text || suggestion || interpreting) && !voiceActive && <button type="button" className={cn(botao.leve, "h-11 px-4 max-sm:w-full")} disabled={saving} onClick={discard}>Descartar sugestões</button>}
      <p id={`${id}-capture-help`} className="min-w-0 basis-60 grow text-[13px] leading-[18px] text-muted-foreground">O texto é separado em campos sem IA de fora. Você revisa antes de aplicar.</p>
    </div>
    {avisoVoz}
    {!voiceActive && diagCode && diagCode !== "FINAL_RECEIVED" && diagCode !== "CANCELLED" && <p className="text-[13px]">Diagnóstico do ditado: {CLIENT_VOICE_DIAGNOSTIC_TEXT[diagCode]}</p>}
    {suggestion && <div className="min-w-0 space-y-3 border-t border-border pt-4" role="group" aria-label="Revisar sugestões">
      <p className="text-sm font-semibold">Revise ou corrija cada sugestão</p>
      <p className="text-[13px] leading-[18px] text-muted-foreground">O que já está no formulário fica como está. Campo ambíguo só entra se você corrigir.</p>
      <div className="grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2">
        {CLIENT_TEXT_FIELDS.map((field) => {
          const proposed = suggestion.campos[field]
          return <Campo key={field} rotulo={`Sugestão: ${CLIENT_TEXT_LABELS[field]}`} htmlFor={`${id}-suggest-${field}`}>
            <Entrada id={`${id}-suggest-${field}`} value={proposed.valor ?? ""} azul={proposed.estado === "extraido" && !revised.has(field)} onKeyDown={noEnter(() => {})} onChange={(e) => {
              const value = e.target.value
              setSuggestion((s) => s ? { ...s, campos: { ...s.campos, [field]: { valor: value || null, estado: value ? "extraido" : "ausente" } } } : s)
              setRevised((r) => new Set(r).add(field))
            }} />
            <p className="mt-1.5 text-[13px] leading-[18px] text-muted-foreground">{revised.has(field) ? "Revisado pelo operador" : proposed.estado === "extraido" ? extractedLabel : proposed.estado === "ausente" ? "Ausente: revisão manual" : "Ambíguo: requer correção"}{proposed.aviso ? ` — ${proposed.aviso}` : ""}</p>
          </Campo>
        })}
      </div>
      <button type="button" className={cn(botao.escuro, "h-11 px-4 max-sm:w-full")} onClick={apply}>Aplicar aos campos vazios</button>
    </div>}
    {support.status === "available" && <details className="min-w-0 text-[13px] text-muted-foreground">
      <summary className="cursor-pointer select-none rounded-md py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70">Diagnóstico da voz</summary>
      <div className="mt-2 min-w-0 space-y-2">
        <p>Voz processada no próprio dispositivo (pt-BR), sem envio de áudio. O OmniGestão não grava áudio nem transcrição; cada ditado dura até {CLIENT_VOICE_POLICY.maxDurationMs / 1000} s.</p>
        <p>Mostra só etapas, contagens e tempos. Nenhum áudio ou texto é guardado, registrado ou enviado.</p>
        {diag?.endReason && <p className="break-words">Último ditado: {diagnosticDetails(diag)}</p>}
        <button type="button" className={button} disabled={probe.running || voiceActive || saving} onClick={runBrowserProbe}>
          {probe.running ? "Testando o navegador… fale uma frase curta" : `Testar o navegador (${CLIENT_VOICE_POLICY.probeListenMs / 1000} s)`}
        </button>
        {probe.result && <p className="break-words text-foreground">Teste mínimo do navegador: {CLIENT_VOICE_DIAGNOSTIC_TEXT[classifyVoiceDiagnostic(probe.result)]} ({diagnosticDetails(probe.result)})</p>}
      </div>
    </details>}
  </section>
  const painelAberto = painel === "texto" ? painelTexto : painel && <ClienteVcardImport key={painel} values={values} disabled={saving} abrirCamera={painel === "qr"} onApply={applyContact}
    onClose={(aplicado) => { setPainel(null); if (aplicado) setPasso("dados") }} />

  const itens: ItemConferencia[] = [
    !values.telefone.trim() ? { texto: "Telefone não informado", pronto: false }
      : !sinal.present ? { texto: "Telefone incompleto", pronto: false }
      : repetido ? { texto: "Telefone já cadastrado", pronto: false }
      : conferencia?.estado === "novo" ? { texto: "Telefone ainda não cadastrado", pronto: true }
      : !telefoneNovo ? { texto: "Telefone informado", pronto: true }
      : { texto: conferencia?.estado === "falhou" ? "Não deu para conferir o telefone" : "Conferindo o telefone", pronto: false },
    [values.endereco, values.cidade, values.uf].every((x) => x.trim()) ? { texto: "Endereço completo", pronto: true }
      : { texto: [values.endereco, values.bairro ?? "", values.cidade].some((x) => x.trim()) ? "Endereço incompleto" : "Endereço não informado", pronto: false },
    !values.documento.trim() ? { texto: `${documento} não informado`, pronto: false }
      : errors.documento || validateClientEditor(values).documento ? { texto: `Confira o ${documento}`, pronto: false } : { texto: `${documento} informado`, pronto: true },
  ]
  const lateral = <>
    <CartaoFicha>
      <div className="flex min-w-0 items-center gap-3.5">
        <Avatar nome={values.nome.trim() || "?"} empresa={values.tipo === "PJ"} ficha />
        <div className="min-w-0">
          <p className={cn("font-display break-words text-lg font-semibold leading-6", !values.nome.trim() && "text-muted-foreground")}>{values.nome.trim() || "Nome do cliente"}</p>
          {values.cidade.trim() && <p className="mt-0.5 break-words text-sm text-muted-foreground">{[values.cidade.trim(), values.uf.trim().toUpperCase()].filter(Boolean).join(", ")}</p>}
        </div>
      </div>
      {values.telefone.trim() && <p className="font-display mt-4 break-words text-lg font-medium leading-6 tabular-nums">{values.telefone}</p>}
    </CartaoFicha>
    <Conferencia itens={itens} />
  </>

  const dados = <FichaColunas lateral={lateral}>
    <div className={cn("grid min-w-0 gap-3.5", !celular && "grid-cols-[minmax(0,2fr)_minmax(0,1fr)]")}>
      {campo("nome", "Nome", { "aria-required": true })}
      {!celular && campo("documento", documento, { placeholder: "Opcional", inputMode: "numeric" })}
    </div>
    {celular && <>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        {campo("telefone", "Telefone", { type: "tel", inputMode: "tel", onBlur: formatarTelefone })}
        {campo("documento", documento, { placeholder: "Opcional", inputMode: "numeric" })}
      </div>
      {avisoRepetido}
    </>}
    <div className="grid min-w-0 gap-3.5 sm:grid-cols-2">
      <Escolhas rotulo="Tipo" valor={values.tipo} onMudar={(t) => change("tipo", t as "PF" | "PJ")} desabilitado={saving} opcoes={[{ value: "PF", label: "Pessoa" }, { value: "PJ", label: "Empresa" }]} />
      {campo("email", "E-mail", { type: "email", placeholder: "Opcional" })}
    </div>
    <div className="mt-2.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
      <TituloSecao>Endereço</TituloSecao>
      <p role="status" className="min-w-0 text-[13px] leading-[18px] text-muted-foreground">{avisoCep}</p>
    </div>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_100px] items-start gap-3 sm:grid-cols-[170px_auto_minmax(0,1fr)_110px] sm:gap-3.5">
      {campo("cep", "CEP", { placeholder: "00000-000", inputMode: "numeric", enterKeyHint: "search", onChange: (e) => change("cep", mascararCep(e.target.value)), onKeyDown: noEnter(() => void buscarCep()) })}
      <button type="button" onClick={() => void buscarCep()} disabled={buscandoCep || saving} className={cn(botao.contorno, "mt-6 h-[46px] px-4")}>
        {buscandoCep && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />}{buscandoCep ? "Buscando" : "Buscar"}
      </button>
      {campo("endereco", "Rua")}
      {campo("numero", "Número")}
    </div>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_100px] items-start gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px] sm:gap-3.5">
      <div className="min-w-0 max-sm:col-span-2">{campo("bairro", "Bairro")}</div>
      {campo("cidade", "Cidade")}
      {campo("uf", "UF", { maxLength: 2, autoCapitalize: "characters" })}
    </div>
    {estadoExtras && <ComplementoEndereco e={estadoExtras} />}
    <div className="min-w-0">
      {!estadoExtras ? <div role="status" className="flex min-h-[50px] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-2 text-sm text-muted-foreground">
        {falhaExtras ? <>
          <span className="min-w-0 flex-1 basis-60">Não deu para carregar complemento, RG, fiado e atendimento. Se salvar assim, eles ficam como estão.</span>
          <button type="button" className={button} onClick={() => setPedidoExtras((n) => n + 1)}>Tentar de novo</button>
        </> : "Carregando os outros dados do cliente"}
      </div> : <LinhasExtras e={estadoExtras} empresa={values.tipo === "PJ"} opcoes={opcoes} {...marcas}
        onMarcar={(marca, ligado) => { if (marcas[marca] !== ligado) change("tags", alternarTag(values.tags, marca === "vip" ? ETIQUETA_VIP : ETIQUETA_INADIMPLENTE)) }} />}
      <Linha titulo="Etiquetas" resumo={values.tags.trim() || "Nenhuma"}>
        <Entrada id={`${id}-tags`} aria-label="Etiquetas" value={values.tags} maxLength={500} erro={!!errors.tags} disabled={saving} placeholder="VIP, Atacado" onChange={(e) => change("tags", e.target.value)} />
        <p className="mt-1.5 text-[13px] text-muted-foreground">Separe por vírgula.</p>
        {!saving && <SugestoesNomes varios nome="Etiquetas já usadas" opcoes={etiquetas ?? []} valor={values.tags} onChange={(v) => change("tags", v)} />}
      </Linha>
      <Linha titulo="Observações" resumo={values.observacoes.trim() || "Nenhuma"}>
        <AreaTexto id={`${id}-observacoes`} aria-label="Observações" value={values.observacoes} maxLength={1000} rows={3} disabled={saving} onChange={(e) => change("observacoes", e.target.value)} />
      </Linha>
      <Linha titulo="Situação" resumo={values.active ? "Ativo" : "Inativo"}>
        <Escolhas rotulo="Situação do cliente" valor={values.active ? "Ativo" : "Inativo"} onMudar={(s) => change("active", s === "Ativo")} desabilitado={saving} opcoes={[{ value: "Ativo", label: "Ativo" }, { value: "Inativo", label: "Inativo" }]} />
      </Linha>
      <Linha titulo="Privacidade" resumo="Este cadastro não registra consentimento">
        <p className="text-sm text-muted-foreground">Colete só os dados necessários ao atendimento. Pedidos de acesso, correção ou exclusão dependem de confirmar a identidade da pessoa, de autorização e do prazo de guarda dos dados.</p>
      </Linha>
    </div>
  </FichaColunas>

  const faixa = <FaixaCaptura rotulo="Telefone e atalhos" celular={false}>
    <div className="flex min-w-0 flex-wrap gap-2">
      {campoTelefone}
      {!editing && <div className="flex min-w-0 flex-wrap gap-2 max-lg:basis-full">
        <button type="button" className={cn(botao.contorno, atalho)} disabled={saving || voiceActive} aria-expanded={painel === "texto"} onClick={() => alternarPainel("texto")}><ClipboardList aria-hidden="true" className="h-5 w-5" />Colar texto</button>
        <button type="button" className={cn(botao.contorno, atalho)} disabled={saving || voiceActive} aria-expanded={painel === "contato"} onClick={() => alternarPainel("contato")}><ContactRound aria-hidden="true" className="h-5 w-5" />Importar contato</button>
        {botaoVoz}
      </div>}
    </div>
    {erroTelefone}
    {avisoRepetido || <div className="min-w-0 space-y-1 px-[18px] pb-2 pt-3">
      <p className="text-[13px] leading-[18px] text-muted-foreground">O telefone mostra na hora se a pessoa já é cliente.{support.status === "available" && !editing && " A fala fica só neste aparelho."}</p>
      {!editing && painel !== "texto" && support.status !== "available" && avisoVoz}
    </div>}
    {painelAberto && <div className="mt-2 min-w-0 rounded-xl border border-border bg-card p-4 text-card-foreground">{painelAberto}</div>}
  </FaixaCaptura>

  const inicio = <div className="flex min-w-0 flex-col gap-[18px]">
    {painelAberto ? <>
      <button type="button" onClick={fecharPainel} className={cn(botao.leve, "-ml-3 h-11 self-start px-3")}>Voltar</button>
      {painelAberto}
    </> : <>
      <div className="min-w-0">{campoTelefone}{erroTelefone}</div>
      {avisoRepetido || <>
        <button type="button" onClick={() => setPainel("qr")} className={cn(botao.escuro, "font-display flex-col gap-4 rounded-[22px] px-6 py-8 text-xl")}><QrCode aria-hidden="true" className="h-24 w-24" strokeWidth={1.3} />Ler QR Code do contato</button>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          {botaoVoz}
          <button type="button" className={cn(botao.leve, "h-[118px] flex-col items-start justify-between rounded-[18px] bg-foreground/[0.05] p-[18px] text-base")} onClick={() => setPainel("contato")}><ContactRound aria-hidden="true" className="h-6 w-6" />Importar contato</button>
        </div>
        {support.status === "downloadable" && avisoVoz}
        <button type="button" onClick={() => setPasso("dados")} className={cn(botao.leve, "h-11 self-center px-3 text-[15px] underline underline-offset-4")}>Preencher sem telefone</button>
      </>}
    </>}
  </div>

  const noInicio = celular && passo === "inicio"
  const continuar = noInicio && !painelAberto && !repetido
  const rodape: ReactNode = (message || !noInicio || continuar) && <>
    {message && <p role="status" aria-live="polite" className={cn("min-w-0 text-sm font-medium", (continuar || !noInicio) && "mb-3")}>{message}</p>}
    {continuar && <button type="button" onClick={() => setPasso("dados")} className={cn(botao.escuro, "h-[52px] w-full rounded-xl text-base")}>Continuar</button>}
    {!noInicio && <RodapeFicha celular={celular} salvar="Salvar cliente" salvando={saving} bloqueado={ocupado || !confirmed} onCancelar={() => { discard(); onClose() }}
      aviso={<label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-foreground">
        <input type="checkbox" checked={confirmed} disabled={saving || interpreting} onChange={(e) => setConfirmed(e.target.checked)} className="h-[18px] w-[18px] shrink-0 accent-foreground" />Revisei os dados
      </label>} />}
  </>
  return <form onSubmit={save} noValidate autoComplete="off" className="contents">
    <FichaJanela titulo={editing ? "Editar cliente" : "Novo cliente"} janelaRef={janelaRef} onClose={() => { if (!saving) { discard(); onClose() } }} rodape={rodape}>
      {noInicio ? inicio : <>
        {!celular && <div className="mb-[26px] min-w-0">{faixa}</div>}
        {dados}
      </>}
    </FichaJanela>
  </form>
}
