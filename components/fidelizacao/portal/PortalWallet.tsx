"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { ChevronRight, Copy, QrCode, Share2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Switch } from "@/components/ui/switch"
import type { LedgerEntryKind, LoyaltyRulesV1, PortalHomeDTO } from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import type { PortalExtrasView } from "../data/demo-extra"
import { DEMO_NOTHING_SAVED } from "../shared/DemoBanner"
import { brl, dateBR, dayMonthBR, initials, monthLong, pctFromBp, signedBrl } from "../shared/format"
import { PortalBody, PortalBottomNav, PortalTopBar } from "./PortalShell"

const row = "flex min-h-12 min-w-0 items-center justify-between gap-3 border-b border-border py-3 text-sm"

/* ------------------------------------------------------------------ Início · Variante B */

export function PortalHome({ clubName, home: h, extras: x, rules }: { clubName: string; home: PortalHomeDTO; extras: PortalExtrasView; rules: LoyaltyRulesV1 }) {
  const tierCode = rules.tiers.find((t) => t.label === h.tierLabel)?.code
  const mainCat = rules.categories.find((c) => c.code === "capinhas_peliculas") ?? rules.categories.find((c) => c.kind === "MERCADORIA")
  const nextTier = rules.tiers[rules.tiers.findIndex((t) => t.code === tierCode) + 1]
  const tp = h.tierProgress
  return (
    <>
      <PortalTopBar
        title={<span>Olá, <strong>{h.memberFirstName}</strong></span>}
        right={<span aria-hidden="true" className="grid size-9 place-items-center rounded-full bg-secondary text-xs font-bold">{initials(x.memberFullName)}</span>}
      />
      <PortalBody>
        <section aria-label="Cartão do Clube" className="relative overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-secondary via-card to-background p-5 shadow-lg">
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-16 size-48 rounded-full bg-primary/20 blur-2xl" />
          <div className="relative flex items-center justify-between gap-2">
            <strong className="truncate text-xs tracking-[0.14em]">{clubName.toUpperCase()}</strong>
            <span className="rounded-full border border-border bg-background/40 px-2.5 py-0.5 text-xs font-semibold">{h.tierLabel}</span>
          </div>
          <p className="relative mt-6 text-xs text-muted-foreground">Cashback disponível</p>
          <p className="relative font-display text-4xl font-bold tabular-nums">{brl(h.availableCentavos)}</p>
          <div className="relative mt-5 flex justify-between gap-2 text-xs text-muted-foreground">
            <span className="truncate">{x.memberFullName}</span>
            <span className="shrink-0">membro desde {dateBR(x.memberSince)}</span>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="min-w-0 rounded-2xl bg-card p-3 text-xs">
            <span className="text-muted-foreground">Pendente</span>
            <strong className="mt-0.5 block text-base tabular-nums">{brl(h.pendingCentavos)}</strong>
            {x.nextRelease ? <span className="text-muted-foreground">libera em {dayMonthBR(x.nextRelease.at)}</span> : null}
          </div>
          <div className="min-w-0 rounded-2xl bg-card p-3 text-xs">
            <span className="text-muted-foreground">Próximo vencimento</span>
            <strong className="mt-0.5 block text-base tabular-nums">{h.nextExpiry ? dateBR(h.nextExpiry.at) : "—"}</strong>
            {h.nextExpiry ? <span className="text-muted-foreground">{brl(h.nextExpiry.centavos)}</span> : null}
          </div>
        </div>

        <section aria-label="Progresso" className="rounded-2xl bg-card p-4">
          <div className="flex justify-between gap-2 text-sm">
            <strong>{x.points} pontos</strong>
            <span className="text-muted-foreground">{tp.nextTierLabel && x.nextTierMinPoints ? `${tp.nextTierLabel} em ${x.nextTierMinPoints}` : "Nível máximo"}</span>
          </div>
          <Progress value={tp.progressBp / 100} className="mt-2" aria-label={tp.nextTierLabel ? `Progresso até ${tp.nextTierLabel}` : "Nível máximo"} aria-valuetext={`${x.points} pontos`} />
          <p className="mt-2 text-xs text-muted-foreground">
            {tp.nextTierLabel ? `Faltam ${tp.missingPoints} pontos` : "Você está no nível mais alto"}{tp.tierExpiresAt ? ` · nível válido até ${dateBR(tp.tierExpiresAt)}` : ""}
          </p>
        </section>

        <section aria-labelledby="beneficios-h">
          <h2 id="beneficios-h" className="text-base font-semibold">Benefícios {h.tierLabel}</h2>
          {mainCat && tierCode ? <div className={row}><span>Cashback em {mainCat.label.toLowerCase()}</span><strong>{pctFromBp(mainCat.ratesBp[tierCode] ?? 0)}</strong></div> : null}
          {h.perks.map((p) => (
            <div key={p.code} className={row}>
              <span className="min-w-0">{p.label}{p.usesLeft !== null ? ` · ${p.valueText}` : ""}</span>
              {p.usesLeft !== null ? <span className="shrink-0 text-muted-foreground">{p.available ? "disponível" : "usado no período"}</span> : <strong className="shrink-0">{p.valueText}</strong>}
            </div>
          ))}
          {h.nextTierTeaser ? (
            <p className="py-3 text-xs text-muted-foreground">
              No {h.nextTierTeaser.tierLabel}: {h.nextTierTeaser.perkLabels.join(", ").toLowerCase()}
              {mainCat && nextTier ? ` e ${pctFromBp(mainCat.ratesBp[nextTier.code] ?? 0)} de cashback` : ""}.
            </p>
          ) : null}
          <ShowQrRow />
          <Link href="/clube/carteira/indicacoes" className={cn(row, "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50")}>
            <span>Indicar um amigo</span><ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
          <Link href="/clube/regulamento" className={cn(row, "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50")}>
            <span>Regulamento</span><ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        </section>
      </PortalBody>
      <PortalBottomNav />
    </>
  )
}

