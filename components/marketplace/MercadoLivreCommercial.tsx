"use client"

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"
import { ClipboardCheck, FileText, Tag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import type { CatalogItem, CommercialLink } from "@/lib/marketplace/mercado-livre/commercial/catalog"
import type { EntryState, ListingInput, QuoteInput } from "@/lib/marketplace/mercado-livre/commercial/contracts"
import type { validateListing } from "@/lib/marketplace/mercado-livre/commercial/listing"
import type { realized } from "@/lib/marketplace/mercado-livre/commercial/realized"
import type { quote } from "@/lib/marketplace/mercado-livre/commercial/service"

type Estimate = Awaited<ReturnType<typeof quote>>
type Validation = ReturnType<typeof validateListing>
type Report = NonNullable<Awaited<ReturnType<typeof realized>>>
type Entry = {
  id: string; revision: number; kind: "price" | "edition" | "publication"; state: EntryState;
  payload: { input: QuoteInput | ListingInput; target?: { id: string; baselinePrice?: number | null } | null;
    estimate?: Estimate; errors?: string[]; preview?: Validation["preview"]; availability?: Validation["availability"] };
}
type CatalogSelection = { product: CatalogItem; links: CommercialLink[]; entries: Entry[] }
type Activity = { entryId: string; revision: number; action: string; state: EntryState; diagnostic: string | null; createdAt: string }
type Overview = {
  categories: Record<ListingInput["category"], { label: string }>;
  products: Array<{ id: string; name: string; sku: string | null }>;
  entries: Entry[];
  audit: Activity[];
  orders: Array<{ externalId: string; status: string }>;
}

class ApiError extends Error {
  constructor(message: string, readonly code?: string) { super(message) }
}

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
const brl = (value: number) => currency.format(value / 100)
const percent = (value: number | null) => value === null ? "—" : (value / 100).toLocaleString("pt-BR") + "%"
const controls = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const states: Record<EntryState, string> = {
  draft: "Aguardando aprovação", queued: "Na fila", checkpoint: "Checkpoint salvo", simulated: "Simulada",
  needs_review: "Revisar alterações", rejected: "Rejeitada",
}
const kinds = { price: "Preço", edition: "Edição", publication: "Publicação" }
const actions: Record<string, string> = {
  propose_price: "Proposta de preço", save_listing: "Rascunho salvo", approve: "Aprovação", reject: "Rejeição", reconcile: "Reconciliação",
}
const types = { free: "Gratuito", gold_special: "Clássico", gold_pro: "Premium" }
const logistics = { drop_off: "Agência", self_service: "Flex", custom: "Envio próprio" }
const conditions = { new: "Novo", used: "Usado" }
const attributeNames: Record<string, string> = { BRAND: "Marca", MODEL: "Modelo", SELLER_SKU: "SKU", GTIN: "GTIN", COLOR: "Cor", SIZE: "Tamanho" }
const reasons: Record<string, string> = {
  currency_or_lines: "Confira a moeda e os itens do pedido.", payment_not_observed: "Pagamento ainda pendente.",
  shared_shipping_allocation: "O frete compartilhado aguarda rateio.", return_quantity_review: "Confira a quantidade devolvida.",
  catalog_cost_missing: "Confira vínculos e custos no catálogo.", seller_freight_missing: "O frete do vendedor está pendente.",
}

function Field({ title, children }: { title: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1.5 text-sm font-medium">{title}{children}</label>
}

function Select({ value, options, onChange, placeholder, disabled }: {
  value: string; options: Array<[string, string]>; onChange: (value: string) => void; placeholder?: string; disabled?: boolean
}) {
  return <select className={controls} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
    {placeholder && <option value="">{placeholder}</option>}
    {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
  </select>
}

function DecimalField({ title, value, onChange, integer = false }: {
  title: string; value: number; onChange: (value: number) => void; integer?: boolean
}) {
  return <Field title={title}><Input type="number" min="0" step={integer ? "1" : "0.01"} value={integer ? value : value / 100}
    onChange={(e) => onChange(Math.round(Number(e.target.value) * (integer ? 1 : 100)))} /></Field>
}

function Metrics({ estimate, showCosts = true }: { estimate: Pick<Estimate, "gross" | "grossBps" | "contribution" | "contributionBps" | "profit" | "revenue" | "saleFee" | "listingFee" | "productCost" | "sellerFreight" | "otherVariable" | "overhead">; showCosts?: boolean }) {
  const items = [
    ["Margem bruta", brl(estimate.gross), percent(estimate.grossBps)],
    ["Margem de contribuição", brl(estimate.contribution), percent(estimate.contributionBps)],
    ["Lucro", brl(estimate.profit), ""],
  ]
  const costs = [
    ["Receita", estimate.revenue], ["Tarifa de venda", estimate.saleFee], ["Tarifa de anúncio", estimate.listingFee],
    ["Custo do produto", estimate.productCost], ["Frete do vendedor", estimate.sellerFreight],
    ["Outros custos variáveis", estimate.otherVariable], ["Despesas rateadas", estimate.overhead],
  ] as const
  return <div className="space-y-3">
    <dl className="grid gap-2 sm:grid-cols-3">{items.map(([label, amount, pct]) =>
      <div key={label} className="rounded-lg border border-border bg-muted/30 p-3">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-1 font-semibold tabular-nums">{amount} {pct && <span className="text-xs text-muted-foreground">({pct})</span>}</dd>
      </div>)}</dl>
    {showCosts && <dl className="divide-y divide-border text-sm">{costs.map(([label, amount]) =>
      <div key={label} className="flex justify-between gap-2 py-1.5"><dt>{label}</dt><dd className="tabular-nums">{brl(amount)}</dd></div>)}</dl>}
  </div>
}

const initialQuote: QuoteInput = {
  productId: "", variantId: null, category: "QA_VESTUARIO", listingType: "gold_special", logistics: "drop_off",
  price: 0, sellerFreight: 0, otherVariable: 0, overhead: 0, minimumMargin: 2_000,
}
const initialDraft: ListingInput = {
  productId: "", linkId: null, category: "QA_VESTUARIO", listingType: "gold_special", condition: "new",
  title: "", description: "", price: 0, quantity: 0, imageIds: [], variantIds: [], brand: "", model: "",
}

function ListingPreview({ validation }: { validation: Validation }) {
  return <div className="space-y-3">
    {validation.errors.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-destructive">
      {validation.errors.map((error) => <li key={error}>{error}</li>)}
    </ul>}
    <div className="rounded-lg border border-border bg-muted/30 p-4">
      <p className="text-xs font-medium text-muted-foreground">Prévia em modo sombra</p>
      <h4 className="mt-1 break-words font-semibold">{validation.preview.title || "Sem título"}</h4>
      <p className="mt-1 font-semibold tabular-nums">{brl(Math.round(validation.preview.price * 100))}</p>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{validation.preview.description}</p>
      <p className="mt-3 text-sm">{validation.preview.pictures.length} imagem(ns) do catálogo · {validation.preview.variations.length} variante(s)</p>
      <dl className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
        <div><dt className="text-muted-foreground">Categoria</dt><dd>{validation.preview.category_id}</dd></div>
        <div><dt className="text-muted-foreground">Tipo e condição</dt><dd>{types[validation.preview.listing_type_id]} · {conditions[validation.preview.condition]}</dd></div>
        {validation.preview.attributes.map(({ id, value_name }) => <div key={id}><dt className="text-muted-foreground">{attributeNames[id] ?? id}</dt><dd className="break-words">{value_name}</dd></div>)}
      </dl>
      {validation.preview.pictures.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
        {validation.preview.pictures.map(({ source }) => <li key={source} className="break-all">{new URL(source).pathname.split("/").pop()} · {new URL(source).hostname}</li>)}
      </ul>}
      {validation.preview.variations.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
        {validation.preview.variations.map((variant, index) => <li key={index}>
          {[...variant.attribute_combinations, ...variant.attributes].map(({ id, value_name }) => (attributeNames[id] ?? id) + " " + value_name).join(" · ")}
        </li>)}
      </ul>}
      <p className="text-sm text-muted-foreground">Disponibilidade na proposta {validation.availability.effective} · Solicitação {validation.availability.requested}</p>
    </div>
  </div>
}

export function MercadoLivreCommercial({ storeId }: { storeId: string }) {
  const [data, setData] = useState<Overview | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState("")
  const [price, setPrice] = useState(initialQuote)
  const [listing, setListing] = useState(initialDraft)
  const [priceSelection, setPriceSelection] = useState<CatalogSelection | null>(null)
  const priceProduct = priceSelection?.product ?? null
  const [listingSelection, setListingSelection] = useState<CatalogSelection | null>(null)
  const listingProduct = listingSelection?.product ?? null
  const [priceLink, setPriceLink] = useState("")
  const [estimate, setEstimate] = useState<Estimate | null>(null)
  const [validation, setValidation] = useState<Validation | null>(null)
  const [orderId, setOrderId] = useState("")
  const [report, setReport] = useState<Report | null>(null)
  const [selected, setSelected] = useState<{ versions: Entry[]; events: Activity[] } | null>(null)
  const [tab, setTab] = useState("pricing")

  const api = useCallback(async <T,>(input: object, signal?: AbortSignal): Promise<T> => {
    const response = await fetch("/api/marketplace/mercado-livre/comercial", {
      method: "POST", headers: { "Content-Type": "application/json", "x-assistec-loja-id": storeId },
      body: JSON.stringify(input), signal, cache: "no-store",
    })
    const json = await response.json()
    if (!response.ok) throw new ApiError(json.error || "Operação comercial indisponível.", json.code)
    return json as T
  }, [storeId])

  useEffect(() => {
    const abort = new AbortController()
    api<Overview>({ action: "overview" }, abort.signal).then(setData).catch((failure: ApiError) => {
      if (!abort.signal.aborted && failure.code !== "commercial_lab_only") setError(failure.message)
    }).finally(() => { if (!abort.signal.aborted) setReady(true) })
    return () => abort.abort()
  }, [api])

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError("")
    setMessage("")
    try { await work() }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Operação indisponível.") }
    finally { setBusy(false) }
  }

  async function refresh(q = search) {
    const [overview, priceContext, listingContext] = await Promise.all([
      api<Overview>({ action: "overview", q }),
      priceProduct && api<CatalogSelection>({ action: "catalog", productId: priceProduct.id }),
      listingProduct && api<CatalogSelection>({ action: "catalog", productId: listingProduct.id }),
    ])
    setData(overview)
    setPriceSelection(priceContext)
    setListingSelection(listingContext)
  }

  const reviewed = selected?.versions[0]
  const priceEntry = priceSelection?.entries.find((entry) => entry.kind === "price" && entry.payload.target?.id === priceLink)
  const listingEntry = listingSelection?.entries.find((entry) => entry.kind !== "price" &&
    entry.payload.input.productId === listing.productId && (entry.payload.input as ListingInput).linkId === listing.linkId)
  const visibleEntries = [...new Map([...(data?.entries ?? []), ...(priceSelection?.entries ?? []), ...(listingSelection?.entries ?? [])].map((entry) => [entry.id, entry])).values()]
  const categoryOptions = Object.entries(data?.categories ?? {}).map(([id, value]): [string, string] => [id, value.label])
  const products = (data?.products ?? []).map(({ id, name, sku }): [string, string] => [id, sku ? name + " · " + sku : name])
  const selectedProducts = (product: CatalogItem | null): Array<[string, string]> =>
    product && !products.some(([id]) => id === product.id) ? [...products, [product.id, product.name]] : products

  function patchPrice(command: Partial<QuoteInput>) { setPrice((value) => ({ ...value, ...command })); setEstimate(null) }
  function patchDraft(command: Partial<ListingInput>) { setListing((value) => ({ ...value, ...command })); setValidation(null) }
  function switchPrice(id: string) {
    if (!id) { setPriceSelection(null); patchPrice({ productId: "", variantId: null }); return }
    void run(async () => {
      const selection = await api<CatalogSelection>({ action: "catalog", productId: id })
      const { product } = selection
      setPriceSelection(selection)
      setPriceLink("")
      patchPrice({ productId: id, variantId: null, price: Math.max(0, Math.round(product.price * 100)) })
    })
  }
  function switchDraft(id: string) {
    if (!id) { setListingSelection(null); setListing(initialDraft); setValidation(null); return }
    void run(async () => {
      const selection = await api<CatalogSelection>({ action: "catalog", productId: id })
      const { product } = selection
      setListingSelection(selection)
      setValidation(null)
      setListing({ ...initialDraft, productId: id, title: product.name.slice(0, 120), brand: product.brand,
        price: Math.max(0, Math.round(product.price * 100)), imageIds: product.images.slice(0, 1).map(({ id }) => id) })
    })
  }
  function submitQuote(event: FormEvent) {
    event.preventDefault()
    return run(async () => { setEstimate((await api<{ estimate: Estimate }>({ action: "quote", quote: price })).estimate) })
  }

  function changeEntry(entry: Entry, action: "approve" | "reject" | "reconcile") {
    return run(async () => {
      const result = await api<{ state: EntryState }>({ action, id: entry.id, version: entry.revision, ...(action === "reconcile" ? { expectedState: entry.state } : {}), mutationId: crypto.randomUUID() })
      setMessage(states[result.state])
      setSelected(null)
      await refresh()
    })
  }

  function editEntry(entry: Entry) {
    return run(async () => {
      const selection = await api<CatalogSelection>({ action: "catalog", productId: entry.payload.input.productId })
      if (entry.kind === "price") {
        setPriceSelection(selection); setPriceLink(entry.payload.target?.id ?? ""); setPrice(entry.payload.input as QuoteInput)
        setEstimate(entry.payload.estimate ?? null); setTab("pricing")
      } else {
        setListingSelection(selection); setListing(entry.payload.input as ListingInput)
        setValidation(null); setTab("listings")
      }
    })
  }

  return <section id="comercial-mercado-livre" className="scroll-mt-24 rounded-2xl border border-border bg-card p-4 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Tag className="h-5 w-5" aria-hidden="true" /></div>
        <div><h2 className="font-display text-xl font-bold tracking-tight">Comercial do Mercado Livre</h2>
          <p className="text-sm text-muted-foreground">Tarifas, margens e propostas em modo sombra</p></div>
      </div>
      {data && <span className="rounded-full border border-border bg-muted px-3 py-1 text-xs font-medium">Dados sintéticos</span>}
    </header>
    {error && <p className="my-3 text-sm text-destructive" role="alert">{error}</p>}
    <p role="status" className="my-2 text-sm text-muted-foreground">{message || (busy ? "Processando…" : "")}</p>
    {!data ? <div className="rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">
      {ready ? "Disponível no laboratório sintético. Homologação oficial pendente." : "Carregando laboratório comercial…"}
      {ready && error && <Button size="sm" variant="outline" className="ml-3" disabled={busy} onClick={() => run(() => refresh())}>Recarregar</Button>}
    </div> : <>
      <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void run(() => refresh()) }}>
        <Field title="Buscar no catálogo"><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nome ou SKU" maxLength={80} /></Field>
        <Button type="submit" variant="outline" disabled={busy}>Buscar</Button>
      </form>
      <Tabs value={tab} onValueChange={setTab} className="min-w-0">
        <TabsList className="mb-3 h-auto flex-wrap justify-start">
          <TabsTrigger value="pricing">Precificação</TabsTrigger>
          <TabsTrigger value="listings">Rascunhos de anúncios</TabsTrigger>
          <TabsTrigger value="audit">Propostas e auditoria</TabsTrigger>
        </TabsList>
        <TabsContent value="pricing" className="min-w-0 space-y-5">
          <div className="grid gap-4 lg:grid-cols-2">
            <form className="grid content-start gap-3 rounded-xl border border-border p-4" onSubmit={submitQuote}>
              <h3 className="font-semibold">Simulador de margem</h3>
              <Field title="Produto para precificação"><Select value={price.productId} options={selectedProducts(priceProduct)} onChange={switchPrice} disabled={busy} placeholder="Selecione o produto" /></Field>
              {!!priceProduct?.variants.length && <Field title="Variante para precificação"><Select value={price.variantId ?? ""} placeholder="Selecione a variante"
                options={priceProduct.variants.map((variant) => [variant.id, variant.color + " · " + variant.size])}
                onChange={(variantId) => { setPriceLink(""); patchPrice({ variantId: variantId || null, price: priceProduct.variants.find((variant) => variant.id === variantId)?.price ?? price.price }) }} /></Field>}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field title="Categoria da cotação"><Select value={price.category} options={categoryOptions} onChange={(category) => patchPrice({ category: category as QuoteInput["category"] })} /></Field>
                <Field title="Tipo da cotação"><Select value={price.listingType} options={Object.entries(types)} onChange={(listingType) => patchPrice({ listingType: listingType as QuoteInput["listingType"] })} /></Field>
                <Field title="Logística"><Select value={price.logistics} options={Object.entries(logistics)} onChange={(value) => patchPrice({ logistics: value as QuoteInput["logistics"] })} /></Field>
                <DecimalField title="Preço de venda (R$)" value={price.price} onChange={(value) => patchPrice({ price: value })} />
                <DecimalField title="Frete do vendedor (R$)" value={price.sellerFreight} onChange={(value) => patchPrice({ sellerFreight: value })} />
                <DecimalField title="Outros custos variáveis (R$)" value={price.otherVariable} onChange={(value) => patchPrice({ otherVariable: value })} />
                <DecimalField title="Despesas rateadas (R$)" value={price.overhead} onChange={(value) => patchPrice({ overhead: value })} />
                <DecimalField title="Margem mínima (%)" value={price.minimumMargin} onChange={(value) => patchPrice({ minimumMargin: value })} />
              </div>
              <Button type="submit" className="justify-self-start" disabled={busy || !price.productId || price.price <= 0}>Simular preço</Button>
            </form>
            <div className="min-w-0 space-y-3 rounded-xl border border-border p-4">
              <h3 className="font-semibold">Tarifas e custos estimados</h3>
              {estimate ? <>
                <Metrics estimate={estimate} />
                <p className="text-sm">Preço sugerido para atingir a margem {estimate.suggestedPrice === null ? "indisponível" : brl(estimate.suggestedPrice)}</p>
                {estimate.costSource === "product_reference" && <p className="text-sm text-muted-foreground">A variante usa o custo do produto como referência.</p>}
                <Field title="Anúncio vinculado para a proposta"><Select options={(priceSelection?.links ?? []).filter((link) => link.produtoId === price.productId && link.varianteId === price.variantId)
                  .map((link) => [link.id, link.externalListing.title])} value={priceLink} onChange={setPriceLink} placeholder="Selecione um vínculo" /></Field>
                <Button variant="outline" disabled={busy || !priceLink || priceEntry?.state === "queued" || priceEntry?.state === "checkpoint"}
                  onClick={() => run(async () => {
                    await api({ action: "propose_price", quote: price, linkId: priceLink, version: priceEntry?.revision ?? 0, mutationId: crypto.randomUUID() })
                    await refresh(); setMessage("Proposta de preço salva para aprovação.")
                  })}>Salvar proposta de preço</Button>
              </> : <p className="text-sm text-muted-foreground">Preencha o simulador para conferir as rubricas.</p>}
            </div>
          </div>
          <section className="space-y-3 rounded-xl border border-border p-4">
            <h3 className="font-semibold">Valores realizados no simulador</h3>
            <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
              event.preventDefault(); void run(async () => { setReport((await api<{ report: Report }>({ action: "realized", orderId })).report) })
            }}>
              <Field title="Pedido sintético"><Select value={orderId} onChange={(value) => { setOrderId(value); setReport(null) }}
                options={data.orders.map((order) => [order.externalId, "#" + order.externalId + " · " + order.status])} placeholder="Selecione o pedido" /></Field>
              <Button type="submit" variant="outline" disabled={busy || !orderId}>Conferir valores</Button>
            </form>
            {report && <p className="text-sm text-muted-foreground">Valores observados no provedor simulado. Custo atual do catálogo como referência. Conciliação com Mercado Pago pendente.</p>}
            {report?.reason && <p className="text-sm">{reasons[report.reason] ?? "Confira as pendências do pedido."}</p>}
            {report?.rows.map((row) => <div key={row.lineKey} className="space-y-2">
                            <h4 className="font-medium">{row.title}</h4>
              <div className="grid gap-4 md:grid-cols-2">
                <section className="min-w-0 space-y-2"><h5 className="text-sm font-medium">Estimativa da fixture</h5><Metrics estimate={row.estimated} /></section>
                <section className="min-w-0 space-y-2"><h5 className="text-sm font-medium">Realizado no cenário simulado</h5><Metrics estimate={row.realized} /></section>
              </div>
              {row.adjustments.map((change) => <div key={change.key} className="text-sm text-muted-foreground">
                {{ cancellation: "Cancelamento", return: "Devolução", adjustment: "Ajuste" }[change.type]} · reembolso {brl(change.refund)} · estorno de tarifa {brl(change.feeCredit)} · reversão de custo {brl(change.costReversal)} · despesa {brl(change.expense)}
              </div>)}
            </div>)}
          </section>
        </TabsContent>
        <TabsContent value="listings" className="min-w-0">
          <div className="grid gap-4 lg:grid-cols-2">
            <form className="grid gap-3 rounded-xl border border-border p-4" onSubmit={(event) => {
              event.preventDefault()
              void run(async () => { setValidation((await api<{ validation: Validation }>({ action: "validate", draft: listing })).validation) })
            }}>
              <h3 className="font-semibold">Rascunho a partir do catálogo</h3>
              <Field title="Produto do anúncio"><Select value={listing.productId} options={selectedProducts(listingProduct)} onChange={switchDraft} disabled={busy} placeholder="Selecione o produto" /></Field>
              <Field title="Vínculo para edição"><Select value={listing.linkId ?? ""}
                options={(listingSelection?.links ?? []).filter((target) => target.produtoId === listing.productId).map((target) => [target.id, target.externalListing.title])}
                onChange={(id) => { const target = listingSelection?.links.find((link) => link.id === id); patchDraft({ linkId: id || null, ...(target ? { title: target.externalListing.title } : {}), variantIds: target?.varianteId ? [target.varianteId] : [] }) }}
                placeholder="Novo anúncio" /></Field>
              <Field title="Título"><Input value={listing.title} onChange={(e) => patchDraft({ title: e.target.value })} maxLength={120} /></Field>
              <Field title="Descrição"><Textarea rows={3} value={listing.description} onChange={(e) => patchDraft({ description: e.target.value })} maxLength={20_000} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field title="Categoria do anúncio"><Select options={categoryOptions} value={listing.category} onChange={(category) => patchDraft({ category: category as ListingInput["category"] })} /></Field>
                <Field title="Tipo de anúncio"><Select options={Object.entries(types)} value={listing.listingType} onChange={(listingType) => patchDraft({ listingType: listingType as ListingInput["listingType"] })} /></Field>
                <Field title="Condição"><Select options={Object.entries(conditions)} value={listing.condition} onChange={(condition) => patchDraft({ condition: condition as ListingInput["condition"] })} /></Field>
                <DecimalField title="Preço do anúncio (R$)" value={listing.price} onChange={(value) => patchDraft({ price: value })} />
                <Field title="Marca"><Input value={listing.brand} onChange={(e) => patchDraft({ brand: e.target.value })} maxLength={255} /></Field>
                <Field title="Modelo"><Input value={listing.model} onChange={(e) => patchDraft({ model: e.target.value })} maxLength={255} /></Field>
                <DecimalField title="Disponibilidade solicitada" integer value={listing.quantity} onChange={(value) => patchDraft({ quantity: value })} />
              </div>
              {listingProduct && <>
                <p className="break-words text-sm text-muted-foreground">SKU {listingProduct.sku ?? "pendente"} · GTIN {listingProduct.gtin ?? "pendente"}</p>
                <fieldset className="space-y-1.5"><legend className="text-sm font-medium">Imagens do catálogo</legend>
                  {listingProduct.images.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma imagem HTTPS disponível.</p>}
                  {listingProduct.images.map((image, index) => <label key={image.id} className="flex min-w-0 items-start gap-2 text-sm">
                    <input type="checkbox" checked={listing.imageIds.includes(image.id)} onChange={(event) => patchDraft({
                      imageIds: event.target.checked ? [...listing.imageIds, image.id] : listing.imageIds.filter((id) => id !== image.id),
                    })} /><span className="min-w-0 break-all">Imagem {index + 1} · {new URL(image.url).hostname}</span>
                  </label>)}</fieldset>
                {!!listingProduct.variants.length && <fieldset className="space-y-1.5"><legend className="text-sm font-medium">Variantes do catálogo</legend>
                  {listingProduct.variants.map((variant) => <label key={variant.id} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" checked={listing.variantIds.includes(variant.id)} onChange={(event) => patchDraft({
                      variantIds: event.target.checked ? [...listing.variantIds, variant.id] : listing.variantIds.filter((id) => id !== variant.id),
                    })} /><span>{variant.color} · {variant.size} · {variant.sku ?? "SKU pendente"}{variant.gtin && " · " + variant.gtin}</span>
                  </label>)}</fieldset>}
              </>}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy || !listing.productId}>Validar rascunho</Button>
                <Button type="button" variant="outline" disabled={busy || !listing.productId || listingEntry?.state === "queued" || listingEntry?.state === "checkpoint"}
                  onClick={() => run(async () => {
                    await api({ action: "save_listing", draft: listing, version: listingEntry?.revision ?? 0, mutationId: crypto.randomUUID() })
                    await refresh(); setMessage("Revisão do anúncio salva.")
                  })}>Salvar revisão</Button>
              </div>
            </form>
            <div className="min-w-0 space-y-3 rounded-xl border border-border p-4">
              <h3 className="font-semibold">Validação e prévia do anúncio</h3>
              {validation ? <ListingPreview validation={validation} /> : <p className="text-sm text-muted-foreground">Valide o rascunho para conferir atributos, imagens, variantes e disponibilidade.</p>}
            </div>
          </div>
        </TabsContent>
        <TabsContent value="audit" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-semibold"><ClipboardCheck aria-hidden="true" className="h-4 w-4 text-primary" />Fila de propostas</h3>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => refresh())}>Atualizar fila</Button>
          </div>
          {!visibleEntries.length && <p className="text-sm text-muted-foreground">Simule um preço ou salve um rascunho para começar.</p>}
          {visibleEntries.map((entry) => <article key={entry.id} className="space-y-2 rounded-lg border border-border p-3">
            <p className="break-words text-sm font-medium">{kinds[entry.kind]} · Revisão {entry.revision} · {states[entry.state]}</p>
            {entry.payload.preview && <p className="break-words text-sm">{entry.payload.preview.title}</p>}
            {entry.payload.estimate && <p className="text-sm">Preço proposto {brl(entry.payload.estimate.revenue)} · Margem de contribuição {percent(entry.payload.estimate.contributionBps)}</p>}
            {entry.payload.estimate && <p className="text-sm text-muted-foreground">Preço do anúncio importado {entry.payload.target?.baselinePrice == null ? "indisponível" : brl(Math.round(entry.payload.target.baselinePrice * 100))}</p>}
            {reviewed?.id === entry.id && reviewed.revision === entry.revision && reviewed.payload.preview && reviewed.payload.availability &&
              <ListingPreview validation={{ fixtureVersion: "", mode: "shadow", errors: reviewed.payload.errors ?? [],
                preview: reviewed.payload.preview, availability: reviewed.payload.availability, target: null }} />}
            {reviewed?.id === entry.id && reviewed.revision === entry.revision && reviewed.payload.estimate &&
              <Metrics estimate={reviewed.payload.estimate} />}
            {entry.payload.errors?.map((issue) => <p className="text-sm text-destructive" key={issue}>{issue}</p>)}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { setSelected(await api({ action: "history", id: entry.id })) })}>Ver histórico</Button>
              {entry.state === "draft" && reviewed?.id === entry.id && reviewed.revision === entry.revision && <>
                <Button size="sm" disabled={busy || !!entry.payload.errors?.length} onClick={() => changeEntry(entry, "approve")}>Aprovar revisão</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => changeEntry(entry, "reject")}>Rejeitar revisão</Button>
              </>}
              {entry.state === "queued" || entry.state === "checkpoint" ?
                <Button size="sm" variant="outline" disabled={busy} onClick={() => changeEntry(entry, "reconcile")}>Reconciliar etapa</Button> :
                <Button size="sm" variant="outline" disabled={busy} onClick={() => editEntry(entry)}>Editar proposta</Button>}
            </div>
          </article>)}
          {selected && <section className="space-y-2 rounded-lg border border-border p-3">
            <h4 className="font-semibold">Histórico da proposta</h4>
            {selected.versions.map((entry) => <p className="break-words text-sm" key={entry.revision}>
              Revisão {entry.revision} · {states[entry.state]} · {entry.payload.preview?.title ?? (entry.payload.estimate ? brl(entry.payload.estimate.revenue) : "")}
            </p>)}
            {selected.events.map((event, index) => <ActivityLine key={index} event={event} />)}
          </section>}
          <section className="space-y-2 rounded-lg border border-border p-3">
            <h4 className="flex items-center gap-2 font-semibold"><FileText aria-hidden="true" className="h-4 w-4 text-muted-foreground" />Auditoria recente</h4>
            {!data.audit.length && <p className="text-sm text-muted-foreground">Nenhum evento registrado.</p>}
            {data.audit.map((event, index) => <ActivityLine key={index} event={event} />)}
          </section>
        </TabsContent>
      </Tabs>
    </>}
  </section>
}

function ActivityLine({ event }: { event: Activity }) {
  return <p className="break-words text-sm text-muted-foreground">{actions[event.action]} · Revisão {event.revision} · {states[event.state]} · {new Date(event.createdAt).toLocaleString("pt-BR")}
    {event.diagnostic === "snapshot_changed" && " · Catálogo ou anúncio mudou desde a última validação."}</p>
}
