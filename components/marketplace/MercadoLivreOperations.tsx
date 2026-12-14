"use client"

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"
import { Activity, PackageCheck, RefreshCw, ShoppingCart } from "lucide-react"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

const endpoint = "/api/marketplace/mercado-livre/operacao"
const field = "min-h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const labels: Record<string, string> = {
  paid: "Pago", cancelled: "Cancelado", confirmed: "Confirmado", payment_required: "Aguardando pagamento",
  shipped: "Em trânsito", delivered: "Entregue", open: "Aberta", closed: "Encerrada", validated: "Conectado",
  disconnected: "Desconectado", not_configured: "Conexão pendente", reconnect_required: "Reconexão necessária",
  insufficient_permissions: "Permissão insuficiente", token_expired: "Renovação necessária",
  communication_error: "Falha de comunicação", rate_limited: "Limite do canal",
  reserved: "Reservado", released: "Liberado", dispatched: "Baixa registrada", return_review: "Revisar devolução",
  unlinked: "Sem vínculo confirmado", variant_stock_blocked: "Estoque por variante bloqueado",
  quantity_review: "Revisar quantidades", shipment_review: "Revisar envio", binding_review: "Revisar vínculo",
  removed: "Item removido", removed_after_dispatch_review: "Item removido após baixa", activation_blocked: "Ativação bloqueada",
  shipment_or_payment_review: "Revisar pagamento ou envio", insufficient_stock: "Estoque insuficiente",
  queued: "Na fila", leased: "Em processamento", done: "Concluído", dead: "Requer intervenção",
  notification: "Notificação", search: "Busca de pedidos", order: "Pedido", after_sale: "Pós-venda", shadow: "Disponibilidade",
  matched: "Quantidade igual", different: "Quantidade divergente", listing_paused: "Anúncio pausado",
  user_product_contract_pending: "Contrato de depósito pendente", conflicting_user_product: "Vínculos de User Product conflitantes",
  resource_verified: "Recurso verificado", resource_unavailable: "Recurso indisponível", shadow_paused: "Modo sombra pausado",
  window_limit_review: "Divida o período da busca", equal_version_conflict: "Versão do canal divergente", older_snapshot: "Versão anterior ignorada",
  lifecycle_stock_conflict: "Conciliação de estoque necessária", stock_drift_review: "Saldos divergentes, conciliação necessária", lifecycle_shadow_limit: "Limite de anúncios do laboratório",
  lifecycle_claims_limit: "Volume de reclamações acima do limite de leitura",
  external_quantity_missing: "Quantidade ausente no canal", shared_user_product: "Disponibilidade compartilhada",
  serialized_stock_blocked: "Estoque por unidade serializada bloqueado",
  inactive_product: "Produto inativo", no_deposits: "Sem depósitos autorizados", lease_expired: "Processamento interrompido",
  physical_receipt: "Recebimento físico", channel_snapshot: "Atualização do canal", processing: "Processamento de itens",
  resellable: "Apto para revenda", damaged: "Avariado", ineligible: "Indisponível para revenda",
}
const label = (value: string) => labels[value] ?? value.replaceAll("_", " ")
const date = (value: string) => new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })
const money = (value: number, currency: string) => new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(value)
const boundary = (value: string, end = false) => new Date(`${value}T${end ? "23:59:59.999" : "00:00:00"}`).toISOString()

type OrderSummary = {
  currency: string; total: number; paid: number | null; payments: { id: string; status: string; amount: number | null }[]
  pack: { id: string; status: string } | null
  shipment: { id: string; status: string } | null
  cancelCode: string | null
}
type OrderRow = { externalId: string; status: string; externalDate: string; updatedAt: string; summary: OrderSummary;
  items: { condition: string; productId: string | null }[] }
type Allocation = { depositoId: string; reserved: number; shipped: number; restored: number;
  receipts: { evidenceId: string; received: number; condition: string; recordedAt: string }[] }
