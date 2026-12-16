import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Campaigns } from "@/components/fidelizacao/hub/Campaigns"
import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { loadCampaigns } from "@/components/fidelizacao/data/source"

export default async function FidelizacaoCampanhasPage() {
  const read = await loadCampaigns()
  if (read.status === "INDISPONIVEL") return <HubState kind="desligado" />
  return (
    <>
      <HubPageHeader title="Campanhas, cupons e indicações" actions={<Button asChild size="lg"><Link href="#nova-campanha">Nova campanha</Link></Button>} />
      <HubTabs />
      <Campaigns {...read.data} realMode={read.status === "REAL"} />
    </>
  )
}
