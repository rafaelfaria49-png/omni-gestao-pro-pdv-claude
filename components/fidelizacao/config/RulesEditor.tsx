"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowRight, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { LoyaltyRulesV1, TierDef } from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import { useLoyaltyPerms } from "../hub/HubChrome"
import { pctFromBp } from "../shared/format"
import { tierIcon } from "../shared/TierBadge"
import { SectionIndex } from "./ConfigChrome"
import { useConfigDraft } from "./ConfigDraft"
import { ChangedTag, FixedField, NumberField, Section } from "./Fields"

const SECTIONS = [
  { id: "matriz", label: "Cashback por categoria" },
  { id: "niveis", label: "Níveis e metas" },
  { id: "pontos", label: "Pontuação" },
  { id: "uso", label: "Uso, validade e carência" },
  { id: "margem", label: "Margin Guard", advanced: true },
]

/* ---------- rolagem horizontal perceptível (matriz larga em telas menores) ---------- */

/** Observa o contêiner da tabela: transborda? já chegou ao fim? Também o torna rolável pelo teclado. */
function useHorizontalOverflow(label: string) {
  const ref = useRef<HTMLDivElement>(null)
  const [state, setState] = useState({ overflow: false, atEnd: true })
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[data-slot="table-container"]')
    if (!el) return
    el.tabIndex = 0
    el.setAttribute("role", "region")
    el.setAttribute("aria-label", label)
    const update = () =>
      setState({ overflow: el.scrollWidth > el.clientWidth + 1, atEnd: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 })
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    el.addEventListener("scroll", update, { passive: true })
    return () => {
      obs.disconnect()
      el.removeEventListener("scroll", update)
    }
  }, [label])
  return { ref, ...state }
}

/* ---------- atualizações imutáveis do rascunho (só estrutura; validação é do zod do contrato) ---------- */

const mapCat = (d: LoyaltyRulesV1, code: string, fn: (c: LoyaltyRulesV1["categories"][number]) => LoyaltyRulesV1["categories"][number]) => ({
  ...d,
  categories: d.categories.map((c) => (c.code === code ? fn(c) : c)),
})

function addTier(d: LoyaltyRulesV1): LoyaltyRulesV1 {
  const last = d.tiers[d.tiers.length - 1]
  let n = d.tiers.length
  while (d.tiers.some((t) => t.code === `T${n}`)) n++
  const code = `T${n}`
  const tier: TierDef = { code, label: `Nível ${d.tiers.length + 1}`, minPoints: last.minPoints + 200, minPurchaseDays: last.minPurchaseDays }
  return {
    ...d,
    tiers: [...d.tiers, tier],
    categories: d.categories.map((c) => ({ ...c, ratesBp: { ...c.ratesBp, [code]: c.ratesBp[last.code] ?? 0 } })),
    perks: d.perks.map((p) => ({ ...p, byTier: { ...p.byTier, [code]: p.byTier[last.code] ?? { enabled: false } } })),
  }
}

function removeTier(d: LoyaltyRulesV1, code: string): LoyaltyRulesV1 {
  const drop = <T,>(r: Record<string, T> | undefined) => (r ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== code)) : r)
  return {
    ...d,
    tiers: d.tiers.filter((t) => t.code !== code),
    categories: d.categories.map((c) => ({ ...c, ratesBp: drop(c.ratesBp)! })),
    perks: d.perks.map((p) => ({ ...p, byTier: drop(p.byTier)! })),
    productOverrides: d.productOverrides.map((o) => ({ ...o, ratesBp: drop(o.ratesBp) })),
  }
}

