import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { Members } from "@/components/fidelizacao/hub/Members"
import { DemoActionButton } from "@/components/fidelizacao/shared/DemoActionButton"
import { loadMembers } from "@/components/fidelizacao/data/source"
import { DEMO_NOW } from "@/lib/loyalty/fixtures/demo"

export default async function FidelizacaoMembrosPage() {
  const read = await loadMembers()
  if (read.status === "INDISPONIVEL") return <HubState kind="desligado" />
  const nowIso = read.status === "REAL" ? new Date().toISOString() : DEMO_NOW.toISOString()
  return (
    <>
      <HubPageHeader
        title="Membros e CRM"
        actions={
          <>
            <DemoActionButton>Exportar CSV</DemoActionButton>
            <DemoActionButton variant="default" notice={read.status === "REAL" ? "A adesão é feita no balcão (PDV/OS) via POST /api/loyalty/members com aceite do regulamento." : "Demonstração: nenhuma adesão foi feita. A adesão real acontece no PDV ou na OS, com aceite do regulamento."}>Aderir cliente</DemoActionButton>
          </>
        }
      />
      <HubTabs />
      <Members {...read.data} nowIso={nowIso} />
    </>
  )
}
