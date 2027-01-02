"use client"

import * as React from "react"
import { Camera, Check, FileText, FileUp, ImageIcon, Link2Off, Loader2, LoaderCircle, Lock, ShieldCheck } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  DOCUMENTO_MAX_BYTES, DOCUMENTO_UPLOAD_WEB_MAX_BYTES,
  type ComprovanteUploadDraft, type ConsultaFinanceiraSnapshot, type DocumentoComprovante, type OperacaoFeedback,
} from "@/lib/gestor-money/contracts"
import type { AlvoComprovante, GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, formatarTamanhoArquivo, hojeSaoPaulo } from "@/lib/gestor-money/money"
import { diaCurto, nomeDoMes } from "@/lib/gestor-money/transactions"
import { Button } from "@/components/ui/button"
import { reduzirImagem } from "./arquivos"
import { Campo, CARTAO, Erro, Folha, Linha, Secao, TituloTela } from "./pecas"
import { CaixaSelecao, EmptyStateCard, lerComprovante, rotuloFormatoComprovante, VALOR_OCULTO } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"

const semSinal = (centavos: string) => centavos.replace("-", "")

export function ReceiptsView({ snapshot, gateway, oculto = false, onMutationSuccess }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  oculto?: boolean
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const camera = React.useRef<HTMLInputElement>(null)
  const arquivo = React.useRef<HTMLInputElement>(null)
  const [lendo, setLendo] = React.useState(false)
  const [rascunho, setRascunho] = React.useState<ComprovanteUploadDraft | null>(null)
  const [ligandoId, setLigandoId] = React.useState<string | null>(null)
  const [abrindoId, setAbrindoId] = React.useState<string | null>(null)
  const [aviso, setAviso] = React.useState<string | null>(null)
  const [erro, setErro] = React.useState<string | null>(null)

  const bloqueado = gateway.mode === "real" && !(snapshot.storageDiagnostico?.runtimeLiberado ?? false)
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf))
  const dia = (doc: DocumentoComprovante) => hojeSaoPaulo(new Date(doc.criadoEm))
  const documentos = [...snapshot.documentos].sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))
  const soltos = documentos.filter(doc => !doc.alvoId && doc.estado !== "QUARENTENA")
  const meses = [...new Set(documentos.map(doc => dia(doc).slice(0, 7)))]
  const ligando = documentos.find(doc => doc.id === ligandoId)

  const receber = async (escolhido: File | undefined) => {
    if (!escolhido) return
    setErro(null)
    setAviso(null)
    setLendo(true)
    const lido = await lerComprovante(await reduzirImagem(escolhido), gateway.mode === "real" ? DOCUMENTO_UPLOAD_WEB_MAX_BYTES : DOCUMENTO_MAX_BYTES)
    setLendo(false)
    if (lido.ok) setRascunho(lido.rascunho)
    else setErro(lido.erro)
  }

  const abrir = async (doc: DocumentoComprovante) => {
    setErro(null)
    setAviso(null)
    setAbrindoId(doc.id)
    try {
      const pronto = await gateway.obterDownloadComprovante(seletorDoPerfil(snapshot), doc.id)
      const link = document.createElement("a")
      link.href = pronto.signedUrl
      link.download = pronto.documento.nomeArquivo
      link.rel = "noopener noreferrer"
      link.target = "_blank"
      link.click()
      setAviso(`Baixando “${pronto.documento.nomeArquivo}”.`)
    } catch {
      setErro("Não foi possível baixar o comprovante agora. Tente de novo.")
    } finally {
      setAbrindoId(null)
    }
  }

  const guardar = async (alvo?: AlvoComprovante) => {
    if (!rascunho?.conteudoBase64) return
    const doc = await gateway.enviarComprovante(seletorDoPerfil(snapshot), { nomeArquivo: rascunho.nomeArquivo, conteudoBase64: rascunho.conteudoBase64, ...(alvo ? { alvo } : {}) })
    setRascunho(null)
    await onMutationSuccess({ ok: true, operacaoId: doc.id, contratoG004: "G003_DOCUMENTO_REGISTRAR", mensagem: "Comprovante guardado." })
  }

  const ligar = async (alvo?: AlvoComprovante) => {
    if (!ligando || !alvo) return
    await gateway.vincularComprovante(seletorDoPerfil(snapshot), ligando.id, alvo)
    setLigandoId(null)
    await onMutationSuccess({ ok: true, operacaoId: ligando.id, contratoG004: "G003_DOCUMENTO_REGISTRAR", mensagem: "Comprovante ligado ao lançamento." })
  }

  const entradaDeArquivo = { type: "file", className: "hidden", onChange: (e: React.ChangeEvent<HTMLInputElement>) => { void receber(e.target.files?.[0]); e.target.value = "" } } as const
  return (
    <div className="gm-toque mx-auto min-w-0 max-w-3xl" data-testid="gestor-money-comprovantes">
      <TituloTela titulo="Comprovantes" />

      <div data-testid="receipts-upload-card" className="grid grid-cols-[5fr_6fr] gap-2">
        <input ref={camera} {...entradaDeArquivo} accept="image/*" capture="environment" />
        <input ref={arquivo} {...entradaDeArquivo} accept=".pdf,.png,.jpg,.jpeg,.webp,.txt" />
        <Button type="button" variant="outline" disabled={bloqueado || lendo} className="min-w-0 bg-card px-1.5 font-semibold" onClick={() => camera.current?.click()}><Camera className="size-5 text-primary" />Tirar foto</Button>
        <Button type="button" variant="outline" disabled={bloqueado || lendo} data-testid="btn-upload-comprovante" className="min-w-0 bg-card px-1.5 font-semibold" onClick={() => arquivo.current?.click()}><FileUp className="size-5 text-primary" />Escolher arquivo</Button>
      </div>

      {bloqueado && (
        <div data-testid="storage-g003-status-card" className="mt-3 flex gap-3 rounded-[1.25rem] bg-(--gm-aviso) px-3.5 py-3 text-(--gm-aviso-texto)">
          <Lock aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <div className="text-sm">
            <p data-testid="storage-g003-status-badge" className="text-[15px] font-semibold">Indisponível</p>
            <p data-testid="receipt-storage-blocked-notice">Guardar e baixar comprovantes está suspenso por segurança. Os seus arquivos continuam guardados.</p>
          </div>
        </div>
      )}
      {lendo && <p role="status" className="mt-3 flex items-center gap-2 text-[15px] text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-5 motion-safe:animate-spin" />Preparando o arquivo…</p>}
      {aviso && <p role="status" data-testid="receipt-download-status" className="mt-3 rounded-2xl bg-accent px-3.5 py-3 text-sm text-accent-foreground [overflow-wrap:anywhere]">{aviso}</p>}
      {erro && <div className="mt-3"><Erro testid="receipt-error-alert">{erro}</Erro></div>}

      {soltos.length > 0 && !bloqueado && (
        <button type="button" data-testid="receipt-link-notice" onClick={() => setLigandoId(soltos[0].id)}
          className="mt-3 flex min-h-16 w-full items-center gap-3 rounded-[1.25rem] bg-(--gm-aviso) px-3.5 py-2.5 text-left text-(--gm-aviso-texto) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <Link2Off aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">{soltos.length} sem lançamento</span>
            <span className="block truncate text-sm">{soltos[0].nomeArquivo}, {diaCurto(dia(soltos[0]))}</span>
          </span>
          <span className="shrink-0 text-[15px] font-semibold">Ligar</span>
        </button>
      )}

      <div data-testid="receipts-list">
        {documentos.length === 0 ? (
          <div className="mt-4">
            <EmptyStateCard icon={<FileText className="size-5" />} title="Nenhum comprovante" description={bloqueado ? "Eles aparecem aqui quando o envio estiver disponível." : "Tire uma foto do recibo ou escolha um arquivo para guardar junto do lançamento."} />
          </div>
        ) : meses.map(mes => {
          const doMes = documentos.filter(doc => dia(doc).startsWith(mes))
          const nome = nomeDoMes(`${mes}-01`)
          return (
            <Secao key={mes} titulo={nome[0].toUpperCase() + nome.slice(1) + (mes.slice(0, 4) === hoje.slice(0, 4) ? "" : ` de ${mes.slice(0, 4)}`)} lado={`${doMes.length} ${doMes.length === 1 ? "arquivo" : "arquivos"}`}>
              <ul className={cn(CARTAO, "divide-y divide-border")}>
                {doMes.map(doc => {
                  const Icone = abrindoId === doc.id ? Loader2 : doc.mime.startsWith("image/") ? ImageIcon : FileText
                  const emAnalise = doc.estado === "QUARENTENA"
                  return (
                    <li key={doc.id} data-testid={`receipt-row-${doc.id}`}>
                      <Linha testid={`download-receipt-${doc.id}`} semSeta disabled={bloqueado || emAnalise || abrindoId !== null} onClick={() => void abrir(doc)}
                        icone={<Icone className={cn(abrindoId === doc.id && "motion-safe:animate-spin")} />} titulo={doc.alvoTitulo ?? doc.nomeArquivo}
                        detalhe={`${doc.mime.startsWith("image/") ? "Foto" : rotuloFormatoComprovante(doc.mime)} · ${diaCurto(dia(doc))}${emAnalise ? " · em análise" : ""}`}
                        valor={doc.alvoValorCentavos ? oculto ? VALOR_OCULTO : formatarCentavosBRL(semSinal(doc.alvoValorCentavos)) : undefined} />
                    </li>
                  )
                })}
              </ul>
            </Secao>
          )
        })}
      </div>

      {!bloqueado && (
        <p data-testid="storage-g003-status-card" className="mt-4 flex items-start gap-2 px-1 text-sm text-muted-foreground">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-[1.125rem] shrink-0" />
          {gateway.mode === "synthetic" ? "Na demonstração, os arquivos de teste somem quando você sai." : "Só quem tem acesso a este perfil vê os arquivos. Toque em um para baixar."}
        </p>
      )}

      <Folha aberta={Boolean(rascunho)} onFechar={() => setRascunho(null)} titulo="Guardar comprovante" descricao="Escolha o lançamento deste comprovante." testid="dialog-guardar-comprovante">
        {rascunho && <EscolherLancamento snapshot={snapshot} arquivo={rascunho} botao="Guardar" onConfirmar={guardar} />}
      </Folha>
      <Folha aberta={Boolean(ligando)} onFechar={() => setLigandoId(null)} titulo="Ligar a um lançamento" descricao="Escolha o lançamento deste comprovante." testid="dialog-ligar-comprovante">
        {ligando && <EscolherLancamento key={ligando.id} snapshot={snapshot} arquivo={ligando} obrigatorio botao="Ligar" onConfirmar={ligar} />}
      </Folha>
    </div>
  )
}