export function RulesEditor() {
  const { draft: d, update, mode, current, changedAt, issuesAt, campaigns, updateCampaign } = useConfigDraft()
  const perms = useLoyaltyPerms()
  const ro = !perms.editRules
  const full = mode === "COMPLETO"
  const referral = campaigns.find((c) => c.params.kind === "INDICACAO")
  const tierIssues = issuesAt("tiers")
  const matrixScroll = useHorizontalOverflow("Matriz de cashback por categoria e nível")

  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <SectionIndex items={SECTIONS} />
      <div className="flex min-w-0 flex-col gap-4">
        {ro ? <p className="rounded-lg border border-border bg-secondary px-3 py-2 text-sm">Somente leitura: editar regras exige a permissão de gerenciar a Fidelização.</p> : null}

        <Section
          id="matriz"
          title="Cashback por categoria e nível"
          description="Percentual sobre o valor pago no item, depois de descontos e do cashback usado. Celulares, assistência e liquidação ganham benefícios fixos ou campanhas."
          actions={!ro ? <Button type="button" variant="outline" size="lg" onClick={() => update(addTier)}><Plus aria-hidden="true" />Nível</Button> : null}
        >
          <div ref={matrixScroll.ref} className="relative min-w-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="sticky left-0 z-10 bg-card">Categoria do Clube</TableHead>
                {d.tiers.map((t) => <TableHead key={t.code} scope="col" className="text-right">{t.label}</TableHead>)}
                <TableHead scope="col" className="text-right">Pontos por R$</TableHead>
                <TableHead scope="col">Cashback pode ser usado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.categories.map((c) => {
                const merch = c.kind === "MERCADORIA"
                return (
                  <TableRow key={c.code}>
                    <TableHead scope="row" className="sticky left-0 z-10 h-auto whitespace-normal bg-card py-2 font-semibold text-foreground">
                      {c.label}
                      {c.kind === "SERVICO" ? <span className="block text-xs font-normal text-muted-foreground">bônus fixos em Bônus e indicações</span> : null}
                      {issuesAt(`categories.${c.code}`).filter((i) => !i.path.includes("ratesBp.")).map((i, k) => <span key={k} className="block text-xs font-normal text-destructive">{i.message}</span>)}
                    </TableHead>
                    {d.tiers.map((t) => (
                      <TableCell key={t.code} className="py-2.5 text-right">
                        {merch ? (
                          <NumberField
                            compact
                            kind="percentBp"
                            value={c.ratesBp[t.code] ?? 0}
                            path={`categories.${c.code}.ratesBp.${t.code}`}
                            ariaLabel={`${c.label} ${t.label}`}
                            unit="%"
                            max={10_000}
                            disabled={ro}
                            onCommit={(v) => update((x) => mapCat(x, c.code, (cc) => ({ ...cc, ratesBp: { ...cc.ratesBp, [t.code]: v } })))}
                          />
                        ) : <span className="tabular-nums text-muted-foreground">{pctFromBp(c.ratesBp[t.code] ?? 0)}</span>}
                      </TableCell>
                    ))}
                    <TableCell className="text-right">
                      {c.kind === "LIQUIDACAO" ? <span className="text-muted-foreground">0</span> : (
                        <NumberField compact kind="milli" value={c.pointsPerRealMilli} path={`categories.${c.code}.pointsPerRealMilli`} ariaLabel={`${c.label} pontos por real`} disabled={ro}
                          onCommit={(v) => update((x) => mapCat(x, c.code, (cc) => ({ ...cc, pointsPerRealMilli: v })))} />
                      )}
                    </TableCell>
                    <TableCell>
                      {merch ? (
                        <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-sm">
                          <Checkbox checked={c.redeemable} disabled={ro} onCheckedChange={(v) => update((x) => mapCat(x, c.code, (cc) => ({ ...cc, redeemable: v === true })))} aria-label={`${c.label}: cashback pode ser usado`} />
                          {c.redeemable ? "Sim" : "Não"}
                          {changedAt(`categories.${c.code}.redeemable`) ? <ChangedTag /> : null}
                        </label>
                      ) : <span className="text-sm text-muted-foreground">{c.kind === "SERVICO" ? "Não na V1 (ISS a validar)" : "Não"}</span>}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          {matrixScroll.overflow && !matrixScroll.atEnd ? (
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-card to-transparent" />
          ) : null}
          </div>
          {matrixScroll.overflow ? (
            <p className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-foreground">
              Role a tabela para o lado para ver todas as colunas <ArrowRight aria-hidden="true" className="size-3.5" />
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">
            Na venda, o Margin Guard reduz a taxa do item até a margem mínima ({pctFromBp(d.marginGuard.minMarginBp)}). Produtos sem custo nunca geram cashback. Resgate só em mercadoria (V1).
          </p>
        </Section>

        <Section id="niveis" title="Níveis e metas" description="Quantidade livre de níveis. A nova taxa vale a partir da compra seguinte à promoção.">
          <ul className="flex flex-col gap-2">
            {d.tiers.map((t, i) => {
              const Icon = tierIcon(i)
              const labelChange = changedAt(`tiers.${t.code}.label`)
              return (
                <li key={t.code} className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                  <div className="grid min-w-0 gap-1.5">
                    <label htmlFor={`tier-${t.code}`} className="flex items-center gap-1.5 text-sm font-medium"><Icon className="size-4" aria-hidden="true" />Nome do nível <span className="text-xs text-muted-foreground">({t.code})</span>{labelChange ? <ChangedTag /> : null}</label>
                    <Input id={`tier-${t.code}`} value={t.label} disabled={ro} maxLength={40} className="h-8"
                      onChange={(e) => { const label = e.target.value; update((x) => ({ ...x, tiers: x.tiers.map((y) => (y.code === t.code ? { ...y, label } : y)) })) }} />
                  </div>
                  {i === 0 ? (
                    <>
                      <FixedField label="Meta de pontos" value="Entrada · 0 pontos" />
                      <FixedField label="Dias de compra" value="Sem mínimo" />
                    </>
                  ) : (
                    <>
                      <NumberField label="Meta de pontos" kind="int" value={t.minPoints} path={`tiers.${t.code}.minPoints`} disabled={ro}
                        onCommit={(v) => update((x) => ({ ...x, tiers: x.tiers.map((y) => (y.code === t.code ? { ...y, minPoints: v } : y)) }))} />
                      <NumberField label="Dias de compra" kind="int" value={t.minPurchaseDays} path={`tiers.${t.code}.minPurchaseDays`} disabled={ro}
                        onCommit={(v) => update((x) => ({ ...x, tiers: x.tiers.map((y) => (y.code === t.code ? { ...y, minPurchaseDays: v } : y)) }))} />
                    </>
                  )}
                  {i > 0 && !ro && d.tiers.length > 2 ? (
                    <Button type="button" variant="ghost" size="icon-lg" aria-label={`Remover nível ${t.label}`} onClick={() => update((x) => removeTier(x, t.code))}><Trash2 aria-hidden="true" /></Button>
                  ) : <span className="hidden sm:block sm:w-9" />}
                </li>
              )
            })}
          </ul>
          {tierIssues.length ? <ul className="mt-2 text-xs text-destructive">{tierIssues.map((i, k) => <li key={k}>{i.message}</li>)}</ul> : null}
          {!ro ? <Button type="button" variant="outline" size="lg" className="mt-3" onClick={() => update(addTier)}><Plus aria-hidden="true" />Adicionar nível</Button> : null}
          {full ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <NumberField label="Validade do nível" kind="int" unit="meses" value={d.tierPolicy.statusMonths} path="tierPolicy.statusMonths" min={1} max={36} disabled={ro}
                onCommit={(v) => update((x) => ({ ...x, tierPolicy: { ...x.tierPolicy, statusMonths: v } }))} />
              <NumberField label="Rebaixamento por reavaliação" kind="int" unit="nível(is) no máximo" value={d.tierPolicy.maxDropPerReview} path="tierPolicy.maxDropPerReview" min={1} max={8} disabled={ro}
                onCommit={(v) => update((x) => ({ ...x, tierPolicy: { ...x.tierPolicy, maxDropPerReview: v } }))} />
              <WarnDaysField disabled={ro} />
              <NumberField label="Desfazer promoção se devolver em até" kind="int" unit="dias" value={d.tierPolicy.undoPromotionWithinDays} path="tierPolicy.undoPromotionWithinDays" min={0} max={90} disabled={ro}
                onCommit={(v) => update((x) => ({ ...x, tierPolicy: { ...x.tierPolicy, undoPromotionWithinDays: v } }))} />
            </div>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">“Dia de compra” = dia distinto com compra que gerou pontos, contado no fuso da loja pelo horário do servidor.</p>
        </Section>

        <Section id="pontos" title="Pontuação" description="Pontos medem progresso e nunca valem dinheiro. O cliente vê barra de progresso e nível; nunca um “saldo de pontos”.">
          <div className="grid gap-3 sm:grid-cols-2">
            {referral && referral.params.kind === "INDICACAO" ? (
              <NumberField label="Indicação convertida" kind="int" unit="pontos" value={referral.params.referrerPoints} disabled={ro}
                onCommit={(v) => updateCampaign(referral.id, (c) => (c.params.kind === "INDICACAO" ? { ...c, params: { ...c.params, referrerPoints: v } } : c))} hint="Parâmetro da campanha Indique um amigo." />
            ) : null}
            <NumberField label="Teto por membro" kind="int" unit="pontos por dia" value={d.caps.pointsPerDay} path="caps.pointsPerDay" disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, caps: { ...x.caps, pointsPerDay: v } }))} />
            {full ? <FixedField label="Fuso dos limites diários" value={d.timezone} hint="Horário do servidor, nunca o relógio do PDV" /> : null}
            {full ? <FixedField label="Venda com parte a prazo" value="Só a parte paga no ato" hint="A parte a prazo não gera benefício na V1" /> : null}
          </div>
        </Section>

        <Section id="uso" title="Uso, validade e carência">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <NumberField label="Uso normal por compra" kind="percentBp" unit="% da base elegível" value={d.caps.redeemPctBp} path="caps.redeemPctBp" disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, caps: { ...x.caps, redeemPctBp: v } }))} />
            <NumberField label="Teto combinado da venda" kind="percentBp" unit="%" value={d.caps.combinedRedeemCapBp} path="caps.combinedRedeemCapBp" hint="Com lotes de campanha. Nunca a soma dos tetos." disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, caps: { ...x.caps, combinedRedeemCapBp: v } }))} />
            {full ? <NumberField label="Teto dos lotes de campanha" kind="percentBp" unit="%" value={d.caps.campaignRedeemPctBp} path="caps.campaignRedeemPctBp" disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, caps: { ...x.caps, campaignRedeemPctBp: v } }))} /> : null}
            <NumberField label="Validade do cashback" kind="int" unit="dias após liberar" value={d.validityDays.cashback} path="validityDays.cashback" min={1} max={730} disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, validityDays: { ...x.validityDays, cashback: v } }))} />
            <NumberField label="Validade de bônus promocional" kind="int" unit="dias após liberar" value={d.validityDays.campaignBonus} path="validityDays.campaignBonus" min={1} max={730} disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, validityDays: { ...x.validityDays, campaignBonus: v } }))} />
            <NumberField label="Carência · vendas" kind="int" unit="dias" value={d.releaseDays.venda} path="releaseDays.venda" min={0} max={90} disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, releaseDays: { ...x.releaseDays, venda: v } }))} />
            <NumberField label="Carência · bônus pós-assistência" kind="int" unit="dias" value={d.releaseDays.osBonus} path="releaseDays.osBonus" min={0} max={90} hint={d.releaseDays.osBonus === 0 ? "0 = na entrega, após quitação" : undefined} disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, releaseDays: { ...x.releaseDays, osBonus: v } }))} />
            <NumberField label="Carência · indicação" kind="int" unit="dias após a compra do indicado" value={d.releaseDays.referral} path="releaseDays.referral" min={0} max={90} disabled={ro}
              onCommit={(v) => update((x) => ({ ...x, releaseDays: { ...x.releaseDays, referral: v } }))} />
            {full ? (
              <>
                <NumberField label="Lote restaurado em devolução · prazo mínimo" kind="int" unit="dias" value={d.validityDays.restoredMin} path="validityDays.restoredMin" min={1} max={365} disabled={ro}
                  onCommit={(v) => update((x) => ({ ...x, validityDays: { ...x.validityDays, restoredMin: v } }))} />
                <NumberField label="…quando faltam menos de" kind="int" unit="dias" value={d.validityDays.restoreThreshold} path="validityDays.restoreThreshold" min={0} max={365} disabled={ro}
                  onCommit={(v) => update((x) => ({ ...x, validityDays: { ...x.validityDays, restoreThreshold: v } }))} />
                <NumberField label="Validade da consulta no PDV" kind="int" unit="minutos" value={d.quote.ttlMinutes} path="quote.ttlMinutes" min={1} max={60} disabled={ro}
                  onCommit={(v) => update((x) => ({ ...x, quote: { ttlMinutes: v } }))} />
                <FixedField label="Ordem de consumo" value="Vence antes, sai antes" />
              </>
            ) : null}
          </div>
          <p className="mt-3 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-xs">
            A carência <strong>reduz, mas não elimina</strong>, o risco de devolução e fraude. Devolução com cashback já usado é absorvida pela loja e aparece em Relatórios. Cashback não é dinheiro recebido pelo caixa: não entra em sangria, fechamento nem contas a receber.
          </p>
        </Section>

        {full ? (
          <Section id="margem" title="Margin Guard" description="Margem mínima depois dos benefícios novos da venda (cashback ganho + descontos de campanha).">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <NumberField label="Margem mínima após benefícios" kind="percentBp" unit="%" value={d.marginGuard.minMarginBp} path="marginGuard.minMarginBp" disabled={ro}
                onCommit={(v) => update((x) => ({ ...x, marginGuard: { ...x.marginGuard, minMarginBp: v } }))} />
              <NumberField label="Passo do arredondamento da taxa" kind="percentBp" unit="ponto(s) %" value={d.marginGuard.rateStepBp} path="marginGuard.rateStepBp" min={1} max={1000} disabled={ro}
                onCommit={(v) => update((x) => ({ ...x, marginGuard: { ...x.marginGuard, rateStepBp: v } }))} />
              <NumberField label="Taxa máxima de campanha" kind="percentBp" unit="%" value={d.caps.maxCampaignRateBp} path="caps.maxCampaignRateBp" disabled={ro}
                onCommit={(v) => update((x) => ({ ...x, caps: { ...x.caps, maxCampaignRateBp: v } }))} />
              <FixedField label="Produto sem custo confiável" value="Inelegível" />
            </div>
          </Section>
        ) : null}

        <p className={cn("text-xs text-muted-foreground")}>Comparado com a v{current.number} vigente. Alterações aparecem com o selo ALTERADO; erros do contrato ficam em destaque no campo.</p>
      </div>
    </div>
  )
}

