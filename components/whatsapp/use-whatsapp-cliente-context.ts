"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { formatPhoneBrDisplay } from "@/lib/phone-br"
import type { ClientePhoneMatchStatus } from "@/lib/cliente-phone-match"

export type ClienteOsRow = {
  id: string
  numero: string
  equipamento: string
  defeito: string
  status: string
  valorTotal: number
  createdAt: string
  updatedAt: string
  isOpen: boolean
  isLate: boolean
}

export type ClienteVendaRow = {
  id: string
  pedidoId: string
  total: number
  status: string
  at: string
}

export type ClienteContextSnapshot = {
  id: string
  name: string
  phone: string
  email: string | null
  totalSpent: number
  lastPurchaseAt: string | null
  clientSince: string
  ordensServico: ClienteOsRow[]
  vendas: ClienteVendaRow[]
  openOs: ClienteOsRow[]
  lateOs: ClienteOsRow[]
  lastVenda: ClienteVendaRow | null
}

export type PhoneMatchCandidate = {
  id: string
  name: string
  phone: string
  phoneDisplay: string
}

export type PhoneLinkStatus =
  | "idle"
  | ClientePhoneMatchStatus
  | "searching"

const OPEN_OS = new Set(["Aberto", "EmAnalise"])
const LATE_MS = 3 * 24 * 60 * 60 * 1000

function formatMoney(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value)
}

export { formatMoney }

function parseOs(raw: Record<string, unknown>): ClienteOsRow {
  const status = String(raw.status ?? "")
  const createdAt = String(raw.createdAt ?? "")
  const updatedAt = String(raw.updatedAt ?? createdAt)
  const updatedMs = new Date(updatedAt).getTime()
  const isOpen = OPEN_OS.has(status)
  const isLate =
    isOpen &&
    Number.isFinite(updatedMs) &&
    Date.now() - updatedMs > LATE_MS

  return {
    id: String(raw.id ?? ""),
    numero: String(raw.numero ?? raw.id ?? "").slice(-8),
    equipamento: String(raw.equipamento ?? ""),
    defeito: String(raw.defeito ?? ""),
    status,
    valorTotal: Number(raw.valorTotal ?? 0),
    createdAt,
    updatedAt,
    isOpen,
    isLate,
  }
}

function parseVenda(raw: Record<string, unknown>): ClienteVendaRow {
  return {
    id: String(raw.id ?? ""),
    pedidoId: String(raw.pedidoId ?? ""),
    total: Number(raw.total ?? 0),
    status: String(raw.status ?? "concluida"),
    at: String(raw.at ?? ""),
  }
}

function mapClientePayload(cliente: Record<string, unknown>): ClienteContextSnapshot {
  const osRaw = Array.isArray(cliente.ordensServico) ? cliente.ordensServico : []
  const vendasRaw = Array.isArray(cliente.vendas) ? cliente.vendas : []
  const ordensServico = osRaw.map((o) =>
    parseOs(o && typeof o === "object" ? (o as Record<string, unknown>) : {})
  )
  const vendas = vendasRaw.map((v) =>
    parseVenda(v && typeof v === "object" ? (v as Record<string, unknown>) : {})
  )
  const openOs = ordensServico.filter((o) => o.isOpen)
  const lateOs = ordensServico.filter((o) => o.isLate)
  const lastVenda = vendas.find((v) => v.status === "concluida") ?? vendas[0] ?? null
  const createdAt = String(cliente.createdAt ?? "")
  const clientSince = createdAt
    ? new Date(createdAt).toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    : "—"

  return {
    id: String(cliente.id ?? ""),
    name: String(cliente.name ?? ""),
    phone: String(cliente.phone ?? ""),
    email: cliente.email != null ? String(cliente.email) : null,
    totalSpent: Number(cliente.totalSpent ?? 0),
    lastPurchaseAt: cliente.lastPurchaseAt
      ? String(cliente.lastPurchaseAt)
      : null,
    clientSince,
    ordensServico,
    vendas,
    openOs,
    lateOs,
    lastVenda,
  }
}

function mapApiCandidate(c: {
  id: string
  name: string
  phone: string
}): PhoneMatchCandidate {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    phoneDisplay: formatPhoneBrDisplay(c.phone) || c.phone,
  }
}

const MAX_INBOX_PHONE_SCANS = 30

type MatchByPhoneResponse = {
  ok?: boolean
  status?: ClientePhoneMatchStatus
  candidates?: Array<{ id: string; name: string; phone: string; email?: string | null }>
  uniqueMatch?: { id: string; name: string; phone: string; email?: string | null } | null
  error?: string
}

