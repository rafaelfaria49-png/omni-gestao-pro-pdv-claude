"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, AlertTriangle, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  computeQuote,
  isLoyaltyError,
  LOYALTY_ERROR_MESSAGES_PT,
  rulesDiff,
  type LoyaltyRulesV1,
  type LoyaltyRulesVersion,
  type QuoteResult,
  type RulesChange,
  type RulesVersionListItemDTO,
} from "@/lib/loyalty/contracts"
import { demoCarlosQuoteInput, DEMO_CART_LINES } from "@/lib/loyalty/fixtures/demo"
import { cn } from "@/lib/utils"
import type { FinancialSimulationView } from "../data/demo-extra"
import { useLoyaltyPerms } from "../hub/HubChrome"
import { DEMO_NOTHING_SAVED } from "../shared/DemoBanner"
import { brl, dateBR, parseBrlToCentavos, pctFromBp } from "../shared/format"
import { useConfigDraft } from "./ConfigDraft"
import { Section } from "./Fields"

type VersionRow = RulesVersionListItemDTO & { summary: string; effectiveTo: string | null }

const REASON: Record<string, string> = {
  SEM_CATEGORIA: "sem categoria do Clube",
  SEM_CUSTO: "sem custo cadastrado",
  PRODUTO: "regra do produto",
  CATEGORIA: "categoria sem cashback",
  LIQUIDACAO: "liquidação",
  MARGEM: "margem",
}

const LINE_LABEL: Record<string, string> = { "demo-hidrogel": "Película hidrogel", "demo-cabo-usbc": "Cabo USB-C", "demo-caixa-som": "Caixa de som (liquidação)" }

/** Caminho do diff → texto legível, só com rótulos do próprio rascunho. */
export function describeChange(c: RulesChange, r: LoyaltyRulesV1): { label: string; from: string; to: string } {
  const parts = c.path.split(".")
  const tierLabel = (code: string) => r.tiers.find((t) => t.code === code)?.label ?? code
  const catLabel = (code: string) => r.categories.find((x) => x.code === code)?.label ?? code
  const fmt = (v: unknown, kind: "bp" | "brl" | "raw") => {
    if (v === undefined) return "—"
    if (typeof v === "number") return kind === "bp" ? pctFromBp(v) : kind === "brl" ? brl(v) : String(v)
    if (typeof v === "boolean") return v ? "Sim" : "Não"
    return typeof v === "string" ? v : JSON.stringify(v)
  }
  if (parts[0] === "categories" && parts[2] === "ratesBp") return { label: `${catLabel(parts[1])} · ${tierLabel(parts[3])}`, from: fmt(c.from, "bp"), to: fmt(c.to, "bp") }
  if (parts[0] === "categories") return { label: `${catLabel(parts[1])} · ${parts[2] === "pointsPerRealMilli" ? "pontos por R$ (milésimos)" : parts[2]}`, from: fmt(c.from, "raw"), to: fmt(c.to, "raw") }
  if (parts[0] === "tiers") return { label: `Nível ${tierLabel(parts[1])} · ${parts[2] === "minPoints" ? "meta de pontos" : parts[2] === "minPurchaseDays" ? "dias de compra" : parts[2] ?? "nível"}`, from: fmt(c.from, "raw"), to: fmt(c.to, "raw") }
  if (parts[0] === "budget" && parts[1] === "monthlyCentavos") return { label: "Orçamento promocional mensal", from: fmt(c.from, "brl"), to: fmt(c.to, "brl") }
  const isBp = /Bp$/.test(parts[parts.length - 1] ?? "") || parts.includes("ratesBp")
  const isBrl = /Centavos$/.test(parts[parts.length - 1] ?? "")
  return { label: c.path, from: fmt(c.from, isBp ? "bp" : isBrl ? "brl" : "raw"), to: fmt(c.to, isBp ? "bp" : isBrl ? "brl" : "raw") }
}

function tomorrowIsoDate(): string {
  const dt = new Date(Date.now() + 86_400_000)
  return dt.toISOString().slice(0, 10)
}

