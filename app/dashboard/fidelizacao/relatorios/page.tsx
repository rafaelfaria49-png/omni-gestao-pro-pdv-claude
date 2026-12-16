import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { Reports } from "@/components/fidelizacao/hub/Reports"
import { DemoActionButton } from "@/components/fidelizacao/shared/DemoActionButton"
import { loadReports } from "@/components/fidelizacao/data/source"

export default async function FidelizacaoRelatoriosPage() {
  const read = await loadReports()
  if (read.status === "INDISPONIVEL") return <HubState kind="desligado" />
  return (
    <>
      <HubPageHeader
        title="Relatórios"
        subtitle={<span>Período: {read.data.periodLabel}</span>}
        actions={<><DemoActionButton notice="Demonstração: nenhum arquivo foi gerado.">CSV</DemoActionButton><DemoActionButton notice="Demonstração: nenhum arquivo foi gerado.">PDF</DemoActionButton></>}
      />
      <HubTabs />
      <Reports data={read.data} />
    </>
  )
}
