"use client"
import { useState } from "react"
import { MODULES, resolveStoreModules, type AccessModule } from "@/lib/auth/access-policy"
import { isClientStoreId } from "@/lib/store-defaults"
import { modulosDoPacote, PACOTES_CLIENTE, pacoteDosModulos } from "@/lib/comercial/pacotes-cliente"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"

const MODULE_LABELS: Record<AccessModule, string> = { home: "Início", pdv: "PDV Clássico", sales: "Vendas", cash: "Caixa e histórico", catalog: "Cadastros", stock: "Estoque", reports: "Relatórios", settings: "Configurações", service: "Assistência técnica", deviceCatalog: "Catálogo de aparelhos", ai: "IA Mestre", agent: "Omni Agent", marketing: "Marketing", marketplace: "Marketplace", accountant: "Contador", whatsapp: "WhatsApp", finance: "Financeiro completo", fiscal: "Fiscal", experiments: "Experimentos" }

export type LojaLiberacao = { id: string; name: string; moduleAccess: unknown }

/** Módulos que cada loja pode usar. Salvar exige confirmar o que entra e o que sai. */
export function LiberacaoPorLoja({ stores, onSaved }: { stores: LojaLiberacao[]; onSaved: () => Promise<void> }) {
  const [selected, setSelected] = useState("")
  const [modules, setModules] = useState<AccessModule[]>([])
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")

  const store = stores.find((s) => s.id === selected)
  const atuais = store ? resolveStoreModules(store.moduleAccess) : []
  const entram = modules.filter((m) => !atuais.includes(m))
  const saem = atuais.filter((m) => !modules.includes(m))
  const propria = Boolean(store) && !isClientStoreId(selected)
  const nome = store?.name || selected
  const nomes = (lista: AccessModule[]) => lista.map((m) => MODULE_LABELS[m]).join(", ")
  const grupos = [
    { label: "Lojas de clientes", itens: stores.filter((s) => isClientStoreId(s.id)) },
    { label: "Suas lojas", itens: stores.filter((s) => !isClientStoreId(s.id)) },
  ].filter((g) => g.itens.length > 0)

  async function salvar() {
    setBusy(true); setMessage("")
    try {
      const r = await fetch(`/api/platform/stores/${encodeURIComponent(selected)}/access`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: 1, modules }) })
      if (!r.ok) throw new Error()
      setMessage(`Liberação de ${nome} atualizada. A mudança já vale para a equipe da loja.`)
      await onSaved().catch(() => {})
    } catch { setMessage("Não foi possível atualizar a liberação.") } finally { setBusy(false); setConfirming(false) }
  }

  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-5">
      <h2 className="font-semibold">Liberação por loja</h2>
      <Label htmlFor="pilot-policy-store">Unidade</Label>
      <select id="pilot-policy-store" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={selected} onChange={(e) => { setSelected(e.target.value); setMessage(""); setModules(resolveStoreModules(stores.find((s) => s.id === e.target.value)?.moduleAccess)) }}>
        <option value="">Selecione uma loja</option>
        {grupos.map((g) => <optgroup key={g.label} label={g.label}>{g.itens.map((s) => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}</optgroup>)}
      </select>
      {store && <>
        {propria && <p className="rounded-md border border-border bg-muted/30 p-3 text-sm">Esta é uma loja sua, não de cliente. O que for desmarcado aqui some para a equipe dela.</p>}
        {store.moduleAccess === null && <p className="text-sm text-muted-foreground">Hoje esta loja usa todos os módulos, inclusive os que forem criados depois. Se você desmarcar algum, ela passa a usar só a lista marcada.</p>}
        {!propria && <div role="group" aria-label="Pacote pronto" className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Pacote pronto:</span>
          {PACOTES_CLIENTE.map((p) => <Button key={p.id} type="button" size="sm" variant={pacoteDosModulos(modules) === p.id ? "default" : "outline"} aria-pressed={pacoteDosModulos(modules) === p.id} title={p.resumo} onClick={() => setModules(modulosDoPacote(p.id))}>{p.nome}</Button>)}
        </div>}
        <div className="grid gap-3 sm:grid-cols-3">{MODULES.map((m) => <label key={m} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={modules.includes(m)} onChange={(e) => setModules((old) => e.target.checked ? [...old, m] : old.filter((v) => v !== m))} />{MODULE_LABELS[m]}</label>)}</div>
        <p className="text-xs text-muted-foreground">A liberação conserva os gates técnicos e as permissões dos funcionários.</p>
        <Button disabled={busy || (!entram.length && !saem.length)} onClick={() => setConfirming(true)}>Salvar liberação</Button>
      </>}
      {message && <p role="status" className="text-sm">{message}</p>}
      <AlertDialog open={confirming} onOpenChange={(open) => !open && !busy && setConfirming(false)}>
        <AlertDialogContent className="border-border bg-card text-foreground sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Mudar o que {nome} pode usar?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                {saem.length > 0 && <p><strong className="text-destructive">Deixa de usar:</strong> {nomes(saem)}.</p>}
                {entram.length > 0 && <p><strong className="text-foreground">Passa a usar:</strong> {nomes(entram)}.</p>}
                <p>{propria ? "Esta é uma loja sua. " : ""}A mudança vale na hora para todos os funcionários da loja.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void salvar() }}>{busy ? "Salvando…" : "Confirmar mudança"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
