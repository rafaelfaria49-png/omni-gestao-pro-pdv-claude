"use client"

import * as React from "react"
import {
  Download,
  FileText,
  Loader2,
  Lock,
  Paperclip,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react"
import { cn } from "@/lib/utils"
import type {
  ComprovanteUploadDraft,
  ConsultaFinanceiraSnapshot,
  DocumentoComprovante,
  OperacaoFeedback,
} from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarDataBR, formatarTamanhoArquivo } from "@/lib/gestor-money/money"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { EmptyStateCard, ReceiptAttachmentInput, rotuloFormatoComprovante, StatusPill } from "./shared"

export function ReceiptsView({
  snapshot,
  gateway,
  onMutationSuccess,
}: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [draft, setDraft] = React.useState<ComprovanteUploadDraft | undefined>(undefined)
  const [alvoSelecao, setAlvoSelecao] = React.useState<string>("nenhum")
  const [uploading, setUploading] = React.useState(false)
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [downloadStatus, setDownloadStatus] = React.useState<string | null>(null)

  const diag = snapshot.storageDiagnostico
  const storageBloqueadoReal = gateway.mode === "real" && !(diag?.runtimeLiberado ?? false)
  const modoDemonstracao = gateway.mode === "synthetic"
  const movimentosRecentes = [...new Map(snapshot.eventos.map(evento => [evento.movimentoId, evento])).values()]
    .sort((a, b) => b.ocorridoEm.localeCompare(a.ocorridoEm))
    .slice(0, 10)

  const seletor =
    snapshot.perfil.tipo === "PESSOAL"
      ? ({ tipo: "PESSOAL", perfilId: snapshot.perfil.perfilId } as const)
      : ({ tipo: "EMPRESA", perfilId: snapshot.perfil.perfilId, storeId: snapshot.perfil.storeId } as const)

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft?.conteudoBase64) {
      setError("Selecione um arquivo válido (PDF, PNG, JPG ou TXT até 10 MB) para enviar.")
      return
    }
    setError(null)
    setDownloadStatus(null)
    setUploading(true)
    try {
      let alvo: { tipo: "PAGAR" | "RECEBER" | "CONTA" | "MOVIMENTACAO"; id: string } | undefined
      if (alvoSelecao !== "nenhum") {
        const [tipo, ...rest] = alvoSelecao.split(":")
        const id = rest.join(":")
        if (id && (tipo === "CONTA" || tipo === "PAGAR" || tipo === "RECEBER" || tipo === "MOVIMENTACAO")) {
          alvo = { tipo, id }
        }
      }
      const doc = await gateway.enviarComprovante(seletor, {
        nomeArquivo: draft.nomeArquivo,
        conteudoBase64: draft.conteudoBase64,
        ...(alvo ? { alvo } : {}),
      })
      setDraft(undefined)
      setAlvoSelecao("nenhum")
      await onMutationSuccess({
        ok: true,
        operacaoId: doc.id,
        contratoG004: "G003_DOCUMENTO_REGISTRAR",
        mensagem: `Comprovante “${doc.nomeArquivo}” guardado neste perfil.`,
      })
    } catch {
      setError("Não foi possível guardar o comprovante. Confira o arquivo e tente novamente.")
    } finally {
      setUploading(false)
    }
  }

  const handleDownload = async (doc: DocumentoComprovante) => {
    setError(null)
    setDownloadStatus(null)
    setDownloadingId(doc.id)
    try {
      const res = await gateway.obterDownloadComprovante(seletor, doc.id)
      setDownloadStatus(
        `O download de “${res.documento.nomeArquivo}” fica disponível por ${res.expiresInSec} segundos.`
      )
      if (typeof window !== "undefined" && res.signedUrl) {
        const anchor = document.createElement("a")
        anchor.href = res.signedUrl
        anchor.download = res.documento.nomeArquivo
        anchor.rel = "noopener noreferrer"
        anchor.target = "_blank"
        anchor.click()
      }
    } catch {
      setError("Não foi possível baixar o comprovante neste perfil.")
    } finally {
      setDownloadingId(null)
    }
  }

  return (
    <div className="space-y-6" data-testid="gestor-money-comprovantes">
      <div>
        <h2 className="font-display text-lg font-semibold text-foreground">Comprovantes privados</h2>
        <p className="mt-1 text-sm text-muted-foreground">Guarde recibos e documentos junto dos seus lançamentos.</p>
      </div>

      <div
        data-testid="storage-g003-status-card"
        className={cn(
          "rounded-2xl border bg-card p-5 shadow-sm",
          gateway.mode === "real" && !storageBloqueadoReal
            ? "border-emerald-500/35"
            : "border-amber-500/35"
        )}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl",
                gateway.mode === "real" && !storageBloqueadoReal
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
              )}
            >
              {gateway.mode === "real" && !storageBloqueadoReal ? (
                <ShieldCheck className="h-5 w-5" />
              ) : (
                <ShieldAlert className="h-5 w-5" />
              )}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm font-semibold text-foreground">
                  Armazenamento de comprovantes
                </h3>
                <span
                  data-testid="storage-g003-status-badge"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold",
                    gateway.mode === "synthetic"
                      ? "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                      : storageBloqueadoReal
                        ? "border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300"
                        : "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  )}
                >
                  {storageBloqueadoReal && <Lock className="h-3 w-3" />}
                  {modoDemonstracao
                    ? "Demonstração"
                    : storageBloqueadoReal
                      ? "Indisponível"
                      : "Disponível"}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {modoDemonstracao
                  ? "Arquivos de teste ficam disponíveis apenas durante a demonstração."
                  : storageBloqueadoReal
                    ? "Por segurança, o envio e o download estão suspensos neste ambiente."
                    : "Seus arquivos ficam restritos ao perfil selecionado. Os links para download são temporários."}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Authenticated Upload Box */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm" data-testid="receipts-upload-card">
        <div className="mb-3 flex items-center gap-2">
          <Upload className="h-4 w-4 text-primary" />
          <h3 className="font-display text-sm font-semibold text-foreground">
            Novo comprovante
          </h3>
        </div>
        <form onSubmit={handleUpload} className="space-y-3.5">
          <ReceiptAttachmentInput
            value={draft}
            onChange={setDraft}
            disabled={uploading || storageBloqueadoReal}
            storageDiagnostico={diag}
            mode={gateway.mode}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="gm-receipt-target" className="text-xs">Vincular a um registro (opcional)</Label>
              <Select
                value={alvoSelecao}
                onValueChange={setAlvoSelecao}
                disabled={uploading || storageBloqueadoReal}
              >
                <SelectTrigger id="gm-receipt-target" className="min-h-11 w-full rounded-xl text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="nenhum">Sem vínculo</SelectItem>
                  {snapshot.contas
                    .filter((c) => c.ativo)
                    .map((c) => (
                      <SelectItem key={`CONTA:${c.id}`} value={`CONTA:${c.id}`}>
                        Conta · {c.nome}
                      </SelectItem>
                    ))}
                  {snapshot.pagar.slice(0, 10).map((t) => (
                    <SelectItem key={`PAGAR:${t.id}`} value={`PAGAR:${t.id}`}>
                      Conta a pagar · {t.descricao}
                    </SelectItem>
                  ))}
                  {snapshot.receber.slice(0, 10).map((t) => (
                    <SelectItem key={`RECEBER:${t.id}`} value={`RECEBER:${t.id}`}>
                      Conta a receber · {t.descricao}
                    </SelectItem>
                  ))}
                  {movimentosRecentes.map((movimento) => (
                    <SelectItem key={`MOVIMENTACAO:${movimento.movimentoId}`} value={`MOVIMENTACAO:${movimento.movimentoId}`}>
                      Movimentação · {movimento.descricao}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end justify-end">
              <Button
                type="submit"
                size="sm"
                className="min-h-11 w-full rounded-xl text-xs sm:w-auto"
                disabled={uploading || storageBloqueadoReal || !draft?.conteudoBase64}
                data-testid="btn-upload-comprovante"
              >
                {uploading ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : storageBloqueadoReal ? (
                  <Lock className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <Upload className="mr-1.5 h-3.5 w-3.5" />
                )}
                {storageBloqueadoReal ? "Envio indisponível" : "Enviar comprovante"}
              </Button>
            </div>
          </div>
        </form>
      </div>

      {downloadStatus && (
        <div
          role="status"
          data-testid="receipt-download-status"
          className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {downloadStatus}
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="receipt-error-alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {/* Private Receipts List */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm" data-testid="receipts-list">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Paperclip className="h-4 w-4 text-primary" />
            <h3 className="font-display text-sm font-semibold text-foreground">
              Documentos do perfil ({snapshot.documentos.length})
            </h3>
          </div>
        </div>

        {snapshot.documentos.length === 0 ? (
          <EmptyStateCard
            icon={<FileText className="h-5 w-5" />}
            title="Nenhum comprovante registrado"
            description={
              storageBloqueadoReal
                ? "Seus comprovantes aparecerão aqui quando o envio estiver disponível."
                : "Envie um comprovante acima ou anexe durante um lançamento para mantê-lo protegido neste perfil."
            }
          />
        ) : (
          <div className="space-y-2.5">
            {snapshot.documentos.map((doc) => {
              const emQuarentena = doc.estado === "QUARENTENA"
              const bloqueado = emQuarentena || storageBloqueadoReal
              return (
                <div
                  key={doc.id}
                  data-testid={`receipt-row-${doc.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-muted/20 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 break-words font-semibold text-foreground">{doc.nomeArquivo}</p>
                      <StatusPill status={doc.estado} />
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {rotuloFormatoComprovante(doc.mime)} · {formatarTamanhoArquivo(doc.bytes)} · Enviado em{" "}
                      {formatarDataBR(doc.criadoEm)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11 shrink-0 rounded-xl text-xs"
                    disabled={bloqueado || downloadingId === doc.id}
                    data-testid={`download-receipt-${doc.id}`}
                    onClick={() => void handleDownload(doc)}
                  >
                    {downloadingId === doc.id ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : bloqueado ? (
                      <Lock className="mr-1.5 h-3.5 w-3.5" />
                    ) : (
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {emQuarentena
                      ? "Em análise"
                      : storageBloqueadoReal
                        ? "Download indisponível"
                        : "Baixar"}
                  </Button>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
