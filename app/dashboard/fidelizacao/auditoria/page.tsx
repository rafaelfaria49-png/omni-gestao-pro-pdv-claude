import { Audit } from "@/components/fidelizacao/hub/Audit"
import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { loadAudit } from "@/components/fidelizacao/data/source"

export default function FidelizacaoAuditoriaPage() {
  const read = loadAudit()
  if (read.status !== "DEMO") return <HubState kind="desligado" />
  return (
    <>
      <HubPageHeader title="Auditoria e integrações" />
      <HubTabs />
      <Audit {...read.data} />
    </>
  )
}
