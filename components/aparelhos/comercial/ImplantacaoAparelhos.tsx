"use client"

/**
 * Implantação no painel de Aparelhos (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · ADR-0026):
 * - "Identificar código": IMEI, série ou código interno (APA-…) pela lista existente (`GET /api/aparelhos?q=`),
 *   sempre com identificadores mascarados;
 * - "Regularizar aparelho vendido antes da implantação" (venda retroativa, cenário D):
 *   `POST /api/comercial/aparelhos/regularizar-venda`. Não cria estoque, caixa nem venda.
 */
import { useState } from "react"
import { toast } from "sonner"
import { AlertTriangle, FileClock, Loader2, ScanSearch } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { maskImei, maskSerial, validateImei } from "@/lib/aparelhos/imei"
import { APARELHO_CONDICOES, APARELHO_CONDICAO_LABEL } from "@/lib/aparelhos/lifecycle"
import { formatDateKeyBr, isDateKey, localDateKey, rotuloPrazo } from "@/lib/aparelhos/warranty"
import { useStoreBusiness } from "@/lib/use-store-business"
import { apiAparelhos, type AparelhoDTO, type AparelhoPermissions, type Lista, type PoliticaAparelhos } from "../api"
import { FieldLabel, ImeiInput, StatusPill, inputCls } from "../parts"
import { useReiniciarAoAbrir } from "../use-reiniciar-ao-abrir"
import { apiComercial, novoOperationId } from "./api"

/* ───── Identificar código ───── */

/** Identificadores para exibição: nunca o número completo (o servidor já mascara para quem não tem permissão). */
export function identificadoresMascarados(a: Pick<AparelhoDTO, "imei1" | "serial" | "identificadoresMascarados">): { imei: string; serial: string } {
  if (a.identificadoresMascarados) return { imei: a.imei1 ?? "", serial: a.serial ?? "" }
  return { imei: maskImei(a.imei1), serial: maskSerial(a.serial) }
}

