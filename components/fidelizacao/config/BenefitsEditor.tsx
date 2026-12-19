"use client"

import { useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { BenefitKind, CampaignDef, LoyaltyProgramStatus, LoyaltyRulesV1, PerkDef, PerkTierValue } from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import { useLoyaltyPerms } from "../hub/HubChrome"
import { DEMO_NOTHING_SAVED } from "../shared/DemoBanner"
import { brl, pctFromBp } from "../shared/format"
import { SectionIndex } from "./ConfigChrome"
import { useConfigDraft, type AccentToken } from "./ConfigDraft"
import { ChangedTag, FixedField, NumberField, Section } from "./Fields"

const SECTIONS = [
  { id: "bonus", label: "Bônus pós-assistência" },
  { id: "indicacoes", label: "Indicações e troca de capinha" },
  { id: "combinacoes", label: "Combinações", advanced: true },
  { id: "beneficios", label: "Benefícios do nível" },
  { id: "produtos", label: "Regras por produto", advanced: true },
  { id: "orcamento", label: "Orçamento promocional" },
  { id: "funcionarios", label: "Funcionários", advanced: true },
  { id: "estado", label: "Estado do programa" },
  { id: "identidade", label: "Identidade visual" },
]

const COMBO: { kind: BenefitKind; label: string }[] = [
  { kind: "CASHBACK", label: "Uso de cashback" },
  { kind: "COUPON", label: "Cupom" },
  { kind: "TRADE_IN", label: "Capinha velha" },
  { kind: "MANUAL_DISCOUNT", label: "Desconto manual" },
  { kind: "PERK_DISCOUNT", label: "Benefício do nível" },
]

const PERK_HOW: Record<PerkDef["kind"], string> = {
  DESCONTO_PERCENTUAL: "Desconto % no PDV",
  DESCONTO_FIXO: "Preço especial no PDV",
  SERVICO_INCLUSO: "Uso registrado na OS",
  PRIORIDADE: "Selo no PDV e na OS",
  OFERTA_EXCLUSIVA: "Campanha com público por nível",
}

const hasPair = (r: LoyaltyRulesV1, a: BenefitKind, b: BenefitKind) => r.combinations.allowedPairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))

function cellText(kind: PerkDef["kind"], v: PerkTierValue | undefined): string {
  if (!v?.enabled) return "—"
  if (kind === "DESCONTO_PERCENTUAL") return v.discountBp ? pctFromBp(v.discountBp) : "Sim"
  if (kind === "DESCONTO_FIXO") return v.discountCentavos ? `${brl(v.discountCentavos)} off` : "Sim"
  if (v.allowance) return `${v.allowance.uses} ${v.allowance.periodMonths === 12 ? "por ano" : `a cada ${v.allowance.periodMonths} meses`}`
  return "Sim"
}

function campaignOf<K extends CampaignDef["params"]["kind"]>(cs: CampaignDef[], kind: K) {
  return cs.find((c) => c.params.kind === kind) as (CampaignDef & { params: Extract<CampaignDef["params"], { kind: K }> }) | undefined
}