function ShowQrRow() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={cn(row, "w-full text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50")}>
        <span>Mostrar meu QR no balcão</span><ChevronRight className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden="true" />
      </button>
      {open ? (
        <div className="my-2 flex flex-col items-center gap-2 rounded-2xl bg-card p-4 text-center text-xs text-muted-foreground">
          <QrCode className="size-16" aria-hidden="true" />
          O QR de identificação é gerado pelo servidor a cada abertura e expira em minutos. Disponível quando a carteira estiver ligada.
        </div>
      ) : null}
    </>
  )
}

/* ------------------------------------------------------------------ Extrato */

type Filter = "TUDO" | "GANHOS" | "USOS" | "VENCIDOS"
const FILTER_KINDS: Record<Filter, LedgerEntryKind[] | null> = { TUDO: null, GANHOS: ["CREDITO"], USOS: ["RESGATE"], VENCIDOS: ["ESTORNO_CREDITO"] }

export function PortalStatement({ extras: x }: { extras: PortalExtrasView }) {
  const [f, setF] = useState<Filter>("TUDO")
  const groups = useMemo(() => {
    const kinds = FILTER_KINDS[f]
    const lines = x.ledger.filter((l) => !kinds || kinds.includes(l.kind))
    const by = new Map<string, typeof lines>()
    for (const l of lines) {
      const k = l.at.slice(0, 7)
      by.set(k, [...(by.get(k) ?? []), l])
    }
    return [...by.entries()]
  }, [f, x.ledger])
  return (
    <>
      <PortalTopBar back="/clube/carteira" title={<strong>Extrato</strong>} />
      <PortalBody>
        <div role="group" aria-label="Filtrar extrato" className="flex gap-2 overflow-x-auto">
          {(["TUDO", "GANHOS", "USOS", "VENCIDOS"] as Filter[]).map((k) => (
            <Button key={k} type="button" size="lg" variant={f === k ? "secondary" : "outline"} aria-pressed={f === k} className={cn("h-11 rounded-full", f === k && "border border-primary")} onClick={() => setF(k)}>
              {k === "TUDO" ? "Tudo" : k === "GANHOS" ? "Ganhos" : k === "USOS" ? "Usos" : "Vencidos"}
            </Button>
          ))}
        </div>
        {groups.length ? groups.map(([month, lines]) => (
          <section key={month} aria-label={monthLong(month)}>
            <p className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">{monthLong(month).toUpperCase()}</p>
            {lines.map((l) => (
              <div key={l.entryId} className="flex min-w-0 items-start justify-between gap-3 border-b border-border py-3 text-sm">
                <span className="min-w-0">{l.label}<span className="block text-xs text-muted-foreground">{dayMonthBR(l.at)}{l.points ? ` · +${l.points} pontos` : ""}</span></span>
                {l.centavos ? <b className={cn("shrink-0 tabular-nums", l.centavos < 0 && "text-muted-foreground")}>{signedBrl(l.centavos)}</b> : null}
              </div>
            ))}
          </section>
        )) : <p className="py-8 text-center text-sm text-muted-foreground">Nada por aqui neste filtro.</p>}
        <p className="text-xs text-muted-foreground">Cashback pendente fica disponível após o prazo de segurança. Se a compra for devolvida, o valor é cancelado.</p>
      </PortalBody>
      <PortalBottomNav />
    </>
  )
}

