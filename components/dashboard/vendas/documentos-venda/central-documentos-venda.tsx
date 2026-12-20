"use client"

/**
 * OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — central única de documentos da venda (pós-venda dos PDVs e
 * histórico). Imprime (A4/80 mm, rotas existentes), baixa PDF (link privado e temporário) e envia
 * pelo WhatsApp oficial da loja com confirmação do telefone; lista e reenvia envios anteriores.
 * Nenhuma ação aqui altera estoque, caixa, financeiro ou garantia.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, Download, FileText, Loader2, MessageCircle, Printer, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { abrirDocumento } from "@/components/aparelhos/api"
import type { DocRef } from "@/lib/vendas-documentos/contrato"

type ItemCatalogo = { ref: DocRef; chave: string; titulo: string; detalhe: string; impressao: Record<string, string> | null }
type Envio = { id: string; enviadoEm: string; arquivo: string; documentos: number; unificado: boolean; telefoneMascarado: string; enviadoPor: string; via: string; reenvioDe: string | null }
type Catalogo = {
  pedidoId: string; status: string
  cliente: { nome: string; telefone: string | null; telefoneFormatado: string | null }
  documentos: ItemCatalogo[]; aparelhos: boolean; whatsapp: { configurado: boolean }; envios: Envio[]
}
type Aviso = { tipo: "ok" | "erro"; texto: string } | null
type Confirmacao = { modo: "novo"; telefone: string; refs: DocRef[]; unificado: boolean } | { modo: "reenvio"; envio: Envio } | null

async function chamar<T>(storeId: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "x-assistec-loja-id": storeId, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  })
  const data = (await res.json().catch(() => null)) as (T & { ok?: boolean; error?: string; code?: string }) | null
  if (!res.ok || !data || data.ok === false) {
    const err = new Error(data?.error ?? "Não foi possível concluir. Tente novamente.") as Error & { code?: string }
    err.code = data?.code
    throw err
  }
  return data
}

function rotulosImpressao(ref: DocRef): Array<{ label: string; formato: "a4" | "80mm"; principal?: boolean }> {
  if (ref.t === "comprovante") return [{ label: "Comprovante A4", formato: "a4" }, { label: "Comprovante 80 mm", formato: "80mm" }]
  if (ref.t === "garantia") return [{ label: "Garantia A4", formato: "a4", principal: true }, { label: "Garantia 80 mm", formato: "80mm" }]
  return [{ label: "Termo de entrega", formato: "a4" }]
}

const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })

export function CentralDocumentosVenda({
  open, onOpenChange, storeId, pedidoId, aparelho = false,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  storeId: string
  pedidoId: string | null
  /** Venda com aparelho: título "Documentos do aparelho" e espera os termos ficarem prontos. */
  aparelho?: boolean
}) {
  const [cat, setCat] = useState<Catalogo | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erroCarga, setErroCarga] = useState("")
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set())
  const [telefone, setTelefone] = useState("")
  const [unificado, setUnificado] = useState(true)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [aviso, setAviso] = useState<Aviso>(null)
  const [confirmacao, setConfirmacao] = useState<Confirmacao>(null)

  const carregar = useCallback(async (manterAviso = false) => {
    if (!pedidoId) return
    setCarregando(true)
    setErroCarga("")
    if (!manterAviso) setAviso(null)
    for (let tentativa = 0; ; tentativa++) {
      try {
        const r = await chamar<Catalogo>(storeId, `/api/vendas/documentos?pedidoId=${encodeURIComponent(pedidoId)}`)
        // Logo após finalizar, a venda (e os termos do aparelho) podem ainda estar sincronizando.
        if (aparelho && r.aparelhos && r.documentos.length === 1 && tentativa < 3) { await new Promise((ok) => setTimeout(ok, 800)); continue }
        setCat(r)
        setSelecionados((prev) => (prev.size ? prev : new Set(r.documentos.map((d) => d.chave))))
        setTelefone((t) => t || r.cliente.telefoneFormatado || "")
        break
      } catch (e) {
        const code = (e as { code?: string }).code
        if (code === "VENDA_NAO_ENCONTRADA" && tentativa < 3) { await new Promise((ok) => setTimeout(ok, 800)); continue }
        setErroCarga(e instanceof Error ? e.message : "Não foi possível carregar os documentos.")
        break
      }
    }
    setCarregando(false)
  }, [pedidoId, storeId, aparelho])

  useEffect(() => {
    if (!open || !pedidoId) return
    setCat(null); setSelecionados(new Set()); setTelefone(""); setUnificado(true); setAviso(null); setConfirmacao(null)
    void carregar()
  }, [open, pedidoId, carregar])

  const refsSelecionadas = useMemo(() => (cat?.documentos ?? []).filter((d) => selecionados.has(d.chave)).map((d) => d.ref), [cat, selecionados])
  const temAparelho = aparelho || (cat?.documentos.some((d) => d.ref.t !== "comprovante") ?? false)

  const imprimir = (params: Record<string, string>) =>
    abrirDocumento(storeId, params, "venda").catch((e: Error) => setAviso({ tipo: "erro", texto: e.message }))

  async function baixar(refs: DocRef[], chave: string) {
    if (!pedidoId || !refs.length) return
    setOcupado(chave); setAviso(null)
    try {
      const r = await chamar<{ url: string; expiraEm: string }>(storeId, "/api/vendas/documentos/pdf", { pedidoId, documentos: refs })
      const a = document.createElement("a")
      a.href = r.url
      a.rel = "noopener"
      a.download = ""
      document.body.appendChild(a)
      a.click()
      a.remove()
      setAviso({ tipo: "ok", texto: "PDF gerado. O link de download é privado e expira em 10 minutos." })
    } catch (e) {
      setAviso({ tipo: "erro", texto: e instanceof Error ? e.message : "Falha ao gerar o PDF." })
    } finally { setOcupado(null) }
  }

  async function confirmarEnvio() {
    if (!pedidoId || !confirmacao) return
    const c = confirmacao
    setConfirmacao(null)
    setOcupado("whatsapp"); setAviso(null)
    try {
      const body = c.modo === "novo"
        ? { pedidoId, documentos: c.refs, unificado: c.unificado, telefone: c.telefone, confirmado: true }
        : { pedidoId, reenvioDe: c.envio.id, confirmado: true }
      const r = await chamar<{ enviados: unknown[]; telefoneMascarado: string; via: string }>(storeId, "/api/vendas/documentos/whatsapp", body)
      setAviso({ tipo: "ok", texto: `${r.enviados.length === 1 ? "Documento enviado" : `${r.enviados.length} arquivos enviados`} pelo WhatsApp para ${r.telefoneMascarado}${r.via === "template" ? " (modelo aprovado)" : ""}. Registrado no WhatsApp HUB.` })
      await carregar(true)
    } catch (e) {
      setAviso({ tipo: "erro", texto: e instanceof Error ? e.message : "Falha no envio." })
    } finally { setOcupado(null) }
  }

  const toggle = (chave: string, on: boolean) => setSelecionados((prev) => {
    const n = new Set(prev)
    if (on) n.add(chave); else n.delete(chave)
    return n
  })

  const telefoneValido = telefone.replace(/\D/g, "").length >= 10
  const titulo = temAparelho ? "Documentos do aparelho" : "Documentos da venda"

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => { if (!ocupado) onOpenChange(v) }}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{titulo}</DialogTitle>
            <DialogDescription>
              Venda {pedidoId} confirmada. Imprima, baixe em PDF ou envie por WhatsApp — {temAparelho ? "um comprovante da venda e um termo de garantia por aparelho." : "comprovante da venda."}
            </DialogDescription>
          </DialogHeader>

          {!cat ? (
            carregando || !erroCarga
              ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>
              : <div className="min-w-0 space-y-2"><p className="text-sm text-destructive" role="alert">{erroCarga}</p><Button size="sm" variant="outline" onClick={() => void carregar()}>Tentar de novo</Button></div>
          ) : (
            <div className="min-w-0 space-y-3">
              {cat.status === "cancelada" || cat.status === "devolvida" ? (
                <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">Venda {cat.status}: os documentos saem marcados “SEM EFEITO”, apenas para consulta.</p>
              ) : null}
              <ul className="min-w-0 space-y-2" aria-label="Documentos da venda">
                {cat.documentos.map((d) => (
                  <li key={d.chave} className={`min-w-0 space-y-2 rounded-xl border border-border p-3 ${d.ref.t === "comprovante" ? "bg-muted/30" : ""}`}>
                    <div className="flex min-w-0 items-start gap-2">
                      <Checkbox id={`doc-${d.chave}`} className="mt-0.5" checked={selecionados.has(d.chave)} onCheckedChange={(v) => toggle(d.chave, v === true)} aria-label={`Selecionar ${d.titulo}`} />
                      <label htmlFor={`doc-${d.chave}`} className="min-w-0 flex-1 cursor-pointer">
                        <span className="block text-sm font-semibold">{d.titulo}</span>
                        <span className="block text-xs text-muted-foreground">{d.detalhe}</span>
                      </label>
                    </div>
                    {"linha" in d.ref && d.ref.t === "garantia" ? (
                      <p className="text-xs text-muted-foreground">IMEI pendente — vincule depois em Cadastros HUB → Aparelhos → Vendas sem IMEI. Número, prazo e datas da garantia não mudam.</p>
                    ) : null}
                    <div className="flex min-w-0 flex-wrap gap-1.5">
                      {d.impressao ? rotulosImpressao(d.ref).map((b) => (
                        <Button key={b.label} size="sm" variant={b.principal ? "default" : "outline"} onClick={() => void imprimir({ ...d.impressao!, formato: b.formato })}>
                          {b.label === "Termo de entrega" ? <FileText className="mr-1.5 h-3.5 w-3.5" /> : <Printer className="mr-1.5 h-3.5 w-3.5" />}{b.label}
                        </Button>
                      )) : null}
                      <Button size="sm" variant="outline" disabled={!!ocupado} aria-label={`Baixar PDF — ${d.titulo}`} onClick={() => void baixar([d.ref], d.chave)}>
                        {ocupado === d.chave ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}PDF
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
                <span className="text-xs text-muted-foreground">{refsSelecionadas.length} de {cat.documentos.length} selecionado(s)</span>
                <Button size="sm" variant="outline" disabled={!!ocupado || refsSelecionadas.length === 0} onClick={() => void baixar(refsSelecionadas, "selecionados")}>
                  {ocupado === "selecionados" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}Baixar selecionados em um PDF
                </Button>
              </div>

              <section className="min-w-0 space-y-2 rounded-xl border border-border p-3" aria-label="Enviar por WhatsApp">
                <p className="flex items-center gap-1.5 text-sm font-semibold"><MessageCircle className="h-4 w-4 text-primary" />Enviar por WhatsApp</p>
                {!cat.whatsapp.configurado ? (
                  <p className="text-xs text-muted-foreground">O WhatsApp oficial desta loja não está configurado. Use “Baixar PDF” ou configure o número no WhatsApp HUB.</p>
                ) : (
                  <>
                    <div className="grid min-w-0 gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor="docs-telefone" className="text-xs">Telefone do cliente ({cat.cliente.nome})</Label>
                        <Input id="docs-telefone" inputMode="tel" autoComplete="off" value={telefone} placeholder="(11) 98765-4321" onChange={(e) => setTelefone(e.target.value)} />
                      </div>
                      <fieldset className="flex min-w-0 gap-3 text-xs" aria-label="Formato do envio">
                        <label className="flex items-center gap-1.5"><input type="radio" name="docs-formato" checked={unificado} onChange={() => setUnificado(true)} />PDF único</label>
                        <label className="flex items-center gap-1.5"><input type="radio" name="docs-formato" checked={!unificado} onChange={() => setUnificado(false)} />Um arquivo por documento</label>
                      </fieldset>
                    </div>
                    {!cat.cliente.telefone ? <p className="text-xs text-muted-foreground">Cliente sem telefone no cadastro: digite o número com DDD.</p> : null}
                    <Button size="sm" disabled={!!ocupado || !telefoneValido || refsSelecionadas.length === 0}
                      onClick={() => setConfirmacao({ modo: "novo", telefone, refs: refsSelecionadas, unificado })}>
                      {ocupado === "whatsapp" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <MessageCircle className="mr-1.5 h-3.5 w-3.5" />}Enviar por WhatsApp
                    </Button>
                  </>
                )}
                {cat.envios.length ? (
                  <div className="min-w-0 space-y-1.5 pt-1">
                    <p className="text-xs font-semibold text-muted-foreground">Envios registrados no WhatsApp HUB</p>
                    <ul className="min-w-0 space-y-1" aria-label="Envios anteriores">
                      {cat.envios.map((e) => (
                        <li key={e.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1.5 text-xs">
                          <span className="min-w-0">{dataHora(e.enviadoEm)} · {e.arquivo} · {e.telefoneMascarado}{e.reenvioDe ? " · reenvio" : ""}{e.enviadoPor ? ` · ${e.enviadoPor}` : ""}</span>
                          {cat.whatsapp.configurado ? (
                            <Button size="sm" variant="ghost" className="h-7" disabled={!!ocupado} onClick={() => setConfirmacao({ modo: "reenvio", envio: e })}>
                              <RotateCcw className="mr-1 h-3.5 w-3.5" />Reenviar
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </section>

              {aviso ? (
                <p className={`flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs ${aviso.tipo === "ok" ? "bg-primary/10 text-foreground" : "bg-destructive/10 text-destructive"}`} role={aviso.tipo === "ok" ? "status" : "alert"}>
                  {aviso.tipo === "ok" ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> : null}{aviso.texto}
                </p>
              ) : null}
            </div>
          )}
          <DialogFooter><Button variant="outline" disabled={!!ocupado} onClick={() => onOpenChange(false)}>Fechar</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirmacao} onOpenChange={(v) => { if (!v) setConfirmacao(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar envio por WhatsApp</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-1 text-sm">
                {confirmacao?.modo === "novo" ? (
                  <>
                    <p>Enviar <b>{confirmacao.refs.length} documento(s)</b> da venda {pedidoId} {confirmacao.unificado || confirmacao.refs.length === 1 ? "em um PDF" : `em ${confirmacao.refs.length} arquivos`} para:</p>
                    <p className="text-base font-semibold text-foreground">{confirmacao.telefone}</p>
                    <p>Confira o número com o cliente. O envio sai pelo WhatsApp oficial da loja e fica registrado no WhatsApp HUB.</p>
                  </>
                ) : confirmacao?.modo === "reenvio" ? (
                  <>
                    <p>Reenviar <b>{confirmacao.envio.arquivo}</b> para o mesmo número do envio original ({confirmacao.envio.telefoneMascarado})?</p>
                    <p>O documento é gerado de novo a partir da venda, sem alterar nada.</p>
                  </>
                ) : null}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmarEnvio()}>{confirmacao?.modo === "reenvio" ? "Confirmar reenvio" : "Confirmar envio"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
