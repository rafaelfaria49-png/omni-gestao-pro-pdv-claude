"use client"

import { useState, type ReactNode } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { botao, campo, corDoTom, Etiqueta, type WaEtiqueta } from "./comum"

/** Cores que a loja pode dar às etiquetas. Ficam gravadas no cadastro; não são cores do tema. */
const CORES: [string, string][] = [
  ["#10b981", "verde"], ["#3b82f6", "azul"], ["#8b5cf6", "roxo"], ["#f59e0b", "amarelo"],
  ["#ef4444", "vermelho"], ["#ec4899", "rosa"], ["#14b8a6", "turquesa"], ["#f97316", "laranja"],
]

export function EtiquetasModal({ etiquetas, onFechar, onMudou, apiHeaders }: {
  etiquetas: WaEtiqueta[]
  onFechar: () => void
  onMudou: () => void
  apiHeaders: Record<string, string>
}) {
  const [editando, setEditando] = useState<WaEtiqueta | null>(null)
  const [nome, setNome] = useState("")
  const [cor, setCor] = useState(CORES[0][0])
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState("")
  const [excluir, setExcluir] = useState<WaEtiqueta | null>(null)

  const limpar = () => { setEditando(null); setNome(""); setCor(CORES[0][0]); setErro("") }
  async function chamar(url: string, method: string, body?: object): Promise<boolean> {
    setOcupado(true)
    setErro("")
    try {
      const res = await fetch(url, { method, headers: apiHeaders, ...(body ? { body: JSON.stringify(body) } : {}) })
      if (res.ok) { onMudou(); return true }
      setErro(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Não consegui salvar. Tente de novo.")
    } catch {
      setErro("Sem conexão. Tente de novo.")
    } finally {
      setOcupado(false)
    }
    return false
  }
  async function salvar() {
    if (!nome.trim()) return setErro("Escreva o nome da etiqueta.")
    const corpo = { nome: nome.trim(), cor }
    if (await (editando ? chamar(`/api/whatsapp/etiquetas/${editando.id}`, "PATCH", corpo) : chamar("/api/whatsapp/etiquetas", "POST", corpo))) limpar()
  }

  let conteudo: ReactNode
  if (excluir) {
    conteudo = (
      <div className="min-w-0">
        <p className="text-sm text-foreground">Excluir a etiqueta <strong>{excluir.nome}</strong>? Ela sai de todas as conversas.</p>
        <div className="mt-4 flex gap-2">
          <button type="button" className={cn(botao.contorno, "flex-1")} disabled={ocupado} onClick={() => setExcluir(null)}>Cancelar</button>
          <button type="button" className={cn(botao.principal, "flex-1 bg-destructive text-destructive-foreground hover:bg-destructive/90")} disabled={ocupado} onClick={async () => { if (await chamar(`/api/whatsapp/etiquetas/${excluir.id}`, "DELETE")) { setExcluir(null); limpar() } }}>Excluir</button>
        </div>
      </div>
    )
  } else {
    conteudo = (
      <div className="min-w-0 space-y-4">
        <form className="min-w-0 space-y-3" onSubmit={(e) => { e.preventDefault(); void salvar() }}>
          <label className="block text-sm font-medium text-foreground">{editando ? "Mudar etiqueta" : "Nova etiqueta"}
            <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Cliente antiga" className={cn(campo, "mt-1.5 h-11 w-full px-3.5 font-normal")} />
          </label>
          <div role="group" aria-label="Cor" className="flex flex-wrap gap-1">
            {CORES.map(([valor, nomeCor]) => (
              <button key={valor} type="button" aria-label={nomeCor} aria-pressed={cor === valor} onClick={() => setCor(valor)} className={cn("flex size-11 items-center justify-center rounded-full border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", cor === valor ? "border-foreground" : "border-transparent")}>
                <span className="size-6 rounded-full" style={{ backgroundColor: valor }} />
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={ocupado} className={cn(botao.principal, "flex-1")}>{editando ? "Salvar" : "Criar etiqueta"}</button>
            {editando && <button type="button" onClick={limpar} className={botao.contorno}>Cancelar</button>}
          </div>
        </form>
        {etiquetas.length > 0 && (
          <ul className="min-w-0 divide-y divide-border border-t border-border">
            {etiquetas.map((e) => (
              <li key={e.id} className="flex min-w-0 items-center justify-between gap-2 py-1">
                <Etiqueta etiqueta={e} className="flex-1" />
                <button type="button" className={botao.texto} onClick={() => { setEditando(e); setNome(e.nome); setCor(e.cor) }}>Mudar</button>
                <button type="button" className={botao.texto} onClick={() => setExcluir(e)}>Excluir</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto) onFechar() }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Etiquetas</DialogTitle>
          <DialogDescription>Servem para separar as conversas do seu jeito. O cliente não vê.</DialogDescription>
        </DialogHeader>
        {erro && <p role="alert" className={cn("text-sm font-medium", corDoTom.problema)}>{erro}</p>}
        {conteudo}
      </DialogContent>
    </Dialog>
  )
}