/* ------------------------------------------------------------------ Indicações */

export function PortalReferrals({ home: h, extras: x, referrerBonusCentavos, minPurchaseText, releaseDays }: { home: PortalHomeDTO; extras: PortalExtrasView; referrerBonusCentavos: number; minPurchaseText: string; releaseDays: number }) {
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <>
      <PortalTopBar back="/clube/carteira" title={<strong>Indicar amigos</strong>} />
      <PortalBody>
        <h1 className="font-display text-2xl font-bold">Você e seu amigo ganham {brl(referrerBonusCentavos)} cada.</h1>
        <p className="text-sm text-muted-foreground">Vale na primeira compra dele{minPurchaseText}. O seu crédito libera {releaseDays} dias depois.</p>
        <div className="flex flex-col items-center gap-3 rounded-2xl bg-card p-5">
          <QrCode className="size-24 text-foreground" aria-hidden="true" />
          <span className="text-xs text-muted-foreground">O QR do convite é gerado pelo servidor.</span>
          <span className="font-display text-xl font-bold tracking-widest">{h.referralCode}</span>
          <div className="grid w-full grid-cols-2 gap-2">
            <Button size="xl" variant="outline" className="h-11" onClick={() => void navigator.clipboard?.writeText(h.referralCode).then(() => setMsg("Código copiado."), () => setMsg("Não foi possível copiar."))}><Copy aria-hidden="true" />Copiar código</Button>
            <Button size="xl" variant="outline" className="h-11" onClick={() => { if (navigator.share) void navigator.share({ text: `Use o meu código ${h.referralCode} no Clube.` }).catch(() => undefined); else setMsg("Compartilhamento indisponível neste navegador.") }}><Share2 aria-hidden="true" />Compartilhar</Button>
          </div>
          <p role="status" aria-live="polite" className={msg ? "text-xs text-muted-foreground" : "sr-only"}>{msg ?? ""}</p>
        </div>
        <section aria-label="Seus convites">
          <p className="text-sm font-semibold">Seus convites ({x.referralsThisMonth} de {x.referralMonthlyCap} este mês)</p>
          {x.referrals.map((r, i) => (
            <div key={i} className={row}>
              <span className="min-w-0">{r.name}<span className="block text-xs text-muted-foreground">{r.detail}</span></span>
              <span className={cn("shrink-0 text-xs", r.status === "LIBERADA" ? "font-semibold text-success" : "text-muted-foreground")}>{r.status === "LIBERADA" ? "✓ " : ""}{r.statusText}</span>
            </div>
          ))}
        </section>
      </PortalBody>
      <PortalBottomNav />
    </>
  )
}

/* ------------------------------------------------------------------ Perfil e preferências */