/** Calcula o timestamp UTC correspondente à próxima 00:00 no fuso configurado da loja. */
function nextMidnightIsoInTimeZone(timeZone: string): string {
  const now = new Date()
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now)
    const y = Number(parts.find((p) => p.type === "year")?.value ?? now.getUTCFullYear())
    const m = Number(parts.find((p) => p.type === "month")?.value ?? now.getUTCMonth() + 1)
    const d = Number(parts.find((p) => p.type === "day")?.value ?? now.getUTCDate())
    // Próximo dia civil em `timeZone`, às 00:00 locais: encontra o offset do fuso nesse instante.
    const approxUtc = Date.UTC(y, m - 1, d + 1, 3, 0, 0)
    const localAtApprox = new Date(approxUtc)
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(localAtApprox)
    const lh = Number(fmt.find((p) => p.type === "hour")?.value ?? 0)
    const lm = Number(fmt.find((p) => p.type === "minute")?.value ?? 0)
    const targetMs = approxUtc - (lh * 60 + lm) * 60_000
    if (targetMs > now.getTime() + 60_000) return new Date(targetMs).toISOString()
    return new Date(targetMs + 86_400_000).toISOString()
  } catch {
    return new Date(now.getTime() + 86_400_000).toISOString()
  }
}

function runQuote(rules: LoyaltyRulesV1 | null, versionId: string, redeem: number): { ok: true; q: QuoteResult } | { ok: false; message: string } {
  if (!rules) return { ok: false, message: LOYALTY_ERROR_MESSAGES_PT.RULES_INVALID }
  try {
    const base = demoCarlosQuoteInput({ rules, rulesVersionId: versionId, redeemRequestCentavos: redeem })
    const tierCodes = new Set(rules.tiers.map((t) => t.code))
    const catCodes = new Set(rules.categories.map((c) => c.code))
    const fallbackTier = rules.tiers[Math.min(1, rules.tiers.length - 1)]?.code ?? base.member?.tierCode ?? "T0"
    const fallbackCat =
      rules.categories.find((c) => Object.values(c.ratesBp).some((r) => r > 0))?.code ??
      rules.categories[0]?.code ??
      null
    const adapted = {
      ...base,
      member: base.member
        ? {
            ...base.member,
            tierCode: tierCodes.has(base.member.tierCode) ? base.member.tierCode : fallbackTier,
          }
        : null,
      lines: base.lines.map((l) => ({
        ...l,
        categoryCode: l.categoryCode && catCodes.has(l.categoryCode) ? l.categoryCode : fallbackCat,
      })),
    }
    return { ok: true, q: computeQuote(adapted) }
  } catch (e) {
    return { ok: false, message: isLoyaltyError(e) ? LOYALTY_ERROR_MESSAGES_PT[e.code] : "Não foi possível simular." }
  }
}

