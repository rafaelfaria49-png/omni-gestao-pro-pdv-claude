"use client"

import { useCallback, useEffect, useId, useState } from "react"
import { ChevronLeft, ChevronRight, Download, Link2, Loader2, Search, Unlink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import type { LinkCandidate } from "@/lib/marketplace/mercado-livre/import-core"
import type { MarketplaceImportDTO, MarketplaceImportOverview } from "@/lib/marketplace/mercado-livre/import-service"
import type { ExternalListingDTO, LinkTargetDTO, ListingView } from "@/lib/marketplace/mercado-livre/link-service"
import { listingStatusLabel } from "@/lib/marketplace/read-only-types"
import { StatusPill } from "./lovable/StatusPill"

const base = "/api/marketplace/mercado-livre"

class RequestFailure extends Error {
  constructor(message: string, readonly code: string | null) {
    super(message)
  }
}

async function post<T>(storeId: string, path: string, body: object): Promise<T> {
  const response = await fetch(base + path, {
    method: "POST", cache: "no-store", credentials: "same-origin",
    headers: { [ASSISTEC_LOJA_HEADER]: storeId, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload) throw new RequestFailure(payload?.error ?? "Não foi possível concluir a operação.", payload?.code ?? null)
  return payload as T
}

const views: { value: ListingView; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "unlinked", label: "Sem vínculo" },
  { value: "linked", label: "Vinculados" },
  { value: "not_seen", label: "Não vistos" },
]

const matchLabels: Record<string, string> = { sku: "SKU", gtin: "EAN/GTIN", manual: "escolha manual" }

function priceLabel(price: number | null, currency: string | null) {
  if (price === null) return "Preço não informado"
  return currency ? new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(price) : price.toLocaleString("pt-BR")
}

function dateLabel(iso: string | null) {
  return iso ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(iso)) : "—"
}

function importSummary(item: MarketplaceImportDTO) {
  const counts = `${item.itemsSeen} anúncio(s) em ${item.pages} página(s) · ${item.rowsCreated} novo(s) · ${item.rowsUpdated} atualizado(s)`
  if (item.status === "running") return `Importando… ${counts}`
  if (item.status === "failed") return `Importação interrompida em ${dateLabel(item.startedAt)}. Nenhum anúncio foi marcado como ausente.`
  return `Última importação completa em ${dateLabel(item.finishedAt)} · ${counts} · ${item.rowsUnseen} não visto(s)` +
    (item.unavailable ? ` · ${item.unavailable} indisponível(is)` : "")
}

function suggestionPill(row: ExternalListingDTO) {
  if (row.syncState === "not_seen") return <StatusPill status="warning" label="Não visto na última importação" />
  if (row.suggestion === "linked") return <StatusPill status="online" label="Vinculado" />
  if (row.suggestion === "suggested") return <StatusPill status="syncing" label="Sugestão encontrada" />
  if (row.suggestion === "ambiguous") return <StatusPill status="warning" label="Revisão manual" />
  return <StatusPill status="warning" label="Sem correspondência" />
}

type Confirm = { produtoId: string; varianteId: string | null }

function TargetPicker({ storeId, disabled, onPick }: { storeId: string; disabled: boolean; onPick: (target: Confirm) => void }) {
  const fieldId = useId()
  const [q, setQ] = useState("")
  const [targets, setTargets] = useState<LinkTargetDTO[] | null>(null)
  const [variant, setVariant] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function search() {
    setBusy(true)
    setError(null)
    try {
      setTargets((await post<{ targets: LinkTargetDTO[] }>(storeId, "/vinculos", { action: "search", q })).targets)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Falha na busca.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border p-3">
      <Label htmlFor={fieldId}>Escolher produto da unidade</Label>
      <form className="flex min-w-0 flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); if (q.trim().length >= 2) void search() }}>
        <Input id={fieldId} className="min-w-0 flex-1" value={q} maxLength={120} placeholder="Nome, SKU ou código de barras"
          disabled={disabled || busy} onChange={(event) => setQ(event.target.value)} />
        <Button type="submit" size="sm" variant="outline" disabled={disabled || busy || q.trim().length < 2}>
          {busy ? <Loader2 className="animate-spin" /> : <Search />}Buscar
        </Button>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {targets?.length === 0 && <p className="text-sm text-muted-foreground">Nenhum produto ativo encontrado. O vínculo não cria produtos.</p>}
      {targets && targets.length > 0 && (
        <ul className="min-w-0 divide-y divide-border">
          {targets.map((target) => (
            <li key={target.produtoId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <p className="break-words font-medium">{target.nome}</p>
                <p className="break-words text-xs text-muted-foreground">
                  {[target.sku && `SKU ${target.sku}`, target.barcode && `Código ${target.barcode}`].filter(Boolean).join(" · ") || "Sem códigos"}
                </p>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {target.variantes && (
                  <select aria-label={`Variante de ${target.nome}`} className="h-8 min-w-0 rounded-md border border-border bg-background px-2 text-sm"
                    value={variant[target.produtoId] ?? ""} disabled={disabled}
                    onChange={(event) => setVariant((current) => ({ ...current, [target.produtoId]: event.target.value }))}>
                    <option value="">Escolha a variante</option>
                    {target.variantes.map((item) => <option key={item.id} value={item.id}>{item.label}{item.sku ? ` · ${item.sku}` : ""}</option>)}
                  </select>
                )}
                <Button type="button" size="sm" disabled={disabled || (!!target.variantes && !variant[target.produtoId])}
                  onClick={() => onPick({ produtoId: target.produtoId, varianteId: target.variantes ? variant[target.produtoId] : null })}>
                  <Link2 />Vincular
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ListingRow({ storeId, row, busy, onConfirm, onRemove }: {
  storeId: string
  row: ExternalListingDTO
  busy: boolean
  onConfirm: (row: ExternalListingDTO, target: Confirm) => void
  onRemove: (row: ExternalListingDTO) => void
}) {
  const [picking, setPicking] = useState(false)
  const candidate = (item: LinkCandidate) => (
    <li key={`${item.produtoId}:${item.varianteId ?? ""}`} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <div className="min-w-0">
        <p className="break-words">{item.produtoNome}{item.varianteLabel ? ` · ${item.varianteLabel}` : ""}</p>
        <p className="text-xs text-muted-foreground">
          Mesmo {item.matchedBy.map((source) => matchLabels[source]).join(" e ")}
          {item.requiresVariant ? " · produto com grade: escolha a variante na busca" : ""}
        </p>
      </div>
      {!item.requiresVariant && (
        <Button type="button" size="sm" variant="outline" disabled={busy}
          onClick={() => onConfirm(row, { produtoId: item.produtoId, varianteId: item.varianteId })}>
          <Link2 />Confirmar vínculo
        </Button>
      )}
    </li>
  )

  return (
    <li className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h4 className="break-words font-medium">{row.title}</h4>
          <p className="break-words text-xs text-muted-foreground">
            {row.externalItemId}{row.externalVariationId ? ` · variação ${row.externalVariationId}` : ""} · {listingStatusLabel(row.status)}
          </p>
        </div>
        {suggestionPill(row)}
      </div>
      <p className="break-words text-sm">
        {priceLabel(row.price, row.currency)} · Disponível no canal: {row.availableQuantity ?? "não informado"}
        {row.sku && ` · SKU ${row.sku}`}{row.gtin && ` · EAN/GTIN ${row.gtin}`}
      </p>
      {row.link ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-3 text-sm">
          <p className="min-w-0 break-words">
            Vinculado a <span className="font-medium">{row.link.produtoNome}{row.link.varianteLabel ? ` · ${row.link.varianteLabel}` : ""}</span>
            <span className="text-muted-foreground"> · por {matchLabels[row.link.matchedBy] ?? row.link.matchedBy} em {dateLabel(row.link.confirmedAt)}</span>
          </p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onRemove(row)}>
            <Unlink />Desfazer vínculo
          </Button>
        </div>
      ) : row.syncState === "active" && (
        <div className="min-w-0 space-y-2">
          {row.candidates.length > 0 && (
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">
                {row.suggestion === "ambiguous" ? "Correspondências possíveis — confirme a correta" : "Correspondência sugerida — confirme para vincular"}
              </p>
              <ul className="min-w-0 divide-y divide-border">{row.candidates.map(candidate)}</ul>
            </div>
          )}
          {picking ? (
            <TargetPicker storeId={storeId} disabled={busy} onPick={(target) => onConfirm(row, target)} />
          ) : (
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setPicking(true)}>
              <Search />Escolher outro produto
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

type ListingPage = { total: number; page: number; pageSize: number; rows: ExternalListingDTO[] }

export function MercadoLivreImportPanel({ storeId, canRead }: { storeId: string; canRead: boolean }) {
  const searchId = useId()
  const [overview, setOverview] = useState<MarketplaceImportOverview | null>(null)
  const [progress, setProgress] = useState<MarketplaceImportDTO | null>(null)
  const [listings, setListings] = useState<ListingPage | null>(null)
  const [view, setView] = useState<ListingView>("all")
  const [q, setQ] = useState("")
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState<"import" | "list" | "link" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const loadOverview = useCallback(async () => {
    setOverview(await post<MarketplaceImportOverview>(storeId, "/importacoes", { action: "status" }))
  }, [storeId])

  const loadListings = useCallback(async (nextView: ListingView, query: string, nextPage: number) => {
    setBusy("list")
    try {
      setListings(await post<ListingPage>(storeId, "/vinculos", { action: "list", view: nextView, q: query, page: nextPage }))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Falha ao carregar os anúncios importados.")
    } finally {
      setBusy(null)
    }
  }, [storeId])

  useEffect(() => {
    setListings(null)
    setProgress(null)
    loadOverview().catch((failure) => setError(failure instanceof Error ? failure.message : "Falha ao carregar a importação."))
  }, [loadOverview])

  useEffect(() => {
    if (overview?.sellerId) void loadListings(view, q.trim(), page)
    // A busca textual só dispara pelo formulário.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview?.sellerId, view, page, loadListings])

  async function runImport() {
    setBusy("import")
    setError(null)
    setNotice(null)
    try {
      let current = (await post<{ import: MarketplaceImportDTO }>(storeId, "/importacoes", { action: "start" })).import
      setProgress(current)
      while (current.status === "running") {
        current = (await post<{ import: MarketplaceImportDTO }>(storeId, "/importacoes", {
          action: "continue", importId: current.id, page: current.pages,
        })).import
        setProgress(current)
      }
      setNotice("Importação concluída. Estoque, preços e anúncios no Mercado Livre não foram alterados.")
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "A importação foi interrompida.")
    } finally {
      setProgress(null)
      setBusy(null)
      await loadOverview().catch(() => undefined)
      await loadListings(view, q.trim(), page)
    }
  }

  async function confirm(row: ExternalListingDTO, target: Confirm, acknowledgeExistingLinks = false): Promise<void> {
    setBusy("link")
    setError(null)
    setNotice(null)
    try {
      await post(storeId, "/vinculos", {
        action: "confirm", externalListingId: row.id, expectedVersion: row.version,
        produtoId: target.produtoId, varianteId: target.varianteId, acknowledgeExistingLinks,
      })
      setNotice("Vínculo confirmado. O estoque e o anúncio não foram alterados.")
    } catch (failure) {
      if (failure instanceof RequestFailure && failure.code === "target_already_linked" && !acknowledgeExistingLinks &&
          window.confirm(`${failure.message}\n\nManter também este vínculo?`)) {
        setBusy(null)
        return confirm(row, target, true)
      }
      setError(failure instanceof Error ? failure.message : "Falha ao confirmar o vínculo.")
    } finally {
      setBusy(null)
    }
    await Promise.all([loadListings(view, q.trim(), page), loadOverview().catch(() => undefined)])
  }

  async function remove(row: ExternalListingDTO) {
    if (!row.link || !window.confirm("Desfazer o vínculo deste anúncio? O produto e o anúncio continuam como estão.")) return
    setBusy("link")
    setError(null)
    setNotice(null)
    try {
      await post(storeId, "/vinculos", { action: "remove", externalListingId: row.id, linkId: row.link.id })
      setNotice("Vínculo desfeito.")
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Falha ao desfazer o vínculo.")
    } finally {
      setBusy(null)
    }
    await Promise.all([loadListings(view, q.trim(), page), loadOverview().catch(() => undefined)])
  }

  const latest = progress ?? overview?.latest ?? null
  const pages = listings ? Math.max(1, Math.ceil(listings.total / listings.pageSize)) : 1

  return (
    <section aria-label="Importação e vínculos do Mercado Livre" className="min-w-0 space-y-4 border-t border-border pt-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="font-semibold">Importação e vínculos</h3>
          <p className="text-sm text-muted-foreground">
            Somente leitura no Mercado Livre. Vincular não cria produtos nem altera estoque, preço ou anúncios.
          </p>
        </div>
        {canRead && (
          <Button type="button" size="sm" disabled={!!busy} onClick={() => void runImport()}>
            {busy === "import" ? <Loader2 className="animate-spin" /> : <Download />}
            {busy === "import" ? "Importando…" : "Importar anúncios"}
          </Button>
        )}
      </div>
      {overview && overview.sellerId && (
        <p className="text-sm text-muted-foreground">
          {overview.totals.active} anúncio(s) ativo(s) importado(s) · {overview.totals.linked} vinculado(s) · {overview.totals.notSeen} não visto(s)
        </p>
      )}
      {latest && <p role="status" className="text-sm">{importSummary(latest)}</p>}
      {!canRead && overview?.sellerId && <p className="text-sm text-muted-foreground">Reconecte a conta para importar novamente. Os vínculos existentes continuam visíveis.</p>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {overview?.sellerId && (
        <div className="min-w-0 space-y-3">
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar anúncios importados">
              {views.map((item) => (
                <Button key={item.value} type="button" size="sm" variant={view === item.value ? "default" : "outline"}
                  aria-pressed={view === item.value} disabled={!!busy} onClick={() => { setView(item.value); setPage(0) }}>
                  {item.label}
                </Button>
              ))}
            </div>
            <form className="flex min-w-0 flex-1 flex-wrap items-end gap-2" onSubmit={(event) => {
              event.preventDefault()
              setPage(0)
              void loadListings(view, q.trim(), 0)
            }}>
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor={searchId} className="sr-only">Buscar anúncios importados</Label>
                <Input id={searchId} value={q} maxLength={120} placeholder="Título, SKU, EAN ou ID MLB" disabled={!!busy}
                  onChange={(event) => setQ(event.target.value)} />
              </div>
              <Button type="submit" size="sm" variant="outline" disabled={!!busy}><Search />Buscar</Button>
            </form>
          </div>
          {busy === "list" && !listings && <p role="status" className="text-sm text-muted-foreground">Carregando anúncios importados…</p>}
          {listings?.rows.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {listings.total === 0 && view === "all" && !q.trim() ? "Nenhum anúncio importado ainda." : "Nenhum anúncio neste filtro."}
            </p>
          )}
          {listings && listings.rows.length > 0 && (
            <ul className="grid min-w-0 gap-3 xl:grid-cols-2" aria-busy={busy === "list"}>
              {listings.rows.map((row) => (
                <ListingRow key={row.id} storeId={storeId} row={row} busy={!!busy}
                  onConfirm={(item, target) => void confirm(item, target)} onRemove={(item) => void remove(item)} />
              ))}
            </ul>
          )}
          {listings && listings.total > listings.pageSize && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Button type="button" size="sm" variant="outline" disabled={!!busy || page === 0} onClick={() => setPage(page - 1)}>
                <ChevronLeft />Anterior
              </Button>
              <span className="text-muted-foreground">Página {page + 1} de {pages}</span>
              <Button type="button" size="sm" variant="outline" disabled={!!busy || page + 1 >= pages} onClick={() => setPage(page + 1)}>
                Próxima<ChevronRight />
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