export function PortalPreferences({ extras: x, realMode = false }: { extras: PortalExtrasView; realMode?: boolean }) {
  const [alerts, setAlerts] = useState(x.preferences.balanceAlerts)
  const [offers, setOffers] = useState(x.preferences.offers)
  const [devices, setDevices] = useState(x.devices)
  const [busy, setBusy] = useState(false)
  const [confirmExit, setConfirmExit] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const dirty = alerts !== x.preferences.balanceAlerts || offers !== x.preferences.offers
  const sub = "mb-1 mt-4 text-xs font-semibold tracking-[0.12em] text-muted-foreground"

  const savePreferences = async () => {
    if (!realMode) {
      setMsg(DEMO_NOTHING_SAVED)
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/loyalty/portal/wallet", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offers, balanceAlerts: alerts }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      setMsg(res.ok && json?.ok ? "Preferências salvas." : (json?.error ?? "Não foi possível salvar."))
    } catch {
      setMsg("Erro de conexão ao salvar preferências.")
    } finally {
      setBusy(false)
    }
  }

  const revokeOne = async (sessionId: string) => {
    if (!realMode) {
      setMsg(DEMO_NOTHING_SAVED)
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch(`/api/loyalty/portal/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (res.ok && json?.ok) {
        setDevices((prev) => prev.filter((d) => d.sessionId !== sessionId))
        setMsg("Dispositivo desconectado.")
      } else {
        setMsg(json?.error ?? "Não foi possível revogar este dispositivo.")
      }
    } catch {
      setMsg("Erro ao revogar dispositivo.")
    } finally {
      setBusy(false)
    }
  }

  const revokeAll = async () => {
    if (!realMode) {
      setMsg(DEMO_NOTHING_SAVED)
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/loyalty/portal/activate?all=1", { method: "DELETE" })
      if (res.ok) {
        setDevices([])
        setMsg("Todas as sessões foram encerradas com segurança.")
      } else {
        setMsg("Não foi possível encerrar as sessões.")
      }
    } catch {
      setMsg("Erro ao encerrar sessões.")
    } finally {
      setBusy(false)
    }
  }

  const exportOwnData = async () => {
    if (!realMode) {
      setMsg(DEMO_NOTHING_SAVED)
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/loyalty/portal/export")
      const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown; error?: string } | null
      if (!res.ok || !json?.ok) {
        setMsg(json?.error ?? "Não foi possível gerar a cópia dos dados.")
        return
      }
      const blob = new Blob([JSON.stringify(json.data, null, 2)], { type: "application/json" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = "meus-dados-clube.json"
      a.click()
      URL.revokeObjectURL(url)
      setMsg("Cópia dos seus dados baixada em JSON.")
    } catch {
      setMsg("Erro ao exportar dados.")
    } finally {
      setBusy(false)
    }
  }

  const closeOwnMembership = async () => {
    if (!realMode) {
      setMsg(DEMO_NOTHING_SAVED)
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/loyalty/portal/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Encerramento solicitado pelo titular no portal" }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (res.ok && json?.ok) {
        setConfirmExit(false)
        setMsg("Participação encerrada e sessões revogadas.")
      } else {
        setMsg(json?.error ?? "Não foi possível encerrar a participação.")
      }
    } catch {
      setMsg("Erro ao encerrar participação.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PortalTopBar back="/clube/carteira" title={<strong>Perfil</strong>} />
      <PortalBody className="gap-0">
        <p className={sub}>AVISOS</p>
        <label className={cn(row, "cursor-pointer")}>
          <span className="min-w-0">Saldo e vencimento por WhatsApp<span className="block text-xs text-muted-foreground">{alerts ? (x.preferences.balanceAlertsSince ? `aceito em ${dateBR(x.preferences.balanceAlertsSince)}` : "ligado") : "desligado"}</span></span>
          <Switch checked={alerts} onCheckedChange={setAlerts} />
        </label>
        <label className={cn(row, "cursor-pointer")}>
          <span className="min-w-0">Ofertas e campanhas<span className="block text-xs text-muted-foreground">{offers ? "ligado" : "desligado"}</span></span>
          <Switch checked={offers} onCheckedChange={setOffers} />
        </label>
        {dirty ? <Button size="xl" className="mt-3 h-11" disabled={busy} onClick={() => void savePreferences()}>{busy ? "Salvando…" : "Salvar preferências"}</Button> : null}

        <p className={sub}>DISPOSITIVOS COM ACESSO</p>
        {devices.map((d, i) => (
          <div key={d.sessionId ?? i} className={row}>
            <span className="min-w-0">{d.label}<span className="block text-xs text-muted-foreground">ativado {dateBR(d.activatedAt)}</span></span>
            {d.current ? (
              <span className="text-xs text-muted-foreground">atual</span>
            ) : d.sessionId ? (
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs text-destructive" disabled={busy} onClick={() => void revokeOne(d.sessionId!)}>Revogar</Button>
            ) : null}
          </div>
        ))}
        <Button size="xl" variant="outline" className="mt-3 h-11 text-destructive" disabled={busy} onClick={() => void revokeAll()}>Sair de todos os dispositivos</Button>

        <p className={sub}>REGULAMENTO</p>
        <Link href="/clube/regulamento" className={cn(row, "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50")}>
          <span className="min-w-0">Versão {x.regulamento.version.replace("v", "")} · aceita em {dateBR(x.regulamento.acceptedAt)}<span className="block text-xs text-muted-foreground">Ver texto</span></span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </Link>

        <p className={sub}>SEUS DADOS</p>
        <button type="button" disabled={busy} className={cn(row, "w-full text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50")} onClick={() => void exportOwnData()}>
          <span>Pedir cópia dos meus dados</span><ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </button>
        <button type="button" disabled={busy} className={cn(row, "w-full text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50")} onClick={() => (realMode ? setConfirmExit((v) => !v) : setMsg(DEMO_NOTHING_SAVED))}>
          <span className="min-w-0">Sair do Clube<span className="block text-xs text-muted-foreground">o regulamento diz o que acontece com o saldo</span></span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </button>
        {confirmExit ? (
          <div className="mt-2 grid gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs">
            <p>Confirma o encerramento definitivo da sua participação no Clube? Suas sessões serão revogadas imediatamente.</p>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void closeOwnMembership()}>Confirmar encerramento</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setConfirmExit(false)}>Cancelar</Button>
            </div>
          </div>
        ) : null}
        <p role="status" aria-live="polite" className={msg ? "mt-3 text-xs text-muted-foreground" : "sr-only"}>{msg ?? ""}</p>
      </PortalBody>
      <PortalBottomNav />
    </>
  )
}
