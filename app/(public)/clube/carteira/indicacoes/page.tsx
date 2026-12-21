import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { PortalReferrals } from "@/components/fidelizacao/portal/PortalWallet"
import { loadPortal } from "@/components/fidelizacao/data/source"
import { brl } from "@/components/fidelizacao/shared/format"

export default async function ClubeIndicacoesPage() {
  const read = await loadPortal()
  if (read.status === "INDISPONIVEL") return <PortalFrame demo={false}><PortalAccessState kind={read.accessKind ?? "negado"} canUnlockWithDevice={read.canUnlockWithDevice} /></PortalFrame>
  const offer = read.data.extras.referralOffer
  const bonus = offer ? offer.bonusCentavos : read.status === "DEMO" ? 1000 : 0
  const min = offer && offer.minPurchaseCentavos > 0 ? `, a partir de ${brl(offer.minPurchaseCentavos)}` : ""
  return (
    <PortalFrame demo={read.status === "DEMO"}>
      <PortalReferrals home={read.data.home} extras={read.data.extras} referrerBonusCentavos={bonus} minPurchaseText={min} releaseDays={read.data.rules.releaseDays.referral} />
    </PortalFrame>
  )
}