function EscolherLancamento({ snapshot, arquivo, obrigatorio, botao, onConfirmar }: {
  snapshot: ConsultaFinanceiraSnapshot
  arquivo: { nomeArquivo: string; mime: DocumentoComprovante["mime"]; bytes: number; conteudoBase64?: string }
  obrigatorio?: boolean
  botao: string
  onConfirmar: (alvo?: AlvoComprovante) => Promise<void>
}) {
  const [escolha, setEscolha] = React.useState("")
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)
  const movimentos = [...new Map(snapshot.eventos.filter(e => !e.transferencia && !e.movimentoId.startsWith("taxa:")).map(e => [e.movimentoId, e])).values()].sort((a, b) => b.ocorridoEm.localeCompare(a.ocorridoEm)).slice(0, 40)
  const imagem = arquivo.mime.startsWith("image/") && arquivo.conteudoBase64

  const confirmar = async (e: React.FormEvent) => {
    e.preventDefault()
    const corte = escolha.indexOf(":")
    setErro(null)
    setEnviando(true)
    try {
      await onConfirmar(escolha ? { tipo: escolha.slice(0, corte) as AlvoComprovante["tipo"], id: escolha.slice(corte + 1) } : undefined)
    } catch {
      setErro("Não foi possível guardar agora. Confira a conexão e tente de novo.")
      setEnviando(false)
    }
  }

  return (
    <form onSubmit={confirmar} className="mt-3 grid gap-4">
      <div className="flex items-center gap-3">
        {imagem
          // eslint-disable-next-line @next/next/no-img-element -- prévia local do arquivo escolhido
          ? <img src={`data:${arquivo.mime};base64,${arquivo.conteudoBase64}`} alt="Prévia do comprovante" className="size-20 shrink-0 rounded-2xl border border-border object-cover" />
          : <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-2xl bg-muted">{arquivo.mime.startsWith("image/") ? <ImageIcon className="size-6" /> : <FileText className="size-6" />}</span>}
        <p className="min-w-0 text-[15px]"><span className="block font-semibold [overflow-wrap:anywhere]">{arquivo.nomeArquivo}</span><span className="text-sm text-muted-foreground">{rotuloFormatoComprovante(arquivo.mime)} · {formatarTamanhoArquivo(arquivo.bytes)}</span></p>
      </div>
      <Campo rotulo="De qual lançamento é?" dica={obrigatorio ? undefined : "Se preferir, guarde agora e ligue depois."}>
        {id => (
          <CaixaSelecao id={id} data-testid="receipt-target" required={obrigatorio} value={escolha} onChange={e => setEscolha(e.target.value)}>
            <option value="">{obrigatorio ? "Escolha o lançamento" : "Ligar depois"}</option>
            {movimentos.length > 0 && <optgroup label="Movimentos deste mês">{movimentos.map(m => <option key={m.movimentoId} value={`MOVIMENTACAO:${m.movimentoId}`}>{diaCurto(m.dia)} · {m.descricao} · {formatarCentavosBRL(semSinal(m.valorCentavos))}</option>)}</optgroup>}
            {snapshot.pagar.length > 0 && <optgroup label="Contas a pagar">{snapshot.pagar.slice(0, 40).map(t => <option key={t.id} value={`PAGAR:${t.id}`}>{t.descricao} · {formatarCentavosBRL(t.valorCentavos)}</option>)}</optgroup>}
            {snapshot.receber.length > 0 && <optgroup label="Contas a receber">{snapshot.receber.slice(0, 40).map(t => <option key={t.id} value={`RECEBER:${t.id}`}>{t.descricao} · {formatarCentavosBRL(t.valorCentavos)}</option>)}</optgroup>}
          </CaixaSelecao>
        )}
      </Campo>
      {erro && <Erro>{erro}</Erro>}
      <Button type="submit" data-testid="receipt-save" disabled={enviando} className="gm-toque-principal w-full font-semibold">{enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}{botao}</Button>
    </form>
  )
}
