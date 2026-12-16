import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { PortalReferrals } from "@/components/fidelizacao/portal/PortalWallet"
import { loadCampaigns, loadPortal } from "@/components/fidelizacao/data/source"
import { brl } from "@/components/fidelizacao/shared/format"

export default async function ClubeIndicacoesPage() {
  const [read, camps] = await Promise.all([loadPortal(), loadCampaigns()])
  if (read.status === "INDISPONIVEL") return <PortalFrame demo={false}><PortalAccessState kind={read.accessKind ?? "negado"} canUnlockWithDevice={read.canUnlockWithDevice} /></PortalFrame>
  const campList = camps.status !== "INDISPONIVEL" ? camps.data.campaigns : []
  const ref = campList.find((c) => c.def.params.kind === "INDICACAO")?.def.params
  const coupon = campList.find((c) => c.def.params.kind === "CUPOM")?.def.params
  const bonus = ref && ref.kind === "INDICACAO" ? ref.referrerBonusCentavos : 0
  const min = coupon && coupon.kind === "CUPOM" && coupon.minPurchaseCentavos ? `, a partir de ${brl(coupon.minPurchaseCentavos)}` : ""
  return (
    <PortalFrame demo={read.status === "DEMO"}>
      <PortalReferrals home={read.data.home} extras={read.data.extras} referrerBonusCentavos={bonus} minPurchaseText={min} releaseDays={read.data.rules.releaseDays.referral} />
    </PortalFrame>
  )
}