export function BenefitsEditor() {
  const {
    realMode,
    draft: d,
    update,
    mode,
    campaigns,
    updateCampaign,
    changedAt,
    issuesAt,
    identity,
    setIdentity,
    programStatus,
    setProgramStatus,
    applyProgramStatus,
    savingStatus,
  } = useConfigDraft()
  const perms = useLoyaltyPerms()
  const ro = !perms.editRules
  const full = mode === "COMPLETO"
  const [msg, setMsg] = useState<string | null>(null)
  const [closingDate, setClosingDate] = useState(() => {
    const dt = new Date(Date.now() + 90 * 86_400_000)
    return dt.toISOString().slice(0, 10)
  })
  const os = campaignOf(campaigns, "BOAS_VINDAS_OS")
  const ref = campaignOf(campaigns, "INDICACAO")
  const trade = campaignOf(campaigns, "TROCA_CAPINHA")
  const accents: { id: AccentToken; swatch: string }[] = [
    { id: "primary", swatch: "bg-primary" },
    { id: "purple", swatch: "bg-purple" },
    { id: "info", swatch: "bg-info" },
  ]
  const accentBg = accents.find((a) => a.id === identity.accent)!.swatch
  const tierB = d.tiers[1] ?? d.tiers[0]

  const setCampaignParam = <K extends CampaignDef["params"]["kind"]>(c: (CampaignDef & { params: Extract<CampaignDef["params"], { kind: K }> }) | undefined, patch: Partial<Extract<CampaignDef["params"], { kind: K }>>) => {
    if (!c) return
    updateCampaign(c.id, (x) => ({ ...x, params: { ...x.params, ...patch } as CampaignDef["params"] }))
  }

  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <SectionIndex items={SECTIONS} />
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
          <Section id="bonus" title="Bônus pós-assistência" description="Liberado na entrega, depois da quitação total. Mesmo se a OS for recebida pelo PDV, pelo recebimento misto ou pelo F9, credita uma única vez.">
            {os ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <NumberField label="Valor do bônus" kind="brl" prefix="R$" value={os.params.bonusCentavos} disabled={ro} onCommit={(v) => setCampaignParam(os, { bonusCentavos: v })} />
                <NumberField label="OS mínima" kind="brl" prefix="R$" value={os.params.minOsCentavos} disabled={ro} onCommit={(v) => setCampaignParam(os, { minOsCentavos: v })} />
                <FixedField label="Uso do bônus" value={`até ${pctFromBp(d.caps.campaignRedeemPctBp)} do item`} hint="Teto dos lotes de campanha (Regras)." />
              </div>
            ) : <p className="text-sm text-muted-foreground">Campanha de boas-vindas não cadastrada.</p>}
            {os ? (
              <label className="mt-3 flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
                <Checkbox checked={os.params.firstOsOnly} disabled={ro} onCheckedChange={(v) => setCampaignParam(os, { firstOsOnly: v === true })} />
                Só na primeira OS do membro
              </label>
            ) : null}
            <p className="mt-1 text-xs text-muted-foreground">A lista de serviços elegíveis ainda não existe no contrato; a regra vale pela OS mínima.</p>
          </Section>

          <Section id="indicacoes" title="Indicações e troca de capinha" description="Capinhas recebidas contam como indicador; não geram estoque.">
            {ref ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <NumberField label="Indicador recebe" kind="brl" prefix="R$" value={ref.params.referrerBonusCentavos} disabled={ro} onCommit={(v) => setCampaignParam(ref, { referrerBonusCentavos: v })} />
                <NumberField label="Indicado recebe" kind="brl" prefix="R$" value={ref.params.refereeDiscountCentavos} disabled={ro} onCommit={(v) => setCampaignParam(ref, { refereeDiscountCentavos: v })} />
                <NumberField label="Teto por indicador" kind="int" unit="ao mês" min={1} max={50} value={ref.params.maxPerReferrerPerMonth} disabled={ro} onCommit={(v) => setCampaignParam(ref, { maxPerReferrerPerMonth: v })} />
              </div>
            ) : null}
            {trade ? (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <NumberField label="Capinha velha vale" kind="brl" prefix="R$" value={trade.params.discountCentavos} disabled={ro} onCommit={(v) => setCampaignParam(trade, { discountCentavos: v })} />
                <NumberField label="Usos por membro" kind="int" min={1} max={100} value={trade.params.perMember.uses} disabled={ro} onCommit={(v) => setCampaignParam(trade, { perMember: { ...trade.params.perMember, uses: v } })} />
                <NumberField label="A cada" kind="int" unit="meses" min={1} max={24} value={trade.params.perMember.periodMonths} disabled={ro} onCommit={(v) => setCampaignParam(trade, { perMember: { ...trade.params.perMember, periodMonths: v } })} />
              </div>
            ) : null}
            <p className="mt-3 text-xs text-muted-foreground">Cliente novo pode aderir e usar a troca na mesma visita (a adesão acontece antes do fechamento da venda).</p>
          </Section>
        </div>

        {full ? (
          <Section id="combinacoes" title="Combinações permitidas na mesma venda" description="Por padrão, nada se acumula. Marque só o que pode andar junto. Toda combinação ainda passa pelo Margin Guard por item.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Benefício</TableHead>
                  {COMBO.map((c) => <TableHead key={c.kind} scope="col" className="text-center">{c.label}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {COMBO.map((row, i) => (
                  <TableRow key={row.kind}>
                    <TableHead scope="row" className="font-semibold text-foreground">{row.label}</TableHead>
                    {COMBO.map((col, j) => (
                      <TableCell key={col.kind} className="text-center">
                        {i === j ? <span className="text-xs text-muted-foreground">{row.kind === "CASHBACK" ? "—" : "1 por venda"}</span>
                          : j < i ? <span aria-label={hasPair(d, row.kind, col.kind) ? "permitido" : "bloqueado"}>{hasPair(d, row.kind, col.kind) ? "✓" : "✕"}</span>
                          : (
                            <Checkbox
                              checked={hasPair(d, row.kind, col.kind)}
                              disabled={ro}
                              aria-label={`${row.label} com ${col.label}`}
                              onCheckedChange={(v) => update((x) => {
                                const rest = x.combinations.allowedPairs.filter(([a, b]) => !((a === row.kind && b === col.kind) || (a === col.kind && b === row.kind)))
                                return { ...x, combinations: { allowedPairs: v === true ? [...rest, [row.kind, col.kind]] : rest } }
                              })}
                            />
                          )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {changedAt("combinations.allowedPairs") || d.combinations.allowedPairs.some((_, i) => changedAt(`combinations.allowedPairs.${i}.0`) || changedAt(`combinations.allowedPairs.${i}.1`) || changedAt(`combinations.allowedPairs.${i}`)) ? <p className="mt-2 text-xs"><ChangedTag /> matriz alterada em relação à versão vigente</p> : null}
            {issuesAt("combinations").map((i, k) => <p key={k} className="mt-1 text-xs text-destructive">{i.message}</p>)}
          </Section>
        ) : null}

        <Section
          id="beneficios"
          title="Benefícios do nível"
          description="Vantagens fixas de cada nível, além do cashback. Sem automação nesta versão: o benefício aparece no PDV, na OS e no portal, e o atendente registra o uso, que entra no extrato. Desconto passa pelo Margin Guard e pelas combinações."
          actions={!ro ? (
            <Button type="button" variant="outline" size="lg" onClick={() => update((x) => {
              let n = x.perks.length + 1
              while (x.perks.some((p) => p.code === `beneficio_${n}`)) n++
              const perk: PerkDef = { code: `beneficio_${n}`, label: "Novo benefício", kind: "SERVICO_INCLUSO", surfaces: ["OS", "PORTAL"], categoryCodes: [], customerText: "", byTier: Object.fromEntries(x.tiers.map((t) => [t.code, { enabled: false }])) }
              return { ...x, perks: [...x.perks, perk] }
            })}><Plus aria-hidden="true" />Benefício</Button>
          ) : null}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Benefício</TableHead>
                <TableHead scope="col">Como funciona</TableHead>
                {d.tiers.map((t) => <TableHead key={t.code} scope="col" className="text-center">{t.label}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.perks.map((p) => (
                <TableRow key={p.code}>
                  <TableHead scope="row" className="h-auto whitespace-normal py-2 font-semibold text-foreground">
                    {ro ? p.label : (
                      <Input aria-label={`Nome do benefício ${p.label}`} value={p.label} maxLength={60} className="h-8 min-w-40"
                        onChange={(e) => { const label = e.target.value; update((x) => ({ ...x, perks: x.perks.map((y) => (y.code === p.code ? { ...y, label } : y)) })) }} />
                    )}
                    {issuesAt(`perks.${p.code}`).map((i, k) => <span key={k} className="block text-xs font-normal text-destructive">{i.message}</span>)}
                  </TableHead>
                  <TableCell className="whitespace-normal text-muted-foreground">{PERK_HOW[p.kind]}</TableCell>
                  {d.tiers.map((t) => <TableCell key={t.code} className="text-center"><PerkCell perk={p} tierCode={t.code} tierLabel={t.label} readOnly={ro} /></TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-2 text-xs text-muted-foreground">Cada célula abre: liga/desliga, valor, limite por período e texto para o cliente. Benefício manual nunca vira saldo nem dinheiro.</p>
        </Section>

        {full ? <ProductOverrides readOnly={ro} /> : null}

        <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-3">
          <Section id="orcamento" title="Orçamento promocional">
            <div className="grid gap-3">
              <NumberField label="Teto mensal das campanhas" kind="brl" prefix="R$" value={d.budget.monthlyCentavos} path="budget.monthlyCentavos" disabled={ro} onCommit={(v) => update((x) => ({ ...x, budget: { ...x.budget, monthlyCentavos: v } }))} />
              <NumberField label="Avisar ao atingir" kind="percentBp" unit="%" value={d.budget.warnAtBp} path="budget.warnAtBp" disabled={ro} onCommit={(v) => update((x) => ({ ...x, budget: { ...x.budget, warnAtBp: v } }))} />
              <FixedField label="Ao esgotar" value="Pausar campanhas" hint="O cashback de nível continua." />
            </div>
          </Section>
          {full ? (
            <Section id="funcionarios" title="Funcionários e operação">
              <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
                <Checkbox checked={d.staff.allowStaffMembers} disabled={ro} onCheckedChange={(v) => update((x) => ({ ...x, staff: { ...x.staff, allowStaffMembers: v === true } }))} />
                Funcionários podem ser membros {changedAt("staff.allowStaffMembers") ? <ChangedTag /> : null}
              </label>
              <p className="mt-1 text-xs text-muted-foreground">Fixo: funcionário nunca concede nem aprova benefício da própria carteira. Na venda para si, o uso de cashback, cupom ou troca exige PIN de outro supervisor. Ajustes sempre exigem PIN individual e motivo.</p>
            </Section>
          ) : null}
          <Section id="estado" title="Estado do programa" description="Pausar ou encerrar nunca apaga saldo já liberado.">
            <RadioGroup value={programStatus} onValueChange={(v) => setProgramStatus(v as LoyaltyProgramStatus)} aria-label="Estado" disabled={!perms.publishRules || savingStatus} className="gap-1">
              {([["ATIVO", "Ativo"], ["ACUMULO_PAUSADO", "Pausar acúmulo (resgate continua)"], ["ENCERRANDO", "Encerrar em data marcada"]] as const).map(([v, l]) => (
                <label key={v} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-1 text-sm hover:bg-accent">
                  <RadioGroupItem value={v} />{l}
                </label>
              ))}
            </RadioGroup>
            {programStatus === "ENCERRANDO" ? (
              <div className="mt-2 grid gap-1">
                <Label htmlFor="prog-closing-date" className="text-xs">Data de encerramento</Label>
                <Input id="prog-closing-date" type="date" className="h-8" value={closingDate} disabled={!perms.publishRules || savingStatus} onChange={(e) => setClosingDate(e.target.value)} />
              </div>
            ) : null}
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="mt-2"
              disabled={!perms.publishRules || savingStatus}
              onClick={async () => {
                if (!realMode) {
                  setMsg(DEMO_NOTHING_SAVED)
                  return
                }
                const closingAt = programStatus === "ENCERRANDO" && closingDate ? `${closingDate}T23:59:59.000Z` : null
                const res = await applyProgramStatus(programStatus, closingAt)
                setMsg(res.message)
              }}
            >
              {savingStatus ? "Aplicando…" : "Aplicar estado"}
            </Button>
            <p role="status" aria-live="polite" className={msg ? "mt-1 text-xs text-muted-foreground" : "sr-only"}>{msg ?? ""}</p>
          </Section>
        </div>

        <Section id="identidade" title="Identidade do clube">
          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="flex min-w-0 flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5"><Label htmlFor="id-name">Nome do clube</Label><Input id="id-name" className="h-8" value={identity.clubName} maxLength={40} disabled={ro} onChange={(e) => setIdentity({ ...identity, clubName: e.target.value })} /></div>
                <div className="grid gap-1.5"><Label htmlFor="id-short">Nome curto (recibo)</Label><Input id="id-short" className="h-8" value={identity.shortName} maxLength={16} disabled={ro} onChange={(e) => setIdentity({ ...identity, shortName: e.target.value })} /></div>
              </div>
              <fieldset className="min-w-0">
                <legend className="text-sm font-medium">Cor de destaque</legend>
                <p className="text-xs text-muted-foreground">Escolhida entre os tokens do tema. Sem cores fora do design system.</p>
                <RadioGroup value={identity.accent} onValueChange={(v) => setIdentity({ ...identity, accent: v as AccentToken })} className="mt-2 flex flex-wrap gap-2" disabled={ro}>
                  {accents.map((a) => (
                    <label key={a.id} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm">
                      <RadioGroupItem value={a.id} /><span aria-hidden="true" className={cn("size-4 rounded-full", a.swatch)} />{a.id}
                    </label>
                  ))}
                </RadioGroup>
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                <FixedField label="Logo" value="Identidade tipográfica (V1)" hint="Usa o nome do clube no recibo 80mm e no portal." />
                <FixedField label="Regulamento" value="v1 · vigente" hint="Publicar novas regras atualiza o regulamento do portal." />
              </div>
              <p className="text-xs text-muted-foreground">Nome, nome curto e cor de destaque são salvos junto com o rascunho e aplicados ao publicar.</p>
            </div>
            <div aria-label="Pré-visualização do cartão" className="midnight min-w-0 rounded-2xl border border-border bg-gradient-to-br from-card to-background p-5 text-foreground">
              <div className="flex items-center justify-between gap-2 text-xs font-bold tracking-[0.12em]">
                <span className="truncate">{identity.clubName.toUpperCase()}</span>
                <span className="rounded-full border border-border px-2 py-0.5 text-[10px] tracking-normal">{tierB.label}</span>
              </div>
              <p className="mt-5 text-xs text-muted-foreground">Cashback disponível</p>
              <p className="font-display text-3xl font-bold tabular-nums">{brl(225)}</p>
              <div className="mt-3 h-1.5 rounded bg-secondary"><div className={cn("h-full w-[70%] rounded", accentBg)} /></div>
              <p className="mt-1.5 text-xs text-muted-foreground">Exemplo de cartão · faltam 60 pontos para o próximo nível</p>
            </div>
          </div>
        </Section>
      </div>
    </div>
  )
}

function PerkCell({ perk, tierCode, tierLabel, readOnly }: { perk: PerkDef; tierCode: string; tierLabel: string; readOnly: boolean }) {
  const { update, changedAt } = useConfigDraft()
  const v = perk.byTier[tierCode] ?? { enabled: false }
  const changed = changedAt(`perks.${perk.code}.byTier.${tierCode}`) ?? (["enabled", "discountBp", "discountCentavos", "allowance"] as const).map((k) => changedAt(`perks.${perk.code}.byTier.${tierCode}.${k}`)).find(Boolean)
  const set = (patch: Partial<PerkTierValue>) => update((x) => ({ ...x, perks: x.perks.map((p) => (p.code === perk.code ? { ...p, byTier: { ...p.byTier, [tierCode]: { ...v, ...patch } } } : p)) }))
  const text = cellText(perk.kind, v)
  if (readOnly) return <span className="text-sm">{text}</span>
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className={cn("h-8 min-w-16 tabular-nums", changed && "border border-info")} aria-label={`${perk.label} no ${tierLabel}: ${text}${changed ? ", alterado" : ""}. Editar`}>
          {text}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72">
        <div className="flex flex-col gap-3">
          <p className="text-sm font-semibold">{perk.label} · {tierLabel}</p>
          <label className="flex items-center justify-between gap-2 text-sm">Ligado neste nível<Switch checked={v.enabled} onCheckedChange={(on) => set({ enabled: on })} /></label>
          {v.enabled && perk.kind === "DESCONTO_PERCENTUAL" ? (
            <NumberField label="Desconto" kind="percentBp" unit="%" value={v.discountBp ?? 0} onCommit={(n) => set({ discountBp: n })} />
          ) : null}
          {v.enabled && perk.kind === "DESCONTO_FIXO" ? (
            <NumberField label="Desconto" kind="brl" prefix="R$" value={v.discountCentavos ?? 0} onCommit={(n) => set({ discountCentavos: n })} />
          ) : null}
          {v.enabled && perk.kind === "SERVICO_INCLUSO" ? (
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Usos" kind="int" min={1} max={52} value={v.allowance?.uses ?? 1} onCommit={(n) => set({ allowance: { uses: n, periodMonths: v.allowance?.periodMonths ?? 12 } })} />
              <NumberField label="A cada (meses)" kind="int" min={1} max={24} value={v.allowance?.periodMonths ?? 12} onCommit={(n) => set({ allowance: { uses: v.allowance?.uses ?? 1, periodMonths: n } })} />
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor={`perk-text-${perk.code}`}>Texto para o cliente</Label>
            <Input id={`perk-text-${perk.code}`} className="h-8" maxLength={140} value={perk.customerText}
              onChange={(e) => { const customerText = e.target.value; update((x) => ({ ...x, perks: x.perks.map((p) => (p.code === perk.code ? { ...p, customerText } : p)) })) }} />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function ProductOverrides({ readOnly }: { readOnly: boolean }) {
  const { draft: d, update, issuesAt } = useConfigDraft()
  const [pid, setPid] = useState("")
  const [rule, setRule] = useState<"inelegivel" | "taxa">("inelegivel")
  const [rate, setRate] = useState("8")
  const [reason, setReason] = useState("")
  const describe = (o: LoyaltyRulesV1["productOverrides"][number]) => {
    if (o.eligible === false) return "Inelegível"
    if (o.ratesBp) {
      const vals = [...new Set(Object.values(o.ratesBp))]
      return vals.length === 1 ? `${pctFromBp(vals[0]!)} em todos os níveis` : "Taxa própria por nível"
    }
    if (o.categoryCode) return `Categoria: ${d.categories.find((c) => c.code === o.categoryCode)?.label ?? o.categoryCode}`
    return "—"
  }
  return (
    <Section id="produtos" title="Regras por produto" description="Substituem a regra da categoria para um produto. A taxa própria ainda passa pelo Margin Guard.">
      <Table>
        <TableHeader><TableRow><TableHead scope="col">Produto</TableHead><TableHead scope="col">Regra</TableHead><TableHead scope="col">Motivo</TableHead><TableHead scope="col"><span className="sr-only">Ações</span></TableHead></TableRow></TableHeader>
        <TableBody>
          {d.productOverrides.map((o, i) => (
            <TableRow key={o.produtoId}>
              <TableHead scope="row" className="font-semibold text-foreground">{o.produtoId}{issuesAt(`productOverrides.${i}`).map((x, k) => <span key={k} className="block text-xs font-normal text-destructive">{x.message}</span>)}</TableHead>
              <TableCell>{describe(o)}</TableCell>
              <TableCell className="text-muted-foreground">{o.reason ?? "—"}</TableCell>
              <TableCell className="text-right">
                {!readOnly ? <Button type="button" variant="ghost" size="icon-lg" aria-label={`Remover regra de ${o.produtoId}`} onClick={() => update((x) => ({ ...x, productOverrides: x.productOverrides.filter((y) => y.produtoId !== o.produtoId) }))}><Trash2 aria-hidden="true" /></Button> : null}
              </TableCell>
            </TableRow>
          ))}
          {d.productOverrides.length === 0 ? <TableRow><TableCell colSpan={4} className="py-4 text-center text-sm text-muted-foreground">Nenhuma regra por produto nesta versão.</TableCell></TableRow> : null}
        </TableBody>
      </Table>
      {!readOnly ? (
        <form
          className="mt-3 grid min-w-0 gap-3 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,1fr)_auto_6rem_minmax(0,1fr)_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault()
            const id = pid.trim()
            if (!id) return
            const bp = Math.round(Number(rate.replace(",", ".")) * 100)
            update((x) => ({
              ...x,
              productOverrides: [...x.productOverrides.filter((y) => y.produtoId !== id), rule === "inelegivel"
                ? { produtoId: id, eligible: false, reason: reason || undefined }
                : { produtoId: id, ratesBp: Object.fromEntries(x.tiers.map((t) => [t.code, Number.isFinite(bp) ? bp : 0])), reason: reason || undefined }],
            }))
            setPid(""); setReason("")
          }}
        >
          <div className="grid gap-1.5"><Label htmlFor="po-id">Produto (código)</Label><Input id="po-id" className="h-8" value={pid} onChange={(e) => setPid(e.target.value)} placeholder="ex.: SKU-1234" /></div>
          <div className="grid gap-1.5">
            <Label htmlFor="po-rule">Regra</Label>
            <select id="po-rule" value={rule} onChange={(e) => setRule(e.target.value as "inelegivel" | "taxa")} className="h-8 rounded-md border border-input bg-background px-2 text-sm">
              <option value="inelegivel">Inelegível</option>
              <option value="taxa">Taxa própria</option>
            </select>
          </div>
          <div className="grid gap-1.5"><Label htmlFor="po-rate">Taxa (%)</Label><Input id="po-rate" className="h-8 text-right" inputMode="decimal" value={rate} disabled={rule !== "taxa"} onChange={(e) => setRate(e.target.value)} /></div>
          <div className="grid gap-1.5"><Label htmlFor="po-reason">Motivo</Label><Input id="po-reason" className="h-8" maxLength={80} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          <Button type="submit" size="lg" variant="outline"><Plus aria-hidden="true" />Regra</Button>
        </form>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">O mapeamento “categoria do estoque → categoria do Clube” e a lista de produtos sem custo chegam do Estoque pela API do Clube.</p>
    </Section>
  )
}
