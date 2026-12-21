"use client"

import { computeQuote, type QuoteInput } from "@/lib/loyalty/contracts"
import { DEMO_NOW, DEMO_RULES_V3 } from "@/lib/loyalty/fixtures/demo"
import type { OsPreviewView } from "../data/source"
import { OsLoyaltyDelivery, OsLoyaltyReception, type OsAccessoryOffer } from "./OsLoyaltyPanels"

/** Ofertas de demonstração (preço e custo fictícios, categoria do Clube já mapeada). */
const OFFERS: (OsAccessoryOffer & { categoryCode: string; costCentavos: number })[] = [
  { id: "demo-oferta-hidrogel", label: "Película hidrogel", priceCentavos: 6000, categoryCode: "capinhas_peliculas", costCentavos: 2000 },
  { id: "demo-oferta-capinha", label: "Capinha silicone", priceCentavos: 4000, categoryCode: "capinhas_peliculas", costCentavos: 800 },
  { id: "demo-oferta-kit", label: "Kit proteção", priceCentavos: 8990, categoryCode: "capinhas_peliculas", costCentavos: 3500 },
]

/** Prévia pelo MOTOR (`computeQuote`), com o bônus de boas-vindas como lote de campanha. */
function previewFor(tierCode: string, bonusCentavos: number) {
  return (ids: string[]) => {
    const lines: QuoteInput["lines"] = OFFERS.filter((o) => ids.includes(o.id)).map((o, i) => ({ lineIndex: i, produtoId: o.id, categoryCode: o.categoryCode, quantity: 1, netCentavos: o.priceCentavos, costCentavos: o.costCentavos }))
    if (!lines.length) return null
    try {
      const q = computeQuote({
        rules: DEMO_RULES_V3,
        rulesVersionId: "demo-regras-v3",
        programStatus: "ATIVO",
        now: DEMO_NOW,
        online: true,
        member: { memberId: "demo-membro", tierCode, status: "ATIVO", staffUserId: null, pointsTodayBefore: 0 },
        actor: { userId: "demo-balcao" },
        lines,
        lots: bonusCentavos ? [{ lotId: "demo-lote-bonus", kind: "CAMPANHA", remainingCentavos: bonusCentavos, releaseAt: "2026-12-13T15:00:00.000Z", expiresAt: "2027-01-27T15:00:00.000Z" }] : [],
        redeemRequestCentavos: bonusCentavos,
        payments: null,
      })
      return { totalToPayCentavos: q.totalToPayCentavos, expectedCashbackCentavos: q.expectedCashbackCentavos, usedBonusCentavos: q.redeem.appliedCentavos }
    } catch {
      return null
    }
  }
}

function Scenario({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <p className="text-[11px] font-semibold tracking-[0.12em] text-muted-foreground">{label}</p>
      {children}
    </section>
  )
}

export function OsPreviewDemo({ data }: { data: OsPreviewView }) {
  const welcome = data.receptionNonMember.welcomeBonusCentavos ?? 0
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-6">
        <Scenario label="RECEPÇÃO · NOVA OS · CLIENTE SEM CLUBE">
          <OsLoyaltyReception clubName={data.clubName} customer={{ name: "João Pereira", phoneMasked: "(11) 9••••-9023" }} panel={data.receptionNonMember} welcomeCondition="OS acima de R$ 150,00" regulamentoVersion="v2" />
        </Scenario>
        <Scenario label="RECEPÇÃO · CLIENTE JÁ MEMBRO">
          <OsLoyaltyReception clubName={data.clubName} customer={{ name: data.marina.name, phoneMasked: data.marina.phoneMasked }} panel={data.receptionMember} member={{ points: data.marina.points12m, missingPoints: 60, nextTierLabel: "Silver", tierIndex: 1 }} regulamentoVersion="v2" />
        </Scenario>
        <Scenario label="ENTREGA · OS AINDA NÃO QUITADA">
          <OsLoyaltyDelivery clubName={data.clubName} memberName={data.marina.name} panel={data.delivery} settlement={{ status: "PENDENTE", remainingCentavos: 15_000 }} bonusValidityDays={DEMO_RULES_V3.validityDays.campaignBonus} bonusRedeemCapBp={DEMO_RULES_V3.caps.campaignRedeemPctBp} />
        </Scenario>
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <Scenario label="ENTREGA · PÓS-VENDA · OS QUITADA (BÔNUS + OFERTA)">
          <OsLoyaltyDelivery
            clubName={data.clubName}
            memberName={data.marina.name}
            panel={data.delivery}
            tierTransition={{ from: "Member", to: "Bronze" }}
            settlement={{ status: "QUITADA", paidCentavos: 40_000, paidLabel: "PIX 01/12" }}
            expectedPointsBeforeCap={200}
            bonusValidityDays={DEMO_RULES_V3.validityDays.campaignBonus}
            bonusRedeemCapBp={DEMO_RULES_V3.caps.campaignRedeemPctBp}
            device="Galaxy A54"
            offers={OFFERS}
            offerPreview={previewFor("T1", welcome)}
          />
        </Scenario>
        <Scenario label="ENTREGA · CLIENTE VIP (BENEFÍCIOS DO NÍVEL)">
          <OsLoyaltyDelivery
            clubName={data.clubName}
            memberName={data.carlos.name}
            panel={data.deliveryVip}
            settlement={{ status: "QUITADA", paidCentavos: 28_000, paidLabel: "cartão 13/12" }}
            bonusValidityDays={DEMO_RULES_V3.validityDays.campaignBonus}
            bonusRedeemCapBp={DEMO_RULES_V3.caps.campaignRedeemPctBp}
            device="iPhone 13"
            offers={OFFERS.slice(0, 2)}
            offerPreview={previewFor("T3", 0)}
          />
        </Scenario>
      </div>
    </div>
  )
}