function WarnDaysField({ disabled }: { disabled: boolean }) {
  const { draft, update, changedAt, issuesAt } = useConfigDraft()
  const value = draft.tierPolicy.warnDays.join(", ")
  const changed = changedAt("tierPolicy.warnDays") ?? draft.tierPolicy.warnDays.map((_, i) => changedAt(`tierPolicy.warnDays.${i}`)).find(Boolean)
  const issues = issuesAt("tierPolicy.warnDays")
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor="warn-days" className="flex items-center gap-1.5 text-sm font-medium">Avisos antes de perder o nível {changed ? <ChangedTag /> : null}</label>
      <span className="flex min-w-0 items-center gap-1.5">
        <Input
          id="warn-days"
          key={value}
          defaultValue={value}
          disabled={disabled}
          aria-invalid={issues.length > 0 || undefined}
          className="h-8 min-w-0 flex-1 text-right tabular-nums"
          onBlur={(e) => {
            const days = e.target.value.split(/[,;\s]+/).filter(Boolean).map(Number)
            if (days.some((n) => !Number.isInteger(n))) return
            update((x) => ({ ...x, tierPolicy: { ...x.tierPolicy, warnDays: days } }))
          }}
        />
        <span className="shrink-0 text-xs text-muted-foreground">dias</span>
      </span>
      <span className={cn("text-xs", issues.length ? "text-destructive" : "text-muted-foreground")}>{issues[0]?.message ?? "Separe por vírgula. Até 4 avisos."}</span>
    </div>
  )
}