export function VersionsPanel({
  versionList,
  versions,
  financial,
  realMode = false,
}: {
  versionList: VersionRow[]
  versions: LoyaltyRulesVersion[]
  financial: FinancialSimulationView
  realMode?: boolean
}) {
  const router = useRouter()
  const { current, draft, draftNumber, draftVersionId, parsedDraft, changes, issues, replaceDraft } = useConfigDraft()
  const perms = useLoyaltyPerms()
  const [which, setWhich] = useState<"vigente" | "rascunho">("vigente")
  const [redeemRaw, setRedeemRaw] = useState("20,00")
  const [when, setWhen] = useState<"meia-noite" | "data">("meia-noite")
  const [date, setDate] = useState(tomorrowIsoDate)
  const [msg, setMsg] = useState<string | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [diffOf, setDiffOf] = useState<string | null>(null)

  const existingDraftId = draftVersionId ?? versions.find((v) => v.status === "RASCUNHO")?.id

  const handleServerSimulate = async () => {
    if (!realMode || !parsedDraft) return
    setPublishing(true)
    setMsg(null)
    try {
      const saveRes = await fetch("/api/loyalty/config/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: existingDraftId, rules: parsedDraft }),
      })
      const saveJson = (await saveRes.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { versionId?: string } } | null
      if (!saveRes.ok || !saveJson?.ok || !saveJson.data?.versionId) {
        setMsg(saveJson?.error ?? "Não foi possível salvar o rascunho para simular.")
        return
      }
      const simRes = await fetch("/api/loyalty/config/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: saveJson.data.versionId }),
      })
      const simJson = (await simRes.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!simRes.ok || !simJson?.ok) {
        setMsg(simJson?.error ?? "Falha na simulação no servidor.")
        return
      }
      setMsg("Rascunho salvo e simulado no servidor com sucesso.")
      router.refresh()
    } finally {
      setPublishing(false)
    }
  }

  const handleCancelScheduled = async (versionId: string) => {
    if (!realMode) return
    setPublishing(true)
    setMsg(null)
    try {
      const res = await fetch("/api/loyalty/config/publish", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId, reason: "Cancelamento de publicação agendada no HUB" }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) {
        setMsg(json?.error ?? "Não foi possível cancelar o agendamento.")
        return
      }
      setMsg("Publicação agendada cancelada.")
      router.refresh()
    } finally {
      setPublishing(false)
    }
  }

  const handlePublish = async () => {
    if (!realMode) {
      setMsg(DEMO_NOTHING_SAVED)
      return
    }
    if (!parsedDraft) {
      setMsg(LOYALTY_ERROR_MESSAGES_PT.RULES_INVALID)
      return
    }
    setPublishing(true)
    setMsg(null)
    try {
      const saveRes = await fetch("/api/loyalty/config/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: existingDraftId, rules: parsedDraft }),
      })
      const saveJson = (await saveRes.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { versionId?: string } } | null
      if (!saveRes.ok || !saveJson?.ok || !saveJson.data?.versionId) {
        setMsg(saveJson?.error ?? "Não foi possível salvar o rascunho.")
        return
      }
      const versionId = saveJson.data.versionId
      const simRes = await fetch("/api/loyalty/config/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId }),
      })
      const simJson = (await simRes.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!simRes.ok || !simJson?.ok) {
        setMsg(simJson?.error ?? "Falha na simulação obrigatória.")
        return
      }
      const effectiveFrom =
        when === "data" && date
          ? new Date(`${date}T03:00:00.000Z`).toISOString()
          : nextMidnightIsoInTimeZone(parsedDraft.timezone)
      const pubRes = await fetch("/api/loyalty/config/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId, effectiveFrom }),
      })
      const pubJson = (await pubRes.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { number?: number } } | null
      if (!pubRes.ok || !pubJson?.ok) {
        setMsg(pubJson?.error ?? "Não foi possível agendar a publicação.")
        return
      }
      setMsg(`Versão v${pubJson.data?.number ?? draftNumber} simulada e publicada/agendada com sucesso.`)
      router.refresh()
    } catch {
      setMsg("Erro de conexão ao publicar regras.")
    } finally {
      setPublishing(false)
    }
  }

  const redeem = parseBrlToCentavos(redeemRaw)
  const sim = useMemo(() => runQuote(which === "vigente" ? current.rules : parsedDraft, which === "vigente" ? current.id : "rascunho-local", redeem ?? 0), [which, current, parsedDraft, redeem])
  const other = useMemo(() => runQuote(which === "vigente" ? parsedDraft : current.rules, which === "vigente" ? "rascunho-local" : current.id, redeem ?? 0), [which, current, parsedDraft, redeem])

  const maxRate = Math.max(0, ...draft.categories.flatMap((c) => Object.values(c.ratesBp)))
  const checks: { ok: boolean | "warn"; text: string }[] = [
    { ok: issues.length === 0, text: issues.length === 0 ? "Regras válidas pelo contrato" : `${issues.length} erro(s) de validação: ${issues[0]?.message}` },
    { ok: maxRate <= draft.caps.maxCampaignRateBp, text: `Nenhuma taxa acima de ${pctFromBp(draft.caps.maxCampaignRateBp)} (maior: ${pctFromBp(maxRate)})` },
    { ok: draft.caps.combinedRedeemCapBp >= draft.caps.redeemPctBp, text: `Teto combinado de uso: ${pctFromBp(draft.caps.combinedRedeemCapBp)} (não soma limites)` },
    { ok: true, text: "Lotes já emitidos não mudam" },
    { ok: changes.length > 0 ? true : "warn", text: changes.length ? `${changes.length} alteração(ões) em relação à v${current.number}` : "Sem alterações em relação à versão vigente" },
  ]
  const canPublish = perms.publishRules && issues.length === 0 && changes.length > 0
  const diffVersion = diffOf ? versions.find((v) => v.id === diffOf) ?? null : null
  const diffRows = diffVersion ? rulesDiff(diffVersion.rules, current.rules) : []

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Section id="simulador" title="Simulador" description="Venda de exemplo do Carlos (Gold VIP): película hidrogel + cabo USB-C + caixa de som em liquidação, com cashback usado. Roda o motor do Clube no navegador; não grava nada.">
        <div className="flex min-w-0 flex-wrap items-end gap-4">
          <RadioGroup value={which} onValueChange={(v) => setWhich(v as "vigente" | "rascunho")} aria-label="Regras simuladas" className="flex flex-wrap gap-2">
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm"><RadioGroupItem value="vigente" />v{current.number} vigente</label>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm"><RadioGroupItem value="rascunho" />Rascunho v{draftNumber}</label>
          </RadioGroup>
          <div className="grid gap-1.5">
            <Label htmlFor="sim-redeem">Cashback que o cliente quer usar (R$)</Label>
            <Input id="sim-redeem" inputMode="decimal" className="h-8 w-36 text-right tabular-nums" value={redeemRaw} onChange={(e) => setRedeemRaw(e.target.value)} aria-invalid={redeem === null || undefined} />
          </div>
        </div>
        {sim.ok ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Máximo de cashback nesta compra" value={brl(sim.q.redeem.maxCentavos)} hint={`base resgatável ${brl(sim.q.redeem.baseCentavos)}`} />
              <Metric label="Cashback aplicado" value={brl(sim.q.redeem.appliedCentavos)} hint={sim.q.redeem.appliedCentavos < (redeem ?? 0) ? "limitado ao máximo" : "desconto tipado na venda"} />
              <Metric label="Caixa recebe" value={brl(sim.q.totalToPayCentavos)} hint={`total antes ${brl(sim.q.totalBeforeCentavos)}`} />
              <Metric label="Cashback previsto" value={brl(sim.q.expectedCashbackCentavos)} hint={other.ok ? `${which === "vigente" ? "rascunho" : `v${current.number}`}: ${brl(other.q.expectedCashbackCentavos)}` : "outra versão com erro"} />
            </div>
            <Table className="mt-3">
              <TableHeader><TableRow><TableHead scope="col">Item</TableHead><TableHead scope="col" className="text-right">Pago</TableHead><TableHead scope="col" className="text-right">Cashback usado</TableHead><TableHead scope="col" className="text-right">Taxa</TableHead><TableHead scope="col" className="text-right">Previsto</TableHead><TableHead scope="col" className="text-right">Pontos</TableHead></TableRow></TableHeader>
              <TableBody>
                {sim.q.lines.map((l) => {
                  const src = DEMO_CART_LINES.find((x) => x.lineIndex === l.lineIndex)
                  return (
                    <TableRow key={l.lineIndex}>
                      <TableHead scope="row" className="h-auto whitespace-normal py-2 font-medium text-foreground">
                        {LINE_LABEL[src?.produtoId ?? ""] ?? `Item ${l.lineIndex + 1}`}
                        {l.ineligibleReason ? <span className="block text-xs font-normal text-muted-foreground">sem cashback · {REASON[l.ineligibleReason]}</span> : null}
                        {l.marginCapped ? (
                          <span className="mt-0.5 inline-block rounded border border-warning/50 bg-warning/15 px-1.5 py-0.5 text-xs font-medium text-foreground">
                            taxa limitada pelo Margin Guard
                          </span>
                        ) : null}
                      </TableHead>
                      <TableCell className="text-right tabular-nums">{brl(l.paidCentavos)}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.redeemCentavos ? brl(l.redeemCentavos) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.rateBp ? pctFromBp(l.rateBp) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{brl(l.cashbackCentavos)}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.points}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <p className="mt-2 text-xs text-muted-foreground">
              Pontos: {sim.q.expectedPoints}{sim.q.expectedPoints < sim.q.expectedPointsBeforeCap ? ` (de ${sim.q.expectedPointsBeforeCap}, teto diário)` : ""}.
              {sim.q.expectedRelease ? ` Libera em ${dateBR(sim.q.expectedRelease.releaseAt)} · válido até ${dateBR(sim.q.expectedRelease.expiresAt)}.` : ""} O cashback a ganhar é sempre “previsto”: o servidor recalcula no fechamento.
            </p>
          </>
        ) : (
          <p role="alert" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">{sim.message}</p>
        )}
      </Section>

      <Section title="Simulação financeira" description={`Estimativa do servidor: aplica as regras do rascunho às ${financial.baseLabel}. Não considera mudança de comportamento dos clientes.`}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric label="Custo mensal estimado" value={brl(financial.monthlyCost.draftCentavos)} hint={`v${current.number}: ${brl(financial.monthlyCost.currentCentavos)}`} />
          <Metric label="Custo ÷ receita de membros" value={pctFromBp(financial.costRevenueBp.draft)} hint={`v${current.number}: ${pctFromBp(financial.costRevenueBp.current)} · teto ${pctFromBp(financial.costRevenueBp.ceiling)}`} />
          <Metric label="Itens limitados pelo Margin Guard" value={`${financial.marginCappedSkus} SKUs`} hint="na base simulada" />
          <Metric label="Saldo novo em aberto" value={`+${brl(financial.newOutstandingCentavos)}`} hint="ao fim de 90 dias" />
        </div>
        <Table className="mt-3">
          <TableHeader><TableRow><TableHead scope="col">Nível</TableHead><TableHead scope="col" className="text-right">Membros v{current.number}</TableHead><TableHead scope="col" className="text-right">Membros v{draftNumber}</TableHead><TableHead scope="col" className="text-right">Cashback/mês v{current.number}</TableHead><TableHead scope="col" className="text-right">Cashback/mês v{draftNumber}</TableHead></TableRow></TableHeader>
          <TableBody>
            {financial.byTier.map((t) => (
              <TableRow key={t.tierCode}>
                <TableHead scope="row" className="font-medium text-foreground">{t.tierLabel}</TableHead>
                <TableCell className="text-right tabular-nums">{t.membersCurrent}</TableCell>
                <TableCell className="text-right tabular-nums">{t.membersDraft}</TableCell>
                <TableCell className="text-right tabular-nums">{brl(t.cashbackCurrentCentavos)}</TableCell>
                <TableCell className={cn("text-right tabular-nums", t.cashbackDraftCentavos !== t.cashbackCurrentCentavos && "font-semibold")}>{brl(t.cashbackDraftCentavos)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {realMode
              ? "Estes números vêm da simulação real no servidor sobre o rascunho salvo."
              : "Estes números vêm de uma simulação no servidor sobre o rascunho publicado na API; nesta demonstração são fixos e não acompanham as suas edições."}
          </p>
          {realMode && perms.editRules ? (
            <Button type="button" variant="outline" size="sm" disabled={publishing || !parsedDraft} onClick={() => void handleServerSimulate()}>
              {publishing ? "Simulando…" : "Atualizar simulação no servidor"}
            </Button>
          ) : null}
        </div>
      </Section>

      <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
        <Section title={`O que muda da v${current.number} para a v${draftNumber}`}>
          {changes.length ? (
            <Table>
              <TableHeader><TableRow><TableHead scope="col">Parâmetro</TableHead><TableHead scope="col" className="text-right">v{current.number} vigente</TableHead><TableHead scope="col" className="text-right">v{draftNumber} rascunho</TableHead></TableRow></TableHeader>
              <TableBody>
                {changes.map((c) => {
                  const d = describeChange(c, draft)
                  return (
                    <TableRow key={c.path}>
                      <TableHead scope="row" className="h-auto whitespace-normal py-2 font-medium text-foreground">{d.label}</TableHead>
                      <TableCell className="text-right tabular-nums">{d.from}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{d.to}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          ) : <p className="text-sm text-muted-foreground">O rascunho é igual à versão vigente.</p>}
        </Section>

        <Section title="Validação">
          <ul className="flex flex-col gap-2 text-sm">
            {checks.map((c, i) => {
              const Icon = c.ok === true ? CheckCircle2 : c.ok === "warn" ? AlertTriangle : XCircle
              return (
                <li key={i} className="flex min-w-0 items-start gap-2">
                  <Icon className={cn("mt-0.5 size-4 shrink-0", c.ok === true ? "text-success" : c.ok === "warn" ? "text-warning" : "text-destructive")} aria-hidden="true" />
                  <span className="min-w-0"><span className="sr-only">{c.ok === true ? "OK: " : c.ok === "warn" ? "Aviso: " : "Erro: "}</span>{c.text}</span>
                </li>
              )
            })}
          </ul>
          {issues.length > 1 ? <ul className="mt-2 list-inside list-disc text-xs text-destructive">{issues.slice(1).map((i, k) => <li key={k}>{i.path}: {i.message}</li>)}</ul> : null}
        </Section>
      </div>

      <Section title="Publicação agendada" description={`Vendas e OS anteriores ao horário escolhido seguem a v${current.number}, mesmo que a pontuação seja processada depois. Clientes veem o novo regulamento no portal.`}>
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            <RadioGroup value={when} onValueChange={(v) => setWhen(v as "meia-noite" | "data")} aria-label="Quando passa a valer" className="gap-1">
              <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm"><RadioGroupItem value="meia-noite" />Na próxima meia-noite</label>
              <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm"><RadioGroupItem value="data" />Em data marcada</label>
            </RadioGroup>
            {when === "data" ? (
              <div className="grid max-w-xs gap-1.5">
                <Label htmlFor="pub-date">Data (00:00 · {draft.timezone})</Label>
                <Input id="pub-date" type="date" className="h-8" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border p-3">
            <p className="text-sm text-muted-foreground">Publicar exige permissão de Fidelização + Financeiro e simulação prévia no servidor. Depois de publicada, a v{draftNumber} não pode ser editada; mudanças viram v{draftNumber + 1}.</p>
            <Button type="button" size="lg" disabled={!canPublish || publishing} onClick={() => void handlePublish()}>
              {publishing ? "Publicando…" : `Agendar publicação da v${draftNumber}`}
            </Button>
            {!perms.publishRules ? <p className="text-xs text-muted-foreground">Publicar exige permissão de gerenciar a Fidelização e o Financeiro.</p> : null}
            {issues.length ? <p className="text-xs text-destructive">{LOYALTY_ERROR_MESSAGES_PT.RULES_INVALID}</p> : null}
            <p role="status" aria-live="polite" className={msg ? "text-xs text-muted-foreground" : "sr-only"}>{msg ?? ""}</p>
          </div>
        </div>
      </Section>

      <Section title="Histórico de alterações">
        <Table>
          <TableHeader><TableRow><TableHead scope="col">Versão</TableHead><TableHead scope="col">Vigência</TableHead><TableHead scope="col">Publicada por</TableHead><TableHead scope="col">Resumo</TableHead><TableHead scope="col">Ações</TableHead></TableRow></TableHeader>
          <TableBody>
            {versionList.map((v) => {
              const full = versions.find((x) => x.id === v.id)
              return (
                <TableRow key={v.id}>
                  <TableHead scope="row" className="font-semibold text-foreground">v{v.number}</TableHead>
                  <TableCell>
                    {v.status === "RASCUNHO" ? "rascunho" : v.status === "AGENDADA" ? `agendada · ${v.effectiveFrom ? dateBR(v.effectiveFrom) : "—"}` : `${v.effectiveFrom ? dateBR(v.effectiveFrom) : "—"} → ${v.status === "VIGENTE" ? "vigente" : v.effectiveTo ? dateBR(v.effectiveTo) : "—"}`}
                  </TableCell>
                  <TableCell>{v.publishedByName ? `${v.publishedByName}${v.publishedAt ? ` em ${dateBR(v.publishedAt)}` : ""}` : "—"}</TableCell>
                  <TableCell className="whitespace-normal">{v.summary}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {full && v.status !== "VIGENTE" && v.status !== "RASCUNHO" ? <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => setDiffOf(v.id)}>Diferenças</Button> : null}
                      {full && v.status !== "RASCUNHO" && perms.editRules ? <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => replaceDraft(full.rules)}>Duplicar como rascunho</Button> : null}
                      {realMode && v.status === "AGENDADA" && perms.publishRules ? <Button type="button" variant="ghost" size="sm" className="h-8 text-destructive" disabled={publishing} onClick={() => void handleCancelScheduled(v.id)}>Cancelar agendamento</Button> : null}
                      {!full ? <span className="text-xs text-muted-foreground">detalhes com a API</span> : null}
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {diffVersion ? (
          <div className="mt-3 rounded-lg border border-border p-3 text-sm">
            <p className="font-semibold">Diferenças da v{diffVersion.number} para a v{current.number}</p>
            {diffRows.length ? <ul className="mt-1 list-inside list-disc">{diffRows.map((c) => { const d = describeChange(c, current.rules); return <li key={c.path}>{d.label}: {d.from} → {d.to}</li> })}</ul> : <p className="text-muted-foreground">Sem diferenças.</p>}
          </div>
        ) : null}
      </Section>
    </div>
  )
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-xl font-bold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}
