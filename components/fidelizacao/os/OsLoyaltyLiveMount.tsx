"use client"

/**
 * Omni Loyalty · C8 — Montagem viva dos painéis do Clube na Assistência Técnica (Nova OS + Pós-venda).
 *
 * Fail-closed e silencioso: quando a loja não tem o Clube habilitado (`enabled: false`) ou o usuário
 * não possui permissão, renderiza `null` sem interferir no fluxo da OS.
 */
import { useCallback, useEffect, useState } from "react"
import type { OsLoyaltyPanelDTO } from "@/lib/loyalty/contracts"
import {
  OsLoyaltyDelivery,
  OsLoyaltyReception,
  type OsAccessoryOffer,
  type OsEnrollIntent,
  type OsSettlement,
} from "./OsLoyaltyPanels"

type OsPanelApiResponse = {
  enabled?: boolean
  clubName?: string
  regulamentoVersion?: string | null
  panel?: OsLoyaltyPanelDTO | null
}

function maskPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "")
  if (digits.length < 4) return null
  return `••••-${digits.slice(-4)}`
}

export function OsLoyaltyReceptionLive({
  storeId,
  clienteId,
  customerName,
  customerPhone,
  osTotalCentavos,
  serviceDescription,
  onFeedback,
}: {
  storeId: string | null
  clienteId: string | null | undefined
  customerName: string
  customerPhone?: string | null
  osTotalCentavos: number
  serviceDescription?: string | null
  onFeedback?: (msg: string) => void
}) {
  const [data, setData] = useState<OsPanelApiResponse | null>(null)
  const [skipped, setSkipped] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!storeId || !clienteId) {
      setData(null)
      return
    }
    try {
      const qs = new URLSearchParams({
        storeId,
        clienteId,
        osTotalCentavos: String(Math.max(0, Math.round(osTotalCentavos))),
      })
      if (serviceDescription?.trim()) qs.set("serviceDescription", serviceDescription.trim())
      const res = await fetch(`/api/loyalty/os?${qs.toString()}`, {
        headers: { "x-assistec-loja-id": storeId },
        credentials: "include",
      })
      if (!res.ok) {
        setData(null)
        return
      }
      const raw = (await res.json()) as { data?: OsPanelApiResponse } | OsPanelApiResponse
      const json = raw && typeof raw === "object" && "data" in raw && raw.data ? raw.data : (raw as OsPanelApiResponse)
      setData(json)
    } catch {
      setData(null)
    }
  }, [storeId, clienteId, osTotalCentavos, serviceDescription])

  useEffect(() => {
    setSkipped(false)
    setStatusMsg(null)
    void load()
  }, [load])

  if (!storeId || !clienteId || skipped || !data?.enabled || !data.panel) return null

  const handleEnroll = async (intent: OsEnrollIntent) => {
    setStatusMsg(null)
    const res = await fetch(`/api/loyalty/os?storeId=${encodeURIComponent(storeId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-assistec-loja-id": storeId },
      credentials: "include",
      body: JSON.stringify({
        action: "enroll",
        payload: {
          clienteId,
          channel: "OS",
          acceptedRegulamentoVersion: intent.acceptedRegulamentoVersion,
          whatsappPromocional: intent.whatsappPromocional,
          balanceAlerts: intent.balanceAlerts ?? false,
        },
      }),
    })
    if (res.ok) {
      const msg = "Adesão ao Clube registrada."
      setStatusMsg(msg)
      onFeedback?.(msg)
      await load()
    } else {
      const err = (await res.json().catch(() => null)) as { error?: string } | null
      setStatusMsg(err?.error ?? "Não foi possível concluir a adesão agora.")
    }
  }

  return (
    <div className="space-y-1.5" data-testid="os-loyalty-reception-live">
      <OsLoyaltyReception
        clubName={data.clubName || "Clube"}
        customer={{ name: customerName || "Cliente", phoneMasked: maskPhone(customerPhone) }}
        panel={data.panel}
        regulamentoVersion={data.regulamentoVersion || "v1"}
        supportsBalanceAlertsConsent
        onEnroll={handleEnroll}
        onSkip={() => setSkipped(true)}
        hidePerkUseAction
        onQrSignup={() => {
          const url = `${window.location.origin}/clube/cadastro?loja=${encodeURIComponent(storeId)}`
          void navigator.clipboard?.writeText(url).catch(() => {})
          const msg = `Link de cadastro copiado: ${url}`
          setStatusMsg(msg)
          onFeedback?.(msg)
        }}
      />
      {statusMsg ? (
        <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
          {statusMsg}
        </p>
      ) : null}
    </div>
  )
}

const DEFAULT_OS_OFFERS: OsAccessoryOffer[] = [
  { id: "pelicula-hidrogel", label: "Película Hidrogel", priceCentavos: 6000 },
  { id: "capinha-protecao", label: "Capinha de proteção", priceCentavos: 4990 },
  { id: "cabo-usb-c", label: "Cabo reforçado", priceCentavos: 3990 },
]

export function OsLoyaltyDeliveryLive({
  storeId,
  osId,
  clienteId,
  memberName,
  osTotalCentavos,
  paidCentavos,
  paidLabel,
  remainingCentavos,
  device,
  serviceDescription,
  onFeedback,
}: {
  storeId: string | null
  osId: string
  clienteId: string | null | undefined
  memberName: string
  osTotalCentavos: number
  paidCentavos: number
  paidLabel: string
  remainingCentavos: number
  device?: string
  serviceDescription?: string | null
  onFeedback?: (msg: string) => void
}) {
  const [data, setData] = useState<OsPanelApiResponse | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!storeId || !clienteId) {
      setData(null)
      return
    }
    try {
      const qs = new URLSearchParams({
        storeId,
        clienteId,
        osTotalCentavos: String(Math.max(0, Math.round(osTotalCentavos))),
      })
      if (serviceDescription?.trim()) qs.set("serviceDescription", serviceDescription.trim())
      const res = await fetch(`/api/loyalty/os?${qs.toString()}`, {
        headers: { "x-assistec-loja-id": storeId },
        credentials: "include",
      })
      if (!res.ok) {
        setData(null)
        return
      }
      const raw = (await res.json()) as { data?: OsPanelApiResponse } | OsPanelApiResponse
      const json = raw && typeof raw === "object" && "data" in raw && raw.data ? raw.data : (raw as OsPanelApiResponse)
      setData(json)
    } catch {
      setData(null)
    }
  }, [storeId, clienteId, osTotalCentavos, serviceDescription])

  useEffect(() => {
    setStatusMsg(null)
    void load()
  }, [load])

  if (!storeId || !clienteId || !data?.enabled || !data.panel || !data.panel.memberId) return null

  const memberId = data.panel.memberId
  const settlement: OsSettlement =
    remainingCentavos <= 1 && paidCentavos > 0
      ? { status: "QUITADA", paidCentavos, paidLabel: paidLabel || "Quitada" }
      : { status: "PENDENTE", remainingCentavos: Math.max(0, remainingCentavos) }

  const handleUsePerk = async (perkCode: string) => {
    setStatusMsg(null)
    const res = await fetch(`/api/loyalty/os?storeId=${encodeURIComponent(storeId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-assistec-loja-id": storeId },
      credentials: "include",
      body: JSON.stringify({
        action: "use-perk",
        payload: { memberId, perkCode, osId, centavos: 0 },
      }),
    })
    if (res.ok) {
      const msg = "Benefício do nível registrado na OS."
      setStatusMsg(msg)
      onFeedback?.(msg)
      await load()
    } else {
      const err = (await res.json().catch(() => null)) as { error?: string } | null
      setStatusMsg(err?.error ?? "Não foi possível registrar o benefício.")
    }
  }

  const handleSendOffer = async (selectedIds: string[]) => {
    const first = DEFAULT_OS_OFFERS.find((o) => selectedIds.includes(o.id))
    if (!first) return
    setStatusMsg(null)
    const discountCentavos = Math.min(data.panel?.welcomeBonusCentavos ?? 0, Math.floor(first.priceCentavos / 2))
    const res = await fetch(`/api/loyalty/os?storeId=${encodeURIComponent(storeId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-assistec-loja-id": storeId },
      credentials: "include",
      body: JSON.stringify({
        action: "create-offer",
        payload: {
          memberId,
          osId,
          sku: first.id,
          label: first.label,
          categoryCode: "capinhas_peliculas",
          priceCentavos: first.priceCentavos,
          discountCentavos,
        },
      }),
    })
    if (res.ok) {
      const msg = `Oferta "${first.label}" encaminhada ao PDV para este membro.`
      setStatusMsg(msg)
      onFeedback?.(msg)
    } else {
      const err = (await res.json().catch(() => null)) as { error?: string } | null
      setStatusMsg(err?.error ?? "Não foi possível encaminhar a oferta ao PDV.")
    }
  }

  return (
    <div className="mt-4 space-y-1.5" data-testid="os-loyalty-delivery-live">
      <OsLoyaltyDelivery
        clubName={data.clubName || "Clube"}
        memberName={memberName || "Cliente"}
        panel={data.panel}
        settlement={settlement}
        bonusValidityDays={60}
        bonusRedeemCapBp={5000}
        device={device}
        offers={DEFAULT_OS_OFFERS}
        onUsePerk={(code) => void handleUsePerk(code)}
        onSendOffer={(ids) => void handleSendOffer(ids)}
      />
      {statusMsg ? (
        <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
          {statusMsg}
        </p>
      ) : null}
    </div>
  )
}
