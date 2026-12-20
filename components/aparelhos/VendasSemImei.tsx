"use client"

/**
 * Vendas sem IMEI — identificação posterior (PDV-APARELHO-IMEI-OPCIONAL-001).
 * Lista as linhas de aparelho vendidas sem a unidade e vincula o IMEI exato: a garantia é emitida
 * pelo servidor e NENHUM estoque é movimentado (o saldo já saiu na venda).
 */
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { AlertTriangle, FileText, Loader2, Printer, RefreshCw, Smartphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { useClienteSearch } from "@/lib/hooks/use-cliente-search"
import type { VendaComPendencia } from "@/lib/aparelhos/identificar-pendente"
import { abrirDocumento, apiAparelhos, type AparelhoDTO } from "./api"
import { formatDateKeyBr } from "@/lib/aparelhos/warranty"
import { EmptyState, FieldLabel, Pill, brl, dataHoraBr, inputCls } from "./parts"

type Alvo = { venda: VendaComPendencia; linha: VendaComPendencia["linhas"][number] }

export function VendasSemImei({ storeId, reload, onChanged }: { storeId: string; reload: number; onChanged: () => void }) {
  const [vendas, setVendas] = useState<VendaComPendencia[] | null>(null)
  const [alvo, setAlvo] = useState<Alvo | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let vivo = true
    apiAparelhos<{ ok: true; vendas: VendaComPendencia[] }>(storeId, "/venda/pendentes")
      .then((r) => { if (vivo) setVendas(r.vendas) })
      .catch((e) => toast.error(e.message))
    return () => { vivo = false }
  }, [storeId, reload, tick])

  if (!vendas) return <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando vendas sem IMEI…</div>
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Aparelhos vendidos sem escolher o IMEI. Identifique para emitir a garantia — o estoque não muda.</p>
        <Button size="sm" variant="outline" onClick={() => setTick((n) => n + 1)}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Atualizar</Button>
      </div>
      {vendas.length === 0 && <EmptyState icon={<Smartphone className="h-5 w-5" />} title="Nenhuma venda aguardando IMEI">Tudo identificado.</EmptyState>}
      <ul className="grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-2">
        {vendas.flatMap((v) => v.linhas.map((l) => (
          <li key={`${v.pedidoId}-${l.index}`} className="min-w-0 rounded-xl border border-border bg-card p-4">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{l.name}</p>
                <p className="text-xs text-muted-foreground">{v.pedidoId} · {dataHoraBr(v.at)} · {brl(l.unitPrice)}</p>
                <p className="text-xs text-muted-foreground">Cliente: {v.clienteNome || "não identificado"} · vendido por {l.operador || "—"}</p>
              </div>
              <Pill tone="warning"><AlertTriangle className="h-3 w-3" />IMEI pendente</Pill>
            </div>
            {l.garantia ? (
              <p className="mt-2 text-xs text-muted-foreground">Garantia <span className="font-mono text-foreground">{l.garantia.numeroGarantia}</span> · {l.garantia.contratualDias > 0 ? `90 dias legais + ${l.garantia.contratualDias} contratuais = ${90 + l.garantia.contratualDias} dias` : "90 dias legais"} · até <b className="text-foreground">{formatDateKeyBr(l.garantia.coberturaFim)}</b> (desde a venda em {formatDateKeyBr(l.garantia.dataVenda)})</p>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">Garantia emitida ao identificar, contada desde a data da venda.</p>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => setAlvo({ venda: v, linha: l })}>Identificar IMEI</Button>
              {l.garantia && <>
                <Button size="sm" variant="outline" onClick={() => abrirDocumento(storeId, { tipo: "termo_garantia", formato: "a4", pedidoId: v.pedidoId, linha: String(l.index) }).catch((e) => toast.error(e.message))}><Printer className="mr-1.5 h-3.5 w-3.5" />Termo A4</Button>
                <Button size="sm" variant="outline" onClick={() => abrirDocumento(storeId, { tipo: "termo_garantia", formato: "80mm", pedidoId: v.pedidoId, linha: String(l.index) }).catch((e) => toast.error(e.message))}><Printer className="mr-1.5 h-3.5 w-3.5" />Termo 80 mm</Button>
              </>}
              <Button size="sm" variant="outline" onClick={() => abrirDocumento(storeId, { tipo: "comprovante_venda", formato: "80mm", pedidoId: v.pedidoId }).catch((e) => toast.error(e.message))}><FileText className="mr-1.5 h-3.5 w-3.5" />Comprovante</Button>
            </div>
          </li>
        )))}
      </ul>
      <IdentificarDialog storeId={storeId} alvo={alvo} onClose={() => setAlvo(null)} onDone={() => { setAlvo(null); setTick((n) => n + 1); onChanged() }} />
    </div>
  )
}