type FullOrder = Omit<OrderRow, "items"> & {
  items: { lineKey: string; listingId: string; variationId: string; title: string; unitPrice: string; quantity: number;
    productId: string | null; variantId: string | null; condition: string; allocations: Allocation[] }[]
  history: { id: string; kind: string; detail: unknown; recordedAt: string }[]
}
type Policy = { depositoIds: string[]; safetyMargin: number; paused: boolean }
type Overview = {
  enabled: boolean; source?: "synthetic" | "official"; connection?: string; canRead?: boolean
  orders?: OrderRow[]; count?: number; pageSize?: number
  jobs?: { id: string; kind: string; status: string; attempts: number; replays: number; diagnostic: string | null; updatedAt: string; readyAt: string }[]
  jobTotals?: { status: string; _count: { _all: number } }[]
  proposals?: { id: string; targetKey: string; quantity: number | null; externalQty: number | null; state: string; createdAt: string;
    details: { externalSnapshotAt?: string; positions?: { positionId: string; productId: string; warehouseId: string | null;
      variantId: string | null; unit: "UNIT" | "GRAM" | null; revision: number | null; physicalBase: string | null;
      reservedBase: string | null; marginBase: string | null; availableBase: string | null; proposedBase: string }[] } }[]
  parity?: { pending: number; failed: number; oldestPendingAt: string | null; orphanHolds: number;
    conflicts: number; lastReconciledAt: string | null } | null
  cases?: { kind: string; externalId: string; status: string; versionAt: string;
    summary: { resource?: string; resource_id?: string; orders?: { order_id: string; return_quantity: number }[] } }[]
  policy?: Policy; deposits?: { id: string; nome: string }[]
}

async function post<T>(storeId: string, payload: object): Promise<T> {
  const response = await fetch(endpoint, {
    method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", [ASSISTEC_LOJA_HEADER]: storeId },
    body: JSON.stringify(payload),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? "Operação indisponível. Atualize e tente novamente.")
  return result as T
}

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return <section className={cn("rounded-xl border bg-card p-4 sm:p-5", className)}>
    <h3 className="mb-3 text-base font-semibold">{title}</h3>
    {children}
  </section>
}

