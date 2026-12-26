"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  campaignDefSchema,
  type BenefitKind,
  type CampaignDef,
  type CampaignKind,
  type CampaignListItemDTO,
  type CampaignStatus,
  type LoyaltyRulesV1,
  type ReferralListItemDTO,
  type ReferralStatus,
} from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import type { CampaignMarginRowView } from "../data/demo-extra"
import { DEMO_NOTHING_SAVED } from "../shared/DemoBanner"
import { brl, dateBR, dayMonthBR, parseBrlToCentavos, parsePercentToBp, pctFromBp } from "../shared/format"
import { StatusPill, type PillTone } from "../shared/StatusPill"
import { useLoyaltyPerms } from "./HubChrome"

const card = "min-w-0 rounded-xl border border-border bg-card text-card-foreground"

const STATUS: Record<CampaignStatus, { tone: PillTone; label: string }> = {
  RASCUNHO: { tone: "muted", label: "Rascunho" },
  AGENDADA: { tone: "info", label: "Agendada" },
  ATIVA: { tone: "success", label: "Ativa" },
  PAUSADA: { tone: "warning", label: "Pausada" },
  ESGOTADA: { tone: "warning", label: "Orçamento esgotado" },
  ENCERRADA: { tone: "muted", label: "Encerrada" },
}

const BENEFIT_LABEL: Record<BenefitKind, string> = {
  CASHBACK: "Uso de cashback",
  COUPON: "Cupom",
  TRADE_IN: "Capinha velha",
  MANUAL_DISCOUNT: "Desconto manual do operador",
  PERK_DISCOUNT: "Benefício do nível",
}

const REFERRAL: Record<ReferralStatus, { tone: PillTone; label: string }> = {
  CONVIDADO: { tone: "muted", label: "Convidado" },
  ADERIU: { tone: "info", label: "Aderiu" },
  COMPRA_PENDENTE: { tone: "warning", label: "Pendente" },
  CONVERTIDA: { tone: "success", label: "Recompensada" },
  CANCELADA: { tone: "muted", label: "Cancelada" },
  BLOQUEADA_FRAUDE: { tone: "destructive", label: "Rejeitada" },
}

export function mechanicText(def: CampaignDef): string {
  const p = def.params
  switch (p.kind) {
    case "TROCA_CAPINHA": return `Desconto de ${brl(p.discountCentavos)} na troca`
    case "BOAS_VINDAS_OS": return `Bônus de ${brl(p.bonusCentavos)} na entrega da OS`
    case "CASHBACK_ESPECIAL": return `${pctFromBp(p.rateBp)} · substitui a taxa do nível`
    case "CUPOM": return `${p.discountBp ? pctFromBp(p.discountBp) : brl(p.discountCentavos ?? 0)} com o código ${p.code}`
    case "INDICACAO": return `${brl(p.referrerBonusCentavos)} ao indicador · ${brl(p.refereeDiscountCentavos)} ao indicado`
  }
}

function period(def: CampaignDef): string {
  if (!def.endsAt) return "contínua"
  return `${dayMonthBR(def.startsAt)} a ${dateBR(def.endsAt)}`
}

