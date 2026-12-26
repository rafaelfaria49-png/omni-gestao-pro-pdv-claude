"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Copy, Download, QrCode, Search, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { LedgerEntryKind, MemberDetailDTO, MemberListItemDTO } from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import { DemoActionButton } from "../shared/DemoActionButton"
import { brl, dateBR, dayMonthBR, initials, parseBrlToCentavos, signedBrl } from "../shared/format"
import { StatusPill } from "../shared/StatusPill"
import { TierBadge, tierIndexFromCode } from "../shared/TierBadge"
import { useLoyaltyPerms } from "./HubChrome"

const card = "min-w-0 rounded-xl border border-border bg-card text-card-foreground"
const DAY = 86_400_000

type Chip = "saldo" | "inativos"
type LedgerFilter = "TUDO" | "CREDITOS" | "USOS" | "ESTORNOS" | "AJUSTES"
const LEDGER_FILTERS: { id: LedgerFilter; label: string; kinds: LedgerEntryKind[] | null }[] = [
  { id: "TUDO", label: "Tudo", kinds: null },
  { id: "CREDITOS", label: "Créditos", kinds: ["CREDITO"] },
  { id: "USOS", label: "Usos", kinds: ["RESGATE"] },
  { id: "ESTORNOS", label: "Estornos", kinds: ["ESTORNO_CREDITO", "ESTORNO_RESGATE", "PERDA_ABSORVIDA"] },
  { id: "AJUSTES", label: "Ajustes", kinds: ["AJUSTE"] },
]

