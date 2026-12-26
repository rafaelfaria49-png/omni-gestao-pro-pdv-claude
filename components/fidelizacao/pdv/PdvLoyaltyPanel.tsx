"use client"

/**
 * Omni Loyalty · C7 — Painel integrado do Clube no PDV (Variante A aprovada no Canvas v24).
 *
 * Posição aprovada: coluna direita do PDV Assistência, diretamente abaixo de `Cliente [F2]`
 * e acima do Carrinho. Preserva 100% os atalhos F1–F12/Ctrl+L do PDV e adiciona `Alt+C`
 * para alternar/focar o Clube (`Esc` recolhe sem aplicar).
 *
 * Fail-closed: quando `enabled === false` (loja fora da allowlist ou programa inativo),
 * não renderiza nenhum elemento visual (zero impacto no balcão).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Gift,
  Loader2,
  Sparkles,
  Tag,
  Ticket,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import type {
  PendingPdvOfferDTO,
  QuoteResult,
  SaleLoyaltyRequest,
} from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import { brl } from "../shared/format"
import { TierBadge } from "../shared/TierBadge"

export type PdvLoyaltyCartLine = {
  lineIndex: number
  produtoId: string | null
  quantity: number
  netCentavos: number
  isService?: boolean
}

export type PdvLoyaltySelection = {
  loyaltyDiscountCentavos: number
  loyaltyRequest: SaleLoyaltyRequest | null
  quoteStaleBlocked: boolean
  clubName: string | null
}

type PdvContextResponse = {
  enabled: boolean
  clubName?: string
  regulamentoVersion?: string
  fiscalRedeemAllowed?: boolean
  member?: {
    id: string
    clienteId: string
    status: string
    tierCode: string
    tierLabel: string
    tierIndex: number
    availableCentavos: number
    pendingCentavos: number
    nextExpiry: { at: string; centavos: number } | null
  } | null
  pendingOffers?: PendingPdvOfferDTO[]
  tradeInCampaigns?: Array<{
    id: string
    name: string
    discountCentavos: number
    minPurchaseCentavos: number
    categoryCodes: string[]
  }>
  hasCoupons?: boolean
}

type PdvQuoteResponse = {
  enabled: boolean
  fiscalRedeemAllowed?: boolean
  quote: (QuoteResult & { programId: string }) | null
}

export function PdvLoyaltyPanel({
  storeId,
  clienteId,
  customerName,
  cartLines,
  refreshToken = 0,
  staleErrorCode,
  onClearStaleError,
  onFocusCustomer,
  onApplyPendingOffer,
  onSelectionChange,
}: {
  storeId: string | null
  clienteId: string | null
  customerName: string
  cartLines: PdvLoyaltyCartLine[]
  /** Incrementado após conclusão de venda para atualizar saldo em tempo real. */
  refreshToken?: number
  /** Código de erro devolvido pelo commit (ex.: `QUOTE_STALE` / `QUOTE_EXPIRED`). */
  staleErrorCode?: string | null
  onClearStaleError?: () => void
  onFocusCustomer?: () => void
  onApplyPendingOffer?: (offer: PendingPdvOfferDTO) => void
  onSelectionChange: (sel: PdvLoyaltySelection) => void
}) {
  const [ctx, setCtx] = useState<PdvContextResponse | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [quote, setQuote] = useState<(QuoteResult & { programId: string }) | null>(null)
  const [loadingQuote, setLoadingQuote] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [redeemInputReais, setRedeemInputReais] = useState("")
  const [redeemAppliedCentavos, setRedeemAppliedCentavos] = useState(0)
  const [couponInput, setCouponInput] = useState("")
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null)
  const [appliedTradeInId, setAppliedTradeInId] = useState<string | null>(null)

  // Adesão inline no balcão
  const [acceptRules, setAcceptRules] = useState(false)
  const [acceptOffers, setAcceptOffers] = useState(false)
  const [enrolling, setEnrolling] = useState(false)

  const toggleBtnRef = useRef<HTMLButtonElement>(null)
  const isStale = staleErrorCode === "QUOTE_STALE" || staleErrorCode === "QUOTE_EXPIRED"

  const fetchContext = useCallback(async () => {
    if (!storeId) {
      setCtx(null)
      return
    }
    try {
      const qs = new URLSearchParams({ storeId })
      if (clienteId) qs.set("clienteId", clienteId)
      const res = await fetch(`/api/loyalty/pdv/context?${qs.toString()}`, {
        headers: { "x-assistec-loja-id": storeId },
        credentials: "include",
      })
      if (!res.ok) {
        setCtx({ enabled: false })
        return
      }
      const raw = (await res.json()) as { data?: PdvContextResponse } | PdvContextResponse
      const json = raw && typeof raw === "object" && "data" in raw && raw.data ? raw.data : (raw as PdvContextResponse)
      setCtx(json)
    } catch {
      setCtx({ enabled: false })
    }
  }, [storeId, clienteId])

  useEffect(() => {
    setRedeemAppliedCentavos(0)
    setRedeemInputReais("")
    setAppliedCoupon(null)
    setCouponInput("")
    setAppliedTradeInId(null)
    setErrorMsg(null)
    setAcceptRules(false)
    setAcceptOffers(false)
    void fetchContext()
  }, [fetchContext, refreshToken])

  // Atalho dedicado Alt+C (não conflita com F1–F12 nem Ctrl+Shift+Alt do Desktop).
  // Listener em fase de captura para que Esc recolha o painel do Clube antes do handler do Modo Rápido.
  useEffect(() => {
    if (!ctx?.enabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyC" || e.key.toLowerCase() === "c")) {
        if (document.querySelector('[role="dialog"]')) return
        e.preventDefault()
        setExpanded((prev) => !prev)
        requestAnimationFrame(() => toggleBtnRef.current?.focus())
      } else if (e.key === "Escape" && expanded) {
        if (document.querySelector('[role="dialog"]')) return
        e.preventDefault()
        e.stopImmediatePropagation()
        setExpanded(false)
      }
    }
    window.addEventListener("keydown", onKeyDown, { capture: true })
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true })
  }, [ctx?.enabled, expanded])

  const linesKey = JSON.stringify(cartLines)

  const fetchQuote = useCallback(async () => {
    if (!storeId || !ctx?.enabled || !ctx.member || cartLines.length === 0) {
      setQuote(null)
      return
    }
    setLoadingQuote(true)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/loyalty/pdv/quote?storeId=${encodeURIComponent(storeId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-assistec-loja-id": storeId },
        credentials: "include",
        body: JSON.stringify({
          memberId: ctx.member.id,
          saleClienteId: clienteId,
          lines: cartLines.map((l) => ({
            lineIndex: l.lineIndex,
            produtoId: l.produtoId,
            quantity: l.quantity,
            ...(l.produtoId ? {} : { netCentavos: l.netCentavos }),
          })),
          redeemRequestCentavos: ctx.fiscalRedeemAllowed ? redeemAppliedCentavos : 0,
          couponCode: appliedCoupon,
          tradeInCampaignId: appliedTradeInId,
          payments: null,
          online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
        }),
      })
      const raw = (await res.json().catch(() => null)) as
        | ({ ok?: boolean; data?: PdvQuoteResponse; error?: string } & Partial<PdvQuoteResponse>)
        | null
      const payload = raw?.data ?? raw
      if (!res.ok || !payload?.enabled) {
        setErrorMsg(raw?.error ?? "Não foi possível consultar o Clube.")
        setQuote(null)
      } else {
        setQuote(payload.quote ?? null)
      }
    } catch {
      setErrorMsg("Sem conexão com o servidor do Clube.")
      setQuote(null)
    } finally {
      setLoadingQuote(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId, ctx?.enabled, ctx?.member?.id, ctx?.fiscalRedeemAllowed, clienteId, linesKey, redeemAppliedCentavos, appliedCoupon, appliedTradeInId])

  useEffect(() => {
    void fetchQuote()
  }, [fetchQuote, refreshToken])

  // Propaga seleção atual para o PDV pai
  useEffect(() => {
    if (!ctx?.enabled || !ctx.member) {
      onSelectionChange({
        loyaltyDiscountCentavos: 0,
        loyaltyRequest: null,
        quoteStaleBlocked: false,
        clubName: ctx?.clubName ?? null,
      })
      return
    }
    const loyaltyDiscountCentavos = quote
      ? quote.discounts.reduce((s, d) => s + d.centavos, 0)
      : 0
    const loyaltyRequest: SaleLoyaltyRequest | null =
      quote || ctx.member
        ? {
            memberId: ctx.member.id,
            quoteHash: quote?.quoteHash ?? null,
            rulesVersionId: quote?.rulesVersionId ?? null,
            validUntil: quote?.validUntil ?? null,
            redeemCentavos: ctx.fiscalRedeemAllowed ? (quote?.redeem.appliedCentavos ?? 0) : 0,
            couponCode: appliedCoupon,
            tradeInCampaignId: appliedTradeInId,
          }
        : null
    onSelectionChange({
      loyaltyDiscountCentavos,
      loyaltyRequest,
      quoteStaleBlocked: isStale,
      clubName: ctx.clubName ?? "Clube",
    })
  }, [ctx, quote, appliedCoupon, appliedTradeInId, isStale, onSelectionChange])

  if (!ctx?.enabled) return null

  const clubName = ctx.clubName || "Clube"

  const handleEnroll = async () => {
    if (!storeId || !clienteId || !acceptRules) return
    setEnrolling(true)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/loyalty/members?storeId=${encodeURIComponent(storeId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-assistec-loja-id": storeId },
        credentials: "include",
        body: JSON.stringify({
          clienteId,
          channel: "PDV",
          acceptedRegulamentoVersion: ctx.regulamentoVersion || "v1",
          whatsappPromocional: acceptOffers,
          balanceAlerts: true,
        }),
      })
      if (res.ok) {
        await fetchContext()
      } else {
        const err = (await res.json().catch(() => null)) as { error?: string } | null
        setErrorMsg(err?.error ?? "Não foi possível aderir ao Clube.")
      }
    } finally {
      setEnrolling(false)
    }
  }

  // Venda anônima: convite discreto (Variante A)
  if (!clienteId) {
    return (
      <div
        data-testid="pdv-loyalty-anonymous"
        className="shrink-0 border-b border-border bg-muted/20 px-3.5 py-2 text-xs text-muted-foreground"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <Gift className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{clubName} · identifique o cliente para pontuar</span>
          </span>
          {onFocusCustomer ? (
            <Button type="button" variant="ghost" size="sm" className="h-6 shrink-0 px-2 text-[11px]" onClick={onFocusCustomer}>
              Cliente [F2]
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  // Cliente identificado, ainda não é membro: adesão em 1 clique
  if (!ctx.member) {
    return (
      <div
        data-testid="pdv-loyalty-non-member"
        className="shrink-0 border-b border-border bg-primary/5 px-3.5 py-2.5 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 font-semibold text-foreground">
            <Gift className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{clubName} · {customerName || "Cliente"} ainda não é membro</span>
          </span>
          <Button
            ref={toggleBtnRef}
            type="button"
            variant="outline"
            size="sm"
            className="h-6 shrink-0 px-2 text-[11px]"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Fechar" : "Aderir"}
          </Button>
        </div>
        {expanded ? (
          <div className="mt-2 space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-[11px]">
              <Checkbox checked={acceptRules} onCheckedChange={(v) => setAcceptRules(v === true)} />
              <span>Aceita o regulamento ({ctx.regulamentoVersion || "v1"})</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-[11px]">
              <Checkbox checked={acceptOffers} onCheckedChange={(v) => setAcceptOffers(v === true)} />
              <span>Receber ofertas por WhatsApp (opcional)</span>
            </label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                className="h-7 text-xs"
                disabled={!acceptRules || enrolling}
                onClick={() => void handleEnroll()}
              >
                {enrolling ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                Confirmar adesão
              </Button>
              <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setExpanded(false)}>
                Agora não
              </Button>
            </div>
            {errorMsg ? <p className="text-[11px] text-destructive">{errorMsg}</p> : null}
          </div>
        ) : null}
      </div>
    )
  }

  const member = ctx.member
  const maxRedeem = quote?.redeem.maxCentavos ?? 0
  const appliedTotal = quote ? quote.discounts.reduce((s, d) => s + d.centavos, 0) : 0

  const applyRedeemText = () => {
    const cleaned = redeemInputReais.replace(/[^\d.,]/g, "").replace(",", ".")
    const parsed = Math.round((Number(cleaned) || 0) * 100)
    const clamped = Math.max(0, Math.min(parsed, maxRedeem))
    setRedeemAppliedCentavos(clamped)
    setRedeemInputReais(clamped > 0 ? (clamped / 100).toFixed(2).replace(".", ",") : "")
    onClearStaleError?.()
  }

  return (
    <div
      data-testid="pdv-loyalty-panel"
      aria-label={clubName}
      className={cn(
        "shrink-0 border-b border-border px-3.5 py-2 text-xs transition-colors",
        isStale ? "bg-warning/15 border-warning/50" : "bg-primary/5",
      )}
    >
      {/* Cabeçalho compacto Variante A */}
      <div className="flex items-center justify-between gap-2">
        <button
          ref={toggleBtnRef}
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 rounded"
        >
          <TierBadge label={member.tierLabel} index={member.tierIndex} />
          <span className="min-w-0 truncate font-semibold text-foreground tabular-nums">
            {brl(member.availableCentavos)} disp.
          </span>
          {member.pendingCentavos > 0 ? (
            <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
              (+{brl(member.pendingCentavos)} pend.)
            </span>
          ) : null}
          {loadingQuote ? <Loader2 className="h-3 w-3 shrink-0 animate-spin text-muted-foreground" /> : null}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <kbd className="rounded border border-border bg-muted px-1 py-0.5 text-[9px] font-bold text-muted-foreground">
            Alt+C
          </kbd>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            aria-label={expanded ? "Recolher painel do Clube" : "Expandir painel do Clube"}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      {/* Resumo de previsão / benefício aplicado */}
      {quote ? (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground tabular-nums">
          <span>
            Previsto: <strong className="text-foreground">{brl(quote.expectedCashbackCentavos)}</strong>
            {quote.expectedPoints > 0 ? ` · +${quote.expectedPoints} pts` : ""}
          </span>
          {appliedTotal > 0 ? (
            <span className="font-semibold text-primary">Desconto Clube: −{brl(appliedTotal)}</span>
          ) : maxRedeem > 0 && ctx.fiscalRedeemAllowed ? (
            <span>Até {brl(maxRedeem)} usável</span>
          ) : null}
        </div>
      ) : null}

      {/* Alerta QUOTE_STALE (saldo alterado por outro caixa ou regra atualizada) */}
      {isStale ? (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="pdv-loyalty-stale-alert"
          className="mt-2 rounded-lg border border-warning/60 bg-warning/15 p-2 text-[11px] text-foreground"
        >
          <p className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
            Saldo ou regras do Clube mudaram em outro caixa.
          </p>
          <p className="mt-0.5 text-muted-foreground">
            Pagamento bloqueado até confirmar o novo cálculo ou remover o benefício.
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => {
                void fetchContext()
                void fetchQuote()
                onClearStaleError?.()
              }}
            >
              Recalcular agora
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => {
                setRedeemAppliedCentavos(0)
                setRedeemInputReais("")
                setAppliedCoupon(null)
                setAppliedTradeInId(null)
                onClearStaleError?.()
              }}
            >
              Remover benefício
            </Button>
          </div>
        </div>
      ) : null}

      {/* Ofertas pendentes vindas da OS */}
      {(ctx.pendingOffers?.length ?? 0) > 0 ? (
        <div className="mt-1.5 space-y-1">
          {ctx.pendingOffers!.map((offer) => (
            <div
              key={offer.offerId}
              className="flex items-center justify-between gap-2 rounded-md border border-primary/30 bg-background px-2 py-1 text-[11px]"
            >
              <span className="flex min-w-0 items-center gap-1 truncate">
                <Sparkles className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                <span className="truncate">Oferta OS: {offer.label}</span>
              </span>
              {onApplyPendingOffer ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 shrink-0 px-2 text-[10px]"
                  onClick={() => onApplyPendingOffer(offer)}
                >
                  Aplicar
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {/* Controles expandidos (Cashback, Cupom, Troca de Capinha) */}
      {expanded ? (
        <div className="mt-2 space-y-2 border-t border-border/60 pt-2">
          {/* Resgate de cashback */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-foreground">Usar cashback</span>
              {!ctx.fiscalRedeemAllowed ? (
                <span className="text-[10px] text-muted-foreground">Aguardando liberação fiscal (D1)</span>
              ) : (
                <span className="text-muted-foreground tabular-nums">Máx: {brl(maxRedeem)}</span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Input
                value={redeemInputReais}
                onChange={(e) => setRedeemInputReais(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    applyRedeemText()
                  }
                }}
                placeholder="0,00"
                disabled={!ctx.fiscalRedeemAllowed || maxRedeem <= 0}
                className="h-7 text-xs tabular-nums"
                aria-label="Valor de cashback para usar"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                disabled={!ctx.fiscalRedeemAllowed || maxRedeem <= 0}
                onClick={() => {
                  setRedeemAppliedCentavos(maxRedeem)
                  setRedeemInputReais((maxRedeem / 100).toFixed(2).replace(".", ","))
                  onClearStaleError?.()
                }}
              >
                Máx
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-7 px-2 text-[11px]"
                disabled={!ctx.fiscalRedeemAllowed || maxRedeem <= 0}
                onClick={applyRedeemText}
              >
                Usar
              </Button>
            </div>
          </div>

          {/* Cupom */}
          {ctx.hasCoupons ? (
            <div className="flex items-center gap-1.5">
              <Ticket className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Input
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && couponInput.trim() && !appliedCoupon) {
                    e.preventDefault()
                    setAppliedCoupon(couponInput.trim().toUpperCase())
                    onClearStaleError?.()
                  }
                }}
                placeholder="Cupom (ex.: INSTA10)"
                className="h-7 text-xs uppercase"
                aria-label="Código do cupom do Clube"
              />
              {appliedCoupon ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => {
                    setAppliedCoupon(null)
                    setCouponInput("")
                    onClearStaleError?.()
                  }}
                >
                  Remover
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px]"
                  disabled={!couponInput.trim()}
                  onClick={() => {
                    setAppliedCoupon(couponInput.trim().toUpperCase())
                    onClearStaleError?.()
                  }}
                >
                  Aplicar
                </Button>
              )}
            </div>
          ) : null}

          {/* Campanhas de Troca de Capinha */}
          {(ctx.tradeInCampaigns?.length ?? 0) > 0 ? (
            <div className="space-y-1">
              {ctx.tradeInCampaigns!.map((tc) => {
                const active = appliedTradeInId === tc.id
                return (
                  <button
                    key={tc.id}
                    type="button"
                    onClick={() => {
                      setAppliedTradeInId(active ? null : tc.id)
                      onClearStaleError?.()
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1 text-left text-[11px] transition",
                      active ? "border-primary bg-primary/10 font-semibold" : "border-border bg-background hover:bg-muted/40",
                    )}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Tag className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate">{tc.name}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">−{brl(tc.discountCentavos)}</span>
                  </button>
                )
              })}
            </div>
          ) : null}

          {errorMsg ? (
            <p role="status" aria-live="polite" className="text-[11px] text-destructive">
              {errorMsg}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
