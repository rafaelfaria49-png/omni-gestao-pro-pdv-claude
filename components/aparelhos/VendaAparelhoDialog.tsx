"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { ExternalLink, FileText, Loader2, PackagePlus, Printer, ScanLine, Search, ShieldCheck, Smartphone, WifiOff } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ACESSORIOS_ITENS, sanitizeAcessorios, type Acessorios } from "@/lib/aparelhos/checklist"
import { normalizeImei, validateImei } from "@/lib/aparelhos/imei"
import { APARELHO_CONDICOES, APARELHO_CONDICAO_LABEL } from "@/lib/aparelhos/lifecycle"
import { CONTRATUAL_MAX_ABSOLUTO_DIAS, localDateKey, rotuloPrazo } from "@/lib/aparelhos/warranty"
import type { CadastroRapidoNoAtendimento, LinhaAparelho } from "@/lib/aparelhos/device-sale-line"
import { CONSULTA_IMEI_OFICIAL, CUSTO_STATUS, CUSTO_STATUS_LABEL, type CustoStatus } from "@/lib/comercial/custos/contracts"
import { useStoreBusiness } from "@/lib/use-store-business"
import { abrirDocumento, abrirPrevia, apiAparelhos, type AparelhoDTO, type PoliticaAparelhos } from "./api"
import { cadastrarEVenderAgora, novoOperationIdCadastro, type CadastroRapidoResposta } from "./comercial/api"
import { CoberturaRegua, CondicaoPill, EmptyState, FieldLabel, ImeiInput, ImeiStrip, StatusPill, brl, inputCls } from "./parts"
import { useDestinoCadastroRapido } from "./DestinoCadastroRapidoDialog"

export type { LinhaAparelho }

type VendaBusca = { ok: true; itens: AparelhoDTO[]; politica: PoliticaAparelhos; permissoes: { vender: boolean; reservar: boolean; verCusto?: boolean } }

export function nomeLinhaAparelho(a: LinhaAparelho["aparelho"]): string {
  return [a.marca, a.modelo, a.variante, a.armazenamento, a.cor].filter(Boolean).join(" ")
}

