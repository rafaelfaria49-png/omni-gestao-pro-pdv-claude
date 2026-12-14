import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { PortalReferrals } from "@/components/fidelizacao/portal/PortalWallet"
import { loadCampaigns, loadPortal } from "@/components/fidelizacao/data/source"
import { brl } from "@/components/fidelizacao/shared/format"

export default function ClubeIndicacoesPage() {
  const read = loadPortal()
  const camps = loadCampaigns()
  if (read.status !== "DEMO" || camps.status !== "DEMO") return <PortalFrame demo={false}><PortalAccessState kind="negado" /></PortalFrame>
  const ref = camps.data.campaigns.find((c) => c.def.params.kind === "INDICACAO")?.def.params
  const coupon = camps.data.campaigns.find((c) => c.def.params.kind === "CUPOM")?.def.params
  const bonus = ref && ref.kind === "INDICACAO" ? ref.referrerBonusCentavos : 0
  const min = coupon && coupon.kind === "CUPOM" && coupon.minPurchaseCentavos ? `, a partir de ${brl(coupon.minPurchaseCentavos)}` : ""
  return (
    <PortalFrame demo>
      <PortalReferrals home={read.data.home} extras={read.data.extras} referrerBonusCentavos={bonus} minPurchaseText={min} releaseDays={read.data.rules.releaseDays.referral} />
    </PortalFrame>
  )
}