function ToggleChip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" size="sm" variant={pressed ? "secondary" : "outline"} aria-pressed={pressed} className={cn("h-8 rounded-full", pressed && "border border-primary/50")} onClick={onClick}>
      {children}
    </Button>
  )
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function MembersHeaderActions({ members, realMode }: { members: MemberListItemDTO[]; realMode: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [loadingClients, setLoadingClients] = useState(false)
  const [clients, setClients] = useState<{ clienteId: string; name: string; phoneMasked: string | null }[]>([])
  const [regVersion, setRegVersion] = useState("v1")
  const [selectedClient, setSelectedClient] = useState("")
  const [acceptReg, setAcceptReg] = useState(false)
  const [waOptIn, setWaOptIn] = useState(false)
  const [refCode, setRefCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const loadClients = async (query = "") => {
    setLoadingClients(true)
    try {
      const res = await fetch(`/api/loyalty/members/eligible-clients?q=${encodeURIComponent(query)}`)
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean
        data?: { regulamentoVersion: string; clients: { clienteId: string; name: string; phoneMasked: string | null }[] }
      } | null
      if (res.ok && json?.ok && json.data) {
        setClients(json.data.clients)
        setRegVersion(json.data.regulamentoVersion)
        if (!selectedClient && json.data.clients[0]) setSelectedClient(json.data.clients[0].clienteId)
      }
    } finally {
      setLoadingClients(false)
    }
  }

  const exportCsv = () => {
    const header = "memberId,nome,nivel,status,disponivel_centavos,pendente_centavos,pontos_12m"
    const lines = members.map((m) =>
      [m.memberId, `"${m.name.replace(/"/g, '""')}"`, m.tierLabel, m.status, m.availableCentavos, m.pendingCentavos, m.points12m].join(","),
    )
    downloadFile("membros-clube.csv", [header, ...lines].join("\n"), "text/csv;charset=utf-8")
  }

  const submitEnroll = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedClient || !acceptReg) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/loyalty/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clienteId: selectedClient,
          channel: "QR_BALCAO",
          acceptedRegulamentoVersion: regVersion,
          whatsappPromocional: waOptIn,
          referralCode: refCode.trim() || null,
        }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) {
        setMsg(json?.error ?? "Não foi possível aderir o cliente.")
        return
      }
      setOpen(false)
      setSelectedClient("")
      setAcceptReg(false)
      setRefCode("")
      router.refresh()
    } catch {
      setMsg("Erro de conexão ao aderir cliente.")
    } finally {
      setBusy(false)
    }
  }

  if (!realMode) {
    return (
      <>
        <DemoActionButton>Exportar CSV</DemoActionButton>
        <DemoActionButton variant="default" notice="Demonstração: nenhuma adesão foi feita. A adesão real acontece no PDV ou na OS, com aceite do regulamento.">Aderir cliente</DemoActionButton>
      </>
    )
  }

  return (
    <>
      <Button type="button" variant="outline" size="lg" onClick={exportCsv}>
        <Download className="size-4" aria-hidden="true" />Exportar CSV
      </Button>
      <Button type="button" size="lg" onClick={() => { setOpen(true); void loadClients("") }}>
        <UserPlus className="size-4" aria-hidden="true" />Aderir cliente
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Aderir cliente ao Clube</SheetTitle>
            <SheetDescription>Selecione um cliente já cadastrado nesta loja e registre o aceite do regulamento ({regVersion}).</SheetDescription>
          </SheetHeader>
          <form onSubmit={(e) => void submitEnroll(e)} className="flex flex-col gap-4 px-4 pb-6 text-sm">
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar cliente por nome ou telefone" />
              <Button type="button" variant="outline" onClick={() => void loadClients(search)} disabled={loadingClients}>Buscar</Button>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="enroll-client">Cliente da unidade</Label>
              <select
                id="enroll-client"
                value={selectedClient}
                onChange={(e) => setSelectedClient(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                required
              >
                <option value="">{loadingClients ? "Carregando…" : "Selecione um cliente"}</option>
                {clients.map((c) => (
                  <option key={c.clienteId} value={c.clienteId}>{c.name}{c.phoneMasked ? ` (${c.phoneMasked})` : ""}</option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="enroll-ref">Código de indicação (opcional)</Label>
              <Input id="enroll-ref" value={refCode} onChange={(e) => setRefCode(e.target.value.toUpperCase())} placeholder="Ex.: ABCD1234" maxLength={16} />
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3">
              <Checkbox checked={acceptReg} onCheckedChange={(v) => setAcceptReg(v === true)} />
              <span>Cliente leu e aceitou o regulamento vigente (<strong>{regVersion}</strong>).</span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3">
              <Checkbox checked={waOptIn} onCheckedChange={(v) => setWaOptIn(v === true)} />
              <span>Autoriza ofertas e campanhas por WhatsApp (opcional).</span>
            </label>
            {msg ? <p role="alert" className="text-xs font-medium text-destructive">{msg}</p> : null}
            <Button type="submit" size="lg" disabled={busy || !selectedClient || !acceptReg}>
              {busy ? "Registrando adesão…" : "Confirmar adesão"}
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}

export function Members({
  members,
  details,
  totalMembers,
  tierCodes,
  nowIso,
  realMode = false,
}: {
  members: MemberListItemDTO[]
  details: Record<string, MemberDetailDTO>
  totalMembers: number
  tierCodes: string[]
  nowIso: string
  realMode?: boolean
}) {
  const [q, setQ] = useState("")
  const [tier, setTier] = useState<string>("")
  const [chips, setChips] = useState<Set<Chip>>(new Set())
  const [selected, setSelected] = useState<string>(members[0]?.memberId ?? "")
  const [sheetOpen, setSheetOpen] = useState(false)
  const now = Date.parse(nowIso)

  const tiers = useMemo(() => {
    const seen = new Map<string, string>()
    for (const m of members) seen.set(m.tierCode, m.tierLabel)
    return tierCodes.filter((c) => seen.has(c)).map((c) => ({ code: c, label: seen.get(c)! }))
  }, [members, tierCodes])

  const filtered = members.filter((m) => {
    const s = q.trim().toLowerCase()
    if (s && !(m.name.toLowerCase().includes(s) || (m.phoneMasked ?? "").replace(/\D/g, "").includes(s.replace(/\D/g, "") || "§"))) return false
    if (tier && m.tierCode !== tier) return false
    if (chips.has("saldo") && m.availableCentavos <= 0) return false
    if (chips.has("inativos") && !(m.lastPurchaseAt && now - Date.parse(m.lastPurchaseAt) > 90 * DAY)) return false
    return true
  })

  const toggle = (c: Chip) => setChips((prev) => { const n = new Set(prev); if (n.has(c)) n.delete(c); else n.add(c); return n })
  const open = (id: string) => { setSelected(id); setSheetOpen(true) }
  const detail = details[selected] ?? null

  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <section aria-label="Lista de membros" className={card}>
        <div className="flex min-w-0 flex-wrap items-center gap-2 border-b border-border p-3.5">
          <label className="relative min-w-0 flex-1 basis-56">
            <span className="sr-only">Buscar membro</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou final do telefone" className="h-9 pl-8" />
          </label>
          <label className="min-w-0">
            <span className="sr-only">Nível</span>
            <select value={tier} onChange={(e) => setTier(e.target.value)} className="h-8 rounded-full border border-input bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <option value="">Nível: todos</option>
              {tiers.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
            </select>
          </label>
          <ToggleChip pressed={chips.has("saldo")} onClick={() => toggle("saldo")}>Saldo &gt; 0</ToggleChip>
          <ToggleChip pressed={chips.has("inativos")} onClick={() => toggle("inativos")}>Inativos 90 d</ToggleChip>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Membro</TableHead>
              <TableHead scope="col">Nível</TableHead>
              <TableHead scope="col" className="text-right">Disponível</TableHead>
              <TableHead scope="col" className="text-right">Pendente</TableHead>
              <TableHead scope="col">Última compra</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((m) => {
              const inactive = m.lastPurchaseAt ? now - Date.parse(m.lastPurchaseAt) > 90 * DAY : true
              const isSel = m.memberId === selected
              return (
                <TableRow key={m.memberId} data-state={isSel ? "selected" : undefined} className="cursor-pointer" onClick={() => open(m.memberId)}>
                  <TableHead scope="row" className="h-auto py-2.5 font-normal">
                    <button type="button" className="min-w-0 rounded text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" aria-pressed={isSel} onClick={(e) => { e.stopPropagation(); open(m.memberId) }}>
                      <span className="block font-semibold text-foreground">{m.name}</span>
                      <span className="block text-xs text-muted-foreground">{m.phoneMasked ?? "sem telefone"}</span>
                    </button>
                  </TableHead>
                  {m.status === "ATIVO" ? (
                    <>
                      <TableCell><TierBadge label={m.tierLabel} index={tierIndexFromCode(m.tierCode, tierCodes)} /></TableCell>
                      <TableCell className="text-right tabular-nums">{brl(m.availableCentavos)}</TableCell>
                      <TableCell className="text-right tabular-nums">{m.pendingCentavos ? brl(m.pendingCentavos) : "—"}</TableCell>
                      <TableCell className={cn("text-sm", inactive && "text-muted-foreground")}>
                        {m.lastPurchaseAt ? (inactive ? `Inativo há ${Math.floor((now - Date.parse(m.lastPurchaseAt)) / DAY)} dias` : dateBR(m.lastPurchaseAt)) : "—"}
                      </TableCell>
                    </>
                  ) : (
                    <TableCell colSpan={4}>
                      <StatusPill tone={m.status === "BLOQUEADO" ? "destructive" : "muted"}>{m.status === "BLOQUEADO" ? "Carteira bloqueada" : "Participação encerrada"}</StatusPill>
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
            {filtered.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="py-6 text-center text-sm text-muted-foreground">{members.length === 0 ? "Nenhum membro cadastrado ainda. Use “Aderir cliente” para registrar a primeira adesão." : "Nenhum membro com esses filtros."}</TableCell></TableRow>
            ) : null}
          </TableBody>
        </Table>
        <div className="flex flex-wrap justify-between gap-2 border-t border-border px-3.5 py-2.5 text-xs text-muted-foreground">
          <span>{totalMembers.toLocaleString("pt-BR")} membros ativos no programa · {members.length} exibidos · telefones mascarados</span>
        </div>
      </section>

      <aside aria-label="Perfil do membro" className={cn(card, "hidden p-4 lg:block")}>
        {detail ? <MemberProfile key={detail.memberId} m={detail} tierCodes={tierCodes} realMode={realMode} /> : <p className="text-sm text-muted-foreground">Selecione um membro.</p>}
      </aside>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md lg:hidden">
          <SheetHeader>
            <SheetTitle>Perfil do membro</SheetTitle>
            <SheetDescription>{realMode ? "Carteira real da unidade." : "Dados de demonstração."}</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">{detail ? <MemberProfile key={detail.memberId} m={detail} tierCodes={tierCodes} realMode={realMode} /> : null}</div>
        </SheetContent>
      </Sheet>
    </div>
  )
}

type ActionPanel = null | "adjust" | "block" | "close"

function MemberProfile({ m, tierCodes, realMode }: { m: MemberDetailDTO; tierCodes: string[]; realMode: boolean }) {
  const router = useRouter()
  const perms = useLoyaltyPerms()
  const [filter, setFilter] = useState<LedgerFilter>("TUDO")
  const [copied, setCopied] = useState(false)
  const [panel, setPanel] = useState<ActionPanel>(null)
  const [adjustSign, setAdjustSign] = useState<1 | -1>(1)
  const [adjustAmount, setAdjustAmount] = useState("10,00")
  const [reason, setReason] = useState("")
  const [supPin, setSupPin] = useState("")
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [portalCode, setPortalCode] = useState<{ code: string; expiresAt: string } | null>(null)

  const kinds = LEDGER_FILTERS.find((f) => f.id === filter)!.kinds
  const ledger = m.ledger.filter((l) => !kinds || kinds.includes(l.kind))
  const available = m.lots.filter((l) => l.state === "DISPONIVEL" && l.remainingCentavos > 0).sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
  const nextExpiry = available[0] ?? null
  const nextRelease = m.lots.filter((l) => l.state === "PENDENTE").sort((a, b) => a.releaseAt.localeCompare(b.releaseAt))[0] ?? null
  const tp = m.tierProgress
  const message = `Olá, ${m.name.split(" ")[0]}! Você tem ${brl(m.availableCentavos)} de cashback disponível no Clube${nextExpiry ? `, com ${brl(nextExpiry.remainingCentavos)} vencendo em ${dateBR(nextExpiry.expiresAt)}` : ""}.`

  const runAdjust = async () => {
    const abs = parseBrlToCentavos(adjustAmount)
    if (!abs || abs <= 0) { setFeedback("Informe um valor positivo."); return }
    setBusy(true); setFeedback(null)
    try {
      const res = await fetch(`/api/loyalty/members/${encodeURIComponent(m.memberId)}/adjust`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deltaCentavos: adjustSign * abs, reason, supervisorPin: supPin }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) { setFeedback(json?.error ?? "Falha ao registrar ajuste."); return }
      setPanel(null); setReason(""); setSupPin(""); setFeedback("Ajuste auditado gravado.")
      router.refresh()
    } finally { setBusy(false) }
  }

  const runBlockToggle = async () => {
    setBusy(true); setFeedback(null)
    try {
      const res = await fetch(`/api/loyalty/members/${encodeURIComponent(m.memberId)}/block`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocked: m.status !== "BLOQUEADO", reason, supervisorPin: supPin }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) { setFeedback(json?.error ?? "Falha ao atualizar bloqueio."); return }
      setPanel(null); setReason(""); setSupPin(""); setFeedback(m.status === "BLOQUEADO" ? "Carteira desbloqueada." : "Carteira bloqueada.")
      router.refresh()
    } finally { setBusy(false) }
  }

  const runClose = async () => {
    setBusy(true); setFeedback(null)
    try {
      const res = await fetch(`/api/loyalty/members/${encodeURIComponent(m.memberId)}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, supervisorPin: supPin }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) { setFeedback(json?.error ?? "Falha ao encerrar participação."); return }
      setPanel(null); setReason(""); setSupPin(""); setFeedback("Participação encerrada e sessões revogadas.")
      router.refresh()
    } finally { setBusy(false) }
  }

  const issuePortalCode = async () => {
    setBusy(true); setFeedback(null)
    try {
      const res = await fetch(`/api/loyalty/members/${encodeURIComponent(m.memberId)}/portal-invite`, { method: "POST" })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { code: string; expiresAt: string } } | null
      if (!res.ok || !json?.ok || !json.data) { setFeedback(json?.error ?? "Não foi possível gerar o código."); return }
      setPortalCode(json.data)
      setFeedback(`Código de ativação gerado: ${json.data.code}`)
    } finally { setBusy(false) }
  }

  const revokePortalSessions = async () => {
    setBusy(true); setFeedback(null)
    try {
      const res = await fetch(`/api/loyalty/members/${encodeURIComponent(m.memberId)}/portal-invite`, { method: "DELETE" })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { revokedCount?: number } } | null
      if (!res.ok || !json?.ok) { setFeedback(json?.error ?? "Não foi possível revogar as sessões do portal."); return }
      setPortalCode(null)
      const count = json.data?.revokedCount ?? 0
      setFeedback(`Sessões e biometrias do portal revogadas (${count}). Será necessário novo código presencial.`)
      router.refresh()
    } finally { setBusy(false) }
  }

  const exportHolderData = async () => {
    setBusy(true); setFeedback(null)
    try {
      const res = await fetch(`/api/loyalty/members/${encodeURIComponent(m.memberId)}/export`)
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: unknown } | null
      if (!res.ok || !json?.ok) { setFeedback(json?.error ?? "Não foi possível exportar os dados."); return }
      downloadFile(`titular-${m.memberId}.json`, JSON.stringify(json.data, null, 2), "application/json")
      setFeedback("Dados do titular exportados em JSON.")
    } finally { setBusy(false) }
  }

  const toggleConsent = async (kind: "WHATSAPP_PROMOCIONAL" | "AVISOS_SALDO", granted: boolean) => {
    setBusy(true); setFeedback(null)
    try {
      const res = await fetch(`/api/loyalty/members/${encodeURIComponent(m.memberId)}/consents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, granted }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) { setFeedback(json?.error ?? "Não foi possível atualizar consentimento."); return }
      setFeedback("Consentimento registrado no histórico.")
      router.refresh()
    } finally { setBusy(false) }
  }

  return (
    <div className="flex min-w-0 flex-col gap-4 text-sm">
      <div className="flex min-w-0 items-start gap-3">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary font-bold">{initials(m.name)}</span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{m.name}</h2>
          <p className="text-xs text-muted-foreground">Membro desde {dateBR(m.enrolledAt)} · código {m.referralCode}</p>
        </div>
        <TierBadge label={m.tierLabel} index={tierIndexFromCode(m.tierCode, tierCodes)} />
      </div>

      {m.status === "BLOQUEADO" ? <StatusPill tone="destructive">Carteira bloqueada · uso de cashback suspenso</StatusPill> : null}
      {m.status === "ENCERRADO" ? <StatusPill tone="muted">Participação encerrada</StatusPill> : null}

      <div className="min-w-0">
        <div className="flex justify-between gap-2 text-xs">
          <span><strong className="text-sm">{m.points12m}</strong> pontos de progresso</span>
          <span className="text-muted-foreground">{tp.nextTierLabel ? `${tp.nextTierLabel} em ${m.points12m + tp.missingPoints}` : "Nível máximo"}</span>
        </div>
        <Progress value={tp.progressBp / 100} className="mt-1.5" aria-label={tp.nextTierLabel ? `Progresso para ${tp.nextTierLabel}` : "Nível máximo"} aria-valuetext={`${m.points12m} pontos`} />
        <p className="mt-1.5 text-xs text-muted-foreground">
          {tp.nextTierLabel ? `Faltam ${tp.missingPoints} pontos${tp.missingPurchaseDays ? ` e ${tp.missingPurchaseDays} dias de compra` : ""}` : "Mantém o nível com compras na janela"}
          {tp.tierExpiresAt ? ` · ${m.tierLabel} válido até ${dateBR(tp.tierExpiresAt)}` : ""}
        </p>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="min-w-0 rounded-lg border border-border p-2.5"><p className="text-xs text-muted-foreground">Disponível</p><p className="font-display text-lg font-bold tabular-nums">{brl(m.availableCentavos)}</p></div>
        <div className="min-w-0 rounded-lg border border-border p-2.5"><p className="text-xs text-muted-foreground">Pendente</p><p className="font-display text-lg font-bold tabular-nums">{brl(m.pendingCentavos)}</p>{nextRelease ? <p className="text-[11px] text-muted-foreground">libera {dayMonthBR(nextRelease.releaseAt)}</p> : null}</div>
        <div className="min-w-0 rounded-lg border border-border p-2.5"><p className="text-xs text-muted-foreground">Próx. vencimento</p><p className="font-display text-lg font-bold tabular-nums">{nextExpiry ? dayMonthBR(nextExpiry.expiresAt) : "—"}</p>{nextExpiry ? <p className="text-[11px] text-muted-foreground">{brl(nextExpiry.remainingCentavos)}</p> : null}</div>
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Extrato</h3>
          <div role="group" aria-label="Filtrar extrato" className="flex flex-wrap gap-1">
            {LEDGER_FILTERS.map((f) => <ToggleChip key={f.id} pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</ToggleChip>)}
          </div>
        </div>
        {ledger.length ? (
          <Table className="mt-2">
            <TableHeader><TableRow><TableHead scope="col">Data</TableHead><TableHead scope="col">Lançamento</TableHead><TableHead scope="col" className="text-right">Valor</TableHead></TableRow></TableHeader>
            <TableBody>
              {ledger.map((l) => (
                <TableRow key={l.entryId}>
                  <TableCell className="align-top tabular-nums">{dayMonthBR(l.at)}</TableCell>
                  <TableCell className="whitespace-normal align-top">
                    <span className="block">{l.label}</span>
                    <span className="block text-xs text-muted-foreground">{l.sourceKey}{l.actorName ? ` · ${l.actorName}` : ""}{l.points ? ` · ${l.points} pontos` : ""}</span>
                  </TableCell>
                  <TableCell className={cn("text-right align-top font-semibold tabular-nums", l.centavos < 0 && "text-muted-foreground")}>{signedBrl(l.centavos)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : <p className="mt-2 text-xs text-muted-foreground">Sem lançamentos neste filtro.</p>}
      </div>

      {m.perks.length ? (
        <div className="min-w-0">
          <h3 className="font-semibold">Benefícios do nível</h3>
          <ul className="mt-1.5 divide-y divide-border rounded-lg border border-border">
            {m.perks.map((p) => (
              <li key={p.code} className="flex min-w-0 items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0">{p.label} <span className="text-muted-foreground">· {p.valueText}</span></span>
                <span className="shrink-0 text-xs text-muted-foreground">{p.usesLeft === null ? "sem limite" : p.available ? `${p.usesLeft} disponível` : "usado no período"}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Consentimentos</h3>
          <p className="mt-1">{m.consents.regulamentoVersion ? `✓ Regulamento ${m.consents.regulamentoVersion}` : "✕ Regulamento pendente"}</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span>{m.consents.whatsappPromocional ? "✓ Ofertas WhatsApp" : "✕ Ofertas WhatsApp"}</span>
            {realMode ? <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void toggleConsent("WHATSAPP_PROMOCIONAL", !m.consents.whatsappPromocional)}>{m.consents.whatsappPromocional ? "Revogar" : "Ativar"}</Button> : null}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span>{m.consents.balanceAlerts ? "✓ Avisos de saldo" : "✕ Avisos de saldo"}</span>
            {realMode ? <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void toggleConsent("AVISOS_SALDO", !m.consents.balanceAlerts)}>{m.consents.balanceAlerts ? "Revogar" : "Ativar"}</Button> : null}
          </div>
          {m.consents.updatedAt ? <p className="mt-1 text-xs text-muted-foreground">atualizado em {dateBR(m.consents.updatedAt)}</p> : null}
        </div>
        <div className="min-w-0 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Mensagem pronta</h3>
          <p className="mt-1 text-xs text-muted-foreground">Sem envio automático: copie e envie pelo atendimento.</p>
          <Button type="button" variant="outline" size="sm" className="mt-2 h-8" onClick={() => void navigator.clipboard?.writeText(message).then(() => setCopied(true), () => setCopied(false))}>
            <Copy aria-hidden="true" />Copiar aviso de saldo
          </Button>
          <span role="status" aria-live="polite" className={copied ? "ml-2 text-xs text-muted-foreground" : "sr-only"}>{copied ? "Copiado" : ""}</span>
        </div>
      </div>

      {portalCode ? (
        <div className="rounded-lg border border-primary/40 bg-secondary/40 p-3 text-xs">
          <p className="font-semibold text-foreground">Código de ativação presencial (uso único)</p>
          <p className="mt-1 font-mono text-lg font-bold tracking-widest text-foreground">{portalCode.code}</p>
          <p className="mt-0.5 text-muted-foreground">Link: /clube/ativar?codigo={portalCode.code} · expira em {new Date(portalCode.expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</p>
        </div>
      ) : null}

      {realMode ? (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          {perms.adjustBalance && m.status !== "ENCERRADO" ? (
            <Button type="button" variant={panel === "adjust" ? "secondary" : "outline"} size="default" disabled={busy} onClick={() => setPanel((p) => (p === "adjust" ? null : "adjust"))}>Ajuste auditado</Button>
          ) : null}
          {m.status === "ATIVO" ? (
            <Button type="button" variant="outline" size="default" disabled={busy} onClick={() => void issuePortalCode()}>
              <QrCode className="size-4" aria-hidden="true" />QR de ativação do portal
            </Button>
          ) : null}
          {perms.adjustBalance || perms.editRules ? (
            <Button type="button" variant="outline" size="default" disabled={busy} onClick={() => void revokePortalSessions()}>
              Revogar sessões do portal
            </Button>
          ) : null}
          {perms.editRules || perms.adjustBalance ? (
            <Button type="button" variant="outline" size="default" disabled={busy} onClick={() => void exportHolderData()}>Exportar dados do titular</Button>
          ) : null}
          {perms.adjustBalance && m.status !== "ENCERRADO" ? (
            <Button type="button" variant="outline" size="default" className="text-destructive" disabled={busy} onClick={() => setPanel((p) => (p === "block" ? null : "block"))}>
              {m.status === "BLOQUEADO" ? "Desbloquear carteira" : "Bloquear carteira"}
            </Button>
          ) : null}
          {perms.adjustBalance && m.status !== "ENCERRADO" ? (
            <Button type="button" variant="outline" size="default" className="text-destructive" disabled={busy} onClick={() => setPanel((p) => (p === "close" ? null : "close"))}>Encerrar participação</Button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          {perms.adjustBalance ? <DemoActionButton size="default" notice="Demonstração: nenhum ajuste foi gravado. O ajuste real exige o PIN individual de um supervisor e um motivo; quem é beneficiário não aprova o próprio ajuste.">Ajuste auditado</DemoActionButton> : null}
          <DemoActionButton size="default" notice="Demonstração: nenhum QR foi gerado. A ativação do portal é feita no balcão, com código de uso único.">QR de ativação do portal</DemoActionButton>
          <DemoActionButton size="default">Exportar dados do titular</DemoActionButton>
          {perms.adjustBalance ? <DemoActionButton size="default" variant="outline" className="text-destructive">{m.status === "BLOQUEADO" ? "Desbloquear carteira" : "Bloquear carteira"}</DemoActionButton> : null}
          {perms.adjustBalance ? <DemoActionButton size="default" variant="outline" className="text-destructive">Encerrar participação</DemoActionButton> : null}
        </div>
      )}

      {realMode && panel ? (
        <div className="grid gap-2.5 rounded-lg border border-border bg-secondary/30 p-3">
          <p className="text-xs font-semibold">
            {panel === "adjust" ? "Ajuste manual auditado" : panel === "block" ? (m.status === "BLOQUEADO" ? "Desbloquear carteira" : "Bloquear carteira") : "Encerrar participação"}
          </p>
          {panel === "adjust" ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant={adjustSign === 1 ? "default" : "outline"} onClick={() => setAdjustSign(1)}>+ Crédito</Button>
              <Button type="button" size="sm" variant={adjustSign === -1 ? "destructive" : "outline"} onClick={() => setAdjustSign(-1)}>− Débito</Button>
              <Input value={adjustAmount} onChange={(e) => setAdjustAmount(e.target.value)} placeholder="10,00" className="h-8 w-28 text-right tabular-nums" aria-label="Valor do ajuste em reais" />
            </div>
          ) : null}
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Motivo auditado (mín. 5 caracteres)" className="h-8" />
          <Input type="password" inputMode="numeric" value={supPin} onChange={(e) => setSupPin(e.target.value)} placeholder="PIN individual do 2º supervisor" className="h-8" />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={panel === "close" || (panel === "block" && m.status !== "BLOQUEADO") ? "destructive" : "default"}
              disabled={busy || reason.trim().length < 5 || supPin.trim().length < 4}
              onClick={() => void (panel === "adjust" ? runAdjust() : panel === "block" ? runBlockToggle() : runClose())}
            >
              {busy ? "Processando…" : "Confirmar com PIN"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setPanel(null)}>Cancelar</Button>
          </div>
        </div>
      ) : null}

      {feedback ? <p role="status" aria-live="polite" className="text-xs font-medium text-foreground">{feedback}</p> : null}
      <p className="text-xs text-muted-foreground">Ajustes exigem PIN individual de supervisor e motivo. Quem é beneficiário não aprova o próprio ajuste (funcionários inclusive).</p>
    </div>
  )
}