function novoToken(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * Seleção da unidade física + garantia. Não grava venda: reserva a unidade no servidor
 * (bloqueio contra outro caixa) e devolve a linha para o carrinho da superfície.
 */
export function VendaAparelhoDialog({ open, onOpenChange, storeId, produtoId, cliente, jaNoCarrinho, onConfirm, consultaInicial, onVenderSemImei }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  storeId: string
  /** Quando o operador escolheu um modelo no catálogo, filtra as unidades desse produto. */
  produtoId?: string | null
  cliente: { id: string; name: string } | null
  jaNoCarrinho: string[]
  onConfirm: (linha: LinhaAparelho) => void
  /** IMEI bipado no PDV: abre já filtrado e seleciona a unidade quando houver uma só. */
  consultaInicial?: string
  /**
   * PDV-APARELHO-IMEI-OPCIONAL-001: o IMEI é opcional. Com um modelo escolhido, o operador pode
   * incluir o aparelho sem a unidade — a linha fica com identificação pendente (sem garantia).
   */
  onVenderSemImei?: (contratualDias: number) => void
}) {
  const [q, setQ] = useState("")
  const [busca, setBusca] = useState<(VendaBusca & { consulta: string }) | null>(null)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [sel, setSel] = useState<AparelhoDTO | null>(null)
  const [contratual, setContratual] = useState(0)
  const [custom, setCustom] = useState("")
  const [entrega, setEntrega] = useState(() => localDateKey(new Date()))
  const [acess, setAcess] = useState<Acessorios>({})
  const [obs, setObs] = useState("")
  const [reservando, setReservando] = useState(false)
  const [enviandoCadastro, setEnviandoCadastro] = useState(false)
  const [online, setOnline] = useState(true)
  const token = useRef(novoToken())
  const inputRef = useRef<HTMLInputElement>(null)
  const autoSelecionar = useRef(false)
  const cadastroRapidoOperacional = useStoreBusiness().resource("sales.quickDeviceRegistration").operational
  const [modo, setModo] = useState<"selecionar" | "cadastrar">("selecionar")
  const [cadKey, setCadKey] = useState(0)
  const operationId = useRef(novoOperationIdCadastro())
  /** Unidade criada pelo cadastro rápido nesta abertura e ainda não incluída na venda. */
  const [cadastrada, setCadastrada] = useState<CadastroRapidoResposta | null>(null)
  const destinoCadastro = useDestinoCadastroRapido(storeId)
  const cadastroRapido: CadastroRapidoNoAtendimento | undefined = cadastrada?.destinoSeAbandonar === "pendente" ? {
    aparelhoId: cadastrada.aparelho.id,
    operationId: cadastrada.operationId,
    reservaToken: cadastrada.reservaToken,
    nome: nomeLinhaAparelho(cadastrada.aparelho),
  } : undefined

  useEffect(() => {
    // Busca da abertura anterior não pode consumir a seleção automática do IMEI bipado na próxima
    // (o efeito de seleção roda no mesmo ciclo da abertura, antes do novo estado).
    if (!open) { setBusca(null); return }
    setQ(consultaInicial ?? ""); setSel(null); setErro(null); setCustom(""); setObs(""); setEntrega(localDateKey(new Date()))
    setModo("selecionar"); setCadKey((k) => k + 1)
    operationId.current = novoOperationIdCadastro()
    setCadastrada(null)
    autoSelecionar.current = !!consultaInicial
    token.current = novoToken()
    setOnline(typeof navigator === "undefined" ? true : navigator.onLine)
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener("online", on); window.addEventListener("offline", off)
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off) }
  }, [open, consultaInicial])

  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      setLoading(true)
      apiAparelhos<VendaBusca>(storeId, `/venda?q=${encodeURIComponent(q.trim())}`, { signal: ctrl.signal })
        .then((r) => { setBusca({ ...r, consulta: q.trim() }); setErro(null) })
        .catch((e: Error) => { if (e.name !== "AbortError") setErro(e.message) })
        .finally(() => setLoading(false))
    }, q ? 250 : 0)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [open, q, storeId])

  const itens = useMemo(() => (busca?.itens ?? []).filter((a) => (!produtoId || a.produtoId === produtoId) && !jaNoCarrinho.includes(a.id)), [busca, produtoId, jaNoCarrinho])
  const politica = busca?.politica

  useEffect(() => {
    if (cadastroRapido || !autoSelecionar.current || loading || !busca || busca.consulta !== q.trim()) return
    autoSelecionar.current = false
    if (itens.length === 1) escolher(itens[0]!)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busca, loading, itens])

  function escolher(a: AparelhoDTO) {
    setSel(a)
    const padrao = politica?.presetsContratuaisDias.includes(a.garantiaContratualDias) ? a.garantiaContratualDias : politica?.contratualPadraoDias ?? 0
    setContratual(padrao); setCustom("")
    setAcess(sanitizeAcessorios(a.acessorios))
  }

  // Leitor de código de barras: Enter com IMEI completo seleciona a unidade exata.
  function onEnter() {
    if (cadastroRapido) return
    const consulta = q.trim()
    if (!busca || busca.consulta !== consulta || loading) {
      // Leitor bipou mais rápido que a busca: decide quando a resposta desta consulta chegar.
      autoSelecionar.current = true
      return
    }
    const d = normalizeImei(consulta)
    const exato = d.length === 15 ? itens.find((a) => a.imei1 === d || a.imei2 === d) : undefined
    if (exato) escolher(exato)
    else if (itens.length === 1) escolher(itens[0]!)
  }

  function onCadastrado(r: CadastroRapidoResposta) {
    token.current = r.reservaToken
    setCadastrada(r)
    operationId.current = novoOperationIdCadastro()
    escolher(r.aparelho)
    setModo("selecionar")
    toast.success(`${r.aparelho.codigoInterno} cadastrado para este atendimento.`)
  }

  function soltarReservaLegada(exceto?: string) {
    const id = cadastrada?.destinoSeAbandonar === "estoque_disponivel" ? cadastrada.aparelho.id : null
    if (!id || id === exceto) return
    void apiAparelhos(storeId, `/${id}/acao?canal=venda`, { method: "POST", body: { acao: "cancelar_reserva", token: token.current } }).catch(() => {})
  }

  function fechar(v: boolean) {
    if (reservando || enviandoCadastro) return
    if (!v) {
      if (destinoCadastro.pedirDestino([{ cadastroRapido }], () => setCadastrada(null), () => onOpenChange(false))) return
      soltarReservaLegada()
    }
    onOpenChange(v)
  }

  const maxDias = Math.min(politica?.contratualMaxDias ?? 730, CONTRATUAL_MAX_ABSOLUTO_DIAS)
  const customNum = custom.trim() ? Number(custom) : null
  const diasEfetivos = customNum !== null ? customNum : contratual
  const diasValidos = Number.isInteger(diasEfetivos) && diasEfetivos >= 0 && diasEfetivos <= maxDias
  const hoje = localDateKey(new Date())

  const garantiaChips = (
    <>
                    <p className="text-xs text-muted-foreground"><b className="text-foreground">90 dias de garantia legal</b> estão sempre incluídos (não são adicionais). A garantia contratual abaixo é <b className="text-foreground">adicional</b> e soma-se aos 90 dias:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {(politica?.presetsContratuaisDias ?? [0]).map((d) => (
                        <button key={d} type="button" aria-pressed={customNum === null && contratual === d} onClick={() => { setContratual(d); setCustom("") }}
                          className={cn("h-9 rounded-lg border px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring", customNum === null && contratual === d ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border hover:bg-muted")}>
                          {d === 0 ? "Só a legal" : `+ ${rotuloPrazo(d)}`}
                        </button>
                      ))}
                      <div className="flex items-center gap-1.5">
                        <label htmlFor="va-custom" className="text-xs text-muted-foreground">Personalizada</label>
                        <input id="va-custom" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="dias" aria-invalid={!diasValidos}
                          className={cn("h-9 w-20 rounded-lg border bg-background px-2 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring", !diasValidos ? "border-destructive" : "border-input")} />
                      </div>
                    </div>
                    {!diasValidos && <p className="text-xs text-destructive">Máximo da loja: {maxDias} dias.</p>}
                    {diasValidos && <p className="text-xs text-foreground">Garantia total: <b>{90 + diasEfetivos} dias</b> <span className="text-muted-foreground">({diasEfetivos > 0 ? `90 legais + ${diasEfetivos} contratuais adicionais` : "somente os 90 legais"})</span></p>}
    </>
  )

  async function confirmar() {
    if (!sel) return
    if (!online) { toast.error("Sem conexão: a venda de aparelho precisa confirmar a unidade no servidor."); return }
    if (!cliente) { toast.error("Selecione o cliente antes de incluir o aparelho."); return }
    if (!diasValidos) { toast.error(`Garantia contratual deve ficar entre 0 e ${maxDias} dias.`); return }
    if (entrega < hoje) { toast.error("A data de entrega não pode ser anterior a hoje."); return }
    setReservando(true)
    try {
      if (!cadastroRapido) {
        await apiAparelhos(storeId, `/${sel.id}/acao?canal=venda`, { method: "POST", body: { acao: "reservar", token: token.current, minutos: 30 } })
      }
      onConfirm({
        produtoId: sel.produtoId,
        name: nomeLinhaAparelho(sel),
        price: sel.precoVenda,
        aparelho: sel,
        ...(cadastroRapido ? { cadastroRapido } : {}),
        deviceSale: { version: 1, aparelhoId: sel.id, contratualDias: diasEfetivos, dataEntrega: entrega, reservaToken: token.current, acessoriosEntregues: acess,
          ...(cadastroRapido ? { cadastroRapido: true as const } : {}), ...(obs.trim() ? { observacoes: obs.trim() } : {}) },
      })
      soltarReservaLegada(sel.id)
      setCadastrada(null)
      onOpenChange(false)
    } catch (e) { toast.error((e as Error).message) } finally { setReservando(false) }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent className="flex max-h-[92vh] w-[calc(100vw-2rem)] max-w-4xl flex-col gap-0! p-0! sm:max-w-4xl" onOpenAutoFocus={(e) => { e.preventDefault(); inputRef.current?.focus() }}>
        <DialogHeader className="border-b border-border px-5 py-4 text-left">
          <DialogTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5 text-primary" aria-hidden />Adicionar aparelho</DialogTitle>
          <DialogDescription>Escolha a unidade pelo IMEI. Ela fica reservada para este atendimento por 30 minutos.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {!online && <p role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"><WifiOff className="h-4 w-4" />Sem conexão. Aparelhos só podem ser vendidos online.</p>}
          {!cliente && <p role="alert" className="mb-3 rounded-lg border border-[color:var(--warning)] bg-[color-mix(in_oklab,var(--warning)_10%,transparent)] px-3 py-2 text-sm text-foreground">Venda de aparelho exige cliente identificado. Selecione ou cadastre o cliente na venda.</p>}
          <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
            <section aria-label={modo === "cadastrar" ? "Cadastrar e vender agora" : "Unidades disponíveis"} className="min-w-0 space-y-2">
              {cadastroRapidoOperacional && (
                <div role="group" aria-label="Como incluir o aparelho" className="grid min-w-0 grid-cols-2 gap-1 rounded-lg border border-border p-1">
                  {([["selecionar", "Unidade em estoque"], ["cadastrar", "Cadastrar e vender agora"]] as const).map(([m, label]) => (
                    <button key={m} type="button" aria-pressed={modo === m} disabled={!!cadastroRapido || enviandoCadastro} onClick={() => setModo(m)}
                      className={cn("min-w-0 truncate rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring", modo === m ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {cadastroRapidoOperacional && modo === "cadastrar" ? (
                politica ? (
                  <CadastroRapidoForm key={cadKey} storeId={storeId} politica={politica} online={online}
                    podeConcluir={busca?.permissoes.verCusto === true} operationId={operationId} reservaToken={token} onCadastrado={onCadastrado}
                    enviando={enviandoCadastro} setEnviando={setEnviandoCadastro} />
                ) : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando política da loja…</p>
              ) : cadastroRapido ? (
                <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
                  Aparelho cadastrado para este atendimento. A entrada no estoque será registrada ao concluir a venda.
                </p>
              ) : (<>
              <div className="relative">
                <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <label htmlFor="va-busca" className="sr-only">IMEI, final do IMEI ou modelo</label>
                <input id="va-busca" ref={inputRef} type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter() } }}
                  placeholder="Bipe o IMEI ou digite o modelo" className={cn(inputCls, "pl-9")} />
              </div>
              {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
              <ul className="max-h-[50vh] min-w-0 space-y-1.5 overflow-y-auto pr-1" aria-busy={loading}>
                {itens.map((a) => (
                  <li key={a.id}>
                    <button type="button" onClick={() => escolher(a)} aria-pressed={sel?.id === a.id}
                      className={cn("w-full min-w-0 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring", sel?.id === a.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted")}>
                      <span className="flex min-w-0 items-center justify-between gap-2"><span className="min-w-0 truncate text-sm font-semibold">{nomeLinhaAparelho(a)}</span><span className="shrink-0 text-sm font-semibold tabular-nums">{brl(a.precoVenda)}</span></span>
                      <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground"><CondicaoPill condicao={a.condicao} /><span className="truncate font-mono">{a.imei1 || a.serial}</span>{a.status === "reservado" && <StatusPill status="reservado" />}</span>
                    </button>
                  </li>
                ))}
                {!loading && busca && itens.length === 0 && <EmptyState icon={<Search className="h-5 w-5" />} title="Nenhuma unidade disponível">{q ? "Confira o IMEI ou libere o aparelho no Cadastros HUB." : "Cadastre e libere aparelhos no Cadastros HUB → Aparelhos."}</EmptyState>}
                {loading && !busca && <li className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Buscando…</li>}
              </ul>
              </>)}
            </section>

            <section aria-label="Aparelho selecionado" className="min-w-0">
              {!sel ? (
                <div className="min-w-0 space-y-4">
                  <EmptyState icon={<Smartphone className="h-5 w-5" />} title="Selecione a unidade">A garantia e os documentos usam exatamente o aparelho escolhido.</EmptyState>
                  {produtoId && onVenderSemImei && (
                    <fieldset className="min-w-0 space-y-2 rounded-xl border border-border p-4">
                      <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden />Garantia se vender sem IMEI</legend>
                      {garantiaChips}
                      <p className="text-xs text-muted-foreground">O termo sai na hora com o IMEI pendente; ao vincular o IMEI depois, número, prazo e datas não mudam.</p>
                    </fieldset>
                  )}
                </div>
              ) : (
                <div className="min-w-0 space-y-4">
                  <div className="min-w-0 space-y-1.5 rounded-xl border border-border p-4">
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <p className="min-w-0 text-base font-bold text-foreground">{nomeLinhaAparelho(sel)}</p>
                      <p className="text-lg font-bold tabular-nums text-foreground">{brl(sel.precoVenda)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2"><CondicaoPill condicao={sel.condicao} /><span className="font-mono text-xs text-muted-foreground">{sel.codigoInterno}</span></div>
                    <ImeiStrip imei={sel.imei1} label="IMEI 1" masked={sel.identificadoresMascarados} />
                    <ImeiStrip imei={sel.imei2} label="IMEI 2" masked={sel.identificadoresMascarados} />
                    {sel.estadoFisico && <p className="text-xs text-muted-foreground">Estado: {sel.estadoFisico}</p>}
                  </div>

                  <fieldset className="min-w-0 space-y-2 rounded-xl border border-border p-4">
                    <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden />Garantia</legend>
                    {garantiaChips}
                    <div className="grid min-w-0 grid-cols-1 gap-3 pt-1 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-end">
                      <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor="va-entrega">Data de entrega</FieldLabel><input id="va-entrega" type="date" min={hoje} value={entrega} onChange={(e) => setEntrega(e.target.value || hoje)} className={inputCls} /></div>
                      {diasValidos && <CoberturaRegua dataEntrega={entrega >= hoje ? entrega : hoje} contratualDias={diasEfetivos} compact />}
                    </div>
                  </fieldset>

                  <fieldset className="min-w-0 space-y-2">
                    <legend className="text-sm font-semibold text-foreground">Entregue com</legend>
                    <div className="flex flex-wrap gap-x-4 gap-y-2">
                      {ACESSORIOS_ITENS.map((a) => (
                        <label key={a.key} className="inline-flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={!!acess[a.key]} onChange={(e) => setAcess({ ...acess, [a.key]: e.target.checked })} />{a.label}</label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor="va-obs">Observações do aparelho</FieldLabel><textarea id="va-obs" rows={2} maxLength={500} value={obs} onChange={(e) => setObs(e.target.value)} className={cn(inputCls, "h-auto py-2")} placeholder="Estado, acessórios, combinados com o cliente…" /></div>
                </div>
              )}
            </section>
          </div>
        </div>
        <DialogFooter className="flex-col gap-2 border-t border-border px-5 py-3 sm:flex-row sm:justify-between">
          <Button variant="ghost" disabled={!sel || !diasValidos || !!cadastroRapido} onClick={() => sel && abrirPrevia(storeId, { aparelhoId: sel.id, clienteId: cliente?.id, contratualDias: diasEfetivos, dataEntrega: entrega, acessoriosEntregues: acess, observacoes: obs }).catch((e) => toast.error(e.message))}>
            <FileText className="mr-2 h-4 w-4" />Prévia do termo (rascunho)
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => fechar(false)} disabled={reservando || enviandoCadastro}>Cancelar</Button>
            {produtoId && onVenderSemImei && (
              <Button variant="secondary" disabled={reservando || enviandoCadastro || !diasValidos} onClick={() => { onVenderSemImei(diasEfetivos); fechar(false) }} title="Inclui o aparelho sem escolher o IMEI agora; a identificação fica pendente">
                Vender sem IMEI
              </Button>
            )}
            <Button onClick={() => void confirmar()} disabled={!sel || !cliente || !online || !diasValidos || reservando}>{reservando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Incluir na venda</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {destinoCadastro.dialogo}
    </>
  )
}

type CadastroRapidoDraft = {
  marca: string; modelo: string; armazenamento: string; cor: string; condicao: string; imei1: string; serial: string
  conferencia: "" | "sem_restricao" | "restricao_conhecida"; fonte: string
  preco: string; custoStatus: "" | CustoStatus; custo: string; custoJustificativa: string; garantia: number
}

const reais = (s: string) => (s.trim() ? Number(s.replace(/\./g, "").replace(",", ".")) : 0)

/** Validação no cliente (o servidor repete tudo e é a autoridade). */
export function validarCadastroRapido(d: CadastroRapidoDraft, exigeConferencia: boolean): string | null {
  if (!d.marca.trim()) return "Informe a marca."
  if (!d.modelo.trim()) return "Informe o modelo."
  if (!d.imei1.trim() && !d.serial.trim()) return "Informe o IMEI ou o número de série: a unidade vendida precisa ser identificada."
  if (d.imei1.trim()) { const c = validateImei(d.imei1); if (!c.ok) return `IMEI: ${c.message}` }
  if (d.conferencia === "restricao_conhecida") return "Aparelho com restrição não pode ser vendido. Registre-o no Cadastros HUB → Aparelhos."
  if (exigeConferencia && d.conferencia !== "sem_restricao") return "A loja exige a conferência de restrição do IMEI antes da venda."
  if (d.conferencia && !d.fonte.trim()) return "Informe a fonte consultada na conferência."
  const preco = reais(d.preco)
  if (!(Number.isFinite(preco) && preco > 0)) return "Informe o preço de venda."
  const custo = reais(d.custo)
  if (!Number.isFinite(custo) || custo < 0) return "Custo inválido."
  if (d.custoStatus === "conhecido" && !(custo > 0)) return "Informe o custo conhecido ou marque como desconhecido."
  if (d.custoStatus === "estimado" && !(custo > 0)) return "Informe o custo estimado."
  if ((d.custoStatus === "estimado" || d.custoStatus === "desconhecido") && d.custoJustificativa.trim().length < 10) {
    return "Explique o custo estimado ou desconhecido (mínimo 10 caracteres)."
  }
  return null
}

/**
 * Cadastra fora do saldo com reserva privada. A mesma `operationId` acompanha novas tentativas.
 */
function CadastroRapidoForm({ storeId, politica, online, podeConcluir, operationId, reservaToken, onCadastrado, enviando, setEnviando }: {
  storeId: string
  politica: PoliticaAparelhos
  online: boolean
  /** Gerente/proprietário (mesmo papel que vê custo): só eles liberam unidade para venda. */
  podeConcluir: boolean
  operationId: { current: string }
  reservaToken: { current: string }
  onCadastrado: (r: CadastroRapidoResposta) => void
  enviando: boolean
  setEnviando: (enviando: boolean) => void
}) {
  const [d, setD] = useState<CadastroRapidoDraft>(() => ({
    marca: "", modelo: "", armazenamento: "", cor: "", condicao: "seminovo", imei1: "", serial: "",
    conferencia: "", fonte: "Consulta manual no portal oficial (Consulta Aparelho Impedido)",
    preco: "", custoStatus: "", custo: "", custoJustificativa: "", garantia: politica.contratualPadraoDias,
  }))
  const [erro, setErro] = useState<string | null>(null)
  const set = (p: Partial<CadastroRapidoDraft>) => setD((c) => ({ ...c, ...p }))
  const exigeConferencia = politica.liberacaoExigeConferencia && d.condicao !== "novo_lacrado"
  const id = (k: string) => `vcr-${k}`

  async function enviar() {
    if (enviando) return
    const e = validarCadastroRapido(d, exigeConferencia)
    if (e) { setErro(e); toast.error(e); return }
    setErro(null)
    setEnviando(true)
    try {
      const r = await cadastrarEVenderAgora(storeId, {
        operationId: operationId.current,
        reservaToken: reservaToken.current,
        aparelho: {
          marca: d.marca, modelo: d.modelo, armazenamento: d.armazenamento, cor: d.cor, condicao: d.condicao,
          imei1: d.imei1, serial: d.serial, precoVenda: reais(d.preco), garantiaContratualDias: d.garantia,
          custoAquisicao: d.custoStatus && d.custoStatus !== "desconhecido" ? reais(d.custo) : 0,
        },
        ...(d.conferencia === "sem_restricao" ? { conferencia: { resultado: "sem_restricao", fonte: d.fonte.trim() } } : {}),
        ...(d.custoStatus ? { custoStatus: d.custoStatus, custoJustificativa: d.custoJustificativa.trim() } : {}),
      })
      onCadastrado(r)
    } catch (err) {
      const m = (err as Error).message
      setErro(m); toast.error(m)
    } finally { setEnviando(false) }
  }

  return (
    <div className="min-w-0 space-y-3">
      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        Cadastre um aparelho que já está na loja. Se sair sem concluir, ele fica pendente em Cadastros HUB → Aparelhos.
      </p>
      {!podeConcluir && (
        <p role="alert" className="rounded-lg border border-border px-3 py-2 text-xs text-foreground">
          Seu perfil não libera aparelho para venda. Peça a um gerente ou ao proprietário para concluir este cadastro.
        </p>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("marca")} required>Marca</FieldLabel><input id={id("marca")} className={inputCls} value={d.marca} onChange={(e) => set({ marca: e.target.value })} placeholder="Apple, Samsung…" /></div>
        <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("modelo")} required>Modelo</FieldLabel><input id={id("modelo")} className={inputCls} value={d.modelo} onChange={(e) => set({ modelo: e.target.value })} placeholder="iPhone 13…" /></div>
        <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("arm")}>Armazenamento</FieldLabel><input id={id("arm")} className={inputCls} value={d.armazenamento} onChange={(e) => set({ armazenamento: e.target.value })} placeholder="128 GB" /></div>
        <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("cor")}>Cor</FieldLabel><input id={id("cor")} className={inputCls} value={d.cor} onChange={(e) => set({ cor: e.target.value })} placeholder="Preto" /></div>
        <div className="min-w-0 space-y-1.5 sm:col-span-2"><FieldLabel htmlFor={id("condicao")} required>Condição</FieldLabel>
          <select id={id("condicao")} className={inputCls} value={d.condicao} onChange={(e) => set({ condicao: e.target.value })}>
            {APARELHO_CONDICOES.map((c) => <option key={c} value={c}>{APARELHO_CONDICAO_LABEL[c]}</option>)}
          </select>
        </div>
        <ImeiInput id={id("imei1")} label="IMEI" value={d.imei1} onChange={(v) => set({ imei1: v })} required={!d.serial.trim()} />
        <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("serial")} required={!d.imei1.trim()}>Número de série</FieldLabel><input id={id("serial")} className={cn(inputCls, "font-mono uppercase")} value={d.serial} onChange={(e) => set({ serial: e.target.value })} placeholder="Sem IMEI: obrigatório" /></div>
      </div>

      <fieldset className="min-w-0 space-y-2 rounded-xl border border-border p-3">
        <legend className="px-1 text-sm font-semibold text-foreground">Conferência de restrição{exigeConferencia && <span className="text-primary"> *</span>}</legend>
        <p className="text-xs text-muted-foreground">Consulta manual: o sistema não verifica o IMEI automaticamente.</p>
        <a href={CONSULTA_IMEI_OFICIAL.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs font-medium text-primary underline-offset-2 hover:underline">
          <ExternalLink aria-hidden className="h-3.5 w-3.5 shrink-0" /><span className="min-w-0 truncate">{CONSULTA_IMEI_OFICIAL.label}</span>
        </a>
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("conf")}>Resultado</FieldLabel>
            <select id={id("conf")} className={inputCls} value={d.conferencia} onChange={(e) => set({ conferencia: e.target.value as CadastroRapidoDraft["conferencia"] })}>
              <option value="">Não consultado</option>
              <option value="sem_restricao">Consultado: sem restrição conhecida</option>
              <option value="restricao_conhecida">Consultado: com restrição</option>
            </select>
          </div>
          {d.conferencia === "restricao_conhecida" && <p role="alert" className="text-xs text-destructive">Aparelho com restrição não pode ser vendido. Registre-o no Cadastros HUB → Aparelhos para bloqueá-lo.</p>}
          {d.conferencia === "sem_restricao" && (
            <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("fonte")} required>Fonte consultada</FieldLabel><input id={id("fonte")} className={inputCls} maxLength={120} value={d.fonte} onChange={(e) => set({ fonte: e.target.value })} /></div>
          )}
        </div>
      </fieldset>

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("preco")} required>Preço de venda</FieldLabel><input id={id("preco")} inputMode="decimal" className={inputCls} value={d.preco} onChange={(e) => set({ preco: e.target.value })} placeholder="0,00" /></div>
        <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("custo-status")}>Custo de aquisição</FieldLabel>
          <select id={id("custo-status")} className={inputCls} value={d.custoStatus} onChange={(e) => set({ custoStatus: e.target.value as CadastroRapidoDraft["custoStatus"] })}>
            <option value="">Não informar agora</option>
            {CUSTO_STATUS.map((s) => <option key={s} value={s}>{CUSTO_STATUS_LABEL[s]}</option>)}
          </select>
        </div>
        {(d.custoStatus === "conhecido" || d.custoStatus === "estimado") && (
          <div className="min-w-0 space-y-1.5"><FieldLabel htmlFor={id("custo")} required>Valor do custo</FieldLabel><input id={id("custo")} inputMode="decimal" className={inputCls} value={d.custo} onChange={(e) => set({ custo: e.target.value })} placeholder="0,00" /></div>
        )}
        {(d.custoStatus === "estimado" || d.custoStatus === "desconhecido") && (
          <div className="min-w-0 space-y-1.5 sm:col-span-2"><FieldLabel htmlFor={id("custo-just")} required>Justificativa do custo</FieldLabel><input id={id("custo-just")} className={inputCls} maxLength={500} value={d.custoJustificativa} onChange={(e) => set({ custoJustificativa: e.target.value })} placeholder="Ex.: aparelho anterior ao sistema, sem nota" /></div>
        )}
        {d.custoStatus === "" && <p className="text-xs text-muted-foreground sm:col-span-2">Sem custo informado, a margem desta venda aparece como incompleta (nunca como lucro total).</p>}
      </div>

      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-xs font-medium text-foreground">Garantia contratual sugerida <span className="font-normal text-muted-foreground">(além dos 90 dias legais)</span></legend>
        <div className="flex flex-wrap gap-1.5">
          {politica.presetsContratuaisDias.map((dias) => (
            <button key={dias} type="button" aria-pressed={d.garantia === dias} onClick={() => set({ garantia: dias })}
              className={cn("h-9 rounded-lg border px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring", d.garantia === dias ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border hover:bg-muted")}>
              {dias === 0 ? "Só a legal" : `+ ${rotuloPrazo(dias)}`}
            </button>
          ))}
        </div>
      </fieldset>

      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <Button className="w-full" onClick={() => void enviar()} disabled={enviando || !online || !podeConcluir}>
        {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PackagePlus className="mr-2 h-4 w-4" />}Cadastrar para esta venda
      </Button>
    </div>
  )
}

/** Libera a reserva quando a linha sai do carrinho (best effort; a reserva também expira). */
export function liberarReservaAparelho(storeId: string, linha: Pick<LinhaAparelho, "deviceSale">): void {
  void apiAparelhos(storeId, `/${linha.deviceSale.aparelhoId}/acao?canal=venda`, { method: "POST", body: { acao: "cancelar_reserva", token: linha.deviceSale.reservaToken } }).catch(() => {})
}

/** Pós-venda: documentos de uma venda CONFIRMADA (reimpressão não cria nada). */
type DocsVenda = {
  itens: Array<{ id: string; numeroGarantia: string; contratualDias: number; aparelho: { marca: string; modelo: string; armazenamento: string } }>
  pendentes: Array<{ lineIndex: number; nome: string; numeroGarantia: string | null; contratualDias: number | null }>
}
export function DocumentosAparelhoDialog({ open, onOpenChange, storeId, pedidoId }: { open: boolean; onOpenChange: (v: boolean) => void; storeId: string; pedidoId: string | null }) {
  const [docs, setDocs] = useState<DocsVenda | null>(null)
  useEffect(() => {
    if (!open || !pedidoId) return
    setDocs(null)
    let tentativas = 0
    const buscar = () => apiAparelhos<DocsVenda>(storeId, `/documentos?canal=venda&pedidoId=${encodeURIComponent(pedidoId)}`)
      .then((r) => { const vazio = r.itens.length === 0 && (r.pendentes ?? []).length === 0; if (vazio && tentativas++ < 3) setTimeout(buscar, 800); else setDocs({ itens: r.itens, pendentes: r.pendentes ?? [] }) })
      .catch((e) => { toast.error(e.message); setDocs({ itens: [], pendentes: [] }) })
    buscar()
  }, [open, pedidoId, storeId])
  const abrir = (params: Record<string, string>) => abrirDocumento(storeId, params, "venda").catch((e) => toast.error(e.message))
  const total = docs ? docs.itens.length + docs.pendentes.length : 0
  const prazo = (dias: number | null) => dias === null ? "" : dias > 0 ? ` · 90 dias legais + ${dias} contratuais = ${90 + dias} dias` : " · 90 dias legais"
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-xl sm:max-w-xl">
        <DialogHeader><DialogTitle>Documentos do aparelho</DialogTitle><DialogDescription>Venda {pedidoId} confirmada. Um comprovante da venda e um termo de garantia por aparelho.</DialogDescription></DialogHeader>
        {!docs ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>
          : total === 0 ? <p className="text-sm text-muted-foreground">Nenhuma garantia encontrada para esta venda. Consulte em Cadastros → Aparelhos → Garantias.</p>
            : (<div className="min-w-0 space-y-2">
              <div className="min-w-0 space-y-2 rounded-xl border border-border bg-muted/30 p-3">
                <p className="text-sm font-semibold">Comprovante da venda (pagamento único)</p>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => void abrir({ tipo: "comprovante_venda", formato: "a4", pedidoId: pedidoId! })}><Printer className="mr-1.5 h-3.5 w-3.5" />Comprovante A4</Button>
                  <Button size="sm" variant="outline" onClick={() => void abrir({ tipo: "comprovante_venda", formato: "80mm", pedidoId: pedidoId! })}><Printer className="mr-1.5 h-3.5 w-3.5" />Comprovante 80 mm</Button>
                </div>
              </div>
              {docs.itens.map((g) => (
                <div key={g.id} className="min-w-0 space-y-2 rounded-xl border border-border p-3">
                  <p className="text-sm font-semibold">{g.numeroGarantia} · {[g.aparelho.marca, g.aparelho.modelo, g.aparelho.armazenamento].filter(Boolean).join(" ")}<span className="font-normal text-muted-foreground">{prazo(g.contratualDias)}</span></p>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" onClick={() => void abrir({ tipo: "termo_garantia", formato: "a4", aparelhoVendaId: g.id })}><Printer className="mr-1.5 h-3.5 w-3.5" />Garantia A4</Button>
                    <Button size="sm" variant="outline" onClick={() => void abrir({ tipo: "termo_garantia", formato: "80mm", aparelhoVendaId: g.id })}><Printer className="mr-1.5 h-3.5 w-3.5" />Garantia 80 mm</Button>
                    <Button size="sm" variant="outline" onClick={() => void abrir({ tipo: "termo_entrega", formato: "a4", aparelhoVendaId: g.id })}><FileText className="mr-1.5 h-3.5 w-3.5" />Termo de entrega</Button>
                  </div>
                </div>
              ))}
              {docs.pendentes.map((p) => (
                <div key={`p-${p.lineIndex}`} className="min-w-0 space-y-2 rounded-xl border border-border p-3">
                  <p className="text-sm font-semibold">{p.numeroGarantia ?? "Garantia na identificação"} · {p.nome}<span className="font-normal text-muted-foreground">{prazo(p.contratualDias)}</span></p>
                  <p className="text-xs text-muted-foreground">IMEI pendente — vincule depois em Cadastros HUB → Aparelhos → Vendas sem IMEI. Número, prazo e datas da garantia não mudam.</p>
                  {p.numeroGarantia && <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" onClick={() => void abrir({ tipo: "termo_garantia", formato: "a4", pedidoId: pedidoId!, linha: String(p.lineIndex) })}><Printer className="mr-1.5 h-3.5 w-3.5" />Garantia A4</Button>
                    <Button size="sm" variant="outline" onClick={() => void abrir({ tipo: "termo_garantia", formato: "80mm", pedidoId: pedidoId!, linha: String(p.lineIndex) })}><Printer className="mr-1.5 h-3.5 w-3.5" />Garantia 80 mm</Button>
                    <Button size="sm" variant="outline" onClick={() => void abrir({ tipo: "termo_entrega", formato: "a4", pedidoId: pedidoId!, linha: String(p.lineIndex) })}><FileText className="mr-1.5 h-3.5 w-3.5" />Termo de entrega</Button>
                  </div>}
                </div>
              ))}
            </div>)}
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Fechar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