export function IdentificarCodigo({ storeId, onFicha }: { storeId: string; onFicha: (id: string) => void }) {
  const [q, setQ] = useState("")
  const [res, setRes] = useState<{ consulta: string; itens: AparelhoDTO[] } | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [buscando, setBuscando] = useState(false)

  async function buscar() {
    const consulta = q.trim()
    if (consulta.length < 3 || buscando) { if (consulta.length < 3) setErro("Digite ao menos 3 caracteres do IMEI, da série ou do código."); return }
    setBuscando(true)
    try {
      const r = await apiAparelhos<Lista>(storeId, `?q=${encodeURIComponent(consulta)}&pageSize=10`)
      setRes({ consulta, itens: r.itens }); setErro(null)
    } catch (e) { setErro((e as Error).message) } finally { setBuscando(false) }
  }

  return (
    <section aria-label="Identificar código" className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3">
      <form className="flex min-w-0 gap-2" onSubmit={(e) => { e.preventDefault(); void buscar() }}>
        <label htmlFor="apa-identificar" className="sr-only">IMEI, número de série ou código interno</label>
        <input id="apa-identificar" type="search" autoComplete="off" className={cn(inputCls, "min-w-0 flex-1")} value={q}
          onChange={(e) => setQ(e.target.value)} placeholder="Identificar: IMEI, série ou APA-…" />
        <Button type="submit" variant="outline" disabled={buscando} className="shrink-0">
          {buscando ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <ScanSearch aria-hidden className="h-4 w-4" />}
          <span className="ml-1.5 hidden sm:inline">Identificar</span><span className="sr-only sm:hidden">Identificar</span>
        </Button>
      </form>
      {erro && <p role="alert" className="text-xs text-destructive">{erro}</p>}
      {res && res.itens.length === 0 && <p className="text-xs text-muted-foreground">Nenhum aparelho desta loja com “{res.consulta}” (unidades baixadas não aparecem).</p>}
      {res && res.itens.length > 0 && (
        <ul className="min-w-0 space-y-1.5" aria-label="Aparelhos identificados">
          {res.itens.map((a) => {
            const ids = identificadoresMascarados(a)
            return (
              <li key={a.id}>
                <button type="button" onClick={() => onFicha(a.id)}
                  className="w-full min-w-0 rounded-lg border border-border px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold text-foreground">{[a.marca, a.modelo, a.armazenamento].filter(Boolean).join(" ")}</span>
                    <StatusPill status={a.status} />
                  </span>
                  <span className="mt-0.5 flex min-w-0 flex-wrap gap-x-3 font-mono text-xs text-muted-foreground">
                    <span>{a.codigoInterno}</span>
                    {ids.imei && <span>IMEI {ids.imei}</span>}
                    {ids.serial && <span>Série {ids.serial}</span>}
                    {!ids.imei && !ids.serial && <span>Identificação pendente</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/* ───── Regularizar aparelho vendido antes da implantação ───── */

type RegDraft = {
  pedidoId: string; dataVenda: string; dataEntrega: string; preco: string; contratualDias: number; justificativa: string
  marca: string; modelo: string; armazenamento: string; cor: string; condicao: string; imei1: string; serial: string
}

type RegResposta = { ok: true; replay: boolean; aparelhoId: string; numeroGarantia?: string; coberturaFim?: string; garantiaVencida?: boolean }

const reais = (s: string) => (s.trim() ? Number(s.replace(/\./g, "").replace(",", ".")) : 0)

/** Validação no cliente (o servidor repete e é a autoridade). */
export function validarRegularizacao(d: RegDraft, hoje: string): string | null {
  if (!d.pedidoId.trim()) return "Informe o número da venda já registrada."
  if (!isDateKey(d.dataVenda) || d.dataVenda > hoje) return "Data efetiva da venda inválida (não pode ser futura)."
  if (!isDateKey(d.dataEntrega) || d.dataEntrega < d.dataVenda || d.dataEntrega > hoje) return "A entrega efetiva deve estar entre a venda e hoje."
  const preco = reais(d.preco)
  if (!(Number.isFinite(preco) && preco > 0)) return "Informe o preço pelo qual o aparelho foi vendido."
  if (d.justificativa.trim().length < 10) return "Justifique a regularização (mínimo 10 caracteres)."
  if (!d.marca.trim()) return "Informe a marca."
  if (!d.modelo.trim()) return "Informe o modelo."
  if (!d.imei1.trim() && !d.serial.trim()) return "Informe o IMEI ou o número de série do aparelho vendido."
  if (d.imei1.trim()) { const c = validateImei(d.imei1); if (!c.ok) return `IMEI: ${c.message}` }
  return null
}

const novoOp = () => novoOperationId().replace(/^custo_/, "regv_")

export function RegularizarVendaBotao({ storeId, perms, politica, onFicha, onChanged }: {
  storeId: string; perms: AparelhoPermissions; politica: PoliticaAparelhos; onFicha: (id: string) => void; onChanged: () => void
}) {
  const operacional = useStoreBusiness().resource("commercial.implantationMode").operational
  const [open, setOpen] = useState(false)
  if (!operacional || !perms.alterarStatus) return null
  return (
    <>
      <Button variant="outline" size="sm" className="h-auto min-h-9 w-full whitespace-normal text-left lg:w-auto" onClick={() => setOpen(true)}><FileClock aria-hidden className="mr-1.5 h-4 w-4 shrink-0" />Regularizar aparelho vendido antes da implantação</Button>
      <RegularizarVendaDialog open={open} onOpenChange={setOpen} storeId={storeId} politica={politica} onFicha={onFicha} onChanged={onChanged} />
    </>
  )
}

export function RegularizarVendaDialog({ open, onOpenChange, storeId, politica, onFicha, onChanged }: {
  open: boolean; onOpenChange: (v: boolean) => void; storeId: string; politica: PoliticaAparelhos; onFicha: (id: string) => void; onChanged: () => void
}) {
  const hoje = localDateKey(new Date())
  const vazio = (): RegDraft => ({
    pedidoId: "", dataVenda: hoje, dataEntrega: hoje, preco: "", contratualDias: 0, justificativa: "",
    marca: "", modelo: "", armazenamento: "", cor: "", condicao: "seminovo", imei1: "", serial: "",
  })
  const [d, setD] = useState<RegDraft>(vazio)
  const [op, setOp] = useState(novoOp)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [feito, setFeito] = useState<RegResposta | null>(null)
  const set = (p: Partial<RegDraft>) => setD((c) => ({ ...c, ...p }))

  // Uma chave por abertura: nova tentativa / clique duplo reenviam a MESMA operação.
  useReiniciarAoAbrir(open, () => { setD(vazio()); setOp(novoOp()); setErro(null); setFeito(null) })

  async function enviar() {
    if (enviando) return
    const e = validarRegularizacao(d, hoje)
    if (e) { setErro(e); toast.error(e); return }
    setErro(null); setEnviando(true)
    try {
      const r = await apiComercial<RegResposta>(storeId, "/aparelhos/regularizar-venda", {
        method: "POST",
        body: {
          operationId: op, pedidoId: d.pedidoId.trim(), dataVenda: d.dataVenda, dataEntrega: d.dataEntrega, precoVenda: reais(d.preco),
          contratualDias: d.contratualDias, justificativa: d.justificativa.trim(),
          aparelho: { marca: d.marca, modelo: d.modelo, armazenamento: d.armazenamento, cor: d.cor, condicao: d.condicao, imei1: d.imei1, serial: d.serial, precoVenda: reais(d.preco) },
        },
      })
      setFeito(r)
      toast.success(r.replay ? "Esta regularização já estava registrada." : "Aparelho vinculado à venda e garantia registrada.")
      onChanged()
    } catch (err) {
      const m = (err as Error).message
      setErro(m); toast.error(m)
    } finally { setEnviando(false) }
  }

  const id = (k: string) => `rv-${k}`
  return (
    <Dialog open={open} onOpenChange={(v) => !enviando && onOpenChange(v)}>
      <DialogContent className="flex max-h-[92vh] w-[calc(100vw-2rem)] max-w-3xl flex-col gap-0! p-0! sm:max-w-3xl">
        <DialogHeader className="border-b border-border px-5 py-4 text-left">
          <DialogTitle className="flex min-w-0 items-center gap-2"><FileClock aria-hidden className="h-5 w-5 shrink-0 text-primary" /><span className="min-w-0">Regularizar aparelho vendido antes da implantação</span></DialogTitle>
          <DialogDescription>Vincula a unidade física a uma venda que já está registrada no sistema e emite a garantia pela entrega efetiva.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {feito ? (
            <div className="min-w-0 space-y-3 text-sm">
              <p className="text-base font-semibold text-foreground">{feito.replay ? "Regularização já registrada" : `Garantia ${feito.numeroGarantia ?? ""} registrada`}</p>
              {feito.coberturaFim && <p className="text-foreground">Cobertura até <b>{formatDateKeyBr(feito.coberturaFim)}</b>.</p>}
              {feito.garantiaVencida && (
                <p role="status" className="flex min-w-0 items-start gap-2 rounded-lg border border-border px-3 py-2 text-xs text-foreground">
                  <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
                  <span className="min-w-0">A garantia contada da entrega efetiva já venceu. Fica registrada como vencida; o direito do cliente por vício oculto não depende deste registro.</span>
                </p>
              )}
              <p className="text-xs text-muted-foreground">Cancelamento ou troca genérica desta venda fica bloqueado enquanto a garantia do aparelho estiver ativa: trate a garantia do aparelho primeiro.</p>
              <Button variant="outline" onClick={() => { onOpenChange(false); onFicha(feito.aparelhoId) }}>Abrir ficha do aparelho</Button>
            </div>
          ) : (
            <div className="min-w-0 space-y-4">
              <ul className="min-w-0 list-disc space-y-1 rounded-lg bg-muted py-2 pl-8 pr-3 text-xs text-muted-foreground">
                <li>Não cria estoque, caixa, recebimento nem nova venda: a venda precisa já existir.</li>
                <li>A garantia (90 dias legais + contratual) conta da <b>entrega efetiva</b> e pode já estar vencida.</li>
                <li>Depois disso, cancelar ou trocar a venda pelo fluxo genérico fica bloqueado até a garantia do aparelho ser tratada.</li>
              </ul>
              <fieldset className="min-w-0 space-y-3">
                <legend className="text-sm font-semibold text-foreground">Venda registrada</legend>
                <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1.5 sm:col-span-2"><FieldLabel htmlFor={id("pedido")} required>Número da venda</FieldLabel><input id={id("pedido")} className={cn(inputCls, "font-mono")} value={d.pedidoId} onChange={(e) => set({ pedidoId: e.target.value })} placeholder="Ex.: VDA-2026-0001" autoComplete="off" /></div>
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("data-venda")} required>Data efetiva da venda</FieldLabel><input id={id("data-venda")} type="date" max={hoje} className={inputCls} value={d.dataVenda} onChange={(e) => set({ dataVenda: e.target.value, ...(d.dataEntrega < e.target.value ? { dataEntrega: e.target.value } : {}) })} /></div>
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("data-entrega")} required>Entrega efetiva</FieldLabel><input id={id("data-entrega")} type="date" min={d.dataVenda} max={hoje} className={inputCls} value={d.dataEntrega} onChange={(e) => set({ dataEntrega: e.target.value })} /></div>
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("preco")} required>Preço do aparelho na venda</FieldLabel><input id={id("preco")} inputMode="decimal" className={inputCls} value={d.preco} onChange={(e) => set({ preco: e.target.value })} placeholder="0,00" /><p className="text-xs text-muted-foreground">Não pode superar o total da venda.</p></div>
                  <div className="min-w-0 space-y-1.5 sm:col-span-2"><FieldLabel htmlFor={id("just")} required>Justificativa</FieldLabel><textarea id={id("just")} rows={2} maxLength={300} className={cn(inputCls, "h-auto py-2")} value={d.justificativa} onChange={(e) => set({ justificativa: e.target.value })} placeholder="Ex.: venda de 2025 registrada como item comum, antes do controle por IMEI" /></div>
                </div>
                <p className="text-xs text-muted-foreground">O cliente do termo é o cliente da venda registrada.</p>
              </fieldset>
              <fieldset className="min-w-0">
                <legend className="mb-1.5 text-sm font-semibold text-foreground">Garantia contratual <span className="font-normal text-muted-foreground">(além dos 90 dias legais)</span></legend>
                <div className="flex flex-wrap gap-1.5">
                  {politica.presetsContratuaisDias.map((dias) => (
                    <button key={dias} type="button" aria-pressed={d.contratualDias === dias} onClick={() => set({ contratualDias: dias })}
                      className={cn("h-9 rounded-lg border px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring", d.contratualDias === dias ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border hover:bg-muted")}>
                      {dias === 0 ? "Só a legal" : `+ ${rotuloPrazo(dias)}`}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="min-w-0 space-y-3">
                <legend className="text-sm font-semibold text-foreground">Aparelho vendido</legend>
                <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("marca")} required>Marca</FieldLabel><input id={id("marca")} className={inputCls} value={d.marca} onChange={(e) => set({ marca: e.target.value })} /></div>
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("modelo")} required>Modelo</FieldLabel><input id={id("modelo")} className={inputCls} value={d.modelo} onChange={(e) => set({ modelo: e.target.value })} /></div>
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("arm")}>Armazenamento</FieldLabel><input id={id("arm")} className={inputCls} value={d.armazenamento} onChange={(e) => set({ armazenamento: e.target.value })} placeholder="128 GB" /></div>
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("cor")}>Cor</FieldLabel><input id={id("cor")} className={inputCls} value={d.cor} onChange={(e) => set({ cor: e.target.value })} /></div>
                  <div className="min-w-0 space-y-1.5 sm:col-span-2"><FieldLabel htmlFor={id("condicao")} required>Condição</FieldLabel>
                    <select id={id("condicao")} className={inputCls} value={d.condicao} onChange={(e) => set({ condicao: e.target.value })}>
                      {APARELHO_CONDICOES.map((c) => <option key={c} value={c}>{APARELHO_CONDICAO_LABEL[c]}</option>)}
                    </select>
                  </div>
                  <ImeiInput id={id("imei1")} label="IMEI" value={d.imei1} onChange={(v) => set({ imei1: v })} required={!d.serial.trim()} />
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("serial")} required={!d.imei1.trim()}>Número de série</FieldLabel><input id={id("serial")} className={cn(inputCls, "font-mono uppercase")} value={d.serial} onChange={(e) => set({ serial: e.target.value })} /></div>
                </div>
              </fieldset>
              {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
            </div>
          )}
        </div>
        <DialogFooter className="border-t border-border px-5 py-3">
          {feito ? <Button onClick={() => onOpenChange(false)}>Concluir</Button> : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={enviando}>Cancelar</Button>
              <Button onClick={() => void enviar()} disabled={enviando}>{enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Regularizar</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Barra do painel: identificação universal para todos; regularização só para quem libera unidades. */
export function ImplantacaoAparelhosBarra(props: { storeId: string; perms: AparelhoPermissions; politica: PoliticaAparelhos; onFicha: (id: string) => void; onChanged: () => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1"><IdentificarCodigo storeId={props.storeId} onFicha={props.onFicha} /></div>
      <div className="min-w-0 shrink-0"><RegularizarVendaBotao {...props} /></div>
    </div>
  )
}
