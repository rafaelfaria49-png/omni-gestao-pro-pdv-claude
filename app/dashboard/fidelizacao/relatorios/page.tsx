import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { Reports } from "@/components/fidelizacao/hub/Reports"
import { ReportsExportActions } from "@/components/fidelizacao/hub/ReportsExportActions"
import { loadReports } from "@/components/fidelizacao/data/source"

export default async function FidelizacaoRelatoriosPage() {
  const read = await loadReports()
  if (read.status === "INDISPONIVEL") return <HubState kind="desligado" />
  return (
    <>
      <HubPageHeader
        title="Relatórios"
        subtitle={<span>Período: {read.data.periodLabel}</span>}
        actions={<ReportsExportActions data={read.data} realMode={read.status === "REAL"} />}
      />
      <HubTabs />
      <Reports data={read.data} />
    </>
  )
}
