"use client"

/** WhatsApp HUB · Respostas prontas: textos que o atendente escolhe na conversa. Nenhuma sai sozinha. */
import { useCallback, useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { botao, campo, corDoTom, type WaQuickReply } from "./hub/comum"

type Formulario = Omit<WaQuickReply, "id">
const VAZIO: Formulario = { shortcut: "", title: "", body: "", category: "", ativo: true }
const semBarra = (s: string) => s.replace(/^\//, "")
const rotulo = "block min-w-0 text-sm font-medium text-foreground"
const entrada = cn(campo, "mt-1.5 h-11 w-full px-3.5 font-normal")

function FormularioResposta({ resposta, apiHeaders, onFechar, onSalvou }: {
  resposta: WaQuickReply | null
  apiHeaders: Record<string, string>
  onFechar: () => void
  onSalvou: () => void
}) {
  const [form, setForm] = useState<Formulario>(resposta ?? VAZIO)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState("")
  const [excluindo, setExcluindo] = useState(false)
  const mudar = (parte: Partial<Formulario>) => setForm((f) => ({ ...f, ...parte }))

  async function chamar(metodo: "POST" | "PATCH" | "DELETE", corpo?: Formulario) {
    setOcupado(true)
    setErro("")
    try {
      const res = await fetch(resposta ? `/api/whatsapp/quick-replies/${resposta.id}` : "/api/whatsapp/quick-replies", {
        method: metodo, headers: apiHeaders, ...(corpo ? { body: JSON.stringify(corpo) } : {}),
      })
      if (res.ok) { onSalvou(); return onFechar() }
      setErro(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Não consegui salvar. Tente de novo.")
    } catch {
      setErro("Sem conexão. Tente de novo.")
    } finally {
      setOcupado(false)
    }
  }
  function salvar() {
    const corpo = {
      title: form.title.trim(), shortcut: semBarra(form.shortcut).trim(), body: form.body.trim(), category: form.category.trim(), ativo: form.ativo,
    }
    if (!corpo.title) return setErro("Escreva o nome da resposta.")
    if (!corpo.shortcut) return setErro("Escreva o atalho.")
    if (!corpo.body) return setErro("Escreva a mensagem.")
    void chamar(resposta ? "PATCH" : "POST", corpo)
  }

  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto) onFechar() }}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto bg-card sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{excluindo ? "Excluir resposta?" : resposta ? "Editar resposta" : "Nova resposta"}</DialogTitle>
          <DialogDescription>{excluindo ? `"${resposta?.title}" some da lista. Não dá para desfazer.` : "Só sai quando alguém escolher e enviar na conversa."}</DialogDescription>
        </DialogHeader>
        {erro && <p role="alert" className={cn("text-sm font-medium", corDoTom.problema)}>{erro}</p>}
        {excluindo ? (
          <div className="flex min-w-0 gap-2">
            <button type="button" disabled={ocupado} onClick={() => setExcluindo(false)} className={cn(botao.contorno, "flex-1")}>Cancelar</button>
            <button type="button" disabled={ocupado} onClick={() => void chamar("DELETE")} className={cn(botao.principal, "flex-1 bg-destructive text-destructive-foreground hover:bg-destructive/90")}>Excluir</button>
          </div>
        ) : (
          <form className="min-w-0 space-y-4" onSubmit={(e) => { e.preventDefault(); salvar() }}>
            <label className={rotulo}>Nome<input className={entrada} value={form.title} placeholder="Garantia" onChange={(e) => mudar({ title: e.target.value })} /></label>
            <label className={rotulo}>Atalho
              <input className={entrada} value={semBarra(form.shortcut)} placeholder="garantia" onChange={(e) => mudar({ shortcut: e.target.value.replace(/\s/g, "") })} />
              <span className="mt-1 block text-[13px] font-normal text-muted-foreground">Na conversa, escreva /{semBarra(form.shortcut) || "garantia"} para achar rápido.</span>
            </label>
            <label className={rotulo}>Mensagem<textarea rows={5} className={cn(campo, "field-sizing-content mt-1.5 max-h-[40vh] w-full px-3.5 py-2.5 font-normal leading-normal")} value={form.body} onChange={(e) => mudar({ body: e.target.value })} /></label>
            <label className="flex min-h-11 min-w-0 cursor-pointer items-center justify-between gap-4 text-sm font-medium text-foreground">Mostrar na conversa<Switch checked={form.ativo} onCheckedChange={(v) => mudar({ ativo: v })} /></label>
            <div className="flex min-w-0 gap-2">
              <button type="submit" disabled={ocupado} className={cn(botao.principal, "flex-1")}>{ocupado ? "Salvando…" : "Salvar"}</button>
              {resposta && <button type="button" disabled={ocupado} onClick={() => setExcluindo(true)} className={botao.texto}>Excluir</button>}
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function WhatsAppRespostasRapidasPanel({ apiHeaders }: { apiHeaders: Record<string, string> }) {
  const [respostas, setRespostas] = useState<WaQuickReply[] | null>(null)
  const [falhou, setFalhou] = useState(false)
  const [aberta, setAberta] = useState<WaQuickReply | "nova" | null>(null)

  const carregar = useCallback(async () => {
    setFalhou(false)
    const dados = await fetch("/api/whatsapp/quick-replies", { headers: apiHeaders })
      .then((r) => (r.ok ? (r.json() as Promise<{ quickReplies?: WaQuickReply[] }>) : null), () => null)
      .catch(() => null)
    if (dados) setRespostas(dados.quickReplies ?? [])
    else setFalhou(true)
  }, [apiHeaders])
  useEffect(() => { void carregar() }, [carregar])

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-lg font-semibold text-foreground">Respostas prontas</h2>
          <p className="mt-1 text-sm text-muted-foreground">Textos para usar na conversa sem digitar tudo de novo.</p>
        </div>
        <button type="button" onClick={() => setAberta("nova")} className={botao.principal}>Nova resposta</button>
      </div>
      {falhou ? (
        <div className="py-8 text-center text-sm text-muted-foreground">
          <p>Não consegui abrir as respostas.</p>
          <button type="button" onClick={() => void carregar()} className={cn(botao.contorno, "mt-3")}>Tentar de novo</button>
        </div>
      ) : !respostas ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">Carregando…</p>
        : !respostas.length ? <p className="py-8 text-center text-sm text-muted-foreground">Crie a primeira: horário de funcionamento, endereço ou garantia costumam ajudar.</p> : (
          <ul className="min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {respostas.map((r) => (
              <li key={r.id} className="min-w-0">
                <button type="button" onClick={() => setAberta(r)} className="block w-full min-w-0 px-4 py-3.5 text-left hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <span className="flex min-w-0 items-baseline justify-between gap-3">
                    <span className="truncate text-[15px] font-semibold text-foreground">{r.title}</span>
                    <span className="shrink-0 text-[13px] text-muted-foreground">{r.ativo ? `/${semBarra(r.shortcut)}` : "Escondida"}</span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 break-words text-sm text-muted-foreground">{r.body}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      {aberta && <FormularioResposta resposta={aberta === "nova" ? null : aberta} apiHeaders={apiHeaders} onFechar={() => setAberta(null)} onSalvou={() => void carregar()} />}
    </div>
  )
}
