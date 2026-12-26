"use client"

import React, { useEffect, useId, useRef, useState } from "react"
import { Camera } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ClientEditorValues } from "@/lib/cadastros/natural-text/cliente"
import { CLIENT_TEXT_LABELS } from "@/lib/cadastros/natural-text/cliente-types"
import { VCARD_ERROR_MESSAGES, VCARD_LIMITS, parseVcardBytes, parseVcardText, type VcardContact } from "@/lib/cadastros/vcard/parser"
import { QR_ERROR_MESSAGES, QR_LIMITS, qrPayloadToVcard, type QrReadResult } from "@/lib/cadastros/vcard/qr"
import { decodeQrImage, startQrCamera, type QrCameraHandle } from "@/lib/cadastros/vcard/qr-browser"
import {
  aplicaveisAosVazios, avisoTelefone, divergencias, previewContato, problemasRascunho, rascunhoInicial, rotulosContatos,
  type VcardClientField, type VcardClientPreview, type VcardDraft, type VcardOption,
} from "@/lib/cadastros/vcard/cliente"
import { AreaTexto, botao, Campo, Entrada, Seletor, TituloSecao } from "./produto-ficha/estrutura"

type Props = {
  values: ClientEditorValues
  disabled?: boolean
  /** "empty" preenche só campos vazios; "replace" é a decisão explícita do operador numa divergência. */
  onApply: (patch: Partial<VcardDraft>, mode: "empty" | "replace") => void
  /** `true` quando os dados do contato foram para o formulário. */
  onClose: (aplicado: boolean) => void
  /** O atalho "Ler QR Code" do celular já abre com a câmera. */
  abrirCamera?: boolean
}
type ChoiceField = "nome" | "telefone" | "email" | "endereco"
/** Leitura de QR em andamento: câmera abrindo, câmera lendo quadros ou imagem sendo lida. */
type QrStatus = "idle" | "starting" | "scanning" | "image"
const button = cn(botao.contorno, "min-h-11 px-4 py-2")
const arquivo = "block w-full min-w-0 text-sm text-muted-foreground file:mr-3 file:h-11 file:cursor-pointer file:rounded-[10px] file:border file:border-solid file:border-foreground/15 file:bg-card file:px-4 file:text-sm file:font-semibold file:text-foreground"
const apoio = "text-[13px] leading-[18px] text-muted-foreground"
const kib = (bytes: number) => `${Math.max(1, Math.ceil(bytes / 1024))} KiB`

function readFileBytes(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(new Error("read"))
    reader.readAsArrayBuffer(file)
  })
}

/**
 * Importação assistida de UM contato (.vcf, texto colado ou QR Code com vCard) para o
 * editor de Clientes. Arquivo, imagem e quadros da câmera são lidos e interpretados só
 * neste navegador: nada vai ao servidor, storage, URL ou log. A prévia vive nesta
 * montagem e é descartada ao cancelar, fechar, trocar de loja (o editor remonta),
 * trocar de arquivo ou aplicar. A câmera só abre por clique e desliga em toda saída.
 */