export function Campaigns({
  campaigns,
  referrals,
  margin,
  caps,
  minMarginBp,
  realMode = false,
}: {
  campaigns: CampaignListItemDTO[]
  referrals: ReferralListItemDTO[]
  margin: CampaignMarginRowView[]
  caps: LoyaltyRulesV1["caps"]
  minMarginBp: number
  realMode?: boolean
}) {
  const router = useRouter()
  const perms = useLoyaltyPerms()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [editing, setEditing] = useState<CampaignDef | null>(null)
  const [editLabel, setEditLabel] = useState("")
  const [editBudget, setEditBudget] = useState("")
  const [actionMsg, setActionMsg] = useState<string | null>(null)

  const coupons = campaigns.filter((c) => c.def.params.kind === "CUPOM" && c.def.status === "ATIVA")

  const changeStatus = async (campaignId: string, status: "ATIVA" | "PAUSADA" | "ENCERRADA") => {
    if (!realMode) { setActionMsg(DEMO_NOTHING_SAVED); return }
    setBusyId(campaignId); setActionMsg(null)
    try {
      const res = await fetch(`/api/loyalty/campaigns/${encodeURIComponent(campaignId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, reason: `Status alterado para ${status} no HUB` }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) { setActionMsg(json?.error ?? "Falha ao atualizar status da campanha."); return }
      setActionMsg(`Campanha atualizada para ${STATUS[status].label}.`)
      router.refresh()
    } finally { setBusyId(null) }
  }

  const startEdit = (def: CampaignDef) => {
    setEditing(def)
    setEditLabel(def.label)
    setEditBudget((def.budgetCentavos / 100).toFixed(2).replace(".", ","))
    setActionMsg(null)
  }

  const saveEdit = async () => {
    if (!editing || !realMode) return
    const budgetC = parseBrlToCentavos(editBudget)
    if (budgetC === null) { setActionMsg("Orçamento inválido."); return }
    setBusyId(editing.id); setActionMsg(null)
    try {
      const res = await fetch(`/api/loyalty/campaigns/${encodeURIComponent(editing.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: editLabel.trim(),
          startsAt: editing.startsAt,
          endsAt: editing.endsAt,
          budgetCentavos: budgetC,
          body: {
            audience: editing.audience,
            combinableWith: editing.combinableWith,
            customerText: editing.customerText,
            params: editing.params,
          },
          reason: "Edição de campanha no HUB",
        }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) { setActionMsg(json?.error ?? "Falha ao editar campanha."); return }
      setEditing(null)
      setActionMsg("Campanha atualizada.")
      router.refresh()
    } finally { setBusyId(null) }
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section aria-label="Campanhas" className={card}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Campanha</TableHead>
              <TableHead scope="col">Mecânica</TableHead>
              <TableHead scope="col">Status</TableHead>
              <TableHead scope="col">Vigência</TableHead>
              <TableHead scope="col">Orçamento usado</TableHead>
              <TableHead scope="col">Combina com</TableHead>
              {perms.manageCampaigns && realMode ? <TableHead scope="col" className="text-right">Ações</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {campaigns.map((c) => {
              const s = STATUS[c.def.status]
              const warn = c.budgetUsedBp >= 8000 && c.def.status === "ATIVA"
              const isBusy = busyId === c.def.id
              return (
                <TableRow key={c.def.id}>
                  <TableHead scope="row" className="h-auto py-2.5 font-normal">
                    <span className="block font-semibold text-foreground">{c.def.label}</span>
                    <span className="block text-xs text-muted-foreground">{c.usage.grants} concessões · {c.def.audience.newMembersOnly ? "só novos membros" : "todos os níveis"}</span>
                  </TableHead>
                  <TableCell className="whitespace-normal">{mechanicText(c.def)}</TableCell>
                  <TableCell><StatusPill tone={s.tone}>{s.label}</StatusPill></TableCell>
                  <TableCell>{period(c.def)}</TableCell>
                  <TableCell className="tabular-nums">
                    {brl(c.usage.grantedCentavos)} de {brl(c.def.budgetCentavos)}
                    {warn ? <span className="ml-1.5"><StatusPill tone="warning">{pctFromBp(c.budgetUsedBp)} · alerta</StatusPill></span> : null}
                  </TableCell>
                  <TableCell className="whitespace-normal">{c.def.combinableWith.length ? c.def.combinableWith.map((k) => BENEFIT_LABEL[k]).join(", ") : "—"}</TableCell>
                  {perms.manageCampaigns && realMode ? (
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-1">
                        {c.def.status !== "ENCERRADA" ? (
                          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={isBusy} onClick={() => startEdit(c.def)}>Editar</Button>
                        ) : null}
                        {c.def.status === "RASCUNHO" || c.def.status === "PAUSADA" || c.def.status === "AGENDADA" ? (
                          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={isBusy} onClick={() => void changeStatus(c.def.id, "ATIVA")}>Ativar</Button>
                        ) : null}
                        {c.def.status === "ATIVA" ? (
                          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={isBusy} onClick={() => void changeStatus(c.def.id, "PAUSADA")}>Pausar</Button>
                        ) : null}
                        {c.def.status !== "ENCERRADA" ? (
                          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" disabled={isBusy} onClick={() => void changeStatus(c.def.id, "ENCERRADA")}>Encerrar</Button>
                        ) : null}
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              )
            })}
            {campaigns.length === 0 ? (
              <TableRow><TableCell colSpan={perms.manageCampaigns && realMode ? 7 : 6} className="py-6 text-center text-sm text-muted-foreground">Nenhuma campanha cadastrada ainda. Crie a primeira abaixo.</TableCell></TableRow>
            ) : null}
          </TableBody>
        </Table>
        {editing ? (
          <div className="flex flex-wrap items-end gap-3 border-t border-border bg-secondary/30 p-3.5 text-sm">
            <div className="grid min-w-48 flex-1 gap-1">
              <Label htmlFor="edit-camp-label">Editar nome</Label>
              <Input id="edit-camp-label" value={editLabel} onChange={(e) => setEditLabel(e.target.value)} className="h-8" />
            </div>
            <div className="grid w-36 gap-1">
              <Label htmlFor="edit-camp-budget">Orçamento (R$)</Label>
              <Input id="edit-camp-budget" value={editBudget} onChange={(e) => setEditBudget(e.target.value)} className="h-8 text-right tabular-nums" />
            </div>
            <Button type="button" size="sm" disabled={busyId === editing.id || editLabel.trim().length < 2} onClick={() => void saveEdit()}>Salvar edição</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>
          </div>
        ) : null}
        {actionMsg ? <p role="status" aria-live="polite" className="border-t border-border px-3.5 py-2 text-xs text-foreground">{actionMsg}</p> : null}
      </section>

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        {perms.manageCampaigns ? <CampaignWizard caps={caps} margin={margin} minMarginBp={minMarginBp} realMode={realMode} /> : (
          <section className={cn(card, "p-4 text-sm text-muted-foreground")}>Criar campanhas exige a permissão de gerenciar a Fidelização.</section>
        )}

        <section aria-label="Indicações" className={cn(card, "flex flex-col gap-3 p-4")}>
          <h2 className="text-base font-semibold">Indicações</h2>
          <p className="text-xs text-muted-foreground">Indicado sem compra nos últimos 12 meses. Recompensa só depois que a 1ª compra do indicado é liberada. Indicador não muda depois de registrado.</p>
          {referrals.length ? (
            <ul className="flex flex-col gap-2">
              {referrals.map((r) => (
                <li key={r.referralId} className="min-w-0 rounded-lg border border-border p-3 text-sm">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <strong className="min-w-0 truncate">{r.refereeName ?? "Convite"} ← {r.referrerName}</strong>
                    <StatusPill tone={REFERRAL[r.status].tone}>{REFERRAL[r.status].label}</StatusPill>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {r.blockedReason ? `Motivo: ${r.blockedReason}` : r.convertedAt ? `Convertida em ${dateBR(r.convertedAt)}` : `Registrada em ${dateBR(r.createdAt)} · aguarda liberação da 1ª compra`}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-muted-foreground">Nenhuma indicação registrada ainda.</p>}
          <div className="rounded-lg border border-border p-3 text-sm">
            <h3 className="font-semibold">Cupons ativos</h3>
            {coupons.length ? coupons.map((c) => c.def.params.kind === "CUPOM" ? (
              <p key={c.def.id} className="mt-1"><code className="rounded bg-secondary px-1.5 py-0.5 text-xs font-semibold">{c.def.params.code}</code> · {c.usage.grants} usos · {c.def.params.perMember.uses} por cliente</p>
            ) : null) : <p className="mt-1 text-xs text-muted-foreground">Nenhum cupom ativo no momento.</p>}
            <p className="mt-1 text-xs text-muted-foreground">Código público, sem verificação de seguidor. Exige cliente identificado no PDV.</p>
          </div>
        </section>
      </div>
    </div>
  )
}

const STEPS = ["Modelo", "Regras", "Público", "Vigência", "Limites e simulação", "Publicar"] as const
const COMBINABLE: BenefitKind[] = ["CASHBACK", "COUPON", "TRADE_IN", "MANUAL_DISCOUNT"]

function CampaignWizard({
  caps,
  margin,
  minMarginBp,
  realMode,
}: {
  caps: LoyaltyRulesV1["caps"]
  margin: CampaignMarginRowView[]
  minMarginBp: number
  realMode: boolean
}) {
  const router = useRouter()
  const [step, setStep] = useState(realMode ? 0 : 4)
  const [kind, setKind] = useState<CampaignKind>("CASHBACK_ESPECIAL")
  const [label, setLabel] = useState(realMode ? "Nova campanha do Clube" : "Cashback especial de Natal")
  const [rate, setRate] = useState("20")
  const [couponCode, setCouponCode] = useState("CLUBE10")
  const [discountReais, setDiscountReais] = useState("10,00")
  const [minPurchaseReais, setMinPurchaseReais] = useState("50,00")
  const [budget, setBudget] = useState("600,00")
  const [startsAt, setStartsAt] = useState(() => (realMode ? new Date().toISOString().slice(0, 10) : "2026-12-15"))
  const [endsAt, setEndsAt] = useState(() => (realMode ? new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) : "2026-12-24"))
  const [newOnly, setNewOnly] = useState(false)
  const [combos, setCombos] = useState<Set<BenefitKind>>(new Set(["CASHBACK"]))
  const [publishNow, setPublishNow] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const rateBp = parsePercentToBp(rate)
  const budgetC = parseBrlToCentavos(budget)
  const discountC = parseBrlToCentavos(discountReais) ?? 1000
  const minPurchaseC = parseBrlToCentavos(minPurchaseReais) ?? 5000
  const rateErr = kind === "CASHBACK_ESPECIAL"
    ? rateBp === null ? "Informe um percentual válido." : rateBp > caps.maxCampaignRateBp ? `Máximo permitido: ${pctFromBp(caps.maxCampaignRateBp)}.` : null
    : null
  const budgetErr = budgetC === null ? "Informe um valor em reais." : null

  const params: CampaignDef["params"] =
    kind === "CUPOM"
      ? {
          kind: "CUPOM",
          code: couponCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || "CLUBE10",
          discountCentavos: discountC,
          minPurchaseCentavos: minPurchaseC,
          categoryCodes: ["capinhas_peliculas"],
          maxUses: 200,
          perMember: { uses: 1, periodMonths: 1 },
        }
      : kind === "TROCA_CAPINHA"
        ? {
            kind: "TROCA_CAPINHA",
            discountCentavos: discountC,
            minPurchaseCentavos: minPurchaseC,
            categoryCodes: ["capinhas_peliculas"],
            perMember: { uses: 1, periodMonths: 1 },
          }
        : kind === "BOAS_VINDAS_OS"
          ? {
              kind: "BOAS_VINDAS_OS",
              bonusCentavos: discountC,
              minOsCentavos: minPurchaseC,
              firstOsOnly: true,
            }
          : kind === "INDICACAO"
            ? {
                kind: "INDICACAO",
                referrerBonusCentavos: discountC,
                referrerPoints: 50,
                refereeDiscountCentavos: discountC,
                maxPerReferrerPerMonth: 5,
              }
            : { kind: "CASHBACK_ESPECIAL", rateBp: rateBp ?? -1, categoryCodes: ["capinhas_peliculas"] }

  const def = {
    id: "rascunho-local",
    label,
    status: "RASCUNHO" as const,
    startsAt: `${startsAt}T03:00:00.000Z`,
    endsAt: endsAt ? `${endsAt}T03:00:00.000Z` : null,
    budgetCentavos: budgetC ?? -1,
    audience: { tierCodes: [], newMembersOnly: newOnly },
    combinableWith: [...combos],
    customerText: kind === "CASHBACK_ESPECIAL" ? `${rate}% de volta em capinhas e películas.` : `${label}.`,
    params,
  }
  const parsed = campaignDefSchema.safeParse(def)
  const canPublish = parsed.success && !rateErr && !budgetErr

  const submitCampaign = async () => {
    if (!realMode) { setMsg(DEMO_NOTHING_SAVED); return }
    if (!parsed.success || budgetC === null) return
    setBusy(true); setMsg(null)
    try {
      const createRes = await fetch("/api/loyalty/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: label.trim(),
          startsAt: def.startsAt,
          endsAt: def.endsAt,
          budgetCentavos: budgetC,
          body: {
            audience: def.audience,
            combinableWith: def.combinableWith,
            customerText: def.customerText,
            params: def.params,
          },
        }),
      })
      const createJson = (await createRes.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { id?: string } } | null
      if (!createRes.ok || !createJson?.ok || !createJson.data?.id) {
        setMsg(createJson?.error ?? "Não foi possível criar a campanha.")
        return
      }
      if (publishNow) {
        const actRes = await fetch(`/api/loyalty/campaigns/${encodeURIComponent(createJson.data.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "ATIVA", reason: "Publicação imediata no assistente do HUB" }),
        })
        const actJson = (await actRes.json().catch(() => null)) as { ok?: boolean; error?: string } | null
        if (!actRes.ok || !actJson?.ok) {
          setMsg(`Campanha criada em rascunho, mas falhou ativação: ${actJson?.error ?? "erro"}`)
          router.refresh()
          return
        }
      }
      setMsg(publishNow ? "Campanha criada e publicada com sucesso." : "Campanha salva em rascunho.")
      router.refresh()
    } catch {
      setMsg("Erro de conexão ao salvar campanha.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section id="nova-campanha" aria-label="Assistente de nova campanha" className={cn(card, "flex scroll-mt-24 flex-col gap-4 p-4")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Nova campanha</h2>
        <span className="text-xs text-muted-foreground">{realMode ? "Grava no servidor ao publicar" : "Rascunho local desta tela · não é salvo"}</span>
      </div>
      <ol aria-label="Etapas" className="flex min-w-0 flex-wrap gap-1.5">
        {STEPS.map((s, i) => (
          <li key={s}>
            <Button type="button" size="sm" variant={i === step ? "secondary" : "ghost"} aria-current={i === step ? "step" : undefined} className={cn("h-8", i === step && "border border-primary/50")} onClick={() => setStep(i)}>
              {i + 1} · {s}{i < step ? " ✓" : ""}
            </Button>
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {(["CASHBACK_ESPECIAL", "CUPOM", "TROCA_CAPINHA", "BOAS_VINDAS_OS", "INDICACAO"] as CampaignKind[]).map((k) => (
            <Button key={k} type="button" variant={kind === k ? "secondary" : "outline"} className={cn("justify-start", kind === k && "border-primary/50")} onClick={() => setKind(k)}>
              {k === "CASHBACK_ESPECIAL" ? "Cashback especial" : k === "CUPOM" ? "Cupom promocional" : k === "TROCA_CAPINHA" ? "Troca de capinha" : k === "BOAS_VINDAS_OS" ? "Bônus pós-OS" : "Indicação"}
            </Button>
          ))}
        </div>
      ) : null}
      {step === 1 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label htmlFor="cw-label">Nome da campanha</Label><Input id="cw-label" value={label} onChange={(e) => setLabel(e.target.value)} /></div>
          {kind === "CASHBACK_ESPECIAL" ? (
            <div className="grid gap-1.5">
              <Label htmlFor="cw-rate">Taxa da campanha (%)</Label>
              <Input id="cw-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} aria-invalid={!!rateErr} aria-describedby="cw-rate-h" className="text-right tabular-nums" />
              <span id="cw-rate-h" className={cn("text-xs", rateErr ? "text-destructive" : "text-muted-foreground")}>{rateErr ?? "Substitui a taxa do nível quando maior. Nunca soma."}</span>
            </div>
          ) : (
            <>
              {kind === "CUPOM" ? <div className="grid gap-1.5"><Label htmlFor="cw-code">Código do cupom</Label><Input id="cw-code" value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} maxLength={16} /></div> : null}
              <div className="grid gap-1.5"><Label htmlFor="cw-disc">Desconto / Bônus (R$)</Label><Input id="cw-disc" inputMode="decimal" value={discountReais} onChange={(e) => setDiscountReais(e.target.value)} className="text-right tabular-nums" /></div>
              <div className="grid gap-1.5"><Label htmlFor="cw-min">Compra mínima (R$)</Label><Input id="cw-min" inputMode="decimal" value={minPurchaseReais} onChange={(e) => setMinPurchaseReais(e.target.value)} className="text-right tabular-nums" /></div>
            </>
          )}
        </div>
      ) : null}
      {step === 2 ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 text-sm">
          <Checkbox checked={newOnly} onCheckedChange={(v) => setNewOnly(v === true)} />
          Só novos membros (sem isso, vale para todos os níveis)
        </label>
      ) : null}
      {step === 3 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label htmlFor="cw-start">Início</Label><Input id="cw-start" type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></div>
          <div className="grid gap-1.5"><Label htmlFor="cw-end">Fim</Label><Input id="cw-end" type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></div>
        </div>
      ) : null}
      {step === 4 ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {kind === "CASHBACK_ESPECIAL" ? (
              <div className="grid gap-1.5">
                <Label htmlFor="cw-rate2">Taxa da campanha (%)</Label>
                <Input id="cw-rate2" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} aria-invalid={!!rateErr} className="text-right tabular-nums" />
                <span className={cn("text-xs", rateErr ? "text-destructive" : "text-muted-foreground")}>{rateErr ?? "Substitui a taxa do nível quando maior. Nunca soma."}</span>
              </div>
            ) : (
              <div className="grid gap-1.5">
                <Label htmlFor="cw-disc2">Desconto / Bônus (R$)</Label>
                <Input id="cw-disc2" inputMode="decimal" value={discountReais} onChange={(e) => setDiscountReais(e.target.value)} className="text-right tabular-nums" />
              </div>
            )}
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Teto de resgate desta campanha</span>
              <p className="flex h-8 items-center rounded-md border border-border bg-secondary px-2.5 text-sm tabular-nums">{pctFromBp(caps.campaignRedeemPctBp)} da compra elegível</p>
              <span className="text-xs text-muted-foreground">Normal: {pctFromBp(caps.redeemPctBp)}. Teto combinado da venda: {pctFromBp(caps.combinedRedeemCapBp)}.</span>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cw-budget">Orçamento da campanha (R$)</Label>
              <Input id="cw-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={!!budgetErr} className="text-right tabular-nums" />
              <span className={cn("text-xs", budgetErr ? "text-destructive" : "text-muted-foreground")}>{budgetErr ?? "Ao esgotar, a campanha pausa sozinha."}</span>
            </div>
          </div>
          <fieldset className="min-w-0 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-semibold">Combinações permitidas na mesma venda</legend>
            <div className="grid gap-1 sm:grid-cols-2">
              {COMBINABLE.map((k) => (
                <label key={k} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-accent">
                  <Checkbox checked={combos.has(k)} onCheckedChange={(v) => setCombos((p) => { const n = new Set(p); if (v === true) n.add(k); else n.delete(k); return n })} />
                  {BENEFIT_LABEL[k]}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">O que não estiver marcado fica bloqueado. Combinações marcadas ainda passam pelo Margin Guard por item.</p>
          </fieldset>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">Margin Guard · simulação por categoria</h3>
            <Table className="mt-1.5">
              <TableHeader><TableRow><TableHead scope="col">Categoria</TableHead><TableHead scope="col" className="text-right">Preço médio</TableHead><TableHead scope="col" className="text-right">Custo médio</TableHead><TableHead scope="col" className="text-right">Margem após benefício</TableHead><TableHead scope="col">Resultado</TableHead></TableRow></TableHeader>
              <TableBody>
                {margin.map((r) => (
                  <TableRow key={r.categoryLabel}>
                    <TableHead scope="row" className="font-semibold text-foreground">{r.categoryLabel}</TableHead>
                    <TableCell className="text-right tabular-nums">{r.avgPriceCentavos === null ? "—" : brl(r.avgPriceCentavos)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.avgCostCentavos === null ? "—" : brl(r.avgCostCentavos)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.marginAfterBp === null ? "—" : pctFromBp(r.marginAfterBp)}</TableCell>
                    <TableCell className="whitespace-normal">{r.ok === null ? <span className="text-muted-foreground">{r.note}</span> : <StatusPill tone={r.ok ? "success" : "warning"}>{r.note}</StatusPill>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-1 text-xs text-muted-foreground">Margem mínima configurada: {pctFromBp(minMarginBp)}. Estimativa do servidor sobre preços e custos médios.</p>
          </div>
        </>
      ) : null}
      {step === 5 ? (
        <div className="flex flex-col gap-2 text-sm">
          <p><strong>{label}</strong> ({kind}) · {startsAt.split("-").reverse().join("/")} a {endsAt ? endsAt.split("-").reverse().join("/") : "contínua"} · orçamento {budgetC !== null ? brl(budgetC) : "—"}</p>
          <p className="text-muted-foreground">Combina com: {combos.size ? [...combos].map((k) => BENEFIT_LABEL[k]).join(", ") : "nada (bloqueado)"}</p>
          {realMode ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox checked={publishNow} onCheckedChange={(v) => setPublishNow(v === true)} />
              Ativar campanha imediatamente após criar
            </label>
          ) : null}
          {!parsed.success ? (
            <ul className="list-inside list-disc text-destructive">
              {parsed.error.issues.map((i, k) => <li key={k}>{i.path.join(".")}: {i.message}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        <span role="status" aria-live="polite" className={msg ? "mr-auto max-w-sm text-xs text-foreground" : "sr-only"}>{msg ?? ""}</span>
        <Button type="button" variant="outline" size="lg" disabled={step === 0 || busy} onClick={() => setStep((s) => Math.max(0, s - 1))}>Voltar</Button>
        {step < STEPS.length - 1 ? (
          <Button type="button" size="lg" onClick={() => setStep((s) => s + 1)}>{step === 4 ? "Revisar e publicar" : "Próximo"}</Button>
        ) : (
          <Button type="button" size="lg" disabled={!canPublish || busy} onClick={() => void submitCampaign()}>
            {busy ? "Salvando…" : publishNow ? "Publicar campanha" : "Salvar rascunho"}
          </Button>
        )}
      </div>
    </section>
  )
}
