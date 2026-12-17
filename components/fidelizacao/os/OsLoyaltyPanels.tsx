"use client"

/**
 * Omni Loyalty · C8 — Clube na OS (recepção/Nova OS e entrega/Pós-venda).
 *
 * Componentes de APRESENTAÇÃO: recebem `OsLoyaltyPanelDTO` + contexto da OS e devolvem intenções por
 * callback. Não importam serviço, não gravam nada e não tocam o fluxo da OS. O ponto de montagem na
 * Nova OS e no Pós-venda é combinado com o Claude Code (core de Operações protegido).
 * Sem callback = modo demonstração: a ação avisa que nada foi gravado.
 */
import { useState } from "react"
import { Crown, Gift, Info, Sparkles, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import type { OsLoyaltyPanelDTO, PerkView } from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import { DEMO_NOTHING_SAVED } from "../shared/DemoBanner"
import { brl } from "../shared/format"
import { StatusPill } from "../shared/StatusPill"
import { TierBadge } from "../shared/TierBadge"

const box = "min-w-0 rounded-xl border border-border bg-card p-4 text-card-foreground"

export type OsEnrollIntent = { acceptedRegulamentoVersion: string; whatsappPromocional: boolean; balanceAlerts: boolean | null }

function Status({ msg }: { msg: string | null }) {
  return <p role="status" aria-live="polite" className={msg ? "text-xs text-muted-foreground" : "sr-only"}>{msg ?? ""}</p>
}

/** Benefícios VIP / do nível com uso registrado na OS. */
export function OsPerksList({
  perks,
  onUsePerk,
  hideUseAction = false,
}: {
  perks: PerkView[]
  onUsePerk?: (code: string) => void
  hideUseAction?: boolean
}) {
  const [msg, setMsg] = useState<string | null>(null)
  if (!perks.length) return null
  const priority = perks.find((p) => p.kind === "PRIORIDADE")
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {priority ? (
        <p className="flex min-w-0 items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-sm font-semibold">
          <Crown className="size-4 shrink-0 text-primary" aria-hidden="true" />{priority.label} · {priority.customerText}
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {perks.filter((p) => p.kind !== "PRIORIDADE").map((p) => (
          <li key={p.code} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
            <span className="min-w-0"><strong>{p.label}</strong> <span className="text-muted-foreground">· {p.valueText}</span></span>
            {p.kind === "SERVICO_INCLUSO" ? (
              <span className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{p.usesLeft === null ? "sem limite" : `${p.usesLeft} disponível`}</span>
                {hideUseAction ? null : (
                  <Button type="button" size="sm" variant="outline" className="h-8" disabled={!p.available}
                    onClick={() => (onUsePerk ? onUsePerk(p.code) : setMsg("Demonstração: nenhum uso foi registrado. O uso do benefício entra no extrato quando a API do Clube estiver ligada."))}>
                    Registrar uso
                  </Button>
                )}
              </span>
            ) : <span className="text-xs text-muted-foreground">{p.available ? "disponível" : "usado no período"}</span>}
          </li>
        ))}
      </ul>
      <Status msg={msg} />
    </div>
  )
}

/** Recepção · Nova OS · etapa Cliente. O convite NUNCA bloqueia a OS. */
export function OsLoyaltyReception({
  clubName,
  customer,
  panel,
  member,
  welcomeCondition,
  regulamentoVersion,
  supportsBalanceAlertsConsent = false,
  hidePerkUseAction = false,
  onEnroll,
  onSkip,
  onQrSignup,
  onUsePerk,
}: {
  clubName: string
  customer: { name: string; phoneMasked: string | null }
  panel: OsLoyaltyPanelDTO
  member?: { points: number; missingPoints: number; nextTierLabel: string | null; tierIndex: number } | null
  /** Ex.: "troca de tela acima de R$ 150,00" — vem da campanha de boas-vindas. */
  welcomeCondition?: string
  regulamentoVersion: string
  /** O contrato ainda não tem o consentimento "avisos de saldo"; o canvas prevê. */
  supportsBalanceAlertsConsent?: boolean
  /** Oculta o botão de registro de uso quando a OS ainda não foi criada (recepção). */
  hidePerkUseAction?: boolean
  onEnroll?: (intent: OsEnrollIntent) => Promise<void> | void
  onSkip?: () => void
  onQrSignup?: () => void
  onUsePerk?: (code: string) => void
}) {
  const [rules, setRules] = useState(false)
  const [alerts, setAlerts] = useState(false)
  const [offers, setOffers] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const firstName = customer.name.split(" ")[0]

  if (panel.memberId) {
    return (
      <div aria-label={`${clubName} · cliente já membro`} className={cn(box, "flex flex-col gap-3")}>
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          {panel.tierLabel ? <TierBadge label={panel.tierLabel} index={member?.tierIndex ?? 0} /> : null}
          <span className="min-w-0">
            <strong>{customer.name}</strong> · {brl(panel.availableCentavos)} disponível
            {member ? ` · ${member.points} pontos${member.nextTierLabel ? ` · faltam ${member.missingPoints} para ${member.nextTierLabel}` : ""}` : ""}.
            {" "}Esta OS vale até {panel.expectedPoints} pontos.
          </span>
        </div>
        <OsPerksList perks={panel.perks} onUsePerk={onUsePerk} hideUseAction={hidePerkUseAction} />
      </div>
    )
  }

  if (!panel.canInvite) return null

  return (
    <div aria-label={clubName} className={cn(box, "flex flex-col gap-3 border-primary/40")}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">{clubName} · ainda não é membro</strong>
        <StatusPill tone="info" icon={Gift}>grátis</StatusPill>
      </div>
      <p className="text-sm">
        Se aderir agora, {firstName} ganha
        {panel.welcomeBonusCentavos ? <> <strong>{brl(panel.welcomeBonusCentavos)} de boas-vindas</strong> quando esta OS for <strong>quitada e entregue</strong>{welcomeCondition ? ` (${welcomeCondition})` : ""}, e</> : null}
        {" "}até {panel.expectedPoints} pontos de progresso.
      </p>
      <div className="flex flex-col gap-1">
        <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
          <Checkbox checked={rules} onCheckedChange={(v) => setRules(v === true)} />
          <span>Aceito participar do Clube e o regulamento ({regulamentoVersion}) <span className="text-muted-foreground">(obrigatório)</span></span>
        </label>
        {supportsBalanceAlertsConsent ? (
          <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
            <Checkbox checked={alerts} onCheckedChange={(v) => setAlerts(v === true)} />
            <span>Quero avisos de saldo e vencimento <span className="text-muted-foreground">(opcional)</span></span>
          </label>
        ) : null}
        <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
          <Checkbox checked={offers} onCheckedChange={(v) => setOffers(v === true)} />
          <span>Aceito receber ofertas por WhatsApp <span className="text-muted-foreground">(opcional)</span></span>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="lg" disabled={!rules}
          onClick={async () => {
            const intent: OsEnrollIntent = { acceptedRegulamentoVersion: regulamentoVersion, whatsappPromocional: offers, balanceAlerts: supportsBalanceAlertsConsent ? alerts : null }
            if (onEnroll) await onEnroll(intent)
            else setMsg("Demonstração: nenhuma adesão foi gravada. A adesão real é criada pelo servidor antes de fechar a OS.")
          }}>
          Aderir
        </Button>
        <Button type="button" size="lg" variant="outline" onClick={() => (onSkip ? onSkip() : setMsg("Demonstração: a OS seguiria para a etapa 2 sem adesão."))}>Agora não</Button>
        <Button type="button" size="lg" variant="outline" onClick={() => (onQrSignup ? onQrSignup() : setMsg("Demonstração: nenhum QR foi gerado."))}>Cliente preenche no celular (QR)</Button>
      </div>
      <Status msg={msg} />
      <p className="text-xs text-muted-foreground">O convite não bloqueia a OS: “Agora não” segue para a próxima etapa normalmente.</p>
    </div>
  )
}

export type OsSettlement = { status: "QUITADA"; paidCentavos: number; paidLabel: string } | { status: "PENDENTE"; remainingCentavos: number }
export type OsAccessoryOffer = { id: string; label: string; priceCentavos: number }

/** Entrega · Pós-venda. Benefício só depois da quitação; a parte a prazo não gera benefício na V1. */
export function OsLoyaltyDelivery({
  clubName,
  memberName,
  panel,
  tierTransition,
  settlement,
  expectedPointsBeforeCap,
  bonusValidityDays,
  bonusRedeemCapBp,
  device,
  offers = [],
  offerPreview,
  onSendOffer,
  onUsePerk,
}: {
  clubName: string
  memberName: string
  panel: OsLoyaltyPanelDTO
  tierTransition?: { from: string; to: string } | null
  settlement: OsSettlement
  expectedPointsBeforeCap?: number
  bonusValidityDays: number
  bonusRedeemCapBp: number
  device?: string
  offers?: OsAccessoryOffer[]
  /** Prévia calculada pelo motor (computeQuote) para os itens marcados. */
  offerPreview?: (selectedIds: string[]) => { totalToPayCentavos: number; expectedCashbackCentavos: number; usedBonusCentavos: number } | null
  onSendOffer?: (selectedIds: string[]) => void
  onUsePerk?: (code: string) => void
}) {
  const [selected, setSelected] = useState<string[]>(offers.slice(0, 1).map((o) => o.id))
  const [msg, setMsg] = useState<string | null>(null)
  const paid = settlement.status === "QUITADA"
  const preview = paid && offerPreview && selected.length ? offerPreview(selected) : null
  const capped = expectedPointsBeforeCap !== undefined && expectedPointsBeforeCap > panel.expectedPoints

  return (
    <div aria-label={`Fidelização nesta OS · ${memberName}`} className={cn(box, "flex flex-col gap-3")}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
        <strong className="min-w-0">{clubName} · {memberName}</strong>
        {tierTransition ? <span className="text-muted-foreground">{tierTransition.from} → <strong className="text-foreground">{tierTransition.to}</strong></span> : panel.tierLabel ? <TierBadge label={panel.tierLabel} index={0} /> : null}
      </div>

      {paid ? (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="min-w-0 rounded-lg border border-border p-2.5"><p className="text-xs text-muted-foreground">Quitação</p><p className="font-semibold">Quitada</p><p className="text-xs text-muted-foreground">{brl(settlement.paidCentavos)} · {settlement.paidLabel}</p></div>
            <div className="min-w-0 rounded-lg border border-border p-2.5"><p className="text-xs text-muted-foreground">Pontos previstos</p><p className="font-semibold tabular-nums">+{panel.expectedPoints}</p>{capped ? <p className="text-xs text-muted-foreground">{expectedPointsBeforeCap} calculados · teto diário</p> : null}</div>
            <div className="min-w-0 rounded-lg border border-border p-2.5"><p className="text-xs text-muted-foreground">Bônus pós-serviço</p><p className="font-semibold tabular-nums">{panel.welcomeBonusCentavos ? brl(panel.welcomeBonusCentavos) : "—"}</p><p className="text-xs text-muted-foreground">{panel.welcomeBonusCentavos ? "libera ao registrar a entrega" : "sem campanha para esta OS"}</p></div>
          </div>
          <p className="flex items-start gap-2 rounded-lg border border-border bg-secondary px-3 py-2 text-xs">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">Esta OS gera crédito <strong>uma única vez</strong>, seja recebida pelo PDV, pelo recebimento misto ou pelo F9.{panel.welcomeBonusCentavos ? ` Bônus válido por ${bonusValidityDays} dias; usa até ${bonusRedeemCapBp / 100}% de um acessório.` : ""}</span>
          </p>
        </>
      ) : (
        <p className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span className="min-w-0"><strong>Benefício liberado após a quitação. Falta {brl(settlement.remainingCentavos)}.</strong> Nenhum ponto ou bônus é prometido antes disso; a parte a prazo não gera benefício na V1.</span>
        </p>
      )}

      {panel.perks.length ? (
        <div className="min-w-0">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><Star className="size-4" aria-hidden="true" />Benefícios do nível</p>
          <OsPerksList perks={panel.perks} onUsePerk={onUsePerk} />
        </div>
      ) : null}

      {paid && offers.length ? (
        <div className="min-w-0">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4" aria-hidden="true" />Proteja o aparelho{device ? ` · oferta compatível com ${device}` : ""}</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {offers.map((o) => (
              <label key={o.id} className={cn("flex min-h-12 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm", selected.includes(o.id) ? "border-primary bg-primary/5" : "border-border")}>
                <Checkbox checked={selected.includes(o.id)} onCheckedChange={(v) => setSelected((s) => (v === true ? [...s, o.id] : s.filter((x) => x !== o.id)))} />
                <span className="min-w-0"><strong className="block">{o.label}</strong>{brl(o.priceCentavos)}</span>
              </label>
            ))}
          </div>
          {preview ? (
            <p className="mt-2 text-sm">
              {preview.usedBonusCentavos ? <>Com o bônus ({brl(preview.usedBonusCentavos)}), sai por <strong>{brl(preview.totalToPayCentavos)}</strong></> : <>Sai por <strong>{brl(preview.totalToPayCentavos)}</strong></>}
              {" "}e ainda volta <strong>{brl(preview.expectedCashbackCentavos)}</strong> de cashback previsto.
            </p>
          ) : null}
          <Button type="button" size="lg" variant="outline" className="mt-2" disabled={!selected.length}
            onClick={() => (onSendOffer ? onSendOffer(selected) : setMsg(DEMO_NOTHING_SAVED))}>
            Levar oferta ao PDV
          </Button>
          <Status msg={msg} />
        </div>
      ) : null}
    </div>
  )
}