/** Uma chamada ao endpoint dedicado — matching seguro no servidor. */
export async function fetchPhoneLinkCandidates(
  phoneDigits: string,
  apiHeaders: Record<string, string>
): Promise<{
  status: PhoneLinkStatus
  uniqueMatch: PhoneMatchCandidate | null
  candidates: PhoneMatchCandidate[]
}> {
  const res = await fetch(
    "/api/clientes/match-by-phone",
    { method: "POST", body: JSON.stringify({ phone: phoneDigits }), headers: { ...apiHeaders, "Content-Type": "application/json" }, cache: "no-store" }
  )
  const data = (await res.json()) as MatchByPhoneResponse

  if (!res.ok || !data.ok) {
    return { status: "none", uniqueMatch: null, candidates: [] }
  }

  const status = (data.status ?? "none") as PhoneLinkStatus
  const candidates = (data.candidates ?? []).map(mapApiCandidate)
  const uniqueMatch = data.uniqueMatch
    ? mapApiCandidate(data.uniqueMatch)
    : candidates.length === 1
      ? candidates[0]
      : null

  return { status, uniqueMatch, candidates }
}

/**
 * Varre conversas sem clienteId e retorna IDs com vínculo único sugerido (por telefone).
 * Agrupa por telefone para evitar chamadas duplicadas à API.
 */
export async function scanSuggestedLinkConversationIds(
  conversations: Array<{ id: string; clienteId: string | null; contact: { phoneDigits: string } }>,
  apiHeaders: Record<string, string>
): Promise<Set<string>> {
  const suggested = new Set<string>()
  const byPhone = new Map<string, string[]>()

  for (const c of conversations) {
    if (c.clienteId) continue
    const phone = c.contact.phoneDigits
    if (!phone) continue
    const list = byPhone.get(phone) ?? []
    list.push(c.id)
    byPhone.set(phone, list)
  }

  let scanned = 0
  for (const [phone, convIds] of byPhone) {
    if (scanned >= MAX_INBOX_PHONE_SCANS) break
    scanned += 1
    try {
      const { status } = await fetchPhoneLinkCandidates(phone, apiHeaders)
      if (status === "unique") {
        for (const id of convIds) suggested.add(id)
      }
    } catch {
      /* ignora falha pontual */
    }
  }

  return suggested
}

export function useWhatsAppClienteContext(
  clienteId: string | null | undefined,
  phoneDigits: string,
  apiHeaders: Record<string, string> | null
) {
  const [snapshot, setSnapshot] = useState<ClienteContextSnapshot | null>(null)
  const [phoneCandidates, setPhoneCandidates] = useState<PhoneMatchCandidate[]>([])
  const [phoneLinkStatus, setPhoneLinkStatus] = useState<PhoneLinkStatus>("idle")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const waPhoneDisplay = useMemo(
    () => formatPhoneBrDisplay(phoneDigits),
    [phoneDigits]
  )

  const uniqueMatch = useMemo(
    () => (phoneCandidates.length === 1 ? phoneCandidates[0] : null),
    [phoneCandidates]
  )

  const loadByClienteId = useCallback(
    async (id: string) => {
      if (!apiHeaders) return
      setLoading(true)
      setError(null)
      setPhoneCandidates([])
      setPhoneLinkStatus("idle")
      try {
        const res = await fetch(`/api/clientes/${encodeURIComponent(id)}`, {
          headers: apiHeaders,
          cache: "no-store",
        })
        const data = (await res.json()) as {
          ok?: boolean
          cliente?: Record<string, unknown>
          error?: string
        }
        if (!res.ok || !data.ok || !data.cliente) {
          setSnapshot(null)
          setError(data.error ?? "Cliente não encontrado")
          return
        }
        setSnapshot(mapClientePayload(data.cliente))
      } catch {
        setSnapshot(null)
        setError("Falha ao carregar cliente")
      } finally {
        setLoading(false)
      }
    },
    [apiHeaders]
  )

  const searchByPhone = useCallback(async () => {
    if (!apiHeaders) return
    // O cliente pode esconder o telefone: não há o que procurar.
    if (!phoneDigits) {
      setPhoneCandidates([])
      setPhoneLinkStatus("none")
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    setSnapshot(null)
    setPhoneLinkStatus("searching")

    try {
      const { status, candidates } = await fetchPhoneLinkCandidates(
        phoneDigits,
        apiHeaders
      )
      setPhoneCandidates(candidates)
      setPhoneLinkStatus(status)
    } catch {
      setPhoneCandidates([])
      setPhoneLinkStatus("none")
      setError("Falha ao buscar por telefone")
    } finally {
      setLoading(false)
    }
  }, [apiHeaders, phoneDigits])

  useEffect(() => {
    if (!apiHeaders) {
      setSnapshot(null)
      setPhoneCandidates([])
      setPhoneLinkStatus("idle")
      setLoading(false)
      return
    }
    const id = clienteId?.trim()
    if (id) {
      void loadByClienteId(id)
      return
    }
    setSnapshot(null)
    setError(null)
    void searchByPhone()
  }, [clienteId, apiHeaders, loadByClienteId, searchByPhone])

  const refresh = useCallback(() => {
    const id = clienteId?.trim()
    if (id) void loadByClienteId(id)
    else void searchByPhone()
  }, [clienteId, loadByClienteId, searchByPhone])

  return {
    snapshot,
    phoneMatches: phoneCandidates,
    phoneCandidates,
    phoneLinkStatus,
    uniqueMatch,
    waPhoneDisplay,
    loading,
    error,
    refresh,
    loadByClienteId,
  }
}
