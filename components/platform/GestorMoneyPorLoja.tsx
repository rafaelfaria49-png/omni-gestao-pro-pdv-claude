"use client"
import { useCallback, useEffect, useState } from "react"
import { isClientStoreId } from "@/lib/store-defaults"
import type { LiberacaoDaLoja } from "@/lib/gestor-money/liberacao/servico"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"

const numero = (n: number) => n.toLocaleString("pt-BR")
type Rascunho = { ativo: boolean; whatsapp: boolean; teto: string }
const rascunhoDe = (l: LiberacaoDaLoja): Rascunho => ({ ativo: l.ativo, whatsapp: l.whatsapp, teto: l.leiturasIaMes === null ? "" : String(l.leiturasIaMes) })

/** Gestor Money de cada loja: liberar, WhatsApp do assistente e leituras de IA do mês. */
export function GestorMoneyPorLoja({ versao, onSaved }: { versao: number; onSaved: () => Promise<void> }) {
  const [lojas, setLojas] = useState<LiberacaoDaLoja[] | null>(null)
  const [ligado, setLigado] = useState(true)
  const [selecionada, setSelecionada] = useState("")
  const [dados, setDados] = useState<Rascunho | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [mensagem, setMensagem] = useState("")

  const carregar = useCallback(async () => {
    const r = await fetch("/api/platform/gestor-money", { cache: "no-store" })
    const corpo = await r.json().catch(() => null) as { ok?: boolean; ligado?: boolean; lojas?: LiberacaoDaLoja[]; error?: string } | null
    if (!r.ok || !corpo?.ok || !corpo.lojas) throw new Error(corpo?.error ?? "Não foi possível consultar as liberações.")
    setLigado(corpo.ligado !== false); setLojas(corpo.lojas)
    return corpo.lojas
  }, [])
  useEffect(() => { void carregar().catch((e: Error) => setMensagem(e.message)) }, [carregar, versao])

  const loja = lojas?.find((l) => l.storeId === selecionada)
  const tetoValido = dados !== null && (dados.teto === "" || (/^\d{1,6}$/.test(dados.teto) && Number(dados.teto) <= 100_000))
  const antes = loja && rascunhoDe(loja)
  const mudou = Boolean(antes && dados && (antes.ativo !== dados.ativo || antes.whatsapp !== dados.whatsapp || antes.teto !== dados.teto))
  const grupos = [
    { rotulo: "Lojas de clientes", itens: lojas?.filter((l) => isClientStoreId(l.storeId)) ?? [] },
    { rotulo: "Suas lojas", itens: lojas?.filter((l) => !isClientStoreId(l.storeId)) ?? [] },
  ].filter((g) => g.itens.length > 0)

  async function salvar() {
    if (!loja || !dados) return
    setOcupado(true); setMensagem("")
    try {
      const r = await fetch("/api/platform/gestor-money", { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: loja.storeId, ativo: dados.ativo, whatsapp: dados.ativo && dados.whatsapp, leiturasIaMes: dados.teto === "" ? null : Number(dados.teto) }) })
      const corpo = await r.json().catch(() => null) as { ok?: boolean; error?: string; financeiroLiberado?: boolean } | null
      if (!r.ok || !corpo?.ok) throw new Error(corpo?.error ?? "Não foi possível salvar. Nada foi mudado.")
      setMensagem(dados.ativo ? `Gestor Money salvo para ${loja.nome}.${corpo.financeiroLiberado ? " O módulo Financeiro também foi liberado." : ""}` : `Gestor Money desligado para ${loja.nome}. Os lançamentos continuam guardados.`)
      const novas = await carregar().catch(() => null), nova = novas?.find((l) => l.storeId === loja.storeId)
      if (nova) setDados(rascunhoDe(nova))
      await onSaved().catch(() => {})
    } catch (e) { setMensagem(e instanceof Error ? e.message : "Falha de conexão.") } finally { setOcupado(false); setConfirmando(false) }
  }

  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-5" data-testid="gestor-money-por-loja">
      <h2 className="font-semibold">Gestor Money por loja</h2>
      {!ligado ? <p className="text-sm text-muted-foreground">O Gestor Money está desligado neste servidor.</p> : <>
        <Label htmlFor="gm-loja">Unidade</Label>
        <select id="gm-loja" disabled={!lojas} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={selecionada}
          onChange={(e) => { const l = lojas?.find((x) => x.storeId === e.target.value); setSelecionada(e.target.value); setMensagem(""); setDados(l ? rascunhoDe(l) : null) }}>
          <option value="">Selecione uma loja</option>
          {grupos.map((g) => <optgroup key={g.rotulo} label={g.rotulo}>{g.itens.map((l) => <option key={l.storeId} value={l.storeId}>{l.nome}{l.ativo ? " (liberado)" : ""}</option>)}</optgroup>)}
        </select>
        {loja && dados && <>
          {loja.peloServidor && <p className="rounded-md border border-border bg-muted/30 p-3 text-sm">Esta loja já usa o Gestor Money, liberada direto no servidor. Por aqui não dá para desligar.</p>}
          <div className="divide-y divide-border rounded-md border border-border">
            <div className="flex items-center justify-between gap-4 p-3"><Label htmlFor="gm-ativo" className="min-w-0 flex-col items-start gap-0.5">Gestor Money liberado<span className="text-sm font-normal text-muted-foreground">Cria o perfil da empresa e dá acesso a quem administra a loja.</span></Label>
              <Switch id="gm-ativo" checked={dados.ativo} disabled={ocupado || loja.peloServidor} onCheckedChange={(ativo) => setDados({ ...dados, ativo })} /></div>
            <div className="flex items-center justify-between gap-4 p-3"><Label htmlFor="gm-whatsapp" className="min-w-0 flex-col items-start gap-0.5">Assistente pelo WhatsApp<span className="text-sm font-normal text-muted-foreground">Cada pessoa vincula o próprio número, com código.</span></Label>
              <Switch id="gm-whatsapp" checked={dados.ativo && dados.whatsapp} disabled={ocupado || !dados.ativo} onCheckedChange={(whatsapp) => setDados({ ...dados, whatsapp })} /></div>
            <div className="space-y-2 p-3"><Label htmlFor="gm-teto">Leituras de IA por mês</Label>
              <Input id="gm-teto" inputMode="numeric" placeholder={`${numero(loja.tetoDoPlano)}, do plano ${loja.plano.toLowerCase()}`} value={dados.teto} disabled={ocupado} aria-invalid={!tetoValido} onChange={(e) => setDados({ ...dados, teto: e.target.value.replace(/\D/g, "") })} className="max-w-xs" />
              <p className="text-sm text-muted-foreground">{tetoValido ? "Em branco vale o do plano. Zero desliga a IA; o assistente segue por texto." : "Use um número até 100.000."}</p></div>
          </div>
          {loja.ativo && <p className="text-sm text-muted-foreground">Este mês: {numero(loja.usadasNoMes)} de {numero(loja.teto)} leituras. {loja.pessoas === 1 ? "1 pessoa com acesso." : `${numero(loja.pessoas)} pessoas com acesso.`}</p>}
          <Button disabled={ocupado || !mudou || !tetoValido} onClick={() => setConfirmando(true)}>Salvar Gestor Money</Button>
        </>}
      </>}
      {mensagem && <p role="status" className="text-sm">{mensagem}</p>}
      <AlertDialog open={confirmando} onOpenChange={(aberto) => !aberto && !ocupado && setConfirmando(false)}>
        <AlertDialogContent className="border-border bg-card text-foreground sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{antes?.ativo && !dados?.ativo ? "Desligar" : antes?.ativo ? "Mudar" : "Liberar"} o Gestor Money de {loja?.nome}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                {dados?.ativo ? <>
                  {!antes?.ativo && <p>A loja passa a ver o Gestor Money. Se o módulo Financeiro estiver desligado para ela, ele também é liberado.</p>}
                  <p>WhatsApp do assistente: {dados.whatsapp ? "ligado" : "desligado"}. IA: até {numero(dados.teto === "" ? loja?.tetoDoPlano ?? 0 : Number(dados.teto))} leituras por mês.</p>
                </> : <p>A equipe deixa de ver o perfil da empresa no Gestor Money, também pelo WhatsApp. Nada é apagado: ao liberar de novo, tudo volta.</p>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={ocupado}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={ocupado} onClick={(e) => { e.preventDefault(); void salvar() }}>{ocupado ? "Salvando…" : "Confirmar"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