export function ClienteVcardImport({ values, disabled, onApply, onClose, abrirCamera = false }: Props) {
  const id = useId()
  const [pasted, setPasted] = useState("")
  const [loadedFrom, setLoadedFrom] = useState("")
  const [reading, setReading] = useState(false)
  const [error, setError] = useState("")
  const [contacts, setContacts] = useState<VcardContact[] | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [preview, setPreview] = useState<VcardClientPreview | null>(null)
  const [draft, setDraft] = useState<VcardDraft | null>(null)
  const [choice, setChoice] = useState<Partial<Record<ChoiceField, string>>>({})
  const [edited, setEdited] = useState<Set<VcardClientField>>(new Set())
  const [info, setInfo] = useState("")
  const [qr, setQr] = useState<QrStatus>("idle")
  const [qrRetry, setQrRetry] = useState(false)
  const serial = useRef(0)
  const mounted = useRef(false)
  const video = useRef<HTMLVideoElement>(null)
  const camera = useRef<QrCameraHandle | null>(null)
  useEffect(() => {
    const lifecycle = mounted, reads = serial, capture = camera
    lifecycle.current = true
    // Fechar o editor, trocar de loja ou sair da tela invalida leituras e desliga a câmera.
    return () => { lifecycle.current = false; reads.current++; capture.current?.stop(); capture.current = null }
  }, [])
  // A pessoa já tocou em "Ler QR Code": abre a câmera sem pedir outro toque.
  useEffect(() => { if (abrirCamera) startCamera() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Aba oculta ou saída da página nunca mantém a câmera ligada.
    const onHide = (event: Event) => {
      if (event.type === "visibilitychange" && document.visibilityState !== "hidden") return
      const active = camera.current
      if (!active) return
      camera.current = null
      serial.current++
      active.stop()
      setQr("idle"); setQrRetry(true); setError(QR_ERROR_MESSAGES.CAMERA_HIDDEN)
    }
    document.addEventListener("visibilitychange", onHide)
    window.addEventListener("pagehide", onHide)
    return () => { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", onHide) }
  }, [])
  const live = (current: number) => mounted.current && current === serial.current

  function clearLoaded() {
    serial.current++
    const active = camera.current
    camera.current = null
    active?.stop()
    setQr("idle"); setQrRetry(false)
    setReading(false); setError(""); setInfo(""); setLoadedFrom("")
    setContacts(null); setSelected(null); setPreview(null); setDraft(null); setChoice({}); setEdited(new Set())
  }
  function reset() { clearLoaded(); setPasted("") }
  function selectContact(list: VcardContact[], index: number) {
    // Trocar de contato descarta a prévia anterior inteira: nunca mistura duas pessoas.
    const next = previewContato(list[index])
    setSelected(index); setPreview(next); setDraft(rascunhoInicial(next)); setChoice({}); setEdited(new Set()); setInfo("")
  }
  function load(result: QrReadResult, from: string) {
    if (!result.ok) { setError(result.message); return }
    setContacts(result.contacts)
    setLoadedFrom(from)
    if (result.contacts.length === 1) selectContact(result.contacts, 0)
  }
  function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = "" // o campo não segura o arquivo depois da leitura
    reset()
    if (!file) return
    if (file.size > VCARD_LIMITS.maxBytes) { setError(VCARD_ERROR_MESSAGES.TOO_LARGE); return }
    const current = ++serial.current
    const from = `Arquivo ${file.name} (${kib(file.size)})`
    setReading(true)
    readFileBytes(file).then((bytes) => {
      if (!mounted.current || current !== serial.current) return
      setReading(false)
      load(parseVcardBytes(bytes), from)
    }, () => {
      if (!mounted.current || current !== serial.current) return
      setReading(false)
      setError("Não foi possível ler o arquivo. Selecione-o novamente.")
    })
  }
  /** Câmera só por clique; o primeiro QR reconhecido encerra a captura antes de chegar à prévia. */
  function startCamera() {
    const element = video.current
    if (!element || disabled) return
    clearLoaded()
    const current = serial.current
    setQr("starting")
    // Só a captura corrente fala com a prévia: tentativa antiga, troca de loja ou leitura repetida são ignoradas.
    const ours = () => live(current) && camera.current === handle
    const handle: QrCameraHandle = startQrCamera({
      win: window, video: element,
      onActive: () => { if (ours()) setQr("scanning") },
      onPayload: (payload) => {
        if (!ours()) return
        camera.current = null
        setQr("idle")
        const result = qrPayloadToVcard(payload)
        setQrRetry(!result.ok)
        load(result, "QR Code lido pela câmera")
      },
      onError: (code) => {
        if (!ours()) return
        camera.current = null
        setQr("idle"); setQrRetry(true); setError(QR_ERROR_MESSAGES[code])
      },
    })
    camera.current = handle
  }
  function onQrImage(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ""
    reset()
    if (!file) return
    // Tamanho antes de ler; formato e dimensões vêm do conteúdo, não da extensão ou do MIME.
    if (file.size > QR_LIMITS.maxImageBytes) { setError(QR_ERROR_MESSAGES.IMAGE_TOO_LARGE); return }
    const current = ++serial.current
    setQr("image")
    readFileBytes(file).then(
      // Falha ao baixar o decodificador (chunk do app) é diferente de falha ao ler o arquivo.
      (bytes) => live(current) ? decodeQrImage(new Uint8Array(bytes)).catch(() => ({ ok: false as const, code: "DECODER_UNAVAILABLE" as const })) : null,
      () => ({ ok: false as const, code: "IMAGE_READ" as const }),
    ).then((outcome) => {
      if (!outcome || !live(current)) return
      setQr("idle")
      if (!outcome.ok) { setError(QR_ERROR_MESSAGES[outcome.code]); return }
      load(qrPayloadToVcard(outcome.payload), "QR Code lido da imagem")
    })
  }
  function readPasted() {
    clearLoaded()
    load(parseVcardText(pasted), "Conteúdo colado")
  }
  function choose(field: ChoiceField, optionId: string) {
    if (!preview || !draft) return
    setChoice((c) => ({ ...c, [field]: optionId }))
    setInfo("")
    if (field === "endereco") {
      const option = preview.addresses.find((a) => a.id === optionId)
      setDraft({ ...draft, ...(option?.values ?? { endereco: "", cidade: "", uf: "" }) })
      setEdited((e) => { const n = new Set(e); n.delete("endereco"); n.delete("cidade"); n.delete("uf"); return n })
      return
    }
    const list = field === "nome" ? preview.names : field === "telefone" ? preview.phones : preview.emails
    setDraft({ ...draft, [field]: list.find((o) => o.id === optionId)?.value ?? "" })
    setEdited((e) => { const n = new Set(e); n.delete(field); return n })
  }
  function edit(field: VcardClientField, value: string) {
    if (!draft) return
    setDraft({ ...draft, [field]: value })
    setEdited((e) => new Set(e).add(field))
    setInfo("")
  }
  function applyEmpty() {
    if (!draft) return
    const patch = aplicaveisAosVazios(draft, values)
    if (!Object.keys(patch).length) {
      setInfo("Nenhum campo vazio do formulário recebeu dados. Revise a prévia e as divergências, ou cancele a importação.")
      return
    }
    onApply(patch, "empty")
    onClose(true)
  }
  function replace(field: VcardClientField) {
    if (!draft) return
    onApply({ [field]: field === "uf" ? draft.uf.trim().toUpperCase() : draft[field].trim() }, "replace")
  }

  const issues = draft ? problemasRascunho(draft) : {}
  const conflicts = draft ? divergencias(draft, values) : []
  const labels = contacts && contacts.length > 1 ? rotulosContatos(contacts) : []
  const address = preview?.addresses.length === 1 ? preview.addresses[0] : preview?.addresses.find((a) => a.id === choice.endereco)

  function status(field: VcardClientField, options: { length: number }, choiceField?: ChoiceField) {
    if (edited.has(field)) return "Editado na prévia"
    if (!options.length) return field === "nome" ? "Ausente no contato: preencha o nome no formulário" : "Ausente no contato"
    const chosen = choiceField ? choice[choiceField] : undefined
    if (options.length > 1 && !chosen) return `Escolha entre os ${options.length} valores do contato`
    if (chosen === "none") return "Não será usado"
    return draft?.[field] ? "Do contato" : "Ausente no contato"
  }
  function previewInput(field: VcardClientField, options: { length: number }, choiceField?: ChoiceField) {
    if (!draft) return null
    const note = field === "telefone" ? avisoTelefone(draft.telefone) : null
    return <Campo rotulo={`Prévia: ${CLIENT_TEXT_LABELS[field]}`} htmlFor={`${id}-preview-${field}`} className={field === "nome" || field === "endereco" ? "sm:col-span-2" : ""}>
      <Entrada id={`${id}-preview-${field}`} value={draft[field]} erro={!!issues[field]} aria-describedby={`${id}-preview-${field}-help`}
        onChange={(e) => edit(field, e.target.value)} />
      <p id={`${id}-preview-${field}-help`} className={cn("mt-1.5", apoio)}>
        {status(field, options, choiceField)}
        {issues[field] && <span className="block text-destructive">{issues[field]}</span>}
        {!issues[field] && note && <span className="block">{note}</span>}
      </p>
    </Campo>
  }
  function chooser(field: Exclude<ChoiceField, "endereco">, options: VcardOption[]) {
    if (options.length < 2) return null
    return <Campo rotulo={`${CLIENT_TEXT_LABELS[field]}: o contato tem ${options.length} valores`} htmlFor={`${id}-choice-${field}`} className="sm:col-span-2">
      <Seletor id={`${id}-choice-${field}`} value={choice[field] ?? ""} onChange={(e) => choose(field, e.target.value)}>
        <option value="">Escolha um valor…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.value}{o.label ? ` (${o.label})` : ""}</option>)}
        <option value="none">Não usar</option>
      </Seletor>
    </Campo>
  }

  return <section aria-labelledby={`${id}-title`} className="min-w-0"
    // Enter numa caixa da prévia não pode submeter o cadastro.
    onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault() }}>
    <h3 id={`${id}-title`} className="font-display text-base font-semibold leading-[22px] text-foreground">Importar contato (vCard)</h3>
    <p className={cn("mb-4 mt-1", apoio)}>Preenche este cadastro com os dados de UM contato. Não importa agenda completa, clientes em lote nem backup do sistema.</p>
    <fieldset disabled={disabled} className="min-w-0 space-y-4">
      <p className={apoio}>Limites: até {VCARD_LIMITS.maxBytes / 1024} KiB e {VCARD_LIMITS.maxContacts} contatos por arquivo, {VCARD_LIMITS.maxValueChars.toLocaleString("pt-BR")} caracteres por campo. O conteúdo é lido somente neste navegador: não é enviado ao servidor, guardado nem registrado.</p>
      <div role="group" aria-labelledby={`${id}-qr-title`} className="min-w-0 space-y-3 rounded-xl border border-border p-4">
        <p id={`${id}-qr-title`} className="text-sm font-semibold">QR Code do contato</p>
        <p className={apoio}>Só QR Code com vCard. Imagem PNG, JPG ou WebP até {QR_LIMITS.maxImageBytes / 1024 / 1024} MiB. Imagem e câmera são lidas só neste navegador: nada é enviado, guardado nem gravado, e links do QR não são abertos.</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          {(qr === "idle" || qr === "image") && <button type="button" className={cn(botao.escuro, "min-h-11 px-4 py-2")} disabled={qr === "image"} onClick={startCamera}>
            <Camera aria-hidden="true" className="h-5 w-5 shrink-0" />{qrRetry ? "Repetir tentativa" : "Ler QR Code com câmera"}
          </button>}
          {qr !== "idle" && <button type="button" className={button} onClick={clearLoaded}>Cancelar leitura</button>}
        </div>
        {/* A prévia só aparece enquanto a câmera está ligada; fora disso o elemento fica sem fonte. */}
        <video ref={video} hidden={qr !== "starting" && qr !== "scanning"} aria-label="Prévia da câmera" muted playsInline
          className="aspect-square w-full min-w-0 max-w-sm rounded-2xl bg-muted object-cover sm:aspect-video" />
        {qr === "starting" && <p role="status" className={apoio}>Abrindo a câmera… autorize o acesso se o navegador pedir.</p>}
        {qr === "scanning" && <p role="status" className="flex min-w-0 items-center gap-2 text-[13px] leading-[18px]">
          <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-destructive motion-reduce:animate-none" />
          <span className="min-w-0">Câmera ligada: aponte para o QR Code do contato. Ela desliga sozinha ao reconhecer o QR ou em {QR_LIMITS.maxCameraMs / 1000} s.</span>
        </p>}
        <Campo rotulo="Escolher imagem de QR Code" htmlFor={`${id}-qr-image`}>
          <input id={`${id}-qr-image`} type="file" accept="image/png,image/jpeg,image/webp" onChange={onQrImage} className={arquivo} />
        </Campo>
        {qr === "image" && <p role="status" className={apoio}>Procurando o QR Code na imagem, neste navegador…</p>}
      </div>
      <Campo rotulo="Arquivo de contato (.vcf)" htmlFor={`${id}-file`}>
        <input id={`${id}-file`} type="file" accept=".vcf,.vcard,text/vcard,text/x-vcard" onChange={onFile} className={arquivo} />
      </Campo>
      <Campo rotulo="Ou cole o conteúdo do vCard" htmlFor={`${id}-paste`}>
        <AreaTexto id={`${id}-paste`} value={pasted} rows={4} spellCheck={false} placeholder={"BEGIN:VCARD\nVERSION:3.0\nFN:…\nEND:VCARD"}
          // Qualquer edição invalida a prévia e leituras de arquivo ainda pendentes.
          onChange={(e) => { clearLoaded(); setPasted(e.target.value) }} />
      </Campo>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!pasted.trim() || reading} onClick={readPasted}>Ler conteúdo colado</button>
        {(pasted || contacts || error || loadedFrom || reading) && <button type="button" className={button} onClick={reset}>Remover arquivo ou conteúdo</button>}
      </div>
      {reading && <p role="status" className={apoio}>Lendo o arquivo neste navegador…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {loadedFrom && contacts && <p role="status" className={cn("break-words", apoio)}>{loadedFrom}: {contacts.length === 1 ? "1 contato reconhecido" : `${contacts.length} contatos reconhecidos`}.</p>}

      {contacts && contacts.length > 1 && <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-semibold">Escolha o contato deste cadastro</legend>
        <p className={apoio}>Só o contato escolhido é usado. Os demais não são importados nem enviados.</p>
        <div className="max-h-52 min-w-0 overflow-y-auto rounded-xl border border-border px-3 py-1">
          {labels.map((label, i) => <label key={i} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 text-sm">
            <input type="radio" name={`${id}-contact`} className="h-[18px] w-[18px] shrink-0 accent-foreground" checked={selected === i} onChange={() => selectContact(contacts, i)} />
            <span className="min-w-0 break-words">{label}</span>
          </label>)}
        </div>
      </fieldset>}

      {preview && draft && <div role="group" aria-label="Prévia do contato" className="min-w-0 space-y-3.5 border-t border-border pt-4">
        <TituloSecao>Revise os dados do contato</TituloSecao>
        <p className={apoio}>Nada é salvo nesta etapa. “Aplicar aos campos vazios” só preenche campos vazios do formulário; o cadastro continua exigindo sua revisão, a confirmação e o botão Salvar cliente. CPF/CNPJ e tipo PF/PJ não vêm do arquivo.</p>
        <div className="grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2">
          {chooser("nome", preview.names)}
          {previewInput("nome", preview.names, "nome")}
          {chooser("telefone", preview.phones)}
          {previewInput("telefone", preview.phones, "telefone")}
          {chooser("email", preview.emails)}
          {previewInput("email", preview.emails, "email")}
          {preview.addresses.length > 1 && <Campo rotulo={`Endereço: o contato tem ${preview.addresses.length} endereços`} htmlFor={`${id}-choice-endereco`} className="sm:col-span-2">
            <Seletor id={`${id}-choice-endereco`} value={choice.endereco ?? ""} onChange={(e) => choose("endereco", e.target.value)}>
              <option value="">Escolha um endereço…</option>
              {preview.addresses.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              <option value="none">Não usar</option>
            </Seletor>
          </Campo>}
          {previewInput("endereco", preview.addresses, "endereco")}
          {previewInput("cidade", preview.addresses, "endereco")}
          {previewInput("uf", preview.addresses, "endereco")}
        </div>
        {address && address.notImported.length > 0 && <p className={cn("break-words", apoio)}>Não importado deste endereço: {address.notImported.join("; ")}.</p>}
        {preview.ignored.length > 0 && <p className={cn("break-words", apoio)}>Não utilizados deste contato: {preview.ignored.join(", ")}. Esses dados não são importados nem guardados.</p>}
        {conflicts.length > 0 && <div role="group" aria-label="Divergências com o formulário" className="min-w-0 space-y-2 rounded-xl bg-warning/15 p-4">
          <p className="text-sm font-semibold">Divergências com o que já está no formulário</p>
          <p className="text-[13px] leading-[18px]">O valor do formulário é mantido, a menos que você escolha substituí-lo.</p>
          <ul className="min-w-0 space-y-2">
            {conflicts.map((field) => <li key={field} className="min-w-0 space-y-2">
              <p className="break-words text-sm"><span className="font-medium">{CLIENT_TEXT_LABELS[field]}</span> — no formulário: “{values[field]}”; no contato: “{draft[field]}”</p>
              <button type="button" className={button} onClick={() => replace(field)}>Substituir {CLIENT_TEXT_LABELS[field]} pelo do contato</button>
            </li>)}
          </ul>
        </div>}
        <button type="button" className={cn(botao.escuro, "min-h-11 px-4 max-sm:w-full")} onClick={applyEmpty}>Aplicar aos campos vazios</button>
        {info && <p role="status" className="text-sm">{info}</p>}
      </div>}

      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4">
        <button type="button" className={cn(botao.leve, "min-h-11 px-4 max-sm:w-full")} onClick={() => onClose(false)}>Cancelar importação</button>
        <p className={cn("min-w-0 basis-60 grow", apoio)}>Cancelar descarta o arquivo, a imagem e a prévia e desliga a câmera, sem mudar o formulário; permanece apenas o que você já aplicou ou substituiu.</p>
      </div>
    </fieldset>
  </section>
}