function PhysicalReceipt({ order, cases, deposits, busy, submit }: {
  order: FullOrder; cases: NonNullable<Overview["cases"]>; deposits: Overview["deposits"]; busy: boolean
  submit: (payload: object) => void
}) {
  const dispatched = order.items.flatMap((item) => item.allocations.filter((row) => row.shipped > 0).map((row) => ({ item, row })))
  const returns = cases.filter((row) => row.kind === "return" && row.status === "delivered" &&
    row.summary.orders?.some((line) => line.order_id === order.externalId))
  if (!dispatched.length || !returns.length) return null
  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const entry = dispatched[Number(form.get("allocation"))]
    if (!entry) return
    submit({ action: "receipt", externalId: order.externalId, lineKey: entry.item.lineKey, depositoId: entry.row.depositoId,
      returnId: form.get("returnId"), evidenceId: form.get("evidence"), quantity: Number(form.get("quantity")),
      condition: form.get("condition"), receivedPhysically: form.get("received") === "on" })
  }
  return <details className="mt-4 rounded-md border p-3">
    <summary className="cursor-pointer font-medium">Registrar recebimento físico sintético</summary>
    <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={handle}>
      <label className="grid gap-1 text-sm">Item e depósito<select name="allocation" className={field} required>
        {dispatched.map(({ item, row }, index) => <option key={`${item.lineKey}:${row.depositoId}`} value={index}>
          {item.title} / {deposits?.find((dep) => dep.id === row.depositoId)?.nome ?? row.depositoId}</option>)}
      </select></label>
      <label className="grid gap-1 text-sm">Devolução<select name="returnId" className={field} required>
        {returns.map((entry) => <option key={entry.externalId} value={entry.externalId}>#{entry.externalId}</option>)}
      </select></label>
      <label className="grid gap-1 text-sm">Referência da conferência<Input name="evidence" pattern="[a-zA-Z0-9_\-]+" maxLength={64} required /></label>
      <label className="grid gap-1 text-sm">Quantidade recebida<Input name="quantity" type="number" min={1} max={2147483647} required /></label>
      <label className="grid gap-1 text-sm">Condição<select name="condition" className={field} required>
        <option value="resellable">Apto para revenda</option><option value="damaged">Avariado</option><option value="ineligible">Indisponível para revenda</option>
      </select></label>
      <label className="flex items-center gap-2 text-sm"><input name="received" type="checkbox" required /> Confirmo o recebimento físico</label>
      <Button type="submit" disabled={busy}>Registrar conferência</Button>
    </form>
  </details>
}

export function MercadoLivreOperations({ storeId }: { storeId: string }) {
  const [data, setData] = useState<Overview>()
  const [order, setOrder] = useState<FullOrder>()
  const [error, setError] = useState("")
  const [feedback, setFeedback] = useState("")
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [pending, setPending] = useState(false)
  const [page, setPage] = useState(0)

  const fetchOverview = useCallback(() => post<Overview>(storeId, {
    action: "overview", page, status: status || undefined, pending,
    from: from ? boundary(from) : undefined, to: to ? boundary(to, true) : undefined,
  }), [storeId, page, status, pending, from, to])

  useEffect(() => {
    let active = true
    void fetchOverview().then((value) => { if (active) { setData(value); setError("") } },
      (failure: Error) => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [fetchOverview])

  async function run(payload?: object, message?: string, detailId?: string) {
    setBusy(true)
    setError("")
    setFeedback("")
    try {
      const result = payload ? await post<{ processed?: boolean }>(storeId, payload) : undefined
      if (detailId) setOrder((await post<{ order: FullOrder }>(storeId, { action: "detail", externalId: detailId })).order)
      setData(await fetchOverview())
      if (message) setFeedback(result?.processed === false ? "Nenhuma tarefa pronta para processamento." : message)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Operação indisponível.")
    } finally {
      setBusy(false)
    }
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!from || !to || from > to) {
      setError("Informe um período válido de até 31 dias.")
      return
    }
    const initial = new FormData(event.currentTarget).get("mode") === "initial"
    void run({ action: "import", initial, from: boundary(from), to: new Date(Math.min(Date.parse(boundary(to, true)), Date.now())).toISOString() },
      "Busca adicionada à fila.")
  }

  function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run({ action: "policy", depositoIds: form.getAll("deposits"), paused: form.get("paused") === "on", safetyMargin: Number(form.get("margin")) },
      "Configuração salva.")
  }

  return <section aria-labelledby="meli-operation-title" className="space-y-4" id="pedidos-marketplace">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="rounded-lg bg-primary/10 p-2.5 text-primary"><ShoppingCart className="size-5" aria-hidden /></span>
        <div><h2 className="font-display text-xl font-semibold" id="meli-operation-title">Pedidos do Mercado Livre</h2>
          <p className="text-sm text-muted-foreground">Homologação oficial pendente{data?.source === "synthetic" ? " · Dados sintéticos" : ""}</p></div>
      </div>
      {data?.enabled && <Button variant="outline" size="sm" disabled={busy} onClick={() => void run()}>
        <RefreshCw className="size-4" aria-hidden /> Atualizar painel
      </Button>}
    </header>
    {error && <p className="rounded-md border border-destructive/40 p-3 text-sm text-destructive" role="alert">{error}</p>}
    {feedback && <p className="rounded-md border px-3 py-2 text-sm" role="status">{feedback}</p>}
    {!data && !error && <p role="status" className="text-sm text-muted-foreground">Consultando disponibilidade da integração…</p>}
    {data && !data.enabled && <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
      Pedidos, pós-venda e disponibilidade dependem da autorização de leitura e do aceite oficial.
    </p>}
    {data?.enabled && <>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-3 text-sm">
        <Activity className="size-4 text-primary" aria-hidden /> {label(data.connection ?? "not_configured")}
        <span className="rounded-md border px-2 py-0.5 text-xs">Modo sombra</span>
        {data.jobs?.[0] && <span className="text-muted-foreground">Última atividade {date(data.jobs[0].updatedAt)}</span>}
      </div>
      {!data.canRead && <p className="text-sm text-muted-foreground">Conecte um vendedor autorizado para consultar o canal.</p>}
      {data.orders && <>
        <Section title="Consultar pedidos">
          <form onSubmit={search} className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-xs">Status<select className={field} value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }}>
              <option value="">Todos</option><option value="paid">Pago</option><option value="confirmed">Confirmado</option>
              <option value="payment_required">Aguardando pagamento</option><option value="cancelled">Cancelado</option>
            </select></label>
            <label className="grid gap-1 text-xs">De<Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0) }} /></label>
            <label className="grid gap-1 text-xs">Até<Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0) }} /></label>
            <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={pending} onChange={(e) => { setPending(e.target.checked); setPage(0) }} /> Sem vínculo</label>
            <label className="grid gap-1 text-xs">Tipo de importação<select name="mode" className={field}>
              <option value="initial">Por data do pedido</option><option value="incremental">Por última alteração</option>
            </select></label>
            <Button variant="outline" size="sm" type="submit" disabled={!data.canRead || busy}>Enfileirar busca</Button>
          </form>
          <ul className="mt-4 divide-y border-y">
            {data.orders.map((row) => <li key={row.externalId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div className="min-w-0"><p className="font-semibold">#{row.externalId}</p>
                <p className="text-xs text-muted-foreground">{date(row.externalDate)} · {label(row.status)} · {money(row.summary.total, row.summary.currency)}</p></div>
              {row.items.some((item) => !item.productId) && <span className="text-xs text-muted-foreground">Vínculo pendente</span>}
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(undefined, undefined, row.externalId)}>Ver pedido</Button>
            </li>)}
          </ul>
          {!data.orders.length && <p className="py-3 text-sm text-muted-foreground">Nenhum pedido no período e status selecionados.</p>}
          {(data.count ?? 0) > (data.pageSize ?? 20) && <nav aria-label="Páginas de pedidos" className="mt-3 flex items-center gap-3">
            <Button variant="outline" size="sm" disabled={page === 0 || busy} onClick={() => setPage(page - 1)}>Anterior</Button>
            <span className="text-sm">Página {page + 1}</span>
            <Button variant="outline" size="sm" disabled={(page + 1) * (data.pageSize ?? 20) >= (data.count ?? 0) || busy} onClick={() => setPage(page + 1)}>Próxima</Button>
          </nav>}
        </Section>
        {order && <Section title={`Pedido #${order.externalId}`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <p>{label(order.status)} · {money(order.summary.total, order.summary.currency)} · Atualizado {date(order.updatedAt)}</p>
            <Button size="sm" variant="outline" onClick={() => setOrder(undefined)}>Fechar</Button>
          </div>
          <div className="grid gap-1 text-sm text-muted-foreground">
            <p>Envio {order.summary.shipment ? `#${order.summary.shipment.id} · ${label(order.summary.shipment.status)}` : "pendente"}</p>
            {order.summary.pack && <p>Pack #{order.summary.pack.id} · {label(order.summary.pack.status)}</p>}
            {order.summary.cancelCode && <p>Motivo do cancelamento {order.summary.cancelCode}</p>}
            {order.summary.payments.map((payment) => <p key={payment.id}>Pagamento #{payment.id} · {label(payment.status)}
              {payment.amount !== null && ` · ${money(payment.amount, order.summary.currency)}`}</p>)}
          </div>
          <ul className="mt-3 divide-y border-y">
            {order.items.map((item) => <li key={item.lineKey} className="space-y-1 py-3 text-sm">
              <p className="font-medium">{item.title} <span className="text-muted-foreground">× {item.quantity}</span></p>
              <p className="break-words text-xs text-muted-foreground">{item.listingId}{item.variationId && ` / variante ${item.variationId}`}
                {item.productId && ` · Produto ${item.productId}`}{item.variantId && ` / ${item.variantId}`} · {label(item.condition)}</p>
              {item.allocations.map((allocation) => <div key={allocation.depositoId} className="text-xs text-muted-foreground">
                <p>{data.deposits?.find((dep) => dep.id === allocation.depositoId)?.nome ?? allocation.depositoId}
                  {` · ${allocation.reserved} reservados · ${allocation.shipped} baixados · ${allocation.restored} recompostos`}</p>
                {allocation.receipts.map((receipt) => <p key={receipt.evidenceId}>{date(receipt.recordedAt)} · {receipt.received} × {label(receipt.condition)}</p>)}
              </div>)}
            </li>)}
          </ul>
          <Button className="mt-3" variant="outline" size="sm" disabled={busy || !data.canRead}
            onClick={() => void run({ action: "refresh", externalId: order.externalId }, "Pedido adicionado à fila.")}>Reconsultar pedido</Button>
          {data.source === "synthetic" && <PhysicalReceipt order={order} cases={data.cases ?? []} deposits={data.deposits} busy={busy}
            submit={(payload) => void run(payload, "Conferência registrada.", order.externalId)} />}
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer font-medium">Histórico do pedido</summary>
            <ul className="mt-2 divide-y">{order.history.map((entry) => <li className="py-2" key={entry.id}>
              <p>{date(entry.recordedAt)} · {label(entry.kind)}</p>
              <pre className="mt-1 whitespace-pre-wrap break-all text-xs text-muted-foreground">{JSON.stringify(entry.detail, null, 2)}</pre>
            </li>)}</ul>
          </details>
        </Section>}
        <div className="grid gap-4 xl:grid-cols-2">
          <Section title="Disponibilidade em modo sombra">
            <p className="mb-3 text-sm text-muted-foreground">Compare propostas por anúncio com a quantidade registrada no catálogo sintético.</p>
            {data.policy && <form key={JSON.stringify(data.policy)} className="space-y-3" onSubmit={savePolicy}>
              <fieldset><legend className="text-sm font-medium">Depósitos autorizados</legend>
                <div className="mt-1 flex flex-wrap gap-3">{data.deposits?.map((deposit) => <label key={deposit.id} className="flex gap-1.5 text-sm">
                  <input type="checkbox" name="deposits" value={deposit.id} defaultChecked={data.policy?.depositoIds.includes(deposit.id)} /> {deposit.nome}
                </label>)}</div>
                {!data.deposits?.length && <p className="text-sm text-muted-foreground">Nenhum depósito ativo.</p>}
              </fieldset>
              <div className="flex flex-wrap items-end gap-3">
                <label className="grid gap-1 text-xs">Margem de segurança<Input name="margin" type="number" min={0} max={2147483647} defaultValue={data.policy.safetyMargin} required /></label>
                <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="paused" defaultChecked={data.policy.paused} /> Pausar cálculo</label>
                <Button size="sm" variant="outline" disabled={busy}>Salvar configuração</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy || data.policy.paused}
                  onClick={() => void run({ action: "shadow" }, "Reconciliação adicionada à fila.")}>Enfileirar reconciliação</Button>
              </div>
            </form>}
            {data.parity && <p className="mt-3 text-sm text-muted-foreground">
              Eventos pendentes {data.parity.pending} · Falhas {data.parity.failed} · Holds órfãos {data.parity.orphanHolds} · Conflitos {data.parity.conflicts}
              {data.parity.oldestPendingAt && ` · Pendente desde ${date(data.parity.oldestPendingAt)}`}
              {data.parity.lastReconciledAt && ` · Última conciliação simulada ${date(data.parity.lastReconciledAt)}`}
            </p>}
            <ul className="mt-3 divide-y">{data.proposals?.map((row) => <li key={row.id} className="py-2 text-sm">
              <p className="font-medium">{row.targetKey} · {label(row.state)}</p>
              <p className="text-xs text-muted-foreground">Proposta {row.quantity ?? "indisponível"} · Catálogo importado {row.externalQty ?? "indisponível"}{row.details.externalSnapshotAt && ` (${date(row.details.externalSnapshotAt)})`} · Calculado {date(row.createdAt)}</p>
              {row.details.positions?.map((position) => <div key={position.positionId} className="text-xs text-muted-foreground">
                <p>Produto {position.productId} · Depósito {position.warehouseId ?? "sem prova"}{position.variantId && ` · Variante ${position.variantId}`} · Posição {position.positionId} · Revisão {position.revision ?? "—"}</p>
                <p>Físico {position.physicalBase ?? "—"} · Reservado {position.reservedBase ?? "—"} · Margem {position.marginBase ?? "—"} · Disponível {position.availableBase ?? "—"} · Proposto {position.proposedBase} {position.unit === "GRAM" ? "g" : "un"}</p>
              </div>)}
            </li>)}</ul>
            {!data.proposals?.length && <p className="text-sm text-muted-foreground">Nenhuma proposta calculada.</p>}
          </Section>
          <Section title="Cancelamentos, devoluções e reclamações">
            <ul className="divide-y">{data.cases?.map((row) => <li className="py-2 text-sm" key={`${row.kind}:${row.externalId}`}>
              <p className="font-medium">{row.kind === "return" ? "Devolução" : "Reclamação"} #{row.externalId} · {label(row.status)}</p>
              <p className="text-xs text-muted-foreground">{date(row.versionAt)}{row.summary.resource_id && ` · ${label(row.summary.resource ?? "order")} #${row.summary.resource_id}`}</p>
              {row.kind === "return" && row.status === "delivered" && <p className="text-xs text-muted-foreground">Confira o recebimento e a condição no detalhe do pedido.</p>}
            </li>)}</ul>
            {!data.cases?.length && <p className="text-sm text-muted-foreground">Nenhuma devolução ou reclamação consultada.</p>}
            <p className="mt-3 flex gap-2 text-sm text-muted-foreground"><PackageCheck className="size-4 shrink-0" aria-hidden />
              Cancelamentos e liberações de reserva aparecem no detalhe do pedido.</p>
          </Section>
        </div>
        <Section title="Fila de processamento e auditoria">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run({ action: "process" }, "Fila atualizada.", order?.externalId)}>Processar próximo</Button>
            {data.jobTotals?.map(({ status, _count }) => <span className="rounded-md border px-2 py-1 text-xs" key={status}>{label(status)} {_count._all}</span>)}
          </div>
          <ul className="mt-2 divide-y">{data.jobs?.map((job) => <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div><p className="font-medium">{label(job.kind)} · {label(job.status)}</p>
              <p className="text-xs text-muted-foreground">{date(job.updatedAt)} · {job.attempts} tentativas
                {job.diagnostic && ` · ${label(job.diagnostic)}`}{job.status === "queued" && ` · disponível ${date(job.readyAt)}`}</p></div>
            {job.status === "dead" && job.replays < 2 && <Button size="sm" variant="outline" disabled={busy}
              onClick={() => void run({ action: "replay", id: job.id }, "Tarefa reenfileirada.")}>Reprocessar</Button>}
          </li>)}</ul>
        </Section>
      </>}
    </>}
  </section>
}
