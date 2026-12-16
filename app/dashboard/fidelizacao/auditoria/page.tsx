import { Audit } from "@/components/fidelizacao/hub/Audit"
import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { loadAudit } from "@/components/fidelizacao/data/source"

export default async function FidelizacaoAuditoriaPage() {
  const read = await loadAudit()
  if (read.status === "INDISPONIVEL") return <HubState kind="desligado" />
  return (
    <>
      <HubPageHeader title="Auditoria e integrações" />
      <HubTabs />
      <Audit {...read.data} realMode={read.status === "REAL"} />
    </>
  )
}