function IdentificarDialog({ storeId, alvo, onClose, onDone }: { storeId: string; alvo: Alvo | null; onClose: () => void; onDone: () => void }) {
  const [unidades, setUnidades] = useState<AparelhoDTO[] | null>(null)
  const [sel, setSel] = useState<string>("")
  const [dias, setDias] = useState("0")
  const [clienteQ, setClienteQ] = useState("")
  const [cliente, setCliente] = useState<{ id: string; name: string } | null>(null)
  const [enviando, setEnviando] = useState(false)
  const { clientes } = useClienteSearch(clienteQ, storeId)
  const produtoId = alvo?.linha.produtoId ?? ""
  useEffect(() => {
    if (!alvo) return
    setSel(""); setDias("0"); setCliente(null); setClienteQ(""); setUnidades(null)
    apiAparelhos<{ ok: true; itens: AparelhoDTO[] }>(storeId, "/venda?q=")
      .then((r) => setUnidades(r.itens.filter((a) => a.produtoId === produtoId)))
      .catch((e) => toast.error(e.message))
  }, [alvo, storeId, produtoId])
  const precisaCliente = !!alvo && !alvo.venda.clienteId
  const podeEnviar = !!sel && (!precisaCliente || !!cliente) && !enviando && /^\d+$/.test(dias)
  const titulo = useMemo(() => alvo ? `${alvo.linha.name} · ${alvo.venda.pedidoId}` : "", [alvo])

  async function enviar() {
    if (!alvo || !podeEnviar) return
    setEnviando(true)
    try {
      const r = await apiAparelhos<{ ok: true; numeroGarantia: string | null }>(storeId, "/venda/pendentes", {
        method: "POST",
        body: { pedidoId: alvo.venda.pedidoId, lineIndex: alvo.linha.index, aparelhoId: sel, contratualDias: Number(dias), ...(cliente ? { clienteId: cliente.id } : {}) },
      })
      toast.success(`IMEI vinculado${r.numeroGarantia ? ` · garantia ${r.numeroGarantia}` : ""}.`)
      onDone()
    } catch (e) { toast.error((e as Error).message) } finally { setEnviando(false) }
  }

  return (
    <Dialog open={!!alvo} onOpenChange={(v) => { if (!v && !enviando) onClose() }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Identificar IMEI</DialogTitle>
          <DialogDescription>{titulo}</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          <div>
            <FieldLabel htmlFor="ident-unidade">Unidade disponível deste modelo</FieldLabel>
            {!unidades ? <p className="text-sm text-muted-foreground">Carregando…</p> : unidades.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma unidade disponível deste modelo. Cadastre e libere o aparelho em Aparelhos.</p>
            ) : (
              <select id="ident-unidade" className={inputCls} value={sel} onChange={(e) => setSel(e.target.value)}>
                <option value="">Selecione…</option>
                {unidades.map((a) => <option key={a.id} value={a.id}>{a.codigoInterno} · {a.imei1 || a.serial} · {a.cor || ""}</option>)}
              </select>
            )}
          </div>
          {alvo?.linha.garantia ? (
            <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              Garantia preservada: <span className="font-mono text-foreground">{alvo.linha.garantia.numeroGarantia}</span> — {alvo.linha.garantia.contratualDias > 0 ? `90 dias legais (inclusos) + ${alvo.linha.garantia.contratualDias} contratuais adicionais` : "90 dias legais"}, até {formatDateKeyBr(alvo.linha.garantia.coberturaFim)}. Nada muda ao vincular o IMEI; o termo reimpresso passa a mostrar o IMEI.
            </p>
          ) : (
            <div>
              <FieldLabel htmlFor="ident-dias">Garantia contratual adicional (dias)</FieldLabel>
              <input id="ident-dias" inputMode="numeric" className={inputCls} value={dias} onChange={(e) => setDias(e.target.value.replace(/\D/g, ""))} />
              <p className="mt-1 text-xs text-muted-foreground">90 dias legais estão sempre incluídos; o valor acima é adicional. Contagem desde a data da venda original.</p>
            </div>
          )}
          {precisaCliente && (
            <div>
              <FieldLabel htmlFor="ident-cliente">Cliente titular da garantia</FieldLabel>
              {cliente ? (
                <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">{cliente.name}<Button size="sm" variant="ghost" onClick={() => setCliente(null)}>Trocar</Button></div>
              ) : (
                <>
                  <input id="ident-cliente" className={inputCls} value={clienteQ} onChange={(e) => setClienteQ(e.target.value)} placeholder="Nome, CPF ou telefone" />
                  <ul className={cn("mt-1 max-h-40 overflow-y-auto rounded-lg border border-border", clientes.length === 0 && "hidden")}>
                    {clientes.map((c) => (
                      <li key={c.id}><button type="button" className="w-full px-3 py-1.5 text-left text-sm hover:bg-muted" onClick={() => setCliente({ id: c.id, name: c.name })}>{c.name}</button></li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={enviando}>Cancelar</Button>
          <Button onClick={() => void enviar()} disabled={!podeEnviar}>{enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Vincular IMEI</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
